import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { mock, test } from 'node:test';
import { MemoryPool } from './support/memory-pool.mjs';

test('first-admin setup, mandatory login and distinct view/edit links', async (t) => {
  const reservation = createServer();
  reservation.listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const port = reservation.address().port;
  await new Promise((resolve) => reservation.close(resolve));

  process.env.PORT = String(port);
  process.env.NODE_ENV = 'production';
  process.env.DOTENV_CONFIG_PATH = process.platform === 'win32' ? 'NUL' : '/dev/null';
  for (const key of ['DATABASE_URL', 'DB_PASSWORD_FILE', 'APP_SESSION_SECRET_FILE']) delete process.env[key];
  process.env.DB_PASSWORD = randomBytes(32).toString('hex');
  process.env.APP_SESSION_SECRET = randomBytes(32).toString('hex');
  mock.module('pg', { namedExports: { Pool: MemoryPool } });
  const { startServer } = await import('../server.ts');
  let server = await startServer('127.0.0.1');
  if (!server.listening) await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await MemoryPool.instance.end();
    mock.restoreAll();
  });

  const base = `http://127.0.0.1:${port}`;
  const request = async (path, { method = 'GET', body, session, csrf = true, headers = {} } = {}) => {
    const response = await fetch(`${base}${path}`, {
      method,
      cache: headers['If-None-Match'] ? 'no-cache' : 'default',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        ...(session ? { Cookie: session.cookie } : {}),
        ...(session && csrf ? { 'X-CSRF-Token': session.csrfToken } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = response.status === 304 ? null : await response.json();
    return {
      status: response.status, data,
      cookie: response.headers.get('set-cookie')?.split(';')[0],
      csrfToken: data?.csrfToken,
      etag: response.headers.get('etag'),
      cacheControl: response.headers.get('cache-control'),
    };
  };
  const account = (name) => ({ email: `${name}@example.test`, displayName: name, password: 'a-long-test-password-123' });
  const install = {
    publicUrl: 'https://cad.example.test:8443', confirmOrigin: true,
    githubClientId: 'fixture-client', githubClientSecret: randomBytes(20).toString('hex'),
  };
  const project = {
    name: 'Private project', description: '', hasSchematic: false, gridUnit: 'mm',
    partCount: 0, netCount: 0, revision: 1, schematicXml: null,
    boardXml: '<eagle><drawing><board/></drawing></eagle>',
  };

  await t.test('fresh install requires setup; only one concurrent admin setup succeeds', async () => {
    assert.equal((await request('/api/auth/setup')).data.setupRequired, true);
    assert.equal((await request('/api/auth/register', { method: 'POST', body: account('too-early') })).status, 409);
    for (const invalid of [{ confirmOrigin: false }, { publicUrl: 'http://example.test' },
      { publicUrl: 'https://example.test/path' }, { githubClientId: '' }, { githubClientSecret: '' }]) {
      const bad = await request('/api/auth/setup', { method: 'POST', body: { ...account('invalid'), ...install, ...invalid } });
      assert.equal(bad.status, 422);
    }
    assert.equal((await request('/api/auth/setup', { method: 'POST', headers: { Origin: base },
      body: { ...account('mismatch'), ...install } })).status, 422);
    const attempts = await Promise.all(['admin-one', 'admin-two'].map((name) =>
      request('/api/auth/setup', { method: 'POST', body: { ...account(name), ...install } })));
    assert.deepEqual(attempts.map((result) => result.status).sort(), [201, 409]);
    assert.equal(attempts.find((result) => result.status === 201).data.user.isAdmin, true);
    assert.equal((await request('/api/auth/setup')).data.setupRequired, false);
    assert.equal((await request('/api/auth/setup', { method: 'POST', body: account('later') })).status, 409);
    const count = await MemoryPool.instance.query('SELECT count(*)::int AS n FROM users WHERE is_admin');
    assert.equal(count.rows[0].n, 1);
  });

  const owner = await request('/api/auth/register', { method: 'POST', body: { ...account('owner'), isAdmin: true } });
  const other = await request('/api/auth/register', { method: 'POST', body: account('other') });
  assert.equal(owner.status, 201);
  assert.equal(owner.data.user.isAdmin, false);

  await t.test('private APIs require login and writes require CSRF', async () => {
    for (const path of ['/api/projects', '/api/libraries', '/api/git/status', '/api/auth/github/url']) {
      assert.equal((await request(path)).status, 401, path);
    }
    assert.equal((await request('/api/projects/p1', { method: 'PUT', body: project, session: owner, csrf: false })).status, 403);
    assert.equal((await request('/api/projects/p1', { method: 'PUT', body: project, session: owner })).status, 200);
    assert.equal((await request('/api/projects/p1', { session: other })).status, 404);
  });

  await t.test('the library index includes 212 entries without XML and revalidates private content', async () => {
    await MemoryPool.instance.query(
      `INSERT INTO libraries(id, owner_id, name, description, enabled, lbr_xml)
       SELECT 'perf-' || n, $1, 'Library ' || n, '', true, repeat('x', 2048) FROM generate_series(0, 211) AS n`,
      [owner.data.user.uid]);
    const index = await request('/api/libraries?metadata=1', { session: owner });
    assert.equal(index.data.libraries.length, 212);
    assert.ok(index.data.libraries.every(library => !('lbrXml' in library) && library.version));
    assert.ok(JSON.stringify(index.data).length < 100000);
    const unchanged = await request('/api/libraries?metadata=1', {
      session: owner, headers: { 'If-None-Match': index.etag },
    });
    assert.equal(unchanged.status, 304);
    assert.equal(unchanged.cacheControl, 'no-store');
    const detail = await request('/api/libraries/perf-0', { session: owner });
    assert.equal(detail.data.library.lbrXml.length, 2048);
    assert.equal((await request('/api/libraries/perf-0', {
      session: other, headers: { 'If-None-Match': detail.etag },
    })).status, 404);
    assert.equal((await request('/api/libraries/perf-0', { headers: { 'If-None-Match': detail.etag } })).status, 401);
    assert.equal((await request('/api/libraries?metadata=1', { session: other })).data.libraries.length, 0);
    await request('/api/libraries/perf-0', { method: 'PATCH', session: owner, body: { enabled: false } });
    const changed = await request('/api/libraries?metadata=1', { session: owner, headers: { 'If-None-Match': index.etag } });
    assert.equal(changed.status, 200);
    assert.notEqual(changed.etag, index.etag);
    assert.notEqual(changed.data.libraries.find(library => library.id === 'perf-0').version,
      index.data.libraries.find(library => library.id === 'perf-0').version);
  });

  await t.test('project revalidation detects same-revision edits and rechecks access before HTTP 304', async () => {
    await request('/api/projects/cached', { method: 'PUT', session: owner, body: project });
    const first = await request('/api/projects/cached', { session: owner });
    assert.ok(first.etag);
    assert.equal((await request('/api/projects/cached', {
      session: owner, headers: { 'If-None-Match': first.etag },
    })).status, 304);
    assert.equal((await request('/api/projects/cached', { headers: { 'If-None-Match': first.etag } })).status, 401);
    await request('/api/projects/cached', {
      method: 'PUT', session: owner, body: { ...project, boardXml: '<eagle><drawing><board modified="yes"/></drawing></eagle>' },
    });
    const changed = await request('/api/projects/cached', { session: owner, headers: { 'If-None-Match': first.etag } });
    assert.equal(changed.status, 200);
    assert.notEqual(changed.etag, first.etag);
    await MemoryPool.instance.query('INSERT INTO project_shares(project_id,email,can_edit) VALUES($1,$2,true)', ['cached', other.data.user.email]);
    const shared = await request('/api/projects/cached', { session: other, headers: { 'If-None-Match': changed.etag } });
    assert.equal(shared.status, 200);
    assert.equal(shared.data.project.isOwner, false);
    await MemoryPool.instance.query('UPDATE project_shares SET can_edit=false WHERE project_id=$1', ['cached']);
    const readOnly = await request('/api/projects/cached', { session: other, headers: { 'If-None-Match': shared.etag } });
    assert.equal(readOnly.status, 200);
    assert.equal(readOnly.data.project.canEdit, false);
    await MemoryPool.instance.query('DELETE FROM project_shares WHERE project_id=$1', ['cached']);
    assert.equal((await request('/api/projects/cached', { session: other, headers: { 'If-None-Match': readOnly.etag } })).status, 404);
    await request('/api/projects/cached', { method: 'DELETE', session: owner });
  });

  let viewToken;
  let editToken;
  await t.test('concurrent writes never mix a board from one revision with another schematic', async () => {
    const url = '/api/projects/parallel';
    const bodies = ['left', 'right'].map(label => ({
      ...project, name: label, hasSchematic: true, schematicXml: `<schematic name="${label}"/>`, boardXml: `<board name="${label}"/>`,
    }));
    const writes = await Promise.all(bodies.map(body => request(url, { method: 'PUT', session: owner, body })));
    assert.ok(writes.some(result => result.status === 200));
    assert.ok(writes.every(result => [200, 409, 412].includes(result.status)));
    const saved = (await request(url, { session: owner })).data;
    const expected = bodies.find(body => body.name === saved.project.name);
    assert.equal(saved.schematicXml, expected.schematicXml);
    assert.equal(saved.boardXml, expected.boardXml);
    await request(url, { method: 'DELETE', session: owner });
  });
  await t.test('an incomplete save leaves the last complete project readable and deletable', async () => {
    const url = '/api/projects/save-check';
    assert.equal((await request(url, { method: 'PUT', session: owner, body: project })).status, 200);
    assert.equal((await request(url, { method: 'PUT', session: owner, body: { ...project, revision: 2, boardXml: null } })).status, 422);
    const restored = await request(url, { session: owner });
    assert.equal(restored.data.project.revision, 1);
    assert.equal(restored.data.boardXml, project.boardXml);
    assert.equal((await request(url, { method: 'DELETE', session: owner })).status, 200);
    assert.equal((await request(url, { session: owner })).status, 404);
  });

  await t.test('Git pull imports only the selected CAD directory; provider downtime is not an empty success', async (gitTest) => {
    const localFetch = globalThis.fetch;
    let offline = false;
    gitTest.mock.method(globalThis, 'fetch', (url, options) => {
      if (url.startsWith(`${base}/`)) return localFetch(url, options);
      const api = 'https://api.github.com/repos/test/design/';
      if (url === `${api}git/trees/main?recursive=1`) return offline ? new Response(null, { status: 503 }) :
        Response.json({ sha: 'tree', tree: ['pcb/main.brd', 'other/test.sch', 'pcb/info.txt'].map(path => ({ path, sha: path, type: 'blob' })) });
      if (url === `${api}git/blobs/pcb/main.brd`) return Response.json({ content: Buffer.from(project.boardXml).toString('base64'), encoding: 'base64' });
      if (url === `${api}commits/main`) return Response.json({ sha: 'commit' });
      throw new Error('Unexpected provider request');
    });
    const options = { method: 'POST', session: owner, body: { owner: 'test', repo: 'design', branch: 'main', basePath: 'pcb' } };
    const pulled = await request('/api/git/pull', options);
    assert.equal(pulled.status, 200);
    assert.deepEqual(pulled.data, { headSha: 'commit', files: [{ name: 'main.brd', path: 'pcb/main.brd', ext: 'brd', content: project.boardXml }] });
    offline = true;
    assert.equal((await request('/api/git/pull', options)).status, 503);
  });
  await t.test('only the owner can issue links; a view link exposes only its project', async () => {
    assert.equal((await request('/api/projects/p1/share-links', { method: 'POST', body: { mode: 'view' }, session: other })).status, 404);
    const view = await request('/api/projects/p1/share-links', { method: 'POST', body: { mode: 'view' }, session: owner });
    const edit = await request('/api/projects/p1/share-links', { method: 'POST', body: { mode: 'edit' }, session: owner });
    assert.equal(view.status, 200);
    viewToken = view.data.path.split('/').at(-1);
    editToken = edit.data.path.split('/').at(-1);
    const publicProject = await request(`/api/share/${viewToken}`);
    assert.equal(publicProject.status, 200);
    assert.equal(publicProject.data.project.id, 'p1');
    assert.equal(publicProject.data.project.ownerId, undefined);
    assert.equal((await request(`/api/share/${editToken}`)).status, 404);
    assert.equal((await request('/api/projects/p1', { method: 'PUT', body: project })).status, 401);
    assert.equal((await request('/api/projects/p1', { method: 'PUT', body: project, session: other })).status, 403);
    assert.equal((await request(`/api/share/${viewToken}/accept`, { method: 'POST', body: {}, session: other })).status, 404);
  });

  await t.test('edit link requires login and grants editing but never ownership', async () => {
    assert.equal((await request(`/api/share/${editToken}/accept`, { method: 'POST', body: {} })).status, 401);
    assert.equal((await request(`/api/share/${editToken}/accept`, { method: 'POST', body: {}, session: other, csrf: false })).status, 403);
    assert.equal((await request(`/api/share/${editToken}/accept`, { method: 'POST', body: {}, session: other })).status, 200);
    assert.equal((await request('/api/projects/p1', { method: 'PUT', body: { ...project, revision: 2 }, session: other })).status, 200);
    assert.equal((await request('/api/projects/p1', { method: 'DELETE', session: other })).status, 404);
    assert.equal((await request('/api/projects/p1/share-links', { method: 'POST', body: { mode: 'edit' }, session: other })).status, 404);
    const list = await request('/api/projects', { session: other });
    assert.equal(list.data.projects[0].canEdit, true);
    assert.equal(list.data.projects[0].isOwner, false);
  });

  await t.test('replacing a view link invalidates it and logout invalidates sessions', async () => {
    await request('/api/projects/p1/share-links', { method: 'POST', body: { mode: 'view' }, session: owner });
    assert.equal((await request(`/api/share/${viewToken}`)).status, 404);
    assert.equal((await request('/api/auth/logout', { method: 'POST', body: {}, session: other })).status, 200);
    assert.equal((await request('/api/projects', { session: other })).status, 401);
  });

  await t.test('upgrade setup promotes an existing account only with its current password', async () => {
    await MemoryPool.instance.query('UPDATE users SET is_admin = false');
    assert.equal((await request('/api/auth/setup')).data.setupRequired, true);
    const wrongPassword = await request('/api/auth/setup', {
      method: 'POST', body: { ...account('owner'), ...install, password: 'a-different-password-456' },
    });
    assert.equal(wrongPassword.status, 401);
    assert.equal((await request('/api/auth/setup')).data.setupRequired, true);
    const promoted = await request('/api/auth/setup', { method: 'POST', body: { ...account('owner'), ...install } });
    assert.equal(promoted.status, 201);
    assert.equal(promoted.data.user.uid, owner.data.user.uid);
    assert.equal(promoted.data.user.isAdmin, true);
    assert.equal((await request('/api/projects/p1', { session: promoted })).status, 200);
  });

  await t.test('restarting preserves setup completion and does not reapply migrations', async () => {
    await new Promise((resolve) => server.close(resolve));
    server = await startServer('127.0.0.1');
    if (!server.listening) await once(server, 'listening');
    assert.equal((await request('/api/auth/setup')).data.setupRequired, false);
    const versions = await MemoryPool.instance.query('SELECT count(*)::int AS n FROM schema_migrations');
    assert.equal(versions.rows[0].n, 3);
    const loggedIn = await request('/api/auth/login', { method: 'POST', body: account('owner') });
    assert.equal(loggedIn.status, 200);
    assert.equal(loggedIn.data.user.isAdmin, true);
    const github = await request('/api/auth/github/url', { session: loggedIn });
    assert.equal(github.data.callbackUrl, install.publicUrl + '/auth/github/callback');
    const auth = new URL(github.data.url);
    assert.equal(auth.searchParams.get('client_id'), install.githubClientId);
    assert.equal(auth.searchParams.get('redirect_uri'), github.data.callbackUrl);
    const config = await MemoryPool.instance.query('SELECT * FROM instance_settings');
    assert.equal(config.rows.length, 1);
    assert.ok(config.rows[0].github_secret_encrypted);
    assert.ok(!JSON.stringify([github.data, config.rows, (await request('/api/auth/setup')).data]).includes(install.githubClientSecret));
    assert.equal((await request('/api/projects/p1', { session: loggedIn })).data.boardXml, project.boardXml);
  });
});
