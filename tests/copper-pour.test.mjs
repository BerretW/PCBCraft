import assert from 'node:assert/strict';
import test from 'node:test';
import Clipper from 'clipper-lib';
import { createSampleProject } from '../src/data/sampleProject.ts';
import { analyzeDrc, computeAirwires, generateGerberLayer, runDrc, syncSchematicToBoard } from '../src/engine/eagleCadOps.ts';
import { computeCopperPours, copperPath, intersectCopper, offsetCopper, subtractCopper, clipCopper, filterMinimumCopperFeature, copperHasAreaOverlap, collectCopperContacts, validateVia } from '../src/engine/copperPour.ts';
import { applyRegionalWidths, findViaRoutingRegion, regionalMinWidth } from '../src/engine/routingRegions.ts';
import { runSmartAutorouterSync } from '../src/engine/smartAutorouter.ts';

const box = (x1, y1, x2, y2) => [{ x: x1, y: y1 }, { x: x2, y: y1 }, { x: x2, y: y2 }, { x: x1, y: y2 }];
function fixture() {
  const project = createSampleProject();
  project.hasSchematic = false;
  project.schematic.parts = []; project.schematic.instances = []; project.schematic.nets = [];
  project.board.widthMm = 40; project.board.heightMm = 30;
  project.board.plainWires = box(0, 0, 40, 30).map((p, i, points) => ({
    id: `edge${i}`, x1: p.x, y1: p.y, x2: points[(i + 1) % 4].x, y2: points[(i + 1) % 4].y, width: 0, layer: 20,
  }));
  project.board.plainRects = []; project.board.plainCircles = []; project.board.plainPolygons = [];
  project.board.holes = [];
  project.board.drc.minClearanceMm = 0.2; project.board.drc.boardEdgeClearanceMm = 0.4;
  const pkg = { name: 'SMD', pads: [], holes: [], wires: [], rects: [], circles: [], texts: [],
    smds: [{ name: '1', x: 0, y: 0, dx: 2, dy: 2, layer: 1 }] };
  const libraries = [{ id: 'test', name: 'test', enabled: true, description: '', packages: { SMD: pkg }, symbols: {}, devicesets: {} }];
  project.board.elements = [8, 32].map((x, i) => ({ id: `e${i}`, name: `U${i}`, library: 'test', packageName: 'SMD', x, y: 15, rot: 0, mirrored: false, value: '' }));
  project.board.signals = [{ name: 'GND', contactrefs: [{ element: 'U0', pad: '1' }, { element: 'U1', pad: '1' }], wires: [], vias: [], polygons: [] }];
  const polygon = { id: 'plane', vertices: box(0, 0, 40, 30), layer: 1, width: 0.25, isolate: 0.3, thermals: false, orphans: false };
  return { project, libraries, polygon };
}
const pathsOf = result => result.pours.flatMap(pour => pour.islands.flat());
const contains = (paths, x, y) => intersectCopper(paths, [copperPath(box(x - 0.001, y - 0.001, x + 0.001, y + 0.001))]).length > 0;

test('a ground plane joins real copper islands; a hidden restrict barrier splits them again', () => {
  const { project, libraries, polygon } = fixture();
  assert.equal(computeAirwires(project.board, libraries).length, 1);
  project.board.signals[0].polygons = [polygon];
  assert.equal(computeAirwires(project.board, libraries).length, 0);
  assert.equal(runDrc(project, libraries).filter(v => v.code === 'DRC-AIRWIRE').length, 0);
  assert.equal(contains(pathsOf(computeCopperPours(project.board, libraries)), 0.2, 15), false);
  project.board.plainRects = [{ id: 'barrier', layer: 41, x1: 19, y1: -1, x2: 21, y2: 31 }];
  const split = computeCopperPours(project.board, libraries);
  assert.equal(split.pours[0].islands.length, 2);
  assert.equal(contains(pathsOf(split), 20, 15), false);
  assert.equal(computeAirwires(project.board, libraries).length, 1);
});

test('combined DRC analysis preserves both airwires and pour diagnostics', () => {
  const { project, libraries, polygon } = fixture();
  project.board.signals[0].polygons = [polygon];
  project.board.signals.push({
    name: 'UNCONNECTED', contactrefs: [], wires: [], vias: [],
    polygons: [{ ...polygon, id: 'unconnected', vertices: box(2, 2, 4, 4) }],
  });
  project.board.plainRects = [{ id: 'barrier', layer: 41, x1: 19, y1: -1, x2: 21, y2: 31 }];
  const analysis = analyzeDrc(project, libraries);
  assert.deepEqual(analysis.airwires, computeAirwires(project.board, libraries, undefined, project));
  assert.deepEqual(analysis.violations, runDrc(project, libraries));
  assert.equal(analysis.airwires.length, 1);
  assert.equal(analysis.violations.filter(v => v.code === 'DRC-AIRWIRE').length, 1);
  assert.ok(analysis.violations.some(v => v.code === 'DRC-POUR'));
});

test('Ratsnest handles copper islands with more vertices than the JavaScript argument limit', () => {
  const { project, libraries } = fixture();
  const ring = Array.from({ length: 200000 }, (_, i) => ({
    X: 10000000 + i,
    Y: 10000000 + (i % 2),
  }));
  const pours = [{ signal: 'GND', layer: 1, islands: [[ring]] }];
  assert.equal(computeAirwires(project.board, libraries, pours).length, 1);
});

test('Ratsnest respects SMD sides and the edited extent of blind/buried vias', () => {
  const { project, libraries, polygon } = fixture();
  project.board.elements[1].mirrored = true;
  project.board.signals[0].polygons = [{ ...polygon, layer: 16 }];
  const via = { id: 'via', x: 8, y: 15, drill: 0.4, diameter: 0.9, extent: '1-2' };
  project.board.signals[0].vias = [via];
  assert.equal(computeAirwires(project.board, libraries).length, 1);
  via.extent = '1-16';
  assert.equal(computeAirwires(project.board, libraries).length, 0);
  assert.match(validateVia({ ...via, extent: '16-1' }, project.board), /Rozsah/);
});

test('DRC uses a placed footprint Dimension outline instead of the default board rectangle', () => {
  const { project, libraries } = fixture();
  project.board.plainWires = [];
  project.board.elements = [
    { id: 'frame', name: 'FRAME1', library: 'test', packageName: 'FRAME', x: 0, y: 0, rot: 0, mirrored: false, value: '' },
    { id: 'inside', name: 'R1', library: 'test', packageName: 'SMD', x: -18, y: 32, rot: 0, mirrored: false, value: '' },
    { id: 'outside', name: 'R2', library: 'test', packageName: 'SMD', x: -55, y: 32, rot: 0, mirrored: false, value: '' },
  ];
  project.board.signals = [];
  const vertices = box(-50, -10, 50, 90);
  libraries[0].packages.FRAME = {
    name: 'FRAME', pads: [], smds: [], holes: [], rects: [], circles: [], texts: [],
    wires: vertices.map((point, index) => ({
      id: `frame${index}`,
      x1: point.x,
      y1: point.y,
      x2: vertices[(index + 1) % vertices.length].x,
      y2: vertices[(index + 1) % vertices.length].y,
      width: 0.15,
      layer: 20,
    })),
  };

  assert.deepEqual(
    runDrc(project, libraries).filter(violation => violation.code === 'DRC-DIMENSION').map(violation => violation.targetName),
    ['R2'],
  );
});

test('DRC checks trace and via copper against the configured board-edge clearance', () => {
  const { project, libraries } = fixture();
  project.board.drc.boardEdgeClearanceMm = 2;
  project.board.signals[0].wires = [
    { id: 'too-close', x1: 5, y1: 1.9, x2: 10, y2: 1.9, layer: 1, width: 0.4 },
    { id: 'clear', x1: 5, y1: 3, x2: 10, y2: 3, layer: 1, width: 0.4 },
  ];
  project.board.signals[0].vias = [
    { id: 'via-close', x: 20, y: 2.2, drill: 0.4, diameter: 0.6, extent: '1-16' },
    { id: 'via-clear', x: 25, y: 3, drill: 0.4, diameter: 0.6, extent: '1-16' },
  ];
  const errors = runDrc(project, libraries).filter(v => v.code === 'DRC-COPPER-DIMENSION');
  assert.deepEqual(errors.map(v => v.id).sort(), ['drc_copper_dimension_too-close', 'drc_copper_dimension_via-close']);
});

test('DRC checks pads and traces against board cutouts as well as the outer edge', () => {
  const { project, libraries } = fixture();
  project.board.drc.boardEdgeClearanceMm = 2;
  project.board.elements[0].x = 1.5;
  project.board.plainCircles = [{ id: 'cutout', layer: 20, x: 20, y: 15, radius: 2, width: 0 }];
  project.board.signals[0].wires = [
    { id: 'cross-cutout', x1: 15, y1: 15, x2: 25, y2: 15, layer: 1, width: 0.2 },
  ];
  const errors = runDrc(project, libraries).filter(v => v.code === 'DRC-COPPER-DIMENSION');
  assert.deepEqual(errors.map(v => v.id).sort(), ['drc_copper_dimension_U0:1', 'drc_copper_dimension_cross-cutout']);
});

test('partially routed airwires start at the connected trace endpoint instead of the original pad', () => {
  const { project, libraries } = fixture();
  project.board.signals[0].wires = [{ id: 'partial', x1: 8, y1: 15, x2: 20, y2: 15, layer: 1, width: 0.3 }];
  const [airwire] = computeAirwires(project.board, libraries);
  assert.deepEqual(airwire, { signal: 'GND', x1: 20, y1: 15, x2: 32, y2: 15 });
});

test('thermal spokes connect pads without filling their isolation ring; cutouts and foreign copper remain clear', () => {
  const { project, libraries, polygon } = fixture();
  project.board.signals[0].polygons = [{ ...polygon, thermals: true }];
  project.board.signals.push({ name: 'OTHER', contactrefs: [], vias: [], wires: [{ id: 'foreign', x1: 20, y1: 2, x2: 20, y2: 28, width: 0.5, layer: 1 }], polygons: [] });
  let result = computeCopperPours(project.board, libraries);
  assert.equal(computeAirwires(project.board, libraries, result.pours).length, 0);
  assert.equal(contains(pathsOf(result), 9.15, 15), true);
  assert.equal(contains(pathsOf(result), 9.15, 15.6), false);
  const foreign = collectCopperContacts(project.board, libraries).find(contact => contact.signal === 'OTHER');
  assert.equal(intersectCopper(pathsOf(result), offsetCopper(foreign.paths, 0.299)).length, 0);
  project.board.signals[0].polygons.push({ ...polygon, id: 'cut', pour: 'cutout', vertices: box(12, 12, 14, 18) });
  result = computeCopperPours(project.board, libraries);
  assert.equal(contains(pathsOf(result), 13, 15), false);
});

test('unconnected islands are removed unless explicitly retained; custom planes survive schematic synchronization', () => {
  const { project, libraries, polygon } = fixture();
  project.board.signals[0].contactrefs.pop();
  project.board.plainRects = [{ layer: 41, x1: 19, y1: -1, x2: 21, y2: 31 }];
  project.board.signals[0].polygons = [polygon];
  assert.equal(computeCopperPours(project.board, libraries).pours[0].islands.length, 1);
  polygon.orphans = true;
  assert.equal(computeCopperPours(project.board, libraries).pours[0].islands.length, 2);
  project.hasSchematic = true;
  assert.equal(syncSchematicToBoard(project, libraries).board.signals[0].polygons.length, 1);
});

test('overlapping ground polygons retain connected extensions independently of polygon order', () => {
  const { project, libraries, polygon } = fixture();
  project.board.signals[0].polygons = [
    { ...polygon, id: 'extension', vertices: box(14, 12, 26, 18) },
    { ...polygon, id: 'anchor', vertices: box(5, 12, 16, 18) },
  ];
  assert.equal(contains(pathsOf(computeCopperPours(project.board, libraries)), 24, 15), true);
  project.board.signals[0].polygons.reverse();
  assert.equal(contains(pathsOf(computeCopperPours(project.board, libraries)), 24, 15), true);
});

test('circular Dimension outlines and their inner cutouts constrain the copper pour', () => {
  const { project, libraries, polygon } = fixture();
  project.board.plainWires = [];
  project.board.plainCircles = [12, 2].map((radius, i) => ({ id: `outline${i}`, x: 20, y: 15, radius, width: 0, layer: 20 }));
  project.board.signals[0].polygons = [{ ...polygon, orphans: true }];
  const paths = pathsOf(computeCopperPours(project.board, libraries));
  assert.equal(contains(paths, 20, 15), false);
  assert.equal(contains(paths, 20, 20), true);
  assert.equal(contains(paths, 20, 26.8), false);
  assert.equal(contains(paths, 3, 3), false);
});

test('placed frame footprints supply the Dimension outline in negative coordinates on both copper layers', () => {
  for (const placement of [
    { x: -90, y: -22, rot: 0, mirrored: false, inside: [-70, -7], hole: [-80, -14], edge: [-89.8, -7] },
    { x: -50, y: -22, rot: 90, mirrored: false, inside: [-65, -2], hole: [-58, -12], edge: [-79.8, -2] },
    { x: -50, y: 18, rot: 90, mirrored: true, inside: [-65, -2], hole: [-58, 8], edge: [-79.8, -2] },
  ]) {
    const { project, libraries, polygon } = fixture();
    const frame = {
      ...libraries[0].packages.SMD, name: 'FRAME', smds: [],
      wires: box(0, 0, 40, 30).map((point, index, points) => ({
        id: `frame${index}`, layer: 20, width: 0,
        x1: point.x, y1: point.y, x2: points[(index + 1) % 4].x, y2: points[(index + 1) % 4].y,
      })),
      circles: [{ x: 10, y: 8, radius: 2, width: 0, layer: 20 }],
    };
    libraries[0].packages.FRAME = frame;
    project.board.plainWires = [];
    project.board.elements = [{ id: 'frame', name: 'FRAME1', library: 'test', packageName: 'FRAME', ...placement }];
    project.board.signals[0].contactrefs = [];
    project.board.signals[0].vias = [{
      id: 'ground', x: placement.inside[0], y: placement.inside[1], diameter: 1, drill: 0.6, extent: '1-16',
    }];
    project.board.signals[0].polygons = [
      { ...polygon, id: 'top', vertices: box(-93.345, -23.495, 9.525, 66.675) },
      { ...polygon, id: 'bottom', layer: 16, vertices: box(-92.71, -22.86, 10.16, 67.31).reverse() },
    ];
    const result = computeCopperPours(project.board, libraries, project);
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.warnings, []);
    for (const pour of result.pours) {
      const paths = pour.islands.flat();
      assert.equal(contains(paths, ...placement.inside), true);
      assert.equal(contains(paths, ...placement.hole), false);
      assert.equal(contains(paths, ...placement.edge), false);
      assert.equal(contains(paths, 2, 15), false);
    }
    project.board.plainCircles = [{ x: -70, y: -12, radius: 1, width: 0, layer: 20 }];
    const withPlainCutout = computeCopperPours(project.board, libraries, project);
    assert.deepEqual(withPlainCutout.warnings, []);
    assert.equal(contains(pathsOf(withPlainCutout), -70, -12), false);
    assert.equal(contains(pathsOf(withPlainCutout), ...placement.inside), true);
  }
});

test('an open Dimension in a footprint blocks pouring instead of using a synthetic board rectangle', () => {
  const { project, libraries, polygon } = fixture();
  project.board.plainWires = [];
  libraries[0].packages.SMD.wires = [{ id: 'open', layer: 20, width: 0, x1: 0, y1: 0, x2: 5, y2: 0 }];
  project.board.signals[0].polygons = [{ ...polygon, orphans: true }];
  const result = computeCopperPours(project.board, libraries);
  assert.equal(result.pours.length, 0);
  assert.match(result.errors.join(' '), /Dimension/);
});

test('footprint Dimension arcs and rotated rectangular cutouts follow the placed frame transform', () => {
  const { project, libraries, polygon } = fixture();
  project.board.plainWires = [];
  project.board.elements = [{
    id: 'frame', name: 'FRAME1', library: 'test', packageName: 'SMD', x: -60, y: -10, rot: 90, mirrored: true,
  }];
  const pkg = libraries[0].packages.SMD;
  pkg.smds = [];
  pkg.wires = [
    { id: 'arc1', layer: 20, width: 0, x1: -12, y1: 0, x2: 12, y2: 0, curve: 180 },
    { id: 'arc2', layer: 20, width: 0, x1: 12, y1: 0, x2: -12, y2: 0, curve: 180 },
  ];
  pkg.rects = [{ layer: 20, x1: -4, y1: -1, x2: 4, y2: 1, rot: 45 }];
  project.board.signals[0].contactrefs = [];
  project.board.signals[0].vias = [{ id: 'ground', x: -60, y: -2, diameter: 1, drill: 0.6, extent: '1-16' }];
  project.board.signals[0].polygons = [{ ...polygon, vertices: box(-80, -30, -40, 10) }];
  const result = computeCopperPours(project.board, libraries, project);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);
  const paths = pathsOf(result);
  assert.equal(contains(paths, -65, -10), true);
  assert.equal(contains(paths, -71.8, -10), false);
  assert.equal(contains(paths, -62, -12), false);
  assert.equal(contains(paths, -58, -12), true);
});

test('outline Gerber includes transformed footprint Dimension and Milling geometry', () => {
  const { project, libraries } = fixture();
  project.board.plainWires = [];
  project.board.elements = [{ id: 'frame', name: 'FRAME1', library: 'test', packageName: 'SMD',
    x: -40, y: -20, rot: 90, mirrored: true }];
  const pkg = libraries[0].packages.SMD;
  pkg.wires = [
    { layer: 20, x1: 0, y1: 0, x2: 10, y2: 0, width: 0.1 },
    { layer: 46, x1: 0, y1: 5, x2: 10, y2: 5, width: 0.1 },
    { layer: 21, x1: 0, y1: 0, x2: 20, y2: 0, width: 0.1 },
  ];
  pkg.circles = [{ layer: 20, x: 5, y: 5, radius: 1, width: 0.1 }];
  pkg.rects = [{ layer: 20, x1: 1, y1: 1, x2: 3, y2: 2 }];
  const gerber = generateGerberLayer(project, libraries, 20);
  assert.match(gerber, /X-400000Y-200000D02\*\nX-400000Y-300000D01\*/);
  assert.match(gerber, /X-450000Y-200000D02\*\nX-450000Y-300000D01\*/);
  assert.match(gerber, /X-440000Y-250000D02\*/);
  assert.match(gerber, /X-410000Y-210000D02\*\nX-410000Y-230000D01\*/);
  assert.doesNotMatch(gerber, /Y-400000D01\*/);
});

test('hatch bars obey the DRC minimum width even when the imported polygon width is smaller', () => {
  const { project, libraries, polygon } = fixture();
  project.board.drc.minTraceWidthMm = 0.6;
  project.board.signals[0].polygons = [{ ...polygon, width: 0.1, spacing: 2, pour: 'hatch', orphans: true }];
  const paths = pathsOf(computeCopperPours(project.board, libraries));
  assert.equal(contains(paths, 10.65, 15), true);
  assert.equal(contains(paths, 10.75, 15), false);
});

test('plane isolation honors net-class pairs, per-net overrides and copper-object clearance matrices', () => {
  const { project, libraries, polygon } = fixture();
  project.netClasses = [
    { id: 0, name: 'default', widthMm: 0.2, clearanceMm: 0.2 },
    { id: 1, name: 'isolated', widthMm: 0.3, clearanceMm: 0.8 },
  ];
  project.classClearanceMatrix = { '0:1': 1.2 };
  project.netRuleOverrides = { OTHER: { netClassId: 1 } };
  project.board.drc.clearanceMatrix = { wireViaMm: 1.8 };
  project.board.signals[0].polygons = [{ ...polygon, orphans: true }];
  project.board.signals.push({ name: 'OTHER', contactrefs: [], polygons: [],
    wires: [{ id: 'foreign', x1: 20, y1: 4, x2: 20, y2: 26, width: 0.5, layer: 1 }],
    vias: [{ id: 'foreign-via', x: 27, y: 10, drill: 0.4, diameter: 1, extent: '1-16' }],
  });
  let paths = pathsOf(computeCopperPours(project.board, libraries, project));
  assert.equal(contains(paths, 21.4, 15), false);
  assert.equal(contains(paths, 21.5, 15), true);
  assert.equal(contains(paths, 29.2, 10), false);
  assert.equal(contains(paths, 29.4, 10), true);
  project.netRuleOverrides.OTHER.clearanceMm = 1.5;
  paths = pathsOf(computeCopperPours(project.board, libraries, project));
  assert.equal(contains(paths, 21.6, 15), false);
  assert.equal(contains(paths, 21.9, 15), true);
});

test('Gerber copper contains the computed clearances and cutouts, not the raw polygon outline', () => {
  const { project, libraries, polygon } = fixture();
  project.board.signals[0].polygons = [polygon, { ...polygon, id: 'cut', pour: 'cutout', vertices: box(18, 12, 22, 18) }];
  const gerber = generateGerberLayer(project, libraries, 1);
  let clear = false, drawing = false, contour = [], material = [];
  for (const line of gerber.split('\n')) {
    if (line === '%LPC*%') clear = true;
    if (line === '%LPD*%') clear = false;
    if (line === 'G36*') { drawing = true; contour = []; }
    const coord = /^X(-?\d+)Y(-?\d+)D0[12]\*$/.exec(line);
    if (drawing && coord) contour.push({ X: Number(coord[1]) * 10, Y: Number(coord[2]) * 10 });
    if (line === 'G37*') {
      const engine = new Clipper.Clipper(), next = [];
      if (clear) { engine.AddPaths(material, Clipper.PolyType.ptSubject, true); engine.AddPath(contour, Clipper.PolyType.ptClip, true); }
      else engine.AddPaths([...material, contour], Clipper.PolyType.ptSubject, true);
      engine.Execute(clear ? Clipper.ClipType.ctDifference : Clipper.ClipType.ctUnion, next, Clipper.PolyFillType.pftNonZero, Clipper.PolyFillType.pftNonZero);
      material = next; drawing = false;
    }
  }
  assert.equal(contains(material, 20, 15), false);
  assert.equal(contains(material, 10, 10), true);
  assert.equal(contains(material, 0.2, 15), false);
});

test('regional rules reserve trace width locally, prohibit the full via body and report imported violations', () => {
  const { project, libraries } = fixture();
  project.board.plainPolygons = [{ id: 'limits', layer: 201, width: 0.1, isolate: 0, vertices: box(16, 0, 24, 30), routingRules: { noVias: true, minWidthMm: 0.8 } }];
  const wire = { id: 'wire', x1: 8, y1: 15, x2: 32, y2: 15, width: 0.25, layer: 1 };
  const segments = applyRegionalWidths(project.board, wire);
  assert.equal(segments[0].width, 0.25);
  assert.ok(segments.some(segment => segment.width === 0.8));
  assert.ok(segments.every(segment => segment.width >= regionalMinWidth(project.board, segment)));
  assert.ok(findViaRoutingRegion(project.board, { x: 15.8, y: 15, diameter: 0.9 }));
  project.board.signals[0].wires = [wire];
  assert.ok(runDrc(project, libraries).some(v => v.code === 'DRC-LIMITS'));
  project.board.signals[0].wires = [];
  const routed = runSmartAutorouterSync(project, libraries, { effort: 'low', routingGridMm: 0.5, topDirection: 'any', bottomDirection: 'off', activeCopperLayers: [1], optimizeTraces: false });
  assert.equal(routed.unroutedCount, 0);
  assert.ok(routed.project.board.signals[0].wires.some(wire => wire.width >= 0.8));
  assert.equal(runDrc(routed.project, libraries).filter(v => v.code === 'DRC-LIMITS').length, 0);
});

test('a no-via routing area prevents the autorouter from bridging opposite-side SMDs', () => {
  const { project, libraries } = fixture();
  project.board.elements[1].mirrored = true;
  project.board.plainPolygons = [{ id: 'limits', layer: 205, width: 0.1, isolate: 0, vertices: box(0, 0, 40, 30), routingRules: { noVias: true } }];
  const result = runSmartAutorouterSync(project, libraries, { effort: 'low', routingGridMm: 0.5, topDirection: 'any', bottomDirection: 'any', optimizeTraces: false });
  assert.equal(result.viaCount, 0);
  assert.equal(result.unroutedCount, 1);
});

test('a local hand-drawn preference produces connected curves while global routing remains standard', () => {
  const { project, libraries } = fixture();
  project.board.plainPolygons = [{ id: 'style', layer: 202, width: 0.1, isolate: 0, vertices: box(10, 12, 16, 18), routingRules: { noVias: false, traceStyle: 'hand_drawn' } }];
  const result = runSmartAutorouterSync(project, libraries, { traceStyle: 'standard', effort: 'low', routingGridMm: 0.5, topDirection: 'any', bottomDirection: 'off', activeCopperLayers: [1], optimizeTraces: false });
  assert.equal(result.unroutedCount, 0);
  assert.ok(result.project.board.signals[0].wires.some(wire => wire.curve));
  assert.ok(result.project.board.signals[0].wires.some(wire => !wire.curve && Math.min(wire.x1, wire.x2) > 17));
  assert.equal(computeAirwires(result.project.board, libraries).length, 0);
});

test('tiled minimum-feature opening removes thin copper across seams without filling holes', () => {
  // Thin bridge from x=4 to 8, including the tile boundary x=6; two clearance holes.
  const body = clipCopper([copperPath(box(0,0,4,8)), copperPath(box(4,3.95,8,4.05)), copperPath(box(8,0,12,8))]);
  const fill = subtractCopper(body, [copperPath(box(1,1,2,2)), copperPath(box(9,5,10,6))]);
  const global = filterMinimumCopperFeature(fill, 0.18);
  const tiled = filterMinimumCopperFeature(fill, 0.18, 3);
  assert.equal(subtractCopper(tiled, fill).length, 0);
  assert.equal(intersectCopper(tiled, [copperPath(box(5,3.98,7,4.02))]).length, 0);
  const area = paths => Math.abs(paths.reduce((sum,p)=>sum+Clipper.Clipper.Area(p),0))/1e10;
  assert.ok(area(subtractCopper(global,tiled)) + area(subtractCopper(tiled,global)) < 0.025);
});

test('large copper overlap shortcut cannot bridge an isolated hole or falsely count edge touch', () => {
  const ring = subtractCopper([copperPath(box(0,0,10,10))],[copperPath(box(2,2,8,8))]);
  const inHole = [copperPath(box(3,3,7,7))];
  const onCopper = [copperPath(box(0.5,0.5,1,1))];
  const crossing = [copperPath(box(1.9,3,2.1,7))];
  assert.equal(copperHasAreaOverlap(inHole, ring), false);
  assert.equal(copperHasAreaOverlap(onCopper, ring), true);
  assert.equal(copperHasAreaOverlap(crossing, ring), true);
  assert.equal(copperHasAreaOverlap([copperPath(box(10,0,11,1))], ring), false);
});
test('wire-via DRC identifies both copper participants, including a via on another signal', () => {
  const {project,libraries} = fixture();
  project.board.elements = [];
  project.board.signals = [
    {name:'FIXED',contactrefs:[],polygons:[],vias:[],wires:[{id:'fixed_trace',x1:5,y1:5,x2:20,y2:5,width:0.254,layer:1}]},
    {name:'NEW',contactrefs:[],polygons:[],wires:[],vias:[{id:'new_via',x:10,y:5.2,drill:0.4,diameter:0.8,extent:'1-16',shape:'round'}]},
  ];
  const finding = analyzeDrc(project,libraries).violations.find(v => v.code==='DRC-CLR-WV'||v.code==='DRC-CLASS-CLR');
  assert.ok(finding);
  assert.deepEqual(finding.copperObjects, [
    {signal:'FIXED',kind:'wire',id:'fixed_trace'},{signal:'NEW',kind:'via',id:'new_via'},
  ]);
});
