import { readFile, writeFile } from 'node:fs/promises';
import { openHarness, fixture } from '../tests/support/roundtrip-browser.mjs';

// The reference is used only for placement, netlist, rules, polygon definitions
// and reference metrics. Every copper trace/via starts empty unless resuming an
// explicitly supplied earlier PCBCraft result.
const args = process.argv.slice(2);
const xml = await fixture('SBC_65C02_IRQ_BigBoard_v11-2-2.brd');
if (args[0] === '--verify') {
  if (!args[1]) throw Error('Usage: npm run bench:bigboard -- --verify output.brd [trace-only]');
  const routed = await readFile(args[1], 'utf8');
  const { browser, page } = await openHarness(new URL('../tests/support/bigboard-check.mjs', import.meta.url));
  try {
    page.on('console', msg => console.error(msg.text()));
    const report = await page.evaluate(({ xml, routed, traceOnly }) => cad.verifyBigBoard(xml, routed, traceOnly),
      { xml, routed, traceOnly: args[2] === 'trace-only' });
    console.log(JSON.stringify(report, null, 2));
  } finally { await browser.close(); }
} else {
  const [effort = 'low', index = '0', grid = '0.254', vias = '70', outputPath, mode = '', resumePath] = args;
  const variantIndex = Number(index), routingGridMm = Number(grid), viaCost = Number(vias);
  if (!['low','medium','high','ultra'].includes(effort) || !Number.isInteger(variantIndex) ||
      variantIndex < 0 || !Number.isFinite(routingGridMm) || routingGridMm <= 0 ||
      !Number.isFinite(viaCost) || viaCost <= 0) {
    throw Error('Usage: npm run bench:bigboard -- [effort] [variant index] [grid mm] [via cost] [output.brd] [trace-only|skip-planes|no-opt|whole-board (combine with hyphens)] [earlier PCBCraft result.brd]');
  }
  const resumeXml = resumePath ? await readFile(resumePath, 'utf8') : undefined;
  const { browser, page } = await openHarness(new URL('../tests/support/bigboard-routing.mjs', import.meta.url));
  try {
    page.on('console', msg => console.error(msg.text()));
    const started = performance.now();
    const metrics = await page.evaluate(({ xml, options }) => cad.routeBigBoard(xml, options), {
      xml, options: { effort, variantIndex, routingGridMm, viaCost, deferPolygons: mode.includes('trace-only'),
        skipPolygonNets: mode.includes('skip-planes'), backbone: mode.includes('backbone'),
        optimizeTraces: !mode.includes('no-opt'), wholeBoardRecovery: mode.includes('whole-board'), resumeXml },
    });
    const { outputXml, ...report } = metrics;
    if (outputPath) await writeFile(outputPath, outputXml);
    console.log(JSON.stringify({ node: process.version, chromium: browser.version(),
      elapsedMs: Math.round(performance.now()-started), ...report }, null, 2));
  } finally { await browser.close(); }
}
