import assert from 'node:assert/strict';
import test from 'node:test';
import { createSampleProject } from '../src/data/sampleProject.ts';
import { parseEagleDruFile, serializeEagleDruFile } from '../src/engine/eagleDru.ts';
import { serializeBoardToXml } from '../src/engine/eagleXml.ts';
import { runSmartAutorouterSync } from '../src/engine/smartAutorouter.ts';

const source = [
  'description[en] = <b>Four layers</b>\\n<p>Example &amp; test</p>',
  'layerSetup = (1+2*15+16)',
  'mtCopper = 0.035mm 0.0175mm 0.035mm',
  'mtIsolate = 0.2mm 1.065mm 0.2mm',
  'mdWireWire = 5mil',
  'mdWirePad = 0.2mm',
  'mdWireVia = 10mil',
  'msWidth = 3.5mil',
  'msDrill = 0.2mm',
  'rlMinPadTop = 10mil',
  'rlMinViaOuter = 0.13mm',
  'rlMinMicroViaOuter = 3mil',
  'futureParameter = retained',
].join('\n');

test('DRU retains all imported parameters and updates only edited represented rules', () => {
  const parsed = parseEagleDruFile(source, 'test.dru');
  const roundTrip = parseEagleDruFile(serializeEagleDruFile(parsed.drc));
  for (const [name, value] of Object.entries(parsed.rawParams)) {
    assert.equal(roundTrip.rawParams[name], value, name);
  }
  const edited = {
    ...parsed.drc,
    minDrillMm: 0.3,
    clearanceMatrix: { ...parsed.drc.clearanceMatrix, wirePadMm: 0.25 },
  };
  const updated = parseEagleDruFile(serializeEagleDruFile(edited)).rawParams;
  assert.equal(updated.msDrill, '0.3mm');
  assert.equal(updated.mdWirePad, '0.25mm');
  assert.equal(updated.rlMinPadTop, '10mil');
  assert.equal(updated.rlMinMicroViaOuter, '3mil');
  assert.equal(updated.futureParameter, 'retained');
});

test('board XML contains imported stackup, descriptions, and original rule values', () => {
  const project = createSampleProject();
  project.board.drc = parseEagleDruFile(source, 'test.dru').drc;
  const xml = serializeBoardToXml(project, []);
  assert.match(xml, /<description language="en">&lt;b&gt;Four layers&lt;\/b&gt;/);
  assert.match(xml, /<param name="mtCopper" value="0\.035mm 0\.0175mm 0\.035mm"\/>/);
  assert.match(xml, /<param name="rlMinMicroViaOuter" value="3mil"\/>/);
  assert.match(xml, /<param name="futureParameter" value="retained"\/>/);
});

test('autorouter does not relax board rules or net class clearances', () => {
  const project = createSampleProject();
  project.board.drc = parseEagleDruFile(source, 'test.dru').drc;
  project.board.drc.minClearanceMm = 0.3;
  project.board.drc.minTraceWidthMm = 0.4;
  project.board.drc.minDrillMm = 0.5;
  project.board.drc.annularRingMm = 0.25;
  project.board.signals = [];
  project.board.elements = [];
  const expectedDrc = structuredClone(project.board.drc);
  const result = runSmartAutorouterSync(project, [], {
    clearanceMm: 0.1, traceWidthMm: 0.1, viaDrillMm: 0.2, viaDiameterMm: 0.4,
    effort: 'low',
  });
  assert.deepEqual(result.project.board.drc, expectedDrc);
  assert.deepEqual(result.project.netClasses, project.netClasses);
  assert.deepEqual(result.project.classClearanceMatrix, project.classClearanceMatrix);
});
