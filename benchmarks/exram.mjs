import { readFile } from 'node:fs/promises';
import { openHarness } from '../tests/support/roundtrip-browser.mjs';

// The same workload is used by the regression test. Default: first low-effort
// variant. Optional positional args: effort, zero-based variant index, grid mm, via cost.
const [effort = 'low', index = '0', grid = '0.35', vias = '14'] = process.argv.slice(2);
const variantIndex = Number(index);
const routingGridMm = Number(grid);
const viaCost = Number(vias);
if (!['low', 'medium', 'high', 'ultra'].includes(effort) || !Number.isInteger(variantIndex) ||
    variantIndex < 0 || !Number.isFinite(routingGridMm) || routingGridMm <= 0 || !Number.isFinite(viaCost) || viaCost <= 0) {
  throw Error('Usage: npm run bench:exram -- [low|medium|high|ultra] [variant index] [grid mm] [via cost]');
}
const xml = await readFile(new URL('../tests/fixtures/exram-issue23.brd', import.meta.url), 'utf8');
const { browser, page } = await openHarness(new URL('../tests/support/exram-routing.mjs', import.meta.url));
try {
  const started = performance.now();
  const metrics = await page.evaluate(({ xml, options }) => cad.routeExram(xml, options),
    { xml, options: { effort, variantIndex, routingGridMm, viaCost } });
  console.log(JSON.stringify({ node: process.version, chromium: browser.version(),
    elapsedMs: Math.round(performance.now() - started), ...metrics }, null, 2));
} finally { await browser.close(); }
