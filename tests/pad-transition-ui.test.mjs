import assert from 'node:assert/strict';
import test from 'node:test';
import { openHarness } from './support/roundtrip-browser.mjs';

test('transition controls save different rules per net class and restore them when reopened', async () => {
  const { page, browser } = await openHarness(new URL('./support/pad-transition-ui.jsx', import.meta.url));
  try {
    await page.evaluate(() => cad.mount());
    await page.getByLabel('Přechod na pad/via – Default').selectOption('teardrop');
    await page.getByLabel('Délka přechodu – Default').fill('0.59');
    await page.getByLabel('Přechod na pad/via – Power').selectOption('rounded');
    await page.getByRole('button', { name: 'Uložit pravidla (OK)' }).click();
    assert.deepEqual(await page.evaluate(() => cad.saved()), [{ style: 'teardrop', lengthMm: 0.59 }, { style: 'rounded', lengthMm: 0.6 }]);
    await page.evaluate(() => cad.mount());
    assert.equal(await page.getByLabel('Přechod na pad/via – Default').inputValue(), 'teardrop');
    assert.equal(await page.getByLabel('Délka přechodu – Default').inputValue(), '0.59');
    assert.equal(await page.getByLabel('Přechod na pad/via – Power').inputValue(), 'rounded');
  } finally { await browser.close(); }
});
