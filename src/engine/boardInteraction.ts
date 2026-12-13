import type { EagleBoard, EaglePolygon, EagleRect } from '../types/eagle';
import { computeEagleArcPoints, transformPoint } from './eagleCadOps';

type Point = { x: number; y: number };
export type BoardPrimitiveRef =
  | { kind: 'polygon'; id: string; signal?: string }
  | { kind: 'via' | 'trace'; id: string; signal: string }
  | { kind: 'wire' | 'rect' | 'circle' | 'hole' | 'text' | 'element'; id: string }
  | { kind: 'attribute'; id: string; elementName: string };
export interface BoardPrimitiveHit {
  target: BoardPrimitiveRef;
  layer: number;
  distance: number;
  vertexIndices?: number[];
}

export function boardPrimitiveLayer(board: EagleBoard, target: BoardPrimitiveRef): number | undefined {
  switch (target.kind) {
    case 'element': { const e = board.elements.find(e => e.name === target.id); return e ? e.mirrored ? 16 : 1 : undefined; }
    case 'attribute': {
      const element = board.elements.find(e => e.name === target.elementName);
      return element?.attributes?.find(a => a.name === target.id)?.layer ??
        (element && /^(NAME|VALUE)$/i.test(target.id) ? (target.id.toUpperCase() === 'NAME' ? 25 : 27) + Number(element.mirrored) : undefined);
    }
    case 'text': return board.plainTexts.find(t => t.id === target.id)?.layer;
    case 'polygon': return target.signal === undefined ? board.plainPolygons?.find(p => p.id === target.id)?.layer
      : board.signals.find(s => s.name === target.signal)?.polygons.find(p => p.id === target.id)?.layer;
    case 'trace': return board.signals.find(s => s.name === target.signal)?.wires.find(w => w.id === target.id)?.layer;
    case 'via': return board.signals.find(s => s.name === target.signal)?.vias.some(v => v.id === target.id) ? 18 : undefined;
    case 'hole': return board.holes.some(h => h.id === target.id) ? 45 : undefined;
    case 'wire': return board.plainWires.find(w => w.id === target.id)?.layer;
    case 'rect': return board.plainRects?.find((r, i) => (r.id || `bpr_${i}`) === target.id)?.layer;
    case 'circle': return board.plainCircles?.find((c, i) => (c.id || `bpc_${i}`) === target.id)?.layer;
  }
}

function segmentDistance(point: Point, a: Point, b: Point) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy);
}

export function boardRectangleVertices(rect: EagleRect): Point[] {
  const cx = (rect.x1 + rect.x2) / 2, cy = (rect.y1 + rect.y2) / 2;
  return [{ x: rect.x1, y: rect.y1 }, { x: rect.x2, y: rect.y1 }, { x: rect.x2, y: rect.y2 }, { x: rect.x1, y: rect.y2 }]
    .map(p => transformPoint(p.x - cx, p.y - cy, cx, cy, rect.rot || 0));
}

export function hitBoardPrimitive(
  board: EagleBoard, point: Point, scale: number, activeLayer: number, visible: (layer: number) => boolean
): BoardPrimitiveHit | null {
  const tolerance = 8 / scale;
  const hits: BoardPrimitiveHit[] = [];
  const add = (target: BoardPrimitiveRef, layer: number, distance: number, vertexIndices?: number[]) => {
    if (visible(layer) && distance <= tolerance) hits.push({ target, layer, distance, vertexIndices });
  };
  const polygon = (poly: EaglePolygon, signal?: string) => {
    if (poly.vertices.length < 3 || !visible(poly.layer)) return;
    let vertex = -1, vertexDistance = Infinity, edge = -1, edgeDistance = Infinity;
    poly.vertices.forEach((a, index, vertices) => {
      const d = Math.hypot(point.x - a.x, point.y - a.y);
      if (d < vertexDistance) { vertex = index; vertexDistance = d; }
      const distance = segmentDistance(point, a, vertices[(index + 1) % vertices.length]);
      if (distance < edgeDistance) { edge = index; edgeDistance = distance; }
    });
    const atVertex = vertexDistance <= 6 / scale;
    add({ kind: 'polygon', id: poly.id, signal }, poly.layer, atVertex ? vertexDistance : edgeDistance,
      atVertex ? [vertex] : [edge, (edge + 1) % poly.vertices.length]);
  };
  for (const signal of board.signals) {
    signal.polygons.forEach(poly => polygon(poly, signal.name));
    for (const via of signal.vias) add({ kind: 'via', id: via.id, signal: signal.name }, 18,
      Math.max(0, Math.hypot(point.x - via.x, point.y - via.y) - via.diameter / 2));
  }
  (board.plainPolygons || []).forEach(poly => polygon(poly));
  for (const wire of board.plainWires) {
    const points = computeEagleArcPoints(wire.x1, wire.y1, wire.x2, wire.y2, wire.curve, 64);
    let distance = Infinity;
    for (let i = 1; i < points.length; i++) distance = Math.min(distance, segmentDistance(point, points[i - 1], points[i]));
    add({ kind: 'wire', id: wire.id }, wire.layer, Math.max(0, distance - wire.width / 2));
  }
  for (const [index, rect] of (board.plainRects || []).entries()) {
    const vertices = boardRectangleVertices(rect);
    add({ kind: 'rect', id: rect.id || `bpr_${index}` }, rect.layer,
      Math.min(...vertices.map((a, i) => segmentDistance(point, a, vertices[(i + 1) % 4]))));
  }
  for (const [index, circle] of (board.plainCircles || []).entries()) add(
    { kind: 'circle', id: circle.id || `bpc_${index}` }, circle.layer,
    Math.abs(Math.hypot(point.x - circle.x, point.y - circle.y) - circle.radius));
  for (const hole of board.holes) add({ kind: 'hole', id: hole.id }, 45,
    Math.max(0, Math.hypot(point.x - hole.x, point.y - hole.y) - hole.drill / 2));
  hits.sort((a, b) => a.distance - b.distance || Number(b.layer === activeLayer) - Number(a.layer === activeLayer));
  return hits[0] || null;
}

export function transformBoardPrimitives(
  board: EagleBoard, targets: BoardPrimitiveRef[], operation: 'rotate' | 'mirror', origin: Point
): EagleBoard {
  const keys = new Set(targets.map(target => JSON.stringify([target.kind, target.id, 'signal' in target ? target.signal : undefined])));
  const attributes = new Set(targets.filter(t => t.kind === 'attribute').map(t => JSON.stringify([t.elementName, t.id])));
  const selected = (kind: BoardPrimitiveRef['kind'], id: string, signal?: string) => keys.has(JSON.stringify([kind, id, signal]));
  const mirrored = operation === 'mirror';
  const point = (p: Point) => transformPoint(p.x - origin.x, p.y - origin.y, origin.x, origin.y, mirrored ? 0 : 90, mirrored);
  const layer = (value: number) => {
    if (!mirrored) return value;
    if (value >= 1 && value <= 16) return 17 - value;
    for (const [top, bottom] of [[21, 22], [25, 26], [27, 28], [29, 30], [31, 32], [35, 36], [39, 40], [41, 42], [51, 52]]) {
      if (value === top) return bottom;
      if (value === bottom) return top;
    }
    return value;
  };
  const polygon = (p: EaglePolygon) => ({ ...p, layer: layer(p.layer), vertices: p.vertices.map(v => ({ ...v, ...point(v) })) });
  const text = <T extends Point & { layer: number; rot?: number; mirrored?: boolean }>(t: T): T =>
    ({ ...t, ...point(t), layer: layer(t.layer), rot: mirrored ? -(t.rot || 0) : (t.rot || 0) + 90, mirrored: mirrored ? !t.mirrored : t.mirrored });
  const wire = <T extends EagleBoard['plainWires'][number]>(w: T): T => {
    const a = point({ x: w.x1, y: w.y1 }), b = point({ x: w.x2, y: w.y2 });
    return { ...w, layer: layer(w.layer), x1: a.x, y1: a.y, x2: b.x, y2: b.y, curve: mirrored && w.curve ? -w.curve : w.curve };
  };
  return {
    ...board,
    elements: board.elements.map(e => {
      const whole = selected('element', e.name) && !e.locked;
      return {
        ...e,
        ...(whole ? { ...point(e), rot: mirrored ? -e.rot : (e.rot + 90) % 360, mirrored: mirrored ? !e.mirrored : e.mirrored } : {}),
        attributes: e.attributes?.map(a => whole || !e.locked && attributes.has(JSON.stringify([e.name, a.name])) ? text(a) : a),
      };
    }),
    plainTexts: board.plainTexts.map(t => selected('text', t.id) ? text(t) : t),
    plainWires: board.plainWires.map(w => selected('wire', w.id) ? wire(w) : w),
    plainRects: board.plainRects?.map((r, i) => {
      if (!selected('rect', r.id || `bpr_${i}`)) return r;
      const a = point({ x: r.x1, y: r.y1 }), b = point({ x: r.x2, y: r.y2 });
      return { ...r, layer: layer(r.layer), x1: a.x, y1: a.y, x2: b.x, y2: b.y, rot: mirrored ? -(r.rot || 0) : r.rot };
    }),
    plainCircles: board.plainCircles?.map((c, i) => selected('circle', c.id || `bpc_${i}`) ? { ...c, ...point(c), layer: layer(c.layer) } : c),
    plainPolygons: board.plainPolygons?.map(p => selected('polygon', p.id) ? polygon(p) : p),
    holes: board.holes.map(h => selected('hole', h.id) ? { ...h, ...point(h) } : h),
    signals: board.signals.map(s => ({
      ...s,
      wires: s.wires.map(w => selected('trace', w.id, s.name) ? wire(w) : w),
      polygons: s.polygons.map(p => selected('polygon', p.id, s.name) ? polygon(p) : p),
      vias: s.vias.map(v => {
        if (!selected('via', v.id, s.name)) return v;
        const [start, end] = v.extent.split('-').map(Number);
        return { ...v, ...point(v), extent: mirrored ? `${17 - end}-${17 - start}` : v.extent };
      }),
    })),
  };
}
