import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeBoardInWorker } from '../src/engine/boardAnalysis.ts';
import { createSampleProject } from '../src/data/sampleProject.ts';

class FakeWorker {
  static instances = [];
  static cloneError = false;
  constructor() { FakeWorker.instances.push(this); }
  postMessage(request) {
    if (FakeWorker.cloneError) throw new DOMException('Cannot clone', 'DataCloneError');
    this.request = request;
  }
  terminate() { this.terminated = true; }
}

function installWorker(t) {
  const previous = globalThis.Worker;
  globalThis.Worker = FakeWorker;
  FakeWorker.instances = [];
  FakeWorker.cloneError = false;
  t.after(() => {
    if (previous === undefined) delete globalThis.Worker;
    else globalThis.Worker = previous;
  });
}

test('board analysis sends only resolved footprints, not the entire 212-library catalog', async t => {
  installWorker(t);
  const project = createSampleProject();
  project.board.elements = [{ name: 'FRAME1', library: 'frame.lbr', packageName: 'EDGE' }];
  const pkg = { name: 'EDGE', wires: [], pads: [], smds: [], holes: [], rects: [], circles: [], texts: [] };
  const libraries = Array.from({ length: 212 }, (_, i) => ({
    id: String(i), name: `library${i}`, enabled: true, description: '',
    packages: {}, symbols: { UNUSED: {} }, devicesets: { UNUSED: {} },
  }));
  libraries[200] = { ...libraries[200], name: 'FRAME', packages: { EDGE: pkg, UNUSED: { name: 'UNUSED' } } };
  const promise = analyzeBoardInWorker(project, libraries, new AbortController().signal);
  const worker = FakeWorker.instances[0];
  assert.equal(worker.request.libraries.length, 1);
  assert.deepEqual(worker.request.libraries[0].packages, { EDGE: pkg });
  assert.deepEqual(worker.request.libraries[0].symbols, {});
  assert.deepEqual(worker.request.libraries[0].devicesets, {});
  const result = { copper: { pours: [], errors: [], warnings: [] }, airwires: [] };
  worker.onmessage({ data: { type: 'done', result } });
  assert.equal(await promise, result);
  assert.equal(worker.terminated, true);
});

test('canceling board analysis terminates its worker and ignores late results', async t => {
  installWorker(t);
  const controller = new AbortController();
  const promise = analyzeBoardInWorker(createSampleProject(), [], controller.signal);
  const worker = FakeWorker.instances[0];
  controller.abort();
  worker.onmessage({ data: { type: 'done', result: { airwires: ['stale'] } } });
  await assert.rejects(promise, { name: 'AbortError' });
  assert.equal(worker.terminated, true);
  await assert.rejects(analyzeBoardInWorker(createSampleProject(), [], controller.signal), { name: 'AbortError' });
  assert.equal(FakeWorker.instances.length, 1);
});

test('worker calculation, startup, deserialization and cloning failures are reported and cleaned up', async t => {
  installWorker(t);
  for (const fail of [
    worker => worker.onmessage({ data: { type: 'error', error: 'geometry failure' } }),
    worker => worker.onerror({ message: 'worker startup failed', preventDefault() {} }),
    worker => worker.onmessageerror(),
  ]) {
    const promise = analyzeBoardInWorker(createSampleProject(), [], new AbortController().signal);
    const worker = FakeWorker.instances.at(-1);
    fail(worker);
    await assert.rejects(promise);
    assert.equal(worker.terminated, true);
  }
  FakeWorker.cloneError = true;
  await assert.rejects(analyzeBoardInWorker(createSampleProject(), [], new AbortController().signal), { name: 'DataCloneError' });
  assert.equal(FakeWorker.instances.at(-1).terminated, true);
});
