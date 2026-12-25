import assert from 'node:assert/strict';
import test from 'node:test';
import { openHarness, fixtureNames, readPair } from './support/roundtrip-browser.mjs';

test('Project65 N$6 benchmark: the via-free shortcut connects both pads and survives export/import', async () => {
  const { browser, page } = await openHarness(new URL('../benchmarks/workloads.jsx', import.meta.url));
  try {
    const pairs = await Promise.all(fixtureNames.map(readPair));
    await page.evaluate(pairs => { cad.setInputs(pairs); cad.importBig(); cad.setup(); }, pairs);
    const evidence = await page.evaluate(() => cad.routeEvidence());
    console.log('Project65 N$6 routing geometry:', JSON.stringify(evidence));
    assert.equal(evidence.padLayers.length, 2);
    assert.equal(evidence.wires.length, 1);
    assert.equal(evidence.vias.length, 0);
    assert.ok(evidence.padLayers.every(pad => pad.layers.includes(evidence.wires[0].layer)));
    assert.equal(evidence.airwires, 0);
    assert.equal(evidence.drc, 0);
    assert.equal(evidence.reimportAirwires, 0);
    assert.equal(evidence.reimportDrc, 0);
  } finally { await browser.close(); }
});

test('BigBoard verification rejects reassignment of the power net before measuring connectivity', async () => {
  const { browser, page } = await openHarness(new URL('./support/bigboard-check.mjs', import.meta.url));
  try {
    const { brd } = await readPair('SBC_65C02_IRQ_BigBoard_v11-2-2');
    const changed = brd.replace('<signal name="+5V" class="1">', '<signal name="+5V">');
    assert.ok(brd !== changed);
    await assert.rejects(page.evaluate(([input, output]) => cad.verifyBigBoard(input, output, true),
      [brd, changed]), /netlist differs/);
  } finally { await browser.close(); }
});
