// Piped to Node inside the app container on a fresh GitHub-hosted runner.
import assert from 'node:assert/strict';

const [phase] = process.argv.slice(2);
assert.ok(['setup', 'recover'].includes(phase));
assert.equal(process.env.APP_DOMAIN, 'pcbcraft-ci.invalid');
assert.equal(process.env.DB_HOST, 'db');
assert.equal(process.env.DB_NAME, 'pcbcraft_ci');
assert.equal(process.env.DATABASE_URL, undefined);
const base = 'http://127.0.0.1:3004';
const account = { displayName: 'CI', email: 'ci@example.invalid', password: 'throwaway-smoke-password' };
let session = {};
async function request(path, method = 'GET', body) {
  const res = await fetch(base + path, {
    method, redirect: 'error', headers: { 'content-type': 'application/json', 'x-requested-with': 'XMLHttpRequest', ...session },
    body: body && JSON.stringify(body),
  });
  assert.ok(res.ok, `${method} ${path}: HTTP ${res.status}`);
  return { data: await res.json(), cookie: res.headers.get('set-cookie')?.split(';')[0] };
}
const project = {
  name: 'DB recovery', description: '', hasSchematic: false, gridUnit: 'mm', partCount: 0, netCount: 0,
  revision: 1, schematicXml: null, boardXml: '<eagle><drawing><board/></drawing></eagle>',
};
assert.equal((await request('/api/auth/setup')).data.setupRequired, phase === 'setup');
const auth = await request(`/api/auth/${phase === 'setup' ? 'setup' : 'login'}`, 'POST', account);
assert.ok(auth.cookie && auth.data.csrfToken);
session = { cookie: auth.cookie, 'x-csrf-token': auth.data.csrfToken };
if (phase === 'setup') await request('/api/projects/smoke', 'PUT', project);
const saved = (await request('/api/projects/smoke')).data;
assert.equal(saved.boardXml, project.boardXml);
assert.equal(saved.project.name, project.name);
assert.equal(saved.project.revision, project.revision);
