import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { mock, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

// Use PostgreSQL's actual SQL engine without requiring a local database service.
class MemoryPool {
  static instance;
  database = new PGlite();
  queue = Promise.resolve();

  constructor() {
    MemoryPool.instance = this;
  }

  async connect() {
    const previous = this.queue;
    let unlock;
    this.queue = new Promise((resolve) => { unlock = resolve; });
    await previous;
    return { query: this.execute.bind(this), release: unlock };
  }

  async execute(sql, params) {
    // PGlite has one connection; the queue above models the pool's exclusive transactions.
    if (/^SELECT pg_advisory_(?:xact_)?(?:un)?lock/.test(sql)) return { rows: [], rowCount: 1 };
    const result = params?.length
      ? await this.database.query(sql, params)
      : (await this.database.exec(sql)).at(-1);
    return { rows: result.rows, rowCount: result.rows.length || result.affectedRows || 0 };
  }

  async query(sql, params) {
    const client = await this.connect();
    try { return await client.query(sql, params); }
    finally { client.release(); }
  }

  async end() { await this.database.close(); }
}

test('first-admin setup, mandatory login and distinct view/edit links', async (t) => {
  const reservation = createServer();
  reservation.listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const port = reservation.address().port;
  await new Promise((resolve) => reservation.close(resolve));

  process.env.PORT = String(port);
  process.env.NODE_ENV = 'production';
  process.env.DB_PASSWORD = randomBytes(32).toString('hex');
  process.env.APP_SESSION_SECRET = randomBytes(32).toString('hex');
  mock.module('pg', { namedExports: { Pool: MemoryPool } });
  const { startServer } = await import('../server.ts');
  let server = await startServer();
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
  const project = {
    name: 'Private project', description: '', hasSchematic: false, gridUnit: 'mm',
    partCount: 0, netCount: 0, revision: 1, schematicXml: null,
    boardXml: '<eagle><drawing><board/></drawing></eagle>',
  };

  await t.test('fresh install requires setup; only one concurrent admin setup succeeds', async () => {
    assert.equal((await request('/api/auth/setup')).data.setupRequired, true);
    assert.equal((await request('/api/auth/register', { method: 'POST', body: account('too-early') })).status, 409);
    const attempts = await Promise.all(['admin-one', 'admin-two'].map((name) =>
      request('/api/auth/setup', { method: 'POST', body: account(name) })));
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
      method: 'POST', body: { ...account('owner'), password: 'a-different-password-456' },
    });
    assert.equal(wrongPassword.status, 401);
    assert.equal((await request('/api/auth/setup')).data.setupRequired, true);
    const promoted = await request('/api/auth/setup', { method: 'POST', body: account('owner') });
    assert.equal(promoted.status, 201);
    assert.equal(promoted.data.user.uid, owner.data.user.uid);
    assert.equal(promoted.data.user.isAdmin, true);
    assert.equal((await request('/api/projects/p1', { session: promoted })).status, 200);
  });

  await t.test('restarting preserves setup completion and does not reapply migrations', async () => {
    await new Promise((resolve) => server.close(resolve));
    server = await startServer();
    if (!server.listening) await once(server, 'listening');
    assert.equal((await request('/api/auth/setup')).data.setupRequired, false);
    const versions = await MemoryPool.instance.query('SELECT count(*)::int AS n FROM schema_migrations');
    assert.equal(versions.rows[0].n, 2);
    const loggedIn = await request('/api/auth/login', { method: 'POST', body: account('owner') });
    assert.equal(loggedIn.status, 200);
    assert.equal(loggedIn.data.user.isAdmin, true);
  });
});
