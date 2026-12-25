import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { openHarness } from './support/roundtrip-browser.mjs';

// The previous 48/48 result used 36 undersized wire segments and 115
// undersized via drills, so it was not a legal quality baseline. Keep the
// completion objective (48/48) open in #23, and gate on legal copper first.

test('EXRAM issue #23: legal low-effort routing improves completion without undersized traces or drills', async () => {
  const { page, browser } = await openHarness(new URL('./support/exram-routing.mjs', import.meta.url));
  try {
    const xml = await readFile(new URL('./fixtures/exram-issue23.brd', import.meta.url), 'utf8');
    const metrics = await page.evaluate(xml => cad.routeExram(xml), xml);
    console.log('EXRAM routing metrics:', JSON.stringify(metrics));
    assert.equal(metrics.elements, 3);
    assert.equal(metrics.signals, 39);
    assert.equal(metrics.before, 48);
    assert.ok(metrics.after <= 8, `Expected at most 8 of 48 airwires; got ${metrics.after}`);
    assert.deepEqual(metrics.ruleAudit, {narrowWires:0,smallDrills:0});
    assert.deepEqual(metrics.reimportRuleAudit, {narrowWires:0,smallDrills:0});
    assert.equal(metrics.newDrc, 0);
    assert.equal(metrics.solverNewDrc, 0);
    assert.ok(metrics.vias < 80);
    assert.ok(metrics.lengthMm < metrics.reference.lengthMm);
    assert.equal(metrics.reimportAirwires, metrics.after);
    assert.equal(metrics.reimportNewDrc, 0);
  } finally {
    await browser.close();
  }
});

test('EXRAM issue #23: legal fine-grid recovery reconnects at least 46 of 48 connections', async () => {
  const { page, browser } = await openHarness(new URL('./support/exram-routing.mjs', import.meta.url));
  try {
    const xml = await readFile(new URL('./fixtures/exram-issue23.brd', import.meta.url), 'utf8');
    const metrics = await page.evaluate(xml => cad.routeExram(xml, {
      effort: 'medium', variantIndex: 2, routingGridMm: 0.254,
    }), xml);
    console.log('EXRAM fine-grid routing metrics:', JSON.stringify(metrics));
    assert.equal(metrics.before, 48);
    assert.ok(metrics.after <= 2, `Expected at most 2 of 48 open airwires; got ${metrics.after}`);
    assert.deepEqual(metrics.ruleAudit, {narrowWires:0,smallDrills:0});
    assert.deepEqual(metrics.reimportRuleAudit, {narrowWires:0,smallDrills:0});
    assert.equal(metrics.newDrc, 0);
    assert.equal(metrics.solverNewDrc, 0);
    assert.equal(metrics.reimportAirwires, metrics.after);
    assert.equal(metrics.reimportNewDrc, 0);
  } finally {
    await browser.close();
  }
});

test('EXRAM issue #23: backbone variant reconnects at least 46 of 48 while respecting class 0', async () => {
  const { page, browser } = await openHarness(new URL('./support/exram-routing.mjs', import.meta.url));
  try {
    const xml = await readFile(new URL('./fixtures/exram-issue23.brd', import.meta.url), 'utf8');
    const metrics = await page.evaluate(xml => cad.routeExram(xml, {
      effort: 'high', variantIndex: 5, routingGridMm: 0.254, viaCost: 35,
    }), xml);
    console.log('EXRAM via optimization metrics:', JSON.stringify(metrics));
    assert.equal(metrics.before, 48);
    assert.ok(metrics.after <= 2);
    assert.deepEqual(metrics.ruleAudit, {narrowWires:0,smallDrills:0});
    assert.deepEqual(metrics.reimportRuleAudit, {narrowWires:0,smallDrills:0});
    assert.equal(metrics.newDrc, 0);
    assert.equal(metrics.solverNewDrc, 0);
    assert.ok(metrics.vias < 80, `Expected fewer than 80 legal vias; got ${metrics.vias}`);
    assert.ok(metrics.lengthMm < metrics.reference.lengthMm);
    assert.equal(metrics.reimportAirwires, metrics.after);
    assert.equal(metrics.reimportNewDrc, 0);
  } finally {
    await browser.close();
  }
});
