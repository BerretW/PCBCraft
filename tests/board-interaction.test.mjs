import assert from 'node:assert/strict';
import test from 'node:test';
import { createSampleProject } from '../src/data/sampleProject.ts';
import { boardPrimitiveLayer, boardRectangleVertices, hitBoardPrimitive, transformBoardPrimitives } from '../src/engine/boardInteraction.ts';
import { computeEagleArcPoints, moveBoardGroupContinuous } from '../src/engine/eagleCadOps.ts';

function fixture() {
  const board = createSampleProject().board;
  board.elements = []; board.plainWires = []; board.plainTexts = [];
  board.plainRects = []; board.plainCircles = []; board.plainPolygons = []; board.holes = [];
  const polygon = { id: 'top', layer: 1, width: 0.254, isolate: 0.4, thermals: false, orphans: true,
    vertices: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] };
  board.signals = [{ name: 'GND', contactrefs: [], wires: [], vias: [], polygons: [polygon, { ...polygon, id: 'bottom', layer: 16 }] }];
  return board;
}
const pick = (board, x, y, active = 1, visible = () => true) => hitBoardPrimitive(board, { x, y }, 20, active, visible);
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`);

test('polygon picking distinguishes vertices and the closing edge, not its interior, and resolves overlapping layers', () => {
  const board = fixture();
  assert.deepEqual(pick(board, 0, 5).vertexIndices, [3, 0]);
  assert.deepEqual(pick(board, 0, 0).vertexIndices, [0]);
  assert.equal(pick(board, 5, 5), null);
  assert.equal(pick(board, 5, 0, 16).target.id, 'bottom');
  assert.equal(pick(board, 5, 0, 1, layer => layer !== 1).target.id, 'bottom');
  assert.equal(pick(board, 5, 0, 1, () => false), null);
});

test('edge and vertex movement preserves polygon settings, other vertices and net membership; whole movement remains supported', () => {
  const board = fixture(), original = structuredClone(board);
  const moved = moveBoardGroupContinuous(board, [], [], [], false, [], {
    signalPolygons: [{ signal: 'GND', polygonId: 'top', dx: -2, dy: 3, vertexIndices: [3, 0] }],
  });
  assert.deepEqual(moved.signals[0].polygons[0], { ...original.signals[0].polygons[0],
    vertices: [{ x: -2, y: 3 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: -2, y: 13 }] });
  assert.deepEqual(moved.signals[0].polygons[1], original.signals[0].polygons[1]);
  assert.deepEqual(board, original);
  board.plainPolygons = [{ ...board.signals[0].polygons[0], id: 'zone', layer: 43 }];
  const vertex = moveBoardGroupContinuous(board, [], [], [], true, [], {
    plainPolygons: [{ id: 'zone', dx: 1, dy: 2, vertexIndices: [2] }],
  });
  assert.deepEqual(vertex.plainPolygons[0].vertices, [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 11, y: 12 }, { x: 0, y: 10 }]);
  const whole = moveBoardGroupContinuous(board, [], [], [], false, [], {
    signalPolygons: [{ signal: 'GND', polygonId: 'bottom', dx: 2, dy: -1 }],
  });
  assert.deepEqual(whole.signals[0].polygons[1].vertices[3], { x: 2, y: 9 });
});

test('curved wires and rotated rectangle borders are selectable without selecting their chord or interior', () => {
  const board = fixture(); board.signals = [];
  board.plainWires = [{ id: 'arc', layer: 20, x1: 0, y1: 0, x2: 10, y2: 0, curve: 180, width: 0.1 }];
  const midpoint = computeEagleArcPoints(0, 0, 10, 0, 180, 64)[32];
  assert.equal(pick(board, midpoint.x, midpoint.y).target.id, 'arc');
  assert.equal(pick(board, 5, 0), null);
  board.plainWires = [];
  board.plainRects = [{ id: 'rotated', layer: 41, x1: -4, y1: -1, x2: 4, y2: 1, rot: 90 }];
  assert.equal(pick(board, 0, 4).target.id, 'rotated');
  assert.equal(pick(board, 4, 0), null);
  assert.equal(pick(board, 0, 0), null);
});

test('vias and holes are independently selectable and movable and respect visibility', () => {
  const board = fixture();
  board.signals[0].vias = [{ id: 'v', x: 4, y: 4, diameter: 1, drill: 0.4, extent: '1-16' }];
  board.holes = [{ id: 'h', x: 7, y: 7, drill: 1 }];
  assert.equal(pick(board, 4, 4).target.kind, 'via');
  assert.equal(pick(board, 7, 7).target.kind, 'hole');
  assert.equal(pick(board, 7, 7, 1, l => l !== 45), null);
  const moved = moveBoardGroupContinuous(board, [], [], [], false, [], {
    vias: [{ signal: 'GND', viaId: 'v', dx: 1, dy: -1 }], holes: [{ id: 'h', dx: -1, dy: 2 }],
  });
  assert.deepEqual(moved.holes[0], { ...board.holes[0], x: 6, y: 9 });
  assert.deepEqual(moved.signals[0].vias[0], { ...board.signals[0].vias[0], x: 5, y: 3 });
});

test('group transforms preserve electrical data and reflect layers, arcs, blind-via extent and smashed attributes', () => {
  const board = fixture();
  board.plainWires = [{ id: 'arc', x1: 2, y1: 0, x2: 4, y2: 2, width: 0.3, layer: 21, curve: 90 }];
  board.signals[0].vias = [{ id: 'v', x: 3, y: 4, drill: 0.4, diameter: 1, extent: '1-2' }];
  board.signals[0].wires = [{ ...board.plainWires[0], id: 'trace', layer: 1 }];
  board.elements = [{ id: 'part', name: 'U1', library: 'test', packageName: 'p', value: 'test',
    x: 2, y: 2, rot: 90, mirrored: false, smashed: true, attributes: [{ name: 'NAME', value: 'U1', x: 3, y: 2, size: 1, layer: 25, rot: 0 }] }];
  const targets = [{ kind: 'polygon', id: 'top', signal: 'GND' }, { kind: 'via', id: 'v', signal: 'GND' },
    { kind: 'trace', id: 'trace', signal: 'GND' }, { kind: 'wire', id: 'arc' }, { kind: 'element', id: 'U1' }];
  const rotated = transformBoardPrimitives(board, targets, 'rotate', { x: 0, y: 0 });
  near(rotated.signals[0].polygons[0].vertices[1].y, 10);
  near(rotated.elements[0].attributes[0].x, -2);
  near(rotated.elements[0].attributes[0].y, 3);
  assert.equal(rotated.elements[0].rot, 180);
  const mirrored = transformBoardPrimitives(board, targets, 'mirror', { x: 0, y: 0 });
  assert.equal(mirrored.signals[0].polygons[0].layer, 16);
  assert.equal(mirrored.signals[0].polygons[0].isolate, 0.4);
  assert.equal(mirrored.signals[0].vias[0].extent, '15-16');
  assert.equal(mirrored.signals[0].wires[0].curve, -90);
  assert.equal(mirrored.plainWires[0].layer, 22);
  assert.equal(mirrored.elements[0].attributes[0].layer, 26);
  assert.equal(mirrored.elements[0].mirrored, true);
  assert.equal(boardPrimitiveLayer(mirrored, { kind: 'polygon', id: 'top', signal: 'GND' }), 16);
  assert.equal(boardPrimitiveLayer(board, { kind: 'polygon', id: 'top', signal: 'another-net' }), undefined);
  board.elements[0].locked = true;
  assert.deepEqual(transformBoardPrimitives(board, [{ kind: 'element', id: 'U1' }], 'rotate', { x: 0, y: 0 }).elements[0], board.elements[0]);
});

test('legacy rectangles and circles without IDs move using the same fallback IDs as selection', () => {
  const board = fixture();
  board.plainRects = [{ x1: 20, y1: 0, x2: 24, y2: 2, layer: 41 }];
  board.plainCircles = [{ x: 30, y: 5, radius: 2, layer: 20, width: 0.1 }];
  assert.equal(pick(board, 20, 1).target.id, 'bpr_0');
  assert.equal(pick(board, 32, 5).target.id, 'bpc_0');
  const moved = moveBoardGroupContinuous(board, [], [], [], false, [], {
    plainRects: [{ id: 'bpr_0', dx: 2, dy: 3 }], plainCircles: [{ id: 'bpc_0', dx: -1, dy: 1 }],
  });
  assert.equal(moved.plainRects[0].x1, 22);
  assert.equal(moved.plainCircles[0].x, 29);
});

test('mechanical shapes and text transform together, including rotated rectangle corners and regional rules', () => {
  const board = fixture();
  board.plainRects = [{ id: 'rect', x1: 2, y1: 3, x2: 8, y2: 5, rot: 30, layer: 41 }];
  board.plainCircles = [{ id: 'circle', x: 4, y: 3, radius: 2, width: 0.1, layer: 21 }];
  board.plainTexts = [{ id: 'text', x: 2, y: 4, size: 1, text: 'Example', layer: 21, rot: 30, mirrored: false }];
  board.plainPolygons = [{ ...board.signals[0].polygons[0], id: 'zone', layer: 201, routingRules: { noVias: true } }];
  board.holes = [{ id: 'hole', x: 5, y: 2, drill: 1 }];
  const targets = [{ kind: 'rect', id: 'rect' }, { kind: 'circle', id: 'circle' }, { kind: 'text', id: 'text' },
    { kind: 'polygon', id: 'zone' }, { kind: 'hole', id: 'hole' }];
  for (const operation of ['rotate', 'mirror']) {
    const transformed = transformBoardPrimitives(board, targets, operation, { x: 0, y: 0 });
    const expectedCorners = boardRectangleVertices(board.plainRects[0]).map(p => operation === 'rotate'
      ? { x: -p.y, y: p.x } : { x: -p.x, y: p.y });
    const actualCorners = boardRectangleVertices(transformed.plainRects[0]);
    expectedCorners.forEach(p => assert.ok(actualCorners.some(a => Math.hypot(p.x - a.x, p.y - a.y) < 1e-8)));
    assert.deepEqual(transformed.plainPolygons[0].routingRules, { noVias: true });
    assert.equal(transformed.plainCircles[0].radius, 2);
    near(transformed.holes[0].x, operation === 'rotate' ? -2 : -5);
    near(transformed.plainTexts[0].rot, operation === 'rotate' ? 120 : -30);
    assert.equal(transformed.plainTexts[0].layer, operation === 'rotate' ? 21 : 22);
  }
});
