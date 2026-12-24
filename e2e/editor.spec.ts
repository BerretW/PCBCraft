import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

const account = { email: 'designer@example.test', displayName: 'E2E Designer', password: 'throwaway-test-password' };
const projectName = 'BrowserCircuit';
const activeFolder = (page: Page) => page.getByTitle(/^Aktuálně otevřená složka/);
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test.beforeEach(async ({ request, page, baseURL }) => {
  const setup = await request.post('/api/auth/setup', {
    headers: { 'X-Requested-With': 'XMLHttpRequest' }, data: {
      ...account, publicUrl: baseURL, confirmOrigin: true,
      githubClientId: 'fixture-client', githubClientSecret: 'example-oauth-fixture',
    },
  });
  expect(setup.status()).toBe(201);
  await page.context().route('**/*', route =>
    new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  await test.step('Sign in through the access gate', async () => {
    await page.goto('/');
    await page.getByLabel('E-mail').fill(account.email);
    await page.getByLabel('Heslo').fill(account.password);
    await button(page, 'Přihlásit se').click();
    await expect(button(page, 'Odhlásit')).toBeVisible();
  });
});

function xmlText(payload: string) {
  return payload.startsWith('gz64:') ? gunzipSync(Buffer.from(payload.slice(5), 'base64')).toString('utf8') : payload;
}

async function save(page: Page) {
  const [response] = await Promise.all([
    page.waitForResponse(res => res.request().method() === 'PUT' && res.url().includes('/api/projects/')),
    page.getByTitle('Uložit do cloudu (Ctrl+S)').click(),
  ]);
  expect(response.ok()).toBe(true);
  const detail = await page.request.get(response.url());
  expect(detail.ok()).toBe(true);
  const { schematicXml, boardXml } = await detail.json();
  return { sch: xmlText(schematicXml), brd: xmlText(boardXml) };
}

async function inspect(page: Page, xml: string) {
  return page.evaluate(source => {
    const doc = new DOMParser().parseFromString(source, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error('Invalid EAGLE XML');
    const instance = doc.querySelector('instance[part="R1"]');
    return {
      position: instance && {
        x: Number(instance.getAttribute('x')), y: Number(instance.getAttribute('y')), rot: instance.getAttribute('rot'),
      },
      pins: [...doc.querySelectorAll('net segment pinref')].map(pin => pin.getAttribute('part')),
      wires: doc.querySelectorAll('net segment wire').length,
    };
  }, xml);
}

async function command(page: Page, value: string) {
  const field = page.getByPlaceholder(/^CMD:/);
  await field.fill(value);
  await field.press('Enter');
}

async function pickResistor(page: Page) {
  await button(page, 'ADD').click();
  const dialog = page.getByRole('dialog', { name: 'Přidat součástku' });
  await dialog.getByPlaceholder(/^Hledat/).fill('R-EU_0603');
  await dialog.getByRole('button', { name: 'OK', exact: true }).click();
}

// Calibrate from the visible CAD cursor readout rather than assuming a zoom, pan or pixel ratio.
async function mapSheet(page: Page) {
  const canvas = page.locator('canvas:visible');
  const rect = (await canvas.boundingBox())!;
  const read = async (fx: number, fy: number) => {
    const px = Math.round(rect.width * fx), py = Math.round(rect.height * fy);
    await canvas.hover({ position: { x: px, y: py } });
    const text = await page.getByText(/^\(-?[\d.]+ -?[\d.]+\) (mm|mil|inch)$/).innerText();
    const [, wx, wy, unit] = text.match(/^\(([-\d.]+) ([-\d.]+)\) (mm|mil|inch)$/)!;
    const factor = unit === 'mm' ? 1 : unit === 'mil' ? 0.0254 : 25.4;
    return { px, py, wx: Number(wx) * factor, wy: Number(wy) * factor };
  };
  const a = await read(0.32, 0.32), b = await read(0.68, 0.68);
  return (wx: number, wy: number) => ({
    x: Math.round(a.px + (wx - a.wx) * (b.px - a.px) / (b.wx - a.wx)),
    y: Math.round(a.py + (wy - a.wy) * (b.py - a.py) / (b.wy - a.wy)),
  });
}

test('author, persist, reopen and export a paired EAGLE project', async ({ page }) => {
  const canvas = page.locator('canvas:visible');
  await test.step('Create a paired project', async () => {
    await page.getByTitle(/^Vytvořit novou složku projektu/).click();
    await page.getByPlaceholder('např. STM32_MotorController').fill(projectName);
    await button(page, 'Vytvořit projekt (.sch + .brd)').click();
    await expect(activeFolder(page)).toContainText(`${projectName}.sch`);
    await expect(canvas).toBeVisible();
  });

  const original = await test.step('Place R1 from the standard library', async () => {
    await pickResistor(page);
    await canvas.click();
    await page.keyboard.press('Escape');
    const saved = await save(page);
    expect(saved.brd).toMatch(/<element name="R1"/);
    const state = await inspect(page, saved.sch);
    expect(state.position).toBeTruthy();
    return state.position!;
  });

  await command(page, 'GRID 0.1');
  const at = await mapSheet(page);
  const target = { x: original.x + 4, y: original.y + 3 };
  const moved = await test.step('Move and rotate the existing component', async () => {
    await command(page, 'MOVE');
    await canvas.click({ position: at(original.x, original.y) });
    await canvas.hover({ position: at(target.x, target.y) });
    await canvas.click({ position: at(target.x, target.y) });
    await command(page, 'ROTATE');
    await canvas.click({ position: at(target.x, target.y) });
    const state = await inspect(page, (await save(page)).sch);
    expect(state.position?.x).toBeCloseTo(target.x, 0);
    expect(state.position?.y).toBeCloseTo(target.y, 0);
    expect(state.position?.rot).toBe('R90');
    return state.position!;
  });

  await test.step('Undo and redo rotation, checking each persisted transform', async () => {
    await page.getByTitle('Undo (Ctrl+Z)').click();
    const undone = await inspect(page, (await save(page)).sch);
    expect(undone.position).toEqual({ ...moved, rot: original.rot });

    await page.getByTitle('Redo (Ctrl+Y)').click();
    const redone = await inspect(page, (await save(page)).sch);
    expect(redone.position).toEqual(moved);
  });

  await test.step('Connect pins on two components with a schematic net', async () => {
    const r2 = { x: moved.x + 12, y: moved.y + 5.08 };
    await pickResistor(page);
    await canvas.click({ position: at(r2.x, r2.y) });
    await page.keyboard.press('Escape');
    await command(page, 'NET');
    await canvas.click({ position: at(moved.x, moved.y + 5.08) });
    await canvas.click({ position: at(r2.x - 5.08, r2.y) });
    await page.keyboard.press('Escape');
    const state = await inspect(page, (await save(page)).sch);
    expect(state.pins.sort()).toEqual(['R1', 'R2']);
    expect(state.wires).toBeGreaterThan(0);
  });

  await test.step('Run the board design-rule check', async () => {
    await button(page, 'Board').click();
    await page.getByRole('toolbar', { name: 'Inženýrské nástroje' }).getByRole('button', { name: 'DRC' }).click();
    await button(page, 'Uložit pravidla & Spustit DRC').click();
    await expect(page.getByText(/DRC dokončeno \(\d+ nálezů\)/)).toBeVisible();
  });
  await test.step('Save the finished project', async () => {
    const state = await inspect(page, (await save(page)).sch);
    expect(state.position).toEqual(moved);
    expect(state.pins.sort()).toEqual(['R1', 'R2']);
  });
  await test.step('Reload and reopen the stored project', async () => {
    await page.reload();
    await page.getByRole('button', { name: projectName, exact: true }).dblclick();
    await expect(activeFolder(page)).toContainText(`${projectName}.sch`);
    await expect(canvas).toBeVisible();
  });
  await test.step('Export EAGLE files and verify reloaded geometry and connectivity', async () => {
    await button(page, 'CAM').click();
    for (const [kind, name] of [['sch', /Schéma XML/], ['brd', /Deska DPS XML/]] as const) {
      const [download] = await Promise.all([
        page.waitForEvent('download'), page.getByRole('button', { name }).click(),
      ]);
      expect(download.suggestedFilename()).toBe(`${projectName}.${kind}`);
      const xml = await readFile((await download.path())!, 'utf8');
      if (kind === 'brd') expect(xml).toMatch(/<element name="R1"/);
      else {
        const state = await inspect(page, xml);
        expect(state.position).toEqual(moved);
        expect(state.pins.sort()).toEqual(['R1', 'R2']);
        expect(state.wires).toBeGreaterThan(0);
      }
    }
  });
});

test('import an existing schematic and board, then sign out', async ({ page }) => {
  await test.step('Import both PICO_VGA files as one project', async () => {
    await page.locator('input[accept=".sch,.brd,.epf,.dru,.xml"]').setInputFiles(
      ['sch', 'brd'].map(ext => path.resolve('example data', `PICO_VGA.${ext}`)));
    await expect(activeFolder(page)).toContainText('PICO_VGA.sch');
    const { sch, brd } = await save(page);
    expect(sch).toMatch(/<part name="PICOVGA"/);
    expect(brd).toMatch(/<element name="PICOVGA"[^>]*package="EDGE"/);
  });
  await test.step('Sign out and verify private data is no longer accessible', async () => {
    await button(page, 'Odhlásit').click();
    await expect(page.getByRole('dialog', { name: 'Přihlášení' })).toBeVisible();
    expect((await page.request.get('/api/projects')).status()).toBe(401);
    await page.reload();
    await expect(page.getByRole('dialog', { name: 'Přihlášení' })).toBeVisible();
  });
});
