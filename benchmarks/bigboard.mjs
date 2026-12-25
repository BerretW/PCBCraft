import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { openHarness, fixture } from '../tests/support/roundtrip-browser.mjs';

// The reference is used only for placement, netlist, rules, polygon definitions
// and reference metrics. Every copper trace/via starts empty unless resuming an
// explicitly supplied earlier PCBCraft result.
const args = process.argv.slice(2);
const xml = await fixture('SBC_65C02_IRQ_BigBoard_v11-2-2.brd');
async function verify(routed, traceOnly) {
  const { browser, page } = await openHarness(new URL('../tests/support/bigboard-check.mjs', import.meta.url));
  try {
    page.on('console', msg => console.error(msg.text()));
    return await page.evaluate(({ xml, routed, traceOnly }) => cad.verifyBigBoard(xml, routed, traceOnly),
      { xml, routed, traceOnly });
  } finally { await browser.close(); }
}

if (args[0] === '--verify') {
  if (!args[1]) throw Error('Usage: npm run bench:bigboard -- --verify output.brd [trace-only]');
  const report = await verify(await readFile(args[1], 'utf8'), args[2] === 'trace-only');
  console.log(JSON.stringify(report, null, 2));
} else {
  // Expensive, explicit regression. Only the routing benchmark sees the
  // reference traces. The solver receives an empty board without pours.
  const regression = args[0] === '--test';
  const options = regression ? ['low', '0', '0.254', '120', args[1], 'trace-only-whole-board'] : args;
  let routed;
  const [effort = 'low', index = '0', grid = '0.254', vias = '70', outputPath, mode = '', resumePath] = options;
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
    routed = outputXml;
    console.log(JSON.stringify({ node: process.version, chromium: browser.version(),
      elapsedMs: Math.round(performance.now()-started), ...report }, null, 2));
    if (regression) {
      assert.equal(report.resumed, false);
      assert.equal(report.skipPolygonNets, false);
      assert.equal(report.before, 587);
      assert.equal(report.routingGrid.actualMm, 0.1524);
      for (const key of ['after','newDrc','solverNewDrc','reimportAirwires','reimportNewDrc']) {
        assert.equal(report[key], 0, key);
      }
      assert.deepEqual(report.ruleAudit, { narrowWires: 0, smallDrills: 0 });
    }
  } finally { await browser.close(); }
  if (regression) {
    const full = await verify(routed, false);
    console.error('Reimport including pours:', JSON.stringify(full));
    assert.equal(full.remaining, 0);
    assert.equal(full.tooNarrow, 0);
    assert.equal(full.tooSmallDrill, 0);
    assert.deepEqual(full.newViolations, []);
  }
  if (outputPath) await writeFile(outputPath, routed);
}
