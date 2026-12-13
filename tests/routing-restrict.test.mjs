import assert from 'node:assert/strict';
import test from 'node:test';
import { createSampleProject } from '../src/data/sampleProject.ts';
import { collectBoardRestrictZones, findTraceRestrictZone, findViaRestrictZone, runDrc, computeEagleArcPoints } from '../src/engine/eagleCadOps.ts';
import { runSmartAutorouterSync } from '../src/engine/smartAutorouter.ts';

function fixture() {
  const project = createSampleProject();
  project.hasSchematic = false;
  project.schematic.parts = [];
  project.schematic.instances = [];
  project.schematic.nets = [];
  project.board.elements = [];
  project.board.plainRects = [];
  project.board.plainCircles = [];
  project.board.plainPolygons = [];
  project.board.signals = [{ name: 'TEST', wires: [], vias: [], contactrefs: [], polygons: [] }];
  return project;
}

test('vRestrict checks the whole via diameter and DRC reports imported violations', () => {
  const project = fixture();
  project.board.plainRects = [{ id: 'zone', layer: 43, x1: 10, y1: 10, x2: 15, y2: 15 }];
  const zones = collectBoardRestrictZones(project.board, []);
  const via = { id: 'via', x: 9.7, y: 12, drill: 0.3, diameter: 0.8, extent: '1-16' };
  assert.equal(findViaRestrictZone(zones, via, 'TEST')?.layer, 43);
  assert.equal(findViaRestrictZone(zones, { ...via, x: 9.5 }, 'TEST'), undefined);
  assert.equal(findTraceRestrictZone(zones, { x1: 5, y1: 12, x2: 20, y2: 12, layer: 1, width: 0.2 }, 'TEST'), undefined);
  project.board.signals[0].vias.push(via);
  assert.equal(runDrc(project, []).filter((violation) => violation.code === 'DRC-RESTRICT').length, 1);
});

test('copper restrict is side-specific; milling blocks internal copper too', () => {
  const project = fixture();
  project.board.plainRects = [{ id: 'zone', layer: 41, x1: 10, y1: 10, x2: 15, y2: 15 }];
  const wire = { x1: 5, y1: 12, x2: 20, y2: 12, width: 0.2, layer: 1 };
  let zones = collectBoardRestrictZones(project.board, []);
  assert.equal(findTraceRestrictZone(zones, wire, 'TEST')?.layer, 41);
  assert.equal(findTraceRestrictZone(zones, { ...wire, layer: 16 }, 'TEST'), undefined);
  assert.equal(findTraceRestrictZone(zones, { ...wire, layer: 2 }, 'TEST'), undefined);
  project.board.plainRects[0].layer = 46;
  zones = collectBoardRestrictZones(project.board, []);
  assert.equal(findTraceRestrictZone(zones, { ...wire, layer: 2 }, 'TEST')?.layer, 46);
  assert.equal(findTraceRestrictZone(zones.map((zone) => ({ ...zone, platedSlotSignal: 'TEST' })), wire, 'TEST'), undefined);
});

test('curved traces are checked along their arc rather than their chord', () => {
  const project = fixture();
  const wire = { id: 'arc', x1: 10, y1: 10, x2: 20, y2: 10, curve: 180, width: 0.2, layer: 1 };
  const midpoint = computeEagleArcPoints(10, 10, 20, 10, 180)[9];
  project.board.plainCircles = [{ id: 'zone', layer: 41, x: midpoint.x, y: midpoint.y, radius: 0.25, width: 0 }];
  const zones = collectBoardRestrictZones(project.board, []);
  assert.ok(findTraceRestrictZone(zones, wire, 'TEST'));
  assert.equal(findTraceRestrictZone(zones, { ...wire, curve: 0 }, 'TEST'), undefined);
  project.board.signals[0].wires.push(wire);
  assert.equal(runDrc(project, []).filter((violation) => violation.code === 'DRC-RESTRICT').length, 1);
});

test('footprint restrict zones follow component rotation and mirroring', () => {
  const project = fixture();
  const pkg = { name: 'ZONE', pads: [], smds: [], holes: [], wires: [], texts: [], circles: [],
    rects: [{ id: 'r', layer: 41, x1: 1, y1: 1, x2: 3, y2: 3 }] };
  const library = { id: 'test', name: 'test', enabled: true, description: '', packages: { ZONE: pkg }, symbols: {}, devicesets: {} };
  project.board.elements = [{ id: 'e', name: 'U1', library: 'test', packageName: 'ZONE', x: 20, y: 20, rot: 90, mirrored: true, value: '' }];
  const zones = collectBoardRestrictZones(project.board, [library]);
  assert.equal(zones[0].blocksBottom, true);
  assert.equal(zones[0].blocksTop, false);
  assert.ok(findViaRestrictZone(zones, { x: 18, y: 18, diameter: 0.8 }, 'TEST'));
  assert.equal(findViaRestrictZone(zones, { x: 22, y: 22, diameter: 0.8 }, 'TEST'), undefined);
});

test('autorouter cannot use vias when vRestrict covers the board', () => {
  const project = fixture();
  const pkg = { name: 'SMD', pads: [], holes: [], wires: [], rects: [], circles: [], texts: [],
    smds: [{ name: '1', x: 0, y: 0, dx: 2, dy: 2, layer: 1 }] };
  const library = { id: 'test', name: 'test', enabled: true, description: '', packages: { SMD: pkg }, symbols: {}, devicesets: {} };
  project.board.elements = [false, true].map((mirrored, index) => ({ id: `e${index}`, name: `U${index}`, library: 'test', packageName: 'SMD', x: 10 + index * 20, y: 20, rot: 0, mirrored, value: '' }));
  project.board.signals[0].contactrefs = [{ element: 'U0', pad: '1' }, { element: 'U1', pad: '1' }];
  const config = { effort: 'low', routingGridMm: 0.5, topDirection: 'any', bottomDirection: 'any', optimizeTraces: false, respectBoardOutline: true };
  const unrestricted = runSmartAutorouterSync(project, [library], config);
  assert.equal(unrestricted.unroutedCount, 0);
  assert.ok(unrestricted.viaCount > 0);
  project.board.plainRects = [{ id: 'zone', layer: 43, x1: 0, y1: 0, x2: project.board.widthMm, y2: project.board.heightMm }];
  const restricted = runSmartAutorouterSync(project, [library], config);
  assert.equal(restricted.unroutedCount, 1);
  assert.equal(restricted.viaCount, 0);
  assert.equal(runDrc(restricted.project, [library]).filter((violation) => violation.code === 'DRC-RESTRICT').length, 0);
});

test('autorouter detours around top copper restrict without using disabled layers', () => {
  const project = fixture();
  const pkg = { name: 'SMD', pads: [], holes: [], wires: [], rects: [], circles: [], texts: [],
    smds: [{ name: '1', x: 0, y: 0, dx: 2, dy: 2, layer: 1 }] };
  const library = { id: 'test', name: 'test', enabled: true, description: '', packages: { SMD: pkg }, symbols: {}, devicesets: {} };
  project.board.elements = [10, 30].map((x, index) => ({ id: `e${index}`, name: `U${index}`, library: 'test', packageName: 'SMD', x, y: 20, rot: 0, mirrored: false, value: '' }));
  project.board.signals[0].contactrefs = [{ element: 'U0', pad: '1' }, { element: 'U1', pad: '1' }];
  project.board.plainRects = [{ id: 'zone', layer: 41, x1: 18, y1: 16, x2: 22, y2: 24 }];
  const result = runSmartAutorouterSync(project, [library], {
    effort: 'low', routingGridMm: 0.5, topDirection: 'any', bottomDirection: 'off', activeCopperLayers: [1], optimizeTraces: false,
  });
  assert.equal(result.unroutedCount, 0);
  const wires = result.project.board.signals[0].wires;
  assert.ok(wires.length);
  assert.ok(wires.every((wire) => wire.layer === 1));
  const zones = collectBoardRestrictZones(project.board, [library]);
  assert.ok(wires.every((wire) => !findTraceRestrictZone(zones, wire, 'TEST')));
});
