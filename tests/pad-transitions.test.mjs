import assert from 'node:assert/strict';
import test from 'node:test';
import { createSampleProject } from '../src/data/sampleProject.ts';
import { computePadTransitions, computeCopperPours, copperHasAreaOverlap, offsetCopper } from '../src/engine/copperPour.ts';
import { generateGerberLayer, runDrc } from '../src/engine/eagleCadOps.ts';
import { parsePadTransition } from '../src/engine/padTransitionRules.ts';
import { newRoutingViolations } from '../src/engine/smartAutorouter.ts';
import { getProjectNetClasses } from '../src/engine/netRules.ts';

const wire = (id, x1, y1, x2, y2, layer = 1, width = 0.25) => ({ id, x1, y1, x2, y2, layer, width });
function fixture(style = 'teardrop') {
  const project = createSampleProject();
  project.hasSchematic = false;
  project.schematic.nets = []; project.schematic.parts = []; project.schematic.instances = [];
  const board = project.board;
  Object.assign(board, { widthMm: 20, heightMm: 20, plainWires: [], plainRects: [], plainCircles: [], plainPolygons: [], holes: [], elements: [], signals: [] });
  board.drc = { minClearanceMm: 0.2, minTraceWidthMm: 0.2, minDrillMm: 0.3, boardEdgeClearanceMm: 0.3 };
  project.netClasses = [{ ...getProjectNetClasses(project)[0], id: 0, widthMm: 0.25, clearanceMm: 0.2, padTransition: { style, lengthMm: 0.8 } }, { ...getProjectNetClasses(project)[0], id: 1, name: 'direct', widthMm: 0.25, clearanceMm: 0.2 }];
  const lib = { id: 'test', name: 'test', description: '', enabled: true, packages: { P: { name: 'P', pads: [{ name: '1', x:0, y:0, diameter: 2, drill: 0.8, shape: 'round' }], smds: [], holes: [], wires: [], rects: [], circles: [], texts: [] } }, symbols: {}, devicesets: {} };
  board.elements = [{ id:'u', name:'U', library:'test', packageName:'P', x:5,y:5,rot:0,mirrored:false,value:'' }];
  board.signals = [{ name:'A', netClass:0, contactrefs:[{ element:'U',pad:'1' }], wires:[wire('a',5,5,10,5)], vias:[], polygons:[] }];
  return { project, board, libraries:[lib] };
}

test('styles add different copper without changing routes; direct and legacy projects keep their Gerbers', () => {
  const { project, board, libraries } = fixture('direct');
  const before = JSON.stringify(board);
  const direct = generateGerberLayer(project, libraries, 1);
  delete project.netClasses[0].padTransition;
  assert.equal(generateGerberLayer(project, libraries, 1), direct);
  const styles = new Set();
  for (const style of ['teardrop','rounded','taper']) {
    project.netClasses[0].padTransition = { style, lengthMm: 0.8 };
    const result = computePadTransitions(board, libraries, project);
    assert.equal(result.transitions.length, 1, style);
    assert.deepEqual(result.warnings, []);
    assert.ok(result.transitions[0].paths.length);
    assert.notEqual(generateGerberLayer(project, libraries, 1), direct);
    styles.add(JSON.stringify(result.transitions[0].paths));
    assert.equal(JSON.stringify(board), before);
    assert.deepEqual(computeCopperPours(board,libraries,project).transitions, result.transitions);
  }
  assert.equal(styles.size, 3);
});

test('foreign clearance and keepouts suppress new copper, not direct routing', () => {
  const { project, board, libraries } = fixture('rounded');
  board.signals.push({name:'B',netClass:1,contactrefs:[],wires:[wire('b',5.8,5.57,9,5.57)],vias:[],polygons:[]});
  let result = computePadTransitions(board,libraries,project);
  assert.equal(result.transitions.length,0);
  assert.equal(result.warnings.length,1);
  const diagnostic = runDrc(project,libraries).find(v => v.code === 'DRC-PAD-TRANSITION');
  assert.ok(diagnostic);
  assert.equal(newRoutingViolations([], [diagnostic]).length, 0);
  assert.equal(newRoutingViolations([], [{ ...diagnostic, severity: 'error' }]).length, 1);
  board.signals.pop();
  board.plainRects = [{id:'restrict',layer:41,x1:5.7,y1:5.25,x2:5.85,y2:5.5}];
  result = computePadTransitions(board,libraries,project);
  assert.equal(result.transitions.length,0);
  assert.equal(result.warnings.length,1);
});

test('per-class choice, reversed wire, via extent and mirrored SMD layer', () => {
  const { project,board,libraries } = fixture();
  const a = board.signals[0];
  a.netClass = 1;
  assert.equal(computePadTransitions(board,libraries,project).transitions.length,0);
  a.netClass = 0;
  a.wires = [wire('reverse',10,5,5,5)];
  assert.equal(computePadTransitions(board,libraries,project).transitions.length,1);
  a.wires = [wire('via',12,10,16,10,2),wire('wrong',12,10,16,10,16)];
  a.vias = [{id:'v',x:12,y:10,drill:0.4,diameter:1.6,extent:'1-2'}];
  assert.deepEqual(computePadTransitions(board,libraries,project).transitions.map(t=>t.layer),[2]);
  const pkg = libraries[0].packages.P; pkg.pads = []; pkg.smds = [{name:'1',x:0,y:0,dx:2,dy:2,layer:1}];
  board.elements[0].mirrored = true;
  a.vias = []; a.wires = [wire('top',5,5,10,5,1),wire('bottom',5,5,10,5,16)];
  assert.deepEqual(computePadTransitions(board,libraries,project).transitions.map(t=>t.layer),[16]);
});

test('a foreign copper pour isolates around the actual transition', () => {
  const {project,board,libraries} = fixture('rounded');
  board.signals.push({name:'B',netClass:1,contactrefs:[],wires:[],vias:[],polygons:[{id:'p',layer:1,width:0.2,vertices:[{x:1,y:1},{x:19,y:1},{x:19,y:19},{x:1,y:19}],orphans:true,thermals:false,isolate:0.2}]});
  const result = computeCopperPours(board,libraries,project);
  assert.equal(result.transitions.length,1);
  assert.ok(result.pours[0].islands.length);
  assert.equal(copperHasAreaOverlap(result.transitions[0].paths, result.pours[0].islands.flat()),false);
  assert.equal(copperHasAreaOverlap(result.pours[0].islands.flat(),offsetCopper(result.transitions[0].paths, 0.19)),false);
});

test('invalid persisted transition parameters are rejected', () => {
  assert.throws(()=>parsePadTransition({style:'bogus',lengthMm:1}));
  assert.throws(()=>parsePadTransition({style:'teardrop',lengthMm:NaN}));
  assert.deepEqual(parsePadTransition({style:'taper',lengthMm:0.5}),{style:'taper',lengthMm:0.5});
});
