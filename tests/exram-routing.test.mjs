import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { openHarness } from './support/roundtrip-browser.mjs';

test('EXRAM issue #23: routing on a real two-layer board improves completion without new DRC violations', async () => {
  const { page, browser } = await openHarness(new URL('./support/exram-routing.mjs', import.meta.url));
  try {
    const xml = await readFile(new URL('./fixtures/exram-issue23.brd', import.meta.url), 'utf8');
    const metrics = await page.evaluate(xml => cad.routeExram(xml), xml);
    console.log('EXRAM routing metrics:', JSON.stringify(metrics));
    assert.equal(metrics.elements, 3);
    assert.equal(metrics.signals, 39);
    assert.equal(metrics.before, 48);
    assert.ok(metrics.after <= 8, `Expected at most 8 of 48 airwires; got ${metrics.after}`);
    assert.equal(metrics.newDrc, 0);
    assert.equal(metrics.solverNewDrc, 0);
    assert.ok(metrics.vias < 62);
    assert.ok(metrics.lengthMm < 2001.89);
    assert.equal(metrics.reimportAirwires, metrics.after);
    assert.equal(metrics.reimportNewDrc, 0);
  } finally {
    await browser.close();
  }
});

test('EXRAM issue #23: island-aware fine-grid recovery reconnects at least 47 of 48 connections', async () => {
  const { page, browser } = await openHarness(new URL('./support/exram-routing.mjs', import.meta.url));
  try {
    const xml = await readFile(new URL('./fixtures/exram-issue23.brd', import.meta.url), 'utf8');
    const metrics = await page.evaluate(xml => cad.routeExram(xml, {
      effort: 'medium', variantIndex: 2, routingGridMm: 0.254,
    }), xml);
    console.log('EXRAM fine-grid routing metrics:', JSON.stringify(metrics));
    assert.equal(metrics.before, 48);
    assert.ok(metrics.after <= 1, `Expected at most 1 of 48 open airwires; got ${metrics.after}`);
    assert.equal(metrics.newDrc, 0);
    assert.equal(metrics.solverNewDrc, 0);
    assert.equal(metrics.reimportAirwires, metrics.after);
    assert.equal(metrics.reimportNewDrc, 0);
  } finally {
    await browser.close();
  }
});

test('EXRAM issue #23: via optimization preserves all 48 connections and improves the 119-via baseline', async () => {
  const { page, browser } = await openHarness(new URL('./support/exram-routing.mjs', import.meta.url));
  try {
    const xml = await readFile(new URL('./fixtures/exram-issue23.brd', import.meta.url), 'utf8');
    const metrics = await page.evaluate(xml => cad.routeExram(xml, {
      effort: 'medium', variantIndex: 1, routingGridMm: 0.254,
    }), xml);
    console.log('EXRAM via optimization metrics:', JSON.stringify(metrics));
    assert.equal(metrics.before, 48);
    assert.equal(metrics.after, 0);
    assert.equal(metrics.newDrc, 0);
    assert.equal(metrics.solverNewDrc, 0);
    assert.ok(metrics.vias < 119, `Expected fewer than 119 vias; got ${metrics.vias}`);
    assert.ok(metrics.lengthMm <= 2425.15);
    assert.equal(metrics.reimportAirwires, 0);
    assert.equal(metrics.reimportNewDrc, 0);
  } finally {
    await browser.close();
  }
});
