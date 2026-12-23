import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test as base } from '@playwright/test';

export const test = base.extend({
  baseURL: async ({}, use) => {
    // The server must never inherit DATABASE_URL, *_FILE secrets, Git tokens or NODE_OPTIONS.
    const env: NodeJS.ProcessEnv = { NODE_ENV: 'test' };
    for (const key of ['PATH', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR']) {
      if (process.env[key]) env[key] = process.env[key];
    }
    const child = fork(fileURLToPath(new URL('./server.mjs', import.meta.url)), {
      env, execArgv: ['--experimental-test-module-mocks', '--import', 'tsx'],
    });
    try {
      const port = await new Promise<number>((resolve, reject) => {
        child.once('error', reject);
        child.once('exit', code => reject(new Error(`Isolated server stopped: ${code}`)));
        child.once('message', (msg: { port: number }) => resolve(msg.port));
      });
      await use(`http://127.0.0.1:${port}`);
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        const closed = new Promise(resolve => child.once('exit', resolve));
        child.kill('SIGKILL');
        await closed;
      }
    }
  },
});

export { expect } from '@playwright/test';
