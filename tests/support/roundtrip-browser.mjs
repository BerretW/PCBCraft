import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from '@playwright/test';

export const fixtureNames = ['PICO_VGA', 'SBC_65C02_IRQ_BigBoard_v11-2-2'];
export const fixture = name => readFile(new URL(`../../example data/${name}`, import.meta.url), 'utf8');
export async function readPair(name) {
  const [sch, brd] = await Promise.all(['sch', 'brd'].map(ext => fixture(`${name}.${ext}`)));
  return { name, sch, brd };
}

// Bundle the production TS into an isolated Chromium page, without starting the app,
// reading .env, or contacting any server (including for the external eagle.dtd).
export async function openHarness(entry) {
  const bundle = await build({
    entryPoints: [fileURLToPath(entry)], bundle: true, write: false, platform: 'browser',
    format: 'iife', globalName: 'cad', jsx: 'automatic', logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {});
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.route('**/*', route => route.request().url() === 'http://localhost/'
      ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="root"></div>' })
      : route.abort());
    await page.goto('http://localhost/');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    return { page, browser };
  } catch (error) {
    await browser.close();
    throw error;
  }
}
