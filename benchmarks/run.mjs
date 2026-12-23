import { cpus, platform, arch } from 'node:os';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { openHarness, fixtureNames, readPair } from '../tests/support/roundtrip-browser.mjs';

const baseline = JSON.parse(await readFile(new URL('./baseline.json', import.meta.url)));
const { page, browser } = await openHarness(new URL('./workloads.jsx', import.meta.url));
const report = { node: process.version, chromium: browser.version(), platform: `${platform()}-${arch()}`,
  cpu: cpus()[0]?.model.trim(), fixtures: fixtureNames, samples: 5, metrics: {}, warnings: [] };
const median = sorted => sorted[Math.floor(sorted.length / 2)];
const rounded = value => Number(value.toFixed(2));
function record(name, values, unit) {
  const mid = median([...values].sort((a,b) => a-b));
  const limit = baseline.limits[name];
  report.metrics[name] = { unit, samples: values.map(rounded), median: rounded(mid), warningAbove: limit };
  if (limit !== undefined && mid > limit) report.warnings.push(`${name}: ${rounded(mid)} > ${limit} ${unit}`);
}
async function measure(name) {
  console.error(`Measuring ${name}…`);
  const { values, result } = await page.evaluate(async ({ name, samples, expected }) => {
    const values = [];
    let result;
    for (let i = -1; i < samples; i++) {
      const start = performance.now();
      result = await cad[name]();
      if (i >= 0) values.push(performance.now() - start);
      if (expected !== undefined && JSON.stringify(expected) !== JSON.stringify(result))
        throw Error(`${name}: CAD result changed: ${JSON.stringify(result)} vs ${JSON.stringify(expected)}. Review before updating baseline.`);
    }
    return { values, result };
  }, { name, samples: report.samples, expected: baseline.results[name] });
  record(name, values, 'ms');
  if (result !== undefined) report.metrics[name].result = result;
}
try {
  let payload;
  await page.route('http://localhost/api/projects/benchmark', async route => {
    if (route.request().method() === 'PUT') {
      payload = route.request().postDataJSON();
      await route.fulfill({ json: {} });
    } else {
      await route.fulfill({ json: { project: { id: 'benchmark', hasSchematic: true, revision: 1 },
        schematicXml: payload.schematicXml, boardXml: payload.boardXml } });
    }
  });
  const pairs = await Promise.all(fixtureNames.map(readPair));
  report.fixtureSha256 = Object.fromEntries(pairs.flatMap(pair => ['sch','brd'].map(ext =>
    [`${pair.name}.${ext}`, createHash('sha256').update(pair[ext].replace(/\r\n/g, '\n')).digest('hex')])));
  await page.evaluate(pairs => cad.setInputs(pairs), pairs);
  const cdp = await page.context().newCDPSession(page);
  async function heap() {
    await cdp.send('HeapProfiler.collectGarbage');
    return (await cdp.send('Runtime.getHeapUsage')).usedSize;
  }
  const before = await heap();
  await measure('importBig');
  record('retainedHeap', [(await heap()) / 1024 ** 2], 'MiB');
  report.metrics.retainedHeap.beforeImportMiB = rounded(before / 1024 ** 2);
  await page.evaluate(() => cad.setup());
  for (const op of ['libraries','pour','drc','route','save','sync']) await measure(op);
  for (const [kind, op] of [['schematic','redrawSchematic'],['board','redrawBoard']]) {
    await page.evaluate(kind => cad.mount(kind), kind);
    await measure(op);
  }
  await measure('pointer');
  console.log(JSON.stringify(report, null, 2));
  const route = report.metrics.route?.result;
  const markdown = [
    '# Autorouter V2 benchmark',
    '',
    `- Node: ${report.node}`,
    `- Chromium: ${report.chromium}`,
    `- Platform: ${report.platform}`,
    `- CPU: ${report.cpu ?? 'unknown'}`,
    '',
    '| Metric | Median | Unit |',
    '|---|---:|---|',
    ...Object.entries(report.metrics).map(([name, metric]) =>
      `| ${name} | ${metric.median} | ${metric.unit} |`
    ),
    '',
    route ? [
      '## Autorouter route result',
      '',
      `- Routed: ${route.routed}`,
      `- Airwires: ${route.airwires}`,
      `- Wires: ${route.wires}`,
      `- Vias: ${route.vias}`,
      `- Total length: ${route.totalLengthMm} mm`,
      `- Rip-up iterations: ${route.ripupIterations}`,
      `- DRC violations: ${route.drcViolations}`,
    ].join('\n') : '## Autorouter route result\n\nNo route result.',
    '',
  ].join('\n');
  await writeFile(new URL('./report.md', import.meta.url), markdown, 'utf8');
  for (const warning of report.warnings) console.error(
    `${process.env.GITHUB_ACTIONS ? '::warning title=CAD performance regression::' : 'Performance warning: '}${warning}`);
  if (process.argv.includes('--strict') && report.warnings.length) process.exitCode = 1;
} finally {
  await browser.close();
}
