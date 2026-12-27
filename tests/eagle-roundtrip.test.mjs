import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openHarness, fixtureNames, readPair, fixture } from './support/roundtrip-browser.mjs';

let harness;
before(async () => { harness = await openHarness(new URL('./support/roundtrip-core.mjs', import.meta.url)); });
after(async () => { await harness?.browser.close(); });

for (const [i, name] of fixtureNames.entries()) {
  test(`${name}: source → model → EAGLE XML → model`, async () => {
    const result = await harness.page.evaluate(pair => cad.roundtrip(pair), await readPair(name));
    assert.deepEqual(result, [
      { size: [99.06,99.06], sheets: 1, parts: 40, elements: 32, signals: 103, traces: 716, vias: 47 },
      { size: [196.85,132.08], sheets: 4, parts: 139, elements: 77, signals: 151, traces: 3694, vias: 282 },
    ][i]);
  });
  test(`${name}: embedded libraries can be exported as standalone .lbr files`, async () => {
    const result = await harness.page.evaluate(text => cad.standaloneLibraries(text), await fixture(`${name}.sch`));
    assert.deepEqual(result, [{ libraries: 14, devices: 365 }, { libraries: 23, devices: 620 }][i]);
  });
}
for (const [name, layers] of [['appartus.dru', [1,16]], ['jlcpcb-2layers.dru',[1,16]],
  ['jlcpcb-4layers.dru',[1,2,15,16]]]) {
  test(`${name}: effective DRC rules survive reimport`, async () => {
    assert.deepEqual(await harness.page.evaluate(input => cad.druRoundtrip(input),
      { name, text: await fixture(name) }), layers);
  });
}
for (const count of [2, 4]) {
  test(`JLCPCB ${count}-layer CAM: validate job and retain layer mappings`, async () => {
    const settings = await harness.page.evaluate(text => cad.camSettings(text), await fixture(`jlcpcb-${count}layers.cam`));
    const outputs = Object.fromEntries(settings.map(([file, layers]) => [file.split('.').pop(), layers]));
    assert.deepEqual(outputs.GKO, [46,20]);
    assert.ok(outputs.GTL.includes(1));
    assert.ok(outputs.GBL.includes(16));
    if (count === 4) {
      assert.ok(outputs.G1.includes(2));
      assert.ok(outputs.G2.includes(15));
    }
  });
}

test('Pad transition rule survives native SCH and BRD save/reopen', async () => {
  const rule = { style: 'teardrop', lengthMm: 0.59 };
  assert.deepEqual(await harness.page.evaluate(pair => cad.padTransitionRoundtrip(pair), await readPair(fixtureNames[0])), [rule, rule]);
});
