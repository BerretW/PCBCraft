import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const mode = process.argv[2];
if (!['all', 'unit', 'integration', 'coverage'].includes(mode)) throw new Error(`Unknown test suite: ${mode}`);
const integration = new Set(['access.test.mjs', 'backend-sync.test.mjs']);
const files = readdirSync('tests').filter(name => name.endsWith('.test.mjs'))
  .filter(name => mode === 'unit' ? !integration.has(name) : mode === 'integration' ? integration.has(name) : true)
  .sort().map(name => `tests/${name}`);
if (!files.length) throw new Error(`Empty test suite: ${mode}`);
const coverage = mode === 'coverage' ? [
  '--experimental-test-coverage', '--test-coverage-include=src/**/*.ts', '--test-coverage-include=server.ts',
  '--test-coverage-lines=65', '--test-coverage-branches=65', '--test-coverage-functions=60',
] : [];
const result = spawnSync(process.execPath, ['--experimental-test-module-mocks', '--import', 'tsx', ...coverage, '--test', ...files], {
  stdio: 'inherit',
  env: { ...process.env, DOTENV_CONFIG_PATH: process.platform === 'win32' ? 'NUL' : '/dev/null' },
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
