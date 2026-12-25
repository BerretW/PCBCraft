import assert from 'node:assert/strict';
import test from 'node:test';
import { createSampleProject } from '../src/data/sampleProject.ts';
import { collectBoardRestrictZones, computeAirwires, findTraceRestrictZone, findViaRestrictZone, runDrc, computeEagleArcPoints, transformPoint } from '../src/engine/eagleCadOps.ts';
import { boardOutline, subtractCopper, wireCopper } from '../src/engine/copperPour.ts';
import { newRoutingViolations, buildAutorouterVariants, compareAutorouterQuality, isAutorouterVariantApplicable, optimizeFinalViaTransitions, runSmartAutorouterAsync, runSmartAutorouterSync, simplifyOctilinearPath, solveSingleVariant } from '../src/engine/smartAutorouter.ts';
import { serializeBoardToXml } from '../src/engine/eagleXml.ts';
import { getRoutingRegions, isRegionalTraceDirectionAllowed, parseRoutingRegionRules } from '../src/engine/routingRegions.ts';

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

function polygonRoutingFixture() {
  const project = fixture();
  project.board.widthMm = 40;
  project.board.heightMm = 30;
  const pkg = { name: 'SMD', pads: [], holes: [], wires: [], rects: [], circles: [], texts: [],
    smds: [{ name: '1', x: 0, y: 0, dx: 1, dy: 1, layer: 1 }] };
  const library = { id: 'test', name: 'test', enabled: true, description: '', packages: { SMD: pkg }, symbols: {}, devicesets: {} };
  project.board.elements = [8, 32].map((x, index) => ({
    id: `e${index}`, name: `U${index}`, library: 'test', packageName: 'SMD', x, y: 15, rot: 0, mirrored: false,
  }));
  project.board.signals[0].contactrefs = [{ element: 'U0', pad: '1' }, { element: 'U1', pad: '1' }];
  project.board.signals[0].polygons = [{
    id: 'plane', layer: 1, width: 0.25, isolate: 0.3, thermals: false, orphans: false,
    vertices: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }, { x: 0, y: 30 }],
  }];
  return { project, library };
}

test('final via optimization transfers a complete layer hop, but preserves fixed copper and rejects clearance conflicts', () => {
  const { project, library } = polygonRoutingFixture();
  const sig = project.board.signals[0];
  sig.polygons = [];
  const wire = (id, x1, y1, x2, y2, layer) => ({ id, x1, y1, x2, y2, layer, width: 0.254 });
  sig.wires = [
    wire('lead-a', 8, 15, 12, 15, 1),
    wire('hop', 12, 15, 28, 15, 16),
    wire('lead-b', 28, 15, 32, 15, 1),
  ];
  sig.vias = [12, 28].map((x, i) => ({ id: `via-${i}`, x, y: 15, drill: 0.35, diameter: 0.8, shape: 'round', extent: '1-16' }));
  const config = {
    effort: 'medium', routingGridMm: 0.254, topDirection: '*', bottomDirection: '*',
    activeCopperLayers: [1, 16], optimizeTraces: true, traceWidthMm: 0.254,
    clearanceMm: .2, viaDrillMm: .35, viaDiameterMm: .8, viaShape: 'round', viaCost: 14,
  };
  const libs = [library];
  const before = runDrc(project, libs);
  assert.equal(computeAirwires(project.board, libs, [], project).length, 0);
  const old = structuredClone(project);
  const optimized = optimizeFinalViaTransitions(project, libs, config, new Set(), new Set());
  assert.equal(optimized.board.signals[0].vias.length, 0);
  assert.equal(computeAirwires(optimized.board, libs, [], optimized).length, 0);
  assert.equal(newRoutingViolations(before, runDrc(optimized, libs)).length, 0);
  assert.deepEqual(project, old);
  assert.equal(optimizeFinalViaTransitions(project, libs, config, new Set(['lead-a']), new Set()), project);
  assert.equal(optimizeFinalViaTransitions(project, libs, config, new Set(), new Set(['via-0'])), project);
  assert.equal(optimizeFinalViaTransitions(project, libs, { ...config, optimizeTraces: false }, new Set(), new Set()), project);
  // A foreign copper barrier makes all top-layer shortcuts illegal. The
  // original route is complete on Bottom, and must be retained unchanged.
  project.board.signals.push({ name: 'BLOCK', contactrefs: [], polygons: [], vias: [],
    wires: [wire('barrier', 20, 2, 20, 28, 1)] });
  assert.equal(optimizeFinalViaTransitions(project, libs, config, new Set(), new Set()), project);
});

test('autorouter routes without the pour and restores it for final connectivity verification', () => {
  const { project, library } = polygonRoutingFixture();
  const originalPolygons = structuredClone(project.board.signals[0].polygons);
  assert.equal(computeAirwires(project.board, [library], undefined, project).length, 0);
  const result = runSmartAutorouterSync(project, [library], {
    effort: 'low', routingGridMm: 0.5, topDirection: 'any', bottomDirection: 'off',
    activeCopperLayers: [1], optimizeTraces: false,
  });
  assert.ok(result.project.board.signals[0].wires.length > 0);
  assert.deepEqual(result.project.board.signals[0].polygons, originalPolygons);
  assert.deepEqual(project.board.signals[0].polygons, originalPolygons);
  assert.equal(result.unroutedCount, computeAirwires(result.project.board, [library], undefined, result.project).length);
});

test('skipping polygon nets still reports connections left open after the final pour', () => {
  const { project, library } = polygonRoutingFixture();
  project.board.plainRects = [{ id: 'barrier', layer: 41, x1: 19, y1: -1, x2: 21, y2: 31 }];
  const result = runSmartAutorouterSync(project, [library], {
    effort: 'low', routingGridMm: 0.5, topDirection: 'any', bottomDirection: 'off',
    activeCopperLayers: [1], skipPolygonNets: true,
  });
  assert.equal(computeAirwires(result.project.board, [library], undefined, result.project).length, 1);
  assert.equal(result.unroutedCount, 1);
  assert.equal(result.project.board.signals[0].wires.length, 0);
});

test('final pour reports existing polygon errors without charging them to the route', () => {
  const { project, library } = polygonRoutingFixture();
  project.board.signals[0].polygons[0].vertices.length = 2;
  const config = {
    effort: 'low', routingGridMm: 0.5, topDirection: '*', bottomDirection: 'off',
    activeCopperLayers: [1], optimizeTraces: false, traceWidthMm: 0.25, powerTraceWidthMm: 0.4,
    clearanceMm: 0.2, viaDrillMm: 0.35, viaDiameterMm: 0.7, viaShape: 'round', viaCost: 14,
    ripupExisting: false, skipPolygonNets: false, respectBoardOutline: true,
  };
  const phases = [];
  const result = solveSingleVariant(project, [library], config, buildAutorouterVariants(config)[0], progress => phases.push(progress.phaseLabel));
  assert.ok(phases.includes('Rozlití mědi a závěrečná DRC'));
  assert.equal(result.report.preFlightConflicts.some(v => v.code === 'DRC-POUR'), true);
  assert.equal(result.drcCopperViolations, newRoutingViolations(result.report.preFlightConflicts, result.report.postRouteCopperViolations).length);
  assert.match(result.report.summaryText, new RegExp('nových DRC nálezů: ' + result.drcCopperViolations + '\\.'));
  const idle = solveSingleVariant(project, [library], config, { ...buildAutorouterVariants(config)[0], topDirection: 'off', bottomDirection: 'off' });
  assert.ok(idle.report.preFlightConflicts.length > 0);
  assert.equal(idle.drcCopperViolations, 0);
  assert.ok(result.report.postRouteCopperViolations.some(v => v.code === 'DRC-POUR' && v.severity === 'error'));
  assert.equal(result.project.board.signals[0].polygons[0].vertices.length, 2);
});

test('autorouter prefers legal results before connectivity and via count', () => {
  assert.ok(compareAutorouterQuality(
    { unroutedCount: 1, drcCopperViolations: 0, viaCount: 2, totalLengthMm: 20 },
    { unroutedCount: 0, drcCopperViolations: 2, viaCount: 120, totalLengthMm: 1800 },
  ) < 0);
  const completionVariant = buildAutorouterVariants({
    topDirection: '-', bottomDirection: '|', effort: 'medium',
  }).find(variant => variant.id === 'var_congested');
  assert.equal(completionVariant?.viaCostMult, 0.15);
});

test('octilinear path simplification removes zigzags without collapsing across vias', () => {
  const nodes = [
    { lIdx: 0, x: 0, y: 0 },
    { lIdx: 0, x: 1, y: 0 },
    { lIdx: 0, x: 1, y: 1 },
    { lIdx: 0, x: 2, y: 1 },
    { lIdx: 0, x: 2, y: 2 },
    { lIdx: 1, x: 2, y: 2 },
    { lIdx: 1, x: 3, y: 2 },
  ];
  assert.deepEqual(simplifyOctilinearPath(nodes, () => true), [nodes[0], nodes[4], nodes[5], nodes[6]]);

  const angledNodes = [
    { lIdx: 0, x: 0, y: 0 },
    { lIdx: 0, x: 1, y: 0 },
    { lIdx: 0, x: 1, y: 1 },
    { lIdx: 0, x: 2, y: 1 },
    { lIdx: 0, x: 3, y: 1 },
  ];
  assert.deepEqual(simplifyOctilinearPath(angledNodes, () => true), [
    angledNodes[0], { lIdx: 0, x: 2, y: 0 }, angledNodes[4],
  ]);
});

test('directional routing region rules validate, serialize, and constrain trace directions', () => {
  const horizontalRules = parseRoutingRegionRules({ noVias: false, traceDirection: 'horizontal' });
  assert.equal(horizontalRules.traceDirection, 'horizontal');
  assert.throws(() => parseRoutingRegionRules({ noVias: false, traceDirection: 'diagonal' }));
  const project = fixture();
  project.board.plainPolygons = [{
    id: 'horizontal', layer: 201, width: 0.1, isolate: 0, vertices: [
      { x: 10, y: 10 }, { x: 20, y: 10 }, { x: 20, y: 20 }, { x: 10, y: 20 },
    ], routingRules: horizontalRules,
  }];
  const xml = serializeBoardToXml(project, []);
  assert.match(xml, /PCBCraft-routing:\{"noVias":false,"traceDirection":"horizontal"\}/);

  const regions = getRoutingRegions(project.board);
  assert.equal(isRegionalTraceDirectionAllowed(regions, 12, 15, 18, 15), true);
  assert.equal(isRegionalTraceDirectionAllowed(regions, 15, 12, 15, 18), false);
  assert.equal(isRegionalTraceDirectionAllowed(regions, 12, 12, 18, 18), false);
  assert.equal(isRegionalTraceDirectionAllowed(regions, 22, 12, 22, 18), true);
});

test('autorouter routes in the allowed horizontal and vertical directions', () => {
  for (const traceDirection of ['horizontal', 'vertical']) {
    const project = fixture();
    const pkg = { name: 'SMD', pads: [], holes: [], wires: [], rects: [], circles: [], texts: [],
      smds: [{ name: '1', x: 0, y: 0, dx: 1, dy: 1, layer: 1 }] };
    const library = { id: 'test', name: 'test', enabled: true, description: '', packages: { SMD: pkg }, symbols: {}, devicesets: {} };
    const horizontal = traceDirection === 'horizontal';
    const endpoints = horizontal ? [{ x: 10, y: 20 }, { x: 30, y: 20 }] : [{ x: 20, y: 10 }, { x: 20, y: 30 }];
    project.board.elements = endpoints.map(({ x, y }, index) => ({
      id: `e${index}`, name: `U${index}`, library: 'test', packageName: 'SMD', x, y, rot: 0, mirrored: false,
    }));
    project.board.signals[0].contactrefs = [{ element: 'U0', pad: '1' }, { element: 'U1', pad: '1' }];
    project.board.plainPolygons = [{
      id: traceDirection, layer: 201, width: 0.1, isolate: 0, vertices: [
        { x: 16, y: 14 }, { x: 24, y: 14 }, { x: 24, y: 26 }, { x: 16, y: 26 },
      ], routingRules: { noVias: false, traceDirection },
    }];

    const result = runSmartAutorouterSync(project, [library], {
      effort: 'low', routingGridMm: 0.5, topDirection: 'any', bottomDirection: 'off',
      activeCopperLayers: [1], optimizeTraces: true,
    });
    assert.equal(result.unroutedCount, 0);
    const regions = getRoutingRegions(result.project.board);
    const wires = result.project.board.signals[0].wires;
    assert.ok(wires.length);
    assert.ok(wires.every(wire => isRegionalTraceDirectionAllowed(regions, wire.x1, wire.y1, wire.x2, wire.y2)), JSON.stringify(wires));
  }
});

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

test('autorouter connects coincident airwire endpoints on opposite layers with a legal via', () => {
  const { project, library } = polygonRoutingFixture();
  project.board.signals[0].polygons = [];
  project.board.elements[1].mirrored = true;
  // Already routed to the same XY, but the copper islands are on different layers.
  project.board.signals[0].wires = [
    { id: 'existing-top', x1: 8, y1: 15, x2: 20, y2: 15, layer: 1, width: 0.254 },
    { id: 'existing-bottom', x1: 32, y1: 15, x2: 20, y2: 15, layer: 16, width: 0.254 },
  ];
  const existing = structuredClone(project.board.signals[0].wires);
  const before = runDrc(project, [library]);
  assert.deepEqual(computeAirwires(project.board, [library]), [{ signal: 'TEST', x1: 20, y1: 15, x2: 20, y2: 15 }]);
  const [airwire] = computeAirwires(project.board, [library], [], project, true);
  assert.deepEqual(airwire.routingAnchors.start.filter(a => a.x === 20 && a.y === 15).map(a => a.layers), [[1]]);
  assert.deepEqual(airwire.routingAnchors.end.filter(a => a.x === 20 && a.y === 15).map(a => a.layers), [[16]]);
  const cfg = { effort: 'low', routingGridMm: 0.5, topDirection: '*', bottomDirection: '*',
    activeCopperLayers: [1, 16], optimizeTraces: false, ripupExisting: false };
  const routed = runSmartAutorouterSync(project, [library], cfg);
  assert.equal(routed.unroutedCount, 0);
  assert.equal(routed.viaCount, 1);
  assert.deepEqual(routed.project.board.signals[0].wires.filter(w => existing.some(e => e.id === w.id)), existing);
  assert.equal(newRoutingViolations(before, runDrc(routed.project, [library])).length, 0);
  // If the exact crossing is blocked, the repair must detour to another XY
  // instead of treating opposite-layer copper as one connected island.
  project.board.plainRects = [{ id: 'no-via-at-crossing', layer: 43, x1: 19.5, y1: 14.5, x2: 20.5, y2: 15.5 }];
  const detour = runSmartAutorouterSync(project, [library], cfg);
  assert.equal(detour.unroutedCount, 0);
  assert.equal(detour.viaCount, 1);
  assert.equal(newRoutingViolations(runDrc(project, [library]), runDrc(detour.project, [library])).length, 0);
  project.board.plainRects = [{ id: 'no-vias', layer: 43, x1: 0, y1: 0, x2: 40, y2: 30 }];
  const blocked = runSmartAutorouterSync(project, [library], cfg);
  assert.equal(blocked.unroutedCount, 1);
  assert.equal(blocked.viaCount, 0);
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

test('autorouter respects transformed footprint Dimension outlines and cutouts', () => {
  for (const placement of [
    { x: -40, y: -20, rot: 0, mirrored: false },
    { x: -40, y: -20, rot: 90, mirrored: true },
  ]) {
    const project = fixture();
    const frame = { name: 'FRAME', pads: [], smds: [], holes: [], texts: [], rects: [],
      circles: [{ layer: 20, x: 15, y: 10, radius: 3, width: 0 }],
      wires: [[0, 0, 30, 0], [30, 0, 30, 20], [30, 20, 0, 20], [0, 20, 0, 0]]
        .map(([x1, y1, x2, y2], i) => ({ id: `edge${i}`, layer: 20, width: 0, x1, y1, x2, y2 })) };
    const pad = { name: 'SMD', pads: [], holes: [], wires: [], rects: [], circles: [], texts: [],
      smds: [{ name: '1', x: 0, y: 0, dx: 1, dy: 1, layer: 1 }] };
    const library = { id: 'test', name: 'test', enabled: true, description: '', packages: { FRAME: frame, SMD: pad }, symbols: {}, devicesets: {} };
    const pos = (x, y) => transformPoint(x, y, placement.x, placement.y, placement.rot, placement.mirrored);
    project.board.plainWires = [];
    project.board.elements = [
      { id: 'frame', name: 'FRAME', library: 'test', packageName: 'FRAME', ...placement },
      ...[7, 23].map((x, i) => ({ id: `e${i}`, name: `U${i}`, library: 'test', packageName: 'SMD',
        ...pos(x, 10), rot: 0, mirrored: false })),
    ];
    project.board.signals[0].contactrefs = [{ element: 'U0', pad: '1' }, { element: 'U1', pad: '1' }];
    const config = { effort: 'low', routingGridMm: 0.5, topDirection: 'any', bottomDirection: 'off',
      activeCopperLayers: [1], optimizeTraces: true, respectBoardOutline: true };
    const result = runSmartAutorouterSync(project, [library], config);
    assert.equal(result.unroutedCount, 0);
    const wires = result.project.board.signals[0].wires;
    assert.ok(wires.length);
    const outline = boardOutline(project.board, [library], false);
    assert.ok(wires.every(wire => subtractCopper(wireCopper(wire), outline).length === 0), JSON.stringify(wires));
    const unrestricted = runSmartAutorouterSync(project, [library], { ...config, respectBoardOutline: false });
    assert.ok(unrestricted.project.board.signals[0].wires.some(wire => subtractCopper(wireCopper(wire), outline).length > 0));
  }
});

test('autorouter reports an open footprint Dimension instead of ignoring it', async () => {
  const project = fixture();
  project.board.plainWires = [];
  const pkg = { name: 'FRAME', pads: [], smds: [{ name: '1', x: 0, y: 1, dx: 1, dy: 1, layer: 1 }, { name: '2', x: 8, y: 1, dx: 1, dy: 1, layer: 1 }], holes: [], texts: [], rects: [], circles: [],
    wires: [{ id: 'edge', layer: 20, width: 0, x1: 0, y1: 0, x2: 10, y2: 0 }] };
  const library = { id: 'test', name: 'test', enabled: true, description: '', packages: { FRAME: pkg }, symbols: {}, devicesets: {} };
  project.board.elements = [{ id: 'frame', name: 'FRAME', library: 'test', packageName: 'FRAME', x: 0, y: 0, rot: 0, mirrored: false }];
  project.board.signals[0].contactrefs = [{ element: 'FRAME', pad: '1' }, { element: 'FRAME', pad: '2' }];
  assert.throws(() => runSmartAutorouterSync(project, [library], { effort: 'low', respectBoardOutline: true }), /Dimension/);
  await assert.rejects(runSmartAutorouterAsync(project, [library], { effort: 'low', respectBoardOutline: true }), /Dimension/);
});

test('autorouter exposes worker failures instead of reporting a normal stop', async (t) => {
  const previousWorker = globalThis.Worker;
  t.after(() => {
    if (previousWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = previousWorker;
  });
  globalThis.Worker = class {
    postMessage({ index }) {
      queueMicrotask(() => this.onmessage({ data: {
        type: 'error', index, elapsedMs: 42, error: 'Test worker failure',
      } }));
    }
    terminate() {}
  };
  const updates = [];
  const results = await runSmartAutorouterAsync(fixture(), [], {
    effort: 'low', topDirection: 'any', bottomDirection: 'off',
    maxThreads: 1, respectBoardOutline: false,
  }, { onVariantUpdate: variant => updates.push(variant) });
  assert.equal(results.length, 1);
  assert.equal(results[0].status, 'stopped');
  assert.equal(results[0].error, 'Test worker failure');
  assert.equal(updates.at(-1).error, 'Test worker failure');
});

test('autorouter leaves a pad outside the Dimension outline unrouted', () => {
  const project = fixture();
  const pkg = { name: 'SMD', pads: [], holes: [], wires: [], rects: [], circles: [], texts: [],
    smds: [{ name: '1', x: 0, y: 0, dx: 1, dy: 1, layer: 1 }] };
  const library = { id: 'test', name: 'test', enabled: true, description: '', packages: { SMD: pkg }, symbols: {}, devicesets: {} };
  project.board.plainWires = [[0, 0, 20, 0], [20, 0, 20, 20], [20, 20, 0, 20], [0, 20, 0, 0]]
    .map(([x1, y1, x2, y2], i) => ({ id: `edge${i}`, layer: 20, width: 0, x1, y1, x2, y2 }));
  project.board.elements = [10, 25].map((x, i) => ({ id: `e${i}`, name: `U${i}`, library: 'test', packageName: 'SMD', x, y: 10, rot: 0, mirrored: false }));
  project.board.signals[0].contactrefs = [{ element: 'U0', pad: '1' }, { element: 'U1', pad: '1' }];
  const result = runSmartAutorouterSync(project, [library], { effort: 'low', routingGridMm: 0.5,
    topDirection: 'any', bottomDirection: 'off', activeCopperLayers: [1], respectBoardOutline: true });
  assert.equal(result.unroutedCount, 1);
  assert.equal(result.project.board.signals[0].wires.length, 0);
});

test('autorouter does not commit traces inside the configured board-edge clearance', () => {
  const project = fixture();
  const pkg = { name: 'SMD', pads: [], holes: [], wires: [], rects: [], circles: [], texts: [],
    smds: [{ name: '1', x: 0, y: 0, dx: 0.4, dy: 0.4, layer: 1 }] };
  const library = { id: 'test', name: 'test', enabled: true, description: '', packages: { SMD: pkg }, symbols: {}, devicesets: {} };
  project.board.plainWires = [[0, 0, 20, 0], [20, 0, 20, 20], [20, 20, 0, 20], [0, 20, 0, 0]]
    .map(([x1, y1, x2, y2], i) => ({ id: `edge${i}`, layer: 20, width: 0, x1, y1, x2, y2 }));
  project.board.drc.boardEdgeClearanceMm = 1;
  project.board.elements = [5, 15].map((x, i) => ({
    id: `e${i}`, name: `U${i}`, library: 'test', packageName: 'SMD', x, y: 0.6, rot: 0, mirrored: false,
  }));
  project.board.signals[0].contactrefs = [{ element: 'U0', pad: '1' }, { element: 'U1', pad: '1' }];
  const config = {
    effort: 'low', routingGridMm: 0.5, topDirection: 'any', bottomDirection: 'off',
    activeCopperLayers: [1], respectBoardOutline: true,
  };
  const result = runSmartAutorouterSync(project, [library], config);
  assert.ok(result.unroutedCount > 0, JSON.stringify({
    unrouted: result.unroutedCount,
    wires: result.project.board.signals[0].wires,
    edgeErrors: runDrc(result.project, [library]).filter(v => v.code === 'DRC-COPPER-DIMENSION'),
  }));
  assert.equal(result.project.board.signals[0].wires.length, 0);

  project.board.elements.forEach(element => { element.y = 1.6; });
  const legal = runSmartAutorouterSync(project, [library], config);
  assert.equal(legal.unroutedCount, 0);
  assert.equal(runDrc(legal.project, [library]).filter(v => v.code === 'DRC-COPPER-DIMENSION').length, 0);
});

test('DRC delta matches location and multiplicity, independent of positional IDs', () => {
  const old = { id: 'drc_clr_ww_0', code: 'DRC-CLR-WW', severity: 'error', x: 2, y: 3, message: 'clearance' };
  const moved = { ...old, x: 8 };
  const reordered = { ...old, id: 'drc_clr_ww_1' };
  const extra = { ...old, id: 'drc_clr_ww_2' };
  assert.deepEqual(newRoutingViolations([old], [moved, reordered, extra, { ...old, code: 'DRC-AIRWIRE' }]), [moved, extra]);
  assert.deepEqual(newRoutingViolations([old], [reordered]), []);
  assert.equal(newRoutingViolations([old], [{ ...old, severity: 'warning' }]).length, 1);
});

test('autorouter only permits applying completed variants verified by final DRC', () => {
  const valid = { status: 'done', project: fixture(), report: {}, drcCopperViolations: 0 };
  assert.equal(isAutorouterVariantApplicable(valid), true);
  assert.equal(isAutorouterVariantApplicable({ ...valid, status: 'running' }), false);
  assert.equal(isAutorouterVariantApplicable({ ...valid, status: 'stopped' }), false);
  assert.equal(isAutorouterVariantApplicable({ ...valid, drcCopperViolations: 1 }), false);
  assert.equal(isAutorouterVariantApplicable({ ...valid, drcCopperViolations: undefined }), false);
  assert.equal(isAutorouterVariantApplicable({ ...valid, report: undefined }), false);
  assert.equal(isAutorouterVariantApplicable(null), false);
});

test('opt-in whole-board recovery reaches a narrow passage beyond both local windows', () => {
  const { project, library } = polygonRoutingFixture();
  const b = project.board;
  b.signals[0].polygons = [];
  b.heightMm = 60;
  const corners = [[0,0],[40,0],[40,60],[0,60]];
  b.plainWires = corners.map(([x1,y1], i) => {
    const [x2,y2] = corners[(i+1)%4];
    return { id: 'edge'+i, layer: 20, x1,y1,x2,y2,width:0 };
  });
  // The only channel is more than 28 mm away from the straight connection.
  b.plainRects = [41,42].flatMap(layer => [
    { id: 'lower'+layer, layer, x1: 17, x2: 23, y1: -1, y2: 51.04 },
    { id: 'upper'+layer, layer, x1: 17, x2: 23, y1: 51.46, y2: 61 },
  ]);
  const fixed = { id:'fixed', x1:8, x2:11, y1:15, y2:15, width:0.254, layer:1 };
  b.signals[0].wires = [fixed];
  const config = {
    effort:'low', routingGridMm:0.5, traceWidthMm:0.254, clearanceMm:0.2,
    topDirection:'*', bottomDirection:'*', activeCopperLayers:[1,16],
    viaShape:'round', viaCost:14, viaDrillMm:0.35, viaDiameterMm:0.7,
    optimizeTraces:false, ripupExisting:false, respectBoardOutline:true,
  };
  const solve = opts => solveSingleVariant(project, [library], opts, buildAutorouterVariants(opts)[0]);
  const before = structuredClone(project);
  const local = solve(config);
  const result = solve({...config, wholeBoardRecovery:true});
  assert.equal(local.unroutedCount, 1);
  assert.equal(result.unroutedCount, 0);
  assert.equal(result.drcCopperViolations, 0);
  assert.deepEqual(result.project.board.signals[0].wires.find(w => w.id === 'fixed'), fixed);
  assert.ok(result.project.board.signals[0].wires.some(w => w.y2 > 51));
  assert.deepEqual(project, before);
});

test('fine routing from an empty two-layer board connects crossing nets and reports the grid actually used', () => {
  const { project, library } = polygonRoutingFixture();
  const b = project.board;
  const corners = [[0,0],[40,0],[40,30],[0,30]];
  b.plainWires = corners.map(([x1,y1], i) => {
    const [x2,y2] = corners[(i+1)%4];
    return { id: 'edge'+i, layer: 20, x1,y1,x2,y2,width:0 };
  });
  b.signals[0].polygons = [];
  b.elements.push(...[4,26].map((y,i) => ({ ...b.elements[0], id:'v'+i, name:'V'+i, x:20, y })));
  b.signals.push({ name:'VERTICAL', wires:[], vias:[], polygons:[],
    contactrefs:[{ element:'V0', pad:'1' }, { element:'V1', pad:'1' }] });
  const before = structuredClone(project);
  const config = {
    effort:'low', routingGridMm:0.5, traceWidthMm:0.254, clearanceMm:0.2,
    topDirection:'|', bottomDirection:'-', activeCopperLayers:[1,16],
    viaShape:'round', viaCost:14, viaDrillMm:0.35, viaDiameterMm:0.7,
    optimizeTraces:true, wholeBoardRecovery:true, ripupExisting:false, respectBoardOutline:true,
  };
  const result = solveSingleVariant(project, [library], config, buildAutorouterVariants(config)[0]);
  assert.equal(result.totalAirwires, 2);
  assert.equal(result.unroutedCount, 0);
  assert.equal(result.drcCopperViolations, 0);
  assert.equal(result.report.routingGrid.requestedMm, 0.5);
  assert.ok(result.report.routingGrid.actualMm < 0.5);
  assert.equal(computeAirwires(result.project.board, [library]).length, 0);
  assert.ok(result.project.board.signals.every(s => s.wires.length > 0));
  assert.deepEqual(project, before);
});
