import assert from 'node:assert/strict';
import test from 'node:test';
import { createSampleProject } from '../src/data/sampleProject.ts';
import { EAGLE_DRU_PRESETS, parseEagleDruFile, resolveEagleDruConstraints, serializeEagleDruFile } from '../src/engine/eagleDru.ts';
import { serializeBoardToXml } from '../src/engine/eagleXml.ts';
import { runSmartAutorouterSync } from '../src/engine/smartAutorouter.ts';
import { resolveLegalAutorouterConfig, resolveSignalRules } from '../src/engine/netRules.ts';
import { buildAdaptiveRoutingPlan, buildSteinerIslands, routingGridBudgetFloor, obstaclePointDistance, obstacleSegmentDistance, compareBusSignalNames, getRoutingBusKey, pointToPadShapeDistance, resolvePadGeometry, resolveSmdGeometry, resolveViaGeometry, segmentToPadShapeDistance, selectAdaptiveRoutingStep } from '../src/engine/routingGeometry.ts';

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

test('legal autorouter config enforces DRU floors and physical stackup', () => {
  const project = createSampleProject();
  project.board.drc = parseEagleDruFile(source, 'test.dru').drc;
  const cfg = resolveLegalAutorouterConfig(project, {
    traceWidthMm: 0.05,
    clearanceMm: 0.05,
    viaDrillMm: 0.05,
    viaDiameterMm: 0.2,
    viaShape: 'round',
    routingGridMm: 0.35,
    topDirection: '-',
    bottomDirection: '|',
    viaCost: 14,
    activeCopperLayers: [1, 3, 16],
  });
  assert.equal(cfg.traceWidthMm, project.board.drc.minTraceWidthMm);
  assert.equal(cfg.viaDrillMm, project.board.drc.minDrillMm);
  assert.ok(cfg.viaDiameterMm >= cfg.viaDrillMm + 2 * project.board.drc.annularRingMm);
  assert.ok(cfg.clearanceMm >= project.board.drc.minClearanceMm);
  assert.deepEqual(cfg.activeCopperLayers, [1, 16]);
});

test('resolved DRU constraints expose Restring and 4-layer stackup limits', () => {
  const parsed = parseEagleDruFile([
    'layerSetup = (1*2+15*16)',
    'msWidth = 0.09mm',
    'msDrill = 0.2mm',
    'rvPadTop = 0.25',
    'rvPadInner = 0.20',
    'rvPadBottom = 0.25',
    'rvViaOuter = 0.25',
    'rvViaInner = 0.20',
    'rlMinPadTop = 0.125mm',
    'rlMaxPadTop = 0.50mm',
    'rlMinViaOuter = 0.125mm',
    'rlMaxViaOuter = 0.45mm',
    'mnLayersViaInSmd = 2',
    'msBlindViaRatio = 0.5',
  ].join('\n'), 'p0.dru');
  const constraints = resolveEagleDruConstraints(parsed.drc);
  assert.deepEqual(constraints.activeCopperLayers, [1, 2, 15, 16]);
  assert.equal(constraints.minTraceWidthMm, 0.09);
  assert.equal(constraints.minDrillMm, 0.2);
  assert.equal(constraints.rvPadInner, 0.2);
  assert.equal(constraints.rvViaInner, 0.2);
  assert.equal(constraints.rlMinViaOuterMm, 0.125);
  assert.equal(constraints.rlMaxViaOuterMm, 0.45);
  assert.equal(constraints.mnLayersViaInSmd, 2);

  const jlc = EAGLE_DRU_PRESETS.find((preset) => preset.id === 'jlcpcb-4l-3.5mil');
  assert.deepEqual(jlc?.suggestedRouteConfig.activeCopperLayers, [1, 2, 15, 16]);
});

test('routing geometry uses DRU Restring and exact rotated/mirrored footprint placement', () => {
  const drc = parseEagleDruFile(source, 'test.dru').drc;
  drc.annularRingMm = 0.15;
  drc.eagleParams = {
    ...(drc.eagleParams || {}),
    rvViaOuter: '0.25',
    rlMinViaOuter: '0.13mm',
    rlMaxViaOuter: '0.30mm',
  };
  const via = resolveViaGeometry({ drill: 0.2, diameter: 0.3 }, drc);
  assert.equal(via.minDiameterMm, 0.46);
  assert.equal(via.isLegal, false);

  const element = {
    id: 'e1', name: 'U1', library: 'test', packageName: 'PKG', value: '',
    x: 10, y: 20, rot: 90, mirrored: true,
  };
  const pad = resolvePadGeometry({
    name: '1', x: 1, y: 2, drill: 0.2, diameter: 0.36, shape: 'long', rot: 90,
  }, element, drc);
  assert.ok(Math.abs(pad.x - 8) < 0.0001);
  assert.ok(Math.abs(pad.y - 19) < 0.0001);
  assert.ok(pad.rx >= pad.ry);

  const smd = resolveSmdGeometry({
    name: 'A', x: 1, y: 2, dx: 0.6, dy: 1.2, layer: 1, roundness: 100, rot: 90,
  }, element);
  assert.equal(smd.layer, 16);
  assert.equal(smd.isRound, false);
});

test('adaptive routing grid supports fine and common pitch families', () => {
  assert.ok(selectAdaptiveRoutingStep(0.5, 0.35, 0.127, 0.1, 400) <= 0.1);
  assert.ok(selectAdaptiveRoutingStep(0.65, 0.35, 0.127, 0.1, 400) <= 0.13);
  assert.ok(selectAdaptiveRoutingStep(1.27, 0.35, 0.2, 0.15, 5000) >= 0.127);
  assert.ok(selectAdaptiveRoutingStep(2.54, 0.35, 0.25, 0.15, 20000) >= 0.127);
  const fine = buildAdaptiveRoutingPlan(0.5, 0.35, 0.127, 0.1, 400);
  assert.equal(fine.fanoutMode, 'fine-pitch');
  assert.ok(fine.fineStepMm <= 0.127);
  assert.ok(fine.localRadiusMm >= 4);
});

test('pad shape distance helpers distinguish round, square and octagon bodies', () => {
  assert.equal(pointToPadShapeDistance(0, 0, 0, 0, 1, 1, 'round'), 0);
  assert.equal(pointToPadShapeDistance(2, 0, 0, 0, 1, 1, 'square'), 1);
  assert.equal(pointToPadShapeDistance(1.1, 0, 0, 0, 1, 1, 'octagon') > 0, true);
  assert.equal(segmentToPadShapeDistance(-2, 0, 2, 0, 0, 0, 1, 1, 'square'), 0);
});

test('bus-aware ordering preserves explicit groups and individual signal rules', () => {
  assert.equal(getRoutingBusKey('A15'), 'numeric:A');
  assert.equal(getRoutingBusKey('D7'), 'numeric:D');
  assert.equal(getRoutingBusKey('SPI_MOSI', 'SPI_BUS'), 'group:SPI_BUS');
  assert.ok(compareBusSignalNames('D0', 'D7') < 0);
  assert.ok(compareBusSignalNames('SPI_MISO', 'SPI_MOSI', 'SPI_BUS', 'SPI_BUS') < 0);
});

test('BigBoard 10 mil grid is not coarsened by medium effort when memory allows', () => {
  // Actual BigBoard occupied bounds plus margins, on a two-layer stackup.
  const step = routingGridBudgetFloor(205, 141, 0.254, 240000, 1400000, 2);
  assert.ok(step <= 0.254 + 1e-8, String(step));
  const manyLayers = routingGridBudgetFloor(205, 141, 0.254, 240000, 1400000, 16);
  assert.ok(manyLayers > 0.254);
  assert.ok((Math.ceil(205/manyLayers)+3)*(Math.ceil(141/manyLayers)+3)*16 <= 1400000);
});
test('explicit default class is a manufacturing floor even with smaller UI and per-net overrides', () => {
  const project = createSampleProject();
  project.board.drc = {...project.board.drc, minTraceWidthMm: 0.1524, minDrillMm: 0.35, minClearanceMm: 0.1524};
  project.netClasses = [{...project.netClasses[0], widthMm: 0.254, clearanceMm: 0.381,
    viaDrillMm: 0.508, viaDiameterMm: 0.9144}];
  project.schematic.nets = [];
  project.board.signals = [{name:'EXRAM', netClass:0, wires:[], vias:[], polygons:[], contactrefs:[]}];
  project.netRuleOverrides = {EXRAM: {signalName:'EXRAM', widthMm:0.15, clearanceMm:0.15, viaDrillMm:0.35, viaDiameterMm:0.6}};
  const r = resolveSignalRules(project, 'EXRAM', {traceWidthMm:0.15,clearanceMm:0.15,viaDrillMm:0.35,viaDiameterMm:0.6});
  assert.equal(r.hasExplicitClass,true);
  assert.equal(r.widthMm,0.254);
  assert.equal(r.clearanceMm,0.381);
  assert.equal(r.viaDrillMm,0.508);
  assert.ok(r.viaDiameterMm >= 0.9144);
});
test('long pad copper uses a capsule and exact segment distance, including rotations', () => {
  const project = createSampleProject();
  const drc = {...project.board.drc, eagleParams:{rlMinPadTop:'10mil',psElongationLong:'100'}};
  const el = {id:'e',name:'U',library:'test',packageName:'test',value:'',x:0,y:0,rot:90,mirrored:false};
  const g = resolvePadGeometry({name:'1',x:0,y:0,drill:0.8,diameter:1.308,diameterAuto:false,shape:'long'},el,drc);
  assert.ok(Math.abs(g.rx-0.654)<1e-8);
  assert.ok(Math.abs(g.ry-1.308)<1e-8);
  const p = {...g,padGeometry:g};
  assert.ok(obstaclePointDistance(p,1,0)>0.34);
  assert.equal(obstaclePointDistance(p,0,1.1),0);
  // Long segment crosses a pad far from any uniformly sampled endpoint.
  assert.equal(obstacleSegmentDistance(p,-100,0.7,99,0.7),0);
  assert.ok(obstacleSegmentDistance(p,0.9,-100,0.9,100)>0.24);
});

test('Steiner topology never merges across layers without real plated copper or across a narrow gap', () => {
  const wire = (id, x1,y1,x2,y2,layer) => ({id,x1,y1,x2,y2,layer,width:0.1524});
  const wires=[wire('top',0,0,10,0,1),wire('bottom',5,-5,5,5,16),wire('gap',0,0.3,10,0.3,1)];
  const mask=layer=>layer===1?1:2;
  const unconnected=buildSteinerIslands(wires,[],mask);
  assert.deepEqual([...unconnected(0,0,1)],[0]);
  assert.deepEqual([...unconnected(5,5,2)],[1]);
  const connected=buildSteinerIslands(wires,[{x:5,y:0,rx:0.1,ry:0.1,isRound:true,layerMask:3}],mask);
  assert.deepEqual([...connected(0,0,1)],[0,1]);
});
