import assert from 'node:assert/strict';
import test from 'node:test';
import { openHarness } from './support/roundtrip-browser.mjs';

test('autorouter modal blocks unverified and DRC-unsafe results but accepts a legal partial result', async () => {
  const { page, browser } = await openHarness(new URL('./support/autorouter-apply.jsx', import.meta.url));
  try {
    for (const mode of ['stopped', 'unsafe', 'safe']) {
      await page.evaluate(mode => cad.mount(mode), mode);
      await page.getByRole('button', { name: 'Spustit Multi-Core AutoRouter', exact: true }).click();
      const apply = page.getByRole('button', { name: 'Použít variantu (End Job)', exact: true });
      // Wait until routing has stopped (the rerun action becomes enabled).
      await page.getByRole('button', { name: 'Spustit znovu', exact: true }).waitFor();
      await page.waitForFunction(() => [...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Spustit znovu' && !b.disabled));
      assert.equal(await apply.isEnabled(), mode === 'safe', mode);
      if (mode === 'safe') await apply.click();
      assert.equal(await page.evaluate(() => cad.appliedCount()), mode === 'safe' ? 1 : 0);
    }
  } finally { await browser.close(); }
});
