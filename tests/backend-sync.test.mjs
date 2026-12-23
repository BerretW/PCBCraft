import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { setImmediate } from 'node:timers/promises';

test('large catalogs and projects synchronize incrementally without parsing unchanged XML', async (t) => {
  const timers = new Set();
  const previousWindow = globalThis.window;
  let sessionEndedEvents = 0;
  globalThis.window = {
    setInterval(callback) { timers.add(callback); return callback; },
    clearInterval(callback) { timers.delete(callback); },
    dispatchEvent(event) { if (event.type === 'pcbcraft-session-ended') sessionEndedEvents++; },
  };
  let libraryParses = 0, boardParses = 0;
  mock.module('../src/engine/eagleXml.ts', { namedExports: {
    parseLibraryXml: (_xml, name) => ({
      id: `parsed-${++libraryParses}`, name, description: '', packages: {}, symbols: {}, devicesets: {},
    }),
    parseBoardXml: xml => ({ board: { source: xml }, embeddedLibraries: [{ id: `embedded-${++boardParses}` }] }),
    parseSchematicXml: () => { throw new Error('Unexpected schematic parsing'); },
    serializeLibraryToXml: () => '', serializeSchematicToXml: () => '', serializeBoardToXml: () => '',
  } });
  const { subscribeUserLibraries, subscribeProjectFiles, subscribeUserGitConfig, subscribeUserProjects } = await import('../src/services/backend.ts');
  let libraries = Array.from({ length: 212 }, (_, i) => ({
    id: `lib-${i}`, name: `Library ${i}`, description: '', enabled: true,
    updatedAt: '2026-12-13T20:00:00.000Z', version: '1', lbrXml: `<library index="${i}"/>`,
  }));
  const project = { project: { id: 'board', revision: 1, lastEditedByDevice: 'peer' }, boardXml: '<board/>' };
  let catalogVersion = 1, projectVersion = 1, detailRequests = 0, metadataRequests = 0, aborted = 0, holdDetails = false;
  let projectOffline = false;
  const canceledPolls = [];
  let pendingBodyRead = false;
  const failures = [], updates = [], projectUpdates = [], stops = [];
  t.after(() => {
    stops.forEach(stop => stop());
    mock.restoreAll();
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  });
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    let data, etag;
    if (url === '/api/libraries?metadata=1') {
      metadataRequests++;
      data = { libraries: libraries.map(({ lbrXml, ...metadata }) => metadata) };
      etag = `"catalog-${catalogVersion}"`;
    } else if (url.startsWith('/api/libraries/')) {
      detailRequests++;
      if (holdDetails) return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => { aborted++; reject(init.signal.reason); }, { once: true });
      });
      data = { library: libraries.find(library => url.endsWith(`/${library.id}`)) };
    } else if (url === '/api/projects') {
      return new Promise(resolve => {
        init.signal?.addEventListener('abort', () => {
          canceledPolls.push(url);
          // Cancel before the headers arrive.
          resolve(new Response(JSON.stringify({ error: 'Old session' }), { status: 401 }));
        }, { once: true });
      });
    } else if (url === '/api/me/git') {
      // Headers arrive first, then cancellation occurs while the error body is being read.
      const response = new Response(null, { status: 401 });
      response.json = () => {
        pendingBodyRead = true;
        return new Promise(resolve => {
          init.signal?.addEventListener('abort', () => {
            canceledPolls.push(url);
            resolve({ error: 'Old session' });
          }, { once: true });
        });
      };
      return response;
    } else if (url === '/api/projects/board') {
      if (projectOffline) throw new TypeError('Test connection interrupted');
      data = project;
      etag = `"project-${projectVersion}"`;
    } else {
      throw new Error(`Unexpected request: ${url}`);
    }
    if (etag && new Headers(init.headers).get('If-None-Match') === etag) {
      assert.equal(init.cache, 'no-cache');
      return new Response(null, { status: 304, headers: { ETag: etag } });
    }
    return new Response(JSON.stringify(data), { headers: etag ? { ETag: etag } : {} });
  });
  const drain = async () => { await setImmediate(); await setImmediate(); };
  const poll = async () => { for (const callback of timers) callback(); await drain(); };
  const stopLibraries = subscribeUserLibraries('owner', data => updates.push(data), error => failures.push(error));
  stops.push(stopLibraries);
  await drain();
  assert.equal(updates.length, 1);
  assert.equal(updates[0].length, 212);
  assert.equal(libraryParses, 212);
  assert.equal(detailRequests, 212);

  await poll();
  assert.equal(metadataRequests, 2);
  assert.equal(detailRequests, 212, 'unchanged catalog must not download library XML');
  assert.equal(libraryParses, 212, 'unchanged catalog must not parse library XML');
  assert.equal(updates.length, 1, 'unchanged catalog must not invalidate React state');

  libraries[112] = { ...libraries[112], enabled: false, version: '2', lbrXml: '<changed/>' };
  catalogVersion++;
  await poll();
  assert.equal(detailRequests, 213);
  assert.equal(libraryParses, 213);
  assert.equal(updates[1][112].enabled, false);
  assert.equal(updates[1][0], updates[0][0], 'unchanged library objects retain their identity');

  libraries = libraries.filter(library => library.id !== 'lib-55');
  libraries.push({ ...libraries[0], id: 'lib-new', name: 'New library', version: '3' });
  catalogVersion++;
  await poll();
  assert.equal(detailRequests, 214);
  assert.equal(updates[2].length, 212);
  assert.equal(updates[2].some(library => library.id === 'lib-55'), false);
  assert.equal(updates[2].at(-1).id, 'lib-new');

  const stopProject = subscribeProjectFiles('owner', 'board', data => projectUpdates.push(data), error => failures.push(error));
  stops.push(stopProject);
  await drain();
  await poll();
  assert.equal(boardParses, 1);
  assert.equal(projectUpdates.length, 1);
  projectOffline = true;
  await poll();
  assert.equal(projectUpdates.length, 1, 'failed poll must not replace the last good snapshot');
  assert.equal(failures.shift()?.message, 'Test connection interrupted');
  projectOffline = false;
  project.boardXml = '<board edited="yes"/>';
  project.project.lastEditedByDevice = 'another-peer';
  projectVersion++;
  await poll();
  assert.equal(boardParses, 2, 'edits with the same revision number must still be detected');
  assert.equal(projectUpdates.length, 2);
  projectVersion++;
  await poll();
  assert.equal(boardParses, 2, 'unchanged XML must not be reparsed even after an HTTP 200 response');
  assert.equal(projectUpdates.length, 2);

  stopLibraries();
  stopProject();
  holdDetails = true;
  let canceledUpdates = 0;
  const stopCanceled = subscribeUserLibraries('another-account', () => canceledUpdates++, error => failures.push(error));
  stops.push(stopCanceled);
  await drain();
  stopCanceled();
  await drain();
  assert.equal(aborted, 4, 'unsubscribe aborts all bounded in-flight downloads');
  assert.equal(canceledUpdates, 0);
  const stopGitConfig = subscribeUserGitConfig('old-account', () => canceledUpdates++, error => failures.push(error));
  const stopProjects = subscribeUserProjects('old-account', () => canceledUpdates++, error => failures.push(error));
  stops.push(stopGitConfig, stopProjects);
  await drain();
  assert.equal(pendingBodyRead, true, '401 body must be pending before unsubscribe');
  stopGitConfig();
  stopProjects();
  await drain();
  assert.deepEqual(canceledPolls.sort(), ['/api/me/git', '/api/projects']);
  assert.equal(sessionEndedEvents, 0, 'canceled requests cannot end a newer session');
  assert.equal(canceledUpdates, 0);
  assert.deepEqual(failures, []);
});
