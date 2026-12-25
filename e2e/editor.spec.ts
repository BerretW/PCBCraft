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
  return { sch: schematicXml == null ? '' : xmlText(schematicXml), brd: xmlText(boardXml) };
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

test('whole-board recovery previews one variant, keeps existing copper and survives save and reopen', async ({ page }) => {
  const brd = `<?xml version="1.0" encoding="utf-8"?>
    <eagle version="9.6.2"><drawing><board>
    <plain>
      <wire x1="0" y1="0" x2="40" y2="0" layer="20" width="0"/>
      <wire x1="40" y1="0" x2="40" y2="60" layer="20" width="0"/>
      <wire x1="40" y1="60" x2="0" y2="60" layer="20" width="0"/>
      <wire x1="0" y1="60" x2="0" y2="0" layer="20" width="0"/>
      ${[41,42].map(layer => `<rectangle x1="17" y1="-1" x2="23" y2="51.04" layer="${layer}"/>
        <rectangle x1="17" y1="51.46" x2="23" y2="61" layer="${layer}"/>`).join('')}
    </plain>
    <libraries><library name="Test"><packages><package name="SMD">
      <smd name="1" x="0" y="0" dx="1" dy="1" layer="1"/>
    </package></packages></library></libraries>
    <classes><class number="0" name="default" width="0.254" drill="0.35"/></classes>
    <elements><element name="U1" library="Test" package="SMD" x="8" y="15" value=""/>
      <element name="U2" library="Test" package="SMD" x="32" y="15" value=""/></elements>
    <signals><signal name="GAP"><contactref element="U1" pad="1"/><contactref element="U2" pad="1"/>
      <wire x1="8" y1="15" x2="11" y2="15" layer="1" width="0.254"/>
    </signal></signals></board></drawing></eagle>`;
  await page.locator('input[accept=".sch,.brd,.epf,.dru,.xml"]').setInputFiles({
    name: 'GapRecovery.brd', mimeType: 'text/xml', buffer: Buffer.from(brd),
  });
  await expect(activeFolder(page)).toContainText('GapRecovery.brd');
  const before = (await save(page)).brd;
  await command(page, 'AUTO');
  const run = button(page, 'Jemné doroutování');
  await expect(run).toBeEnabled({ timeout: 5000 });
  await run.click();
  const apply = button(page, 'Použít variantu (End Job)');
  await expect(apply).toBeEnabled({ timeout: 30000 });
  await expect(page.getByText(/Varianta 2:/)).toHaveCount(0);
  await apply.click();
  const routed = (await save(page)).brd;
  expect(routed).not.toEqual(before);
  const fixed = /<wire x1="8" y1="15" x2="11" y2="15" width="0.254" layer="1"/;
  expect(routed).toMatch(fixed);
  expect(routed).toMatch(/<wire [^>]*y[12]="51\.2\d*"/);
  await page.reload();
  await button(page, 'GapRecovery').dblclick();
  await expect(activeFolder(page)).toContainText('GapRecovery.brd');
  expect((await save(page)).brd).toBe(routed);
});

// Opt in with PCBC_USE_BIGBOARD=1. The full pour and DRC take several minutes.
if (process.env.PCBC_USE_BIGBOARD === '1') {
  test('BigBoard routes from zero copper in the editor with the bus preset', async ({ page }, testInfo) => {
    test.setTimeout(900_000);
    const xml = await readFile('example data/SBC_65C02_IRQ_BigBoard_v11-2-2.brd', 'utf8');
    const empty = await page.evaluate(source => {
      const doc = new DOMParser().parseFromString(source, 'application/xml');
      if (doc.querySelectorAll('signals > signal > contactref').length !== 738) throw Error('Wrong BigBoard input');
      doc.querySelectorAll('signals > signal > wire, signals > signal > via').forEach(node => node.remove());
      return new XMLSerializer().serializeToString(doc);
    }, xml);
    await page.locator('input[accept=".sch,.brd,.epf,.dru,.xml"]').setInputFiles({
      name: 'BigBoard-empty.brd', mimeType: 'text/xml', buffer: Buffer.from(empty),
    });
    await expect(activeFolder(page)).toContainText('BigBoard-empty.brd', { timeout: 120_000 });
    await command(page, 'AUTO');
    await button(page, 'Předvolba pro sběrnice').click({ timeout: 180_000 });
    await button(page, 'Jemné trasování').click();
    const apply = button(page, 'Použít variantu (End Job)');
    await expect(apply).toBeEnabled({ timeout: 600_000 });
    await expect(page.getByText(/^Dokončeno!/)).toContainText('100% (587 spojů');
    await apply.click();
    const { brd } = await save(page);
    await testInfo.attach('BigBoard-auto.brd', { body: Buffer.from(brd), contentType: 'application/xml' });
    expect(brd).toContain('<via ');
    expect(brd.match(/<contactref /g)).toHaveLength(738);
  });
}

test('AUTO manages DRU, cancels cleanly, discards stale results and preserves a shifted outline', async ({ page }) => {
  const brd = `<?xml version="1.0" encoding="utf-8"?>
    <eagle version="9.6.2"><drawing><board>
    <plain>
      <wire x1="-5" y1="-2" x2="35" y2="-2" layer="20" width="0"/>
      <wire x1="35" y1="-2" x2="35" y2="18" layer="20" width="0"/>
      <wire x1="35" y1="18" x2="-5" y2="18" layer="20" width="0"/>
      <wire x1="-5" y1="18" x2="-5" y2="-2" layer="20" width="0"/>
    </plain>
    <libraries><library name="Test"><packages><package name="SMD">
      <smd name="1" x="0" y="0" dx="1" dy="1" layer="1"/>
    </package></packages></library></libraries>
    <elements><element name="U1" library="Test" package="SMD" x="2" y="10" value=""/>
      <element name="U2" library="Test" package="SMD" x="29" y="10" value=""/></elements>
    <signals><signal name="DATA"><contactref element="U1" pad="1"/><contactref element="U2" pad="1"/>
      <wire x1="2" y1="10" x2="5" y2="10" layer="1" width="0.35"/>
    </signal></signals></board></drawing></eagle>`;
  await page.locator('input[accept=".sch,.brd,.epf,.dru,.xml"]').setInputFiles({
    name: 'Rules.brd', mimeType: 'text/xml', buffer: Buffer.from(brd),
  });
  await expect(activeFolder(page)).toContainText('Rules.brd');
  const before = (await save(page)).brd;
  await command(page, 'AUTO');
  const openRules = button(page, 'Správa DRU');
  const summary = page.getByRole('region', { name: 'Pravidla desky' });
  const initial = await summary.innerText();
  await openRules.click();
  const dialog = page.getByRole('dialog', { name: 'Správa DRU' });
  await expect(dialog.getByText('Obrys desky', { exact: false })).toHaveCount(0);
  await dialog.getByRole('button', { name: /JLCPCB 2-Layer Standard/ }).click();
  await button(page, 'Zrušit').click();
  await expect(summary).toHaveText(initial, { useInnerText: true });
  await button(page, 'Jemné doroutování').click();
  await expect(button(page, 'Použít variantu (End Job)')).toBeEnabled({ timeout: 30000 });
  await page.getByRole('button', { name: /Nastavení \(AutoRouter Setup\)/ }).click();
  await openRules.click();
  const input = dialog.locator('input[type=file]');
  await input.setInputFiles({ name:'broken.dru', mimeType:'text/plain', buffer:Buffer.from('msWidth = bad') });
  await expect(dialog.getByRole('alert')).toContainText('neobsahuje platná pravidla');
  await input.setInputFiles('example data/jlcpcb-4layers.dru');
  await expect(dialog.getByText(/Načten soubor jlcpcb-4layers/)).toBeVisible();
  await dialog.getByLabel('Minimální šířka spoje v mm').fill('0.22');
  await dialog.getByLabel('Minimální mezikruží v mm').fill('0.18');
  const [file] = await Promise.all([page.waitForEvent('download'), button(page, 'Export .dru').click()]);
  const exported = await readFile(await file.path(), 'utf8');
  expect(exported).toContain('msWidth = 0.22mm');
  expect(exported).toContain('mdWirePad = 0.2mm');
  expect(exported).toContain('rlMinViaOuter = 0.18mm');
  await button(page, 'Použít pravidla v AUTO').click();
  await expect(summary).toContainText('jlcpcb-4layers');
  await expect(summary).toContainText('0.22 mm');
  await expect(page.getByRole('button', { name: /Varianty routování \(0\/0\)/ })).toBeVisible();
  await expect(page.getByText('4L', { exact:true }).first()).toBeVisible();
  await expect(button(page, 'Jemné doroutování')).toBeDisabled();
  await page.getByText('Zavřít', { exact:true }).click();
  const saved = (await save(page)).brd;
  for (const tag of ['plain', 'signals']) {
    const section = (xml: string) => xml.split('<' + tag + '>')[1].split('</' + tag + '>')[0];
    expect(section(saved)).toBe(section(before));
  }
  expect(saved).toContain('<param name="msWidth" value="0.22mm"');
  expect(saved).toContain('<param name="rlMinViaOuter" value="0.18mm"');
  await page.reload();
  await button(page, 'Rules').dblclick();
  await command(page, 'AUTO');
  await expect(summary).toContainText('jlcpcb-4layers');
  await expect(summary).toContainText('0.22 mm');
  await expect(page.getByText('4L', { exact:true }).first()).toBeVisible();
  await expect(button(page, 'Jemné doroutování')).toBeDisabled();
});
