import ClipperLib from 'clipper-lib';
import type { EagleBoard, EagleCircle, EagleLibrary, EagleProject, EagleRect, EagleVia, EagleWire } from '../types/eagle';
import { collectBoardRestrictZones, computeEagleArcPoints, findPackage, transformPoint } from './eagleCadOps';
import { getClassPairClearanceMm, resolveDrcClearanceMatrix, resolveSignalRules } from './netRules';

export type CopperPaths = ClipperLib.Paths;
export const COPPER_SCALE = 100000;
type Point = { x: number; y: number };
const { Clipper, ClipperOffset, ClipType, PolyType, PolyFillType, JoinType, EndType } = ClipperLib;

export function copperPath(points: Point[]): ClipperLib.Path {
  return points.map(({ x, y }) => ({ X: Math.round(x * COPPER_SCALE), Y: Math.round(y * COPPER_SCALE) }));
}

export function clipCopper(subject: CopperPaths, clip: CopperPaths = [], operation = ClipType.ctUnion): CopperPaths {
  if (!subject.length) return [];
  const engine = new Clipper();
  engine.StrictlySimple = true;
  engine.AddPaths(subject, PolyType.ptSubject, true);
  engine.AddPaths(clip, PolyType.ptClip, true);
  const result: CopperPaths = [];
  if (!engine.Execute(operation, result, PolyFillType.pftNonZero, PolyFillType.pftNonZero)) {
    throw new Error('Výpočet měděné plochy selhal.');
  }
  return result;
}

export const subtractCopper = (subject: CopperPaths, clip: CopperPaths) => clipCopper(subject, clip, ClipType.ctDifference);
export const intersectCopper = (subject: CopperPaths, clip: CopperPaths) => clipCopper(subject, clip, ClipType.ctIntersection);

export function offsetCopper(paths: CopperPaths, distance: number, open = false): CopperPaths {
  if (!paths.length) return [];
  const engine = new ClipperOffset(2, 0.001 * COPPER_SCALE);
  engine.AddPaths(paths, JoinType.jtRound, open ? EndType.etOpenRound : EndType.etClosedPolygon);
  const result: CopperPaths = [];
  engine.Execute(result, distance * COPPER_SCALE);
  return result;
}

function circle(x: number, y: number, radius: number): CopperPaths {
  return [copperPath(Array.from({ length: 64 }, (_, i) => ({
    x: x + radius * Math.cos(i * Math.PI / 32), y: y + radius * Math.sin(i * Math.PI / 32),
  })))];
}

function rectangle(x: number, y: number, rx: number, ry: number, rot = 0): CopperPaths {
  return [copperPath([[-rx, -ry], [rx, -ry], [rx, ry], [-rx, ry]]
    .map(([px, py]) => transformPoint(px, py, x, y, rot, false)))];
}

function viaCopper(via: EagleVia): CopperPaths {
  const r = via.diameter / 2;
  return via.shape === 'square' ? rectangle(via.x, via.y, r, r) : via.shape === 'octagon'
    ? [copperPath(Array.from({ length: 8 }, (_, i) => ({ x: via.x + r * Math.cos((i + 0.5) * Math.PI / 4), y: via.y + r * Math.sin((i + 0.5) * Math.PI / 4) })))]
    : circle(via.x, via.y, r);
}

export function viaLayers(extent: string): number[] {
  const match = /^(\d+)-(\d+)$/.exec(extent);
  if (!match) return [];
  const start = Number(match[1]), end = Number(match[2]);
  return start >= 1 && end <= 16 && start < end ? Array.from({ length: end - start + 1 }, (_, i) => start + i) : [];
}

export function wireCopper(wire: EagleWire): CopperPaths {
  return offsetCopper([copperPath(computeEagleArcPoints(wire.x1, wire.y1, wire.x2, wire.y2, wire.curve, 128))], Math.max(0.001, wire.width / 2), true);
}

export interface CopperContact {
  signal: string;
  layers: number[];
  paths: CopperPaths;
  x: number;
  y: number;
  end?: Point;
  padKey?: string;
  sourceId?: string;
  drill?: number;
  clearanceKind?: 'pad' | 'smd' | 'via';
}

export function collectCopperContacts(board: EagleBoard, libraries: EagleLibrary[]): CopperContact[] {
  const contacts: CopperContact[] = [];
  const nets = new Map<string, string>(board.signals.flatMap(signal => signal.contactrefs.map(ref => [`${ref.element}:${ref.pad}`, signal.name] as const)));
  const throughLayers = Array.from({ length: 16 }, (_, i) => i + 1);
  for (const element of board.elements) {
    const pkg = findPackage(libraries, element.library, element.packageName);
    if (!pkg) continue;
    for (const pad of [...pkg.pads, ...pkg.smds]) {
      const { x, y } = transformPoint(pad.x, pad.y, element.x, element.y, element.rot, element.mirrored);
      const rot = element.rot + (element.mirrored ? -(pad.rot || 0) : pad.rot || 0);
      const padKey = `${element.name}:${pad.name}`;
      const signal = nets.get(padKey) || '';
      if ('drill' in pad) {
        const r = Math.max(pad.diameter || pad.drill + 0.4, pad.drill) / 2;
        const paths = pad.shape === 'square' ? rectangle(x, y, r, r, rot)
          : pad.shape === 'long' ? offsetCopper([copperPath([
            transformPoint(-r, 0, x, y, rot, false), transformPoint(r, 0, x, y, rot, false),
          ])], r, true) : pad.shape === 'octagon' ? [copperPath(Array.from({ length: 8 }, (_, i) =>
            transformPoint(r * Math.cos((i + 0.5) * Math.PI / 4), r * Math.sin((i + 0.5) * Math.PI / 4), x, y, rot, false)))] : circle(x, y, r);
        contacts.push({ signal, x, y, paths, layers: throughLayers, padKey, drill: pad.drill, clearanceKind: 'pad' });
      } else {
        const layer = element.mirrored ? (pad.layer === 1 ? 16 : pad.layer === 16 ? 1 : pad.layer) : pad.layer;
        const rounding = Math.min(pad.dx, pad.dy) / 2 * (pad.roundness || 0) / 100;
        const paths = rounding > 0 ? offsetCopper(rectangle(x, y, Math.max(0.0001, pad.dx / 2 - rounding), Math.max(0.0001, pad.dy / 2 - rounding), rot), rounding)
          : rectangle(x, y, pad.dx / 2, pad.dy / 2, rot);
        contacts.push({ signal, x, y, paths, layers: [layer], padKey, clearanceKind: 'smd' });
      }
    }
    for (const hole of pkg.holes) {
      const { x, y } = transformPoint(hole.x, hole.y, element.x, element.y, element.rot, element.mirrored);
      contacts.push({ signal: '', x, y, paths: circle(x, y, hole.drill / 2), layers: throughLayers, drill: hole.drill });
    }
  }
  for (const signal of board.signals) {
    for (const wire of signal.wires.filter(wire => wire.layer >= 1 && wire.layer <= 16)) {
      contacts.push({ signal: signal.name, sourceId: wire.id, x: wire.x1, y: wire.y1, end: { x: wire.x2, y: wire.y2 }, paths: wireCopper(wire), layers: [wire.layer] });
    }
    for (const via of signal.vias) {
      contacts.push({ signal: signal.name, sourceId: via.id, x: via.x, y: via.y, paths: viaCopper(via), layers: viaLayers(via.extent), drill: via.drill, clearanceKind: 'via' });
    }
  }
  return contacts;
}

export function boardOutline(board: EagleBoard, libraries: EagleLibrary[], fallback = true): CopperPaths {
  const loops: CopperPaths = (board.plainPolygons || []).filter(shape => shape.layer === 20).map(shape => copperPath(shape.vertices));
  const remaining: Point[][] = [];
  const addShapes = (
    wires: EagleWire[], rects: EagleRect[], circles: EagleCircle[],
    toBoard: (point: Point) => Point = point => point
  ) => {
    for (const wire of wires.filter(shape => shape.layer === 20)) {
      remaining.push(computeEagleArcPoints(wire.x1, wire.y1, wire.x2, wire.y2, wire.curve, 128).map(toBoard));
    }
    for (const rect of rects.filter(shape => shape.layer === 20)) {
      const cx = (rect.x1 + rect.x2) / 2, cy = (rect.y1 + rect.y2) / 2;
      const rx = Math.abs(rect.x2 - rect.x1) / 2, ry = Math.abs(rect.y2 - rect.y1) / 2;
      loops.push(copperPath([[-rx, -ry], [rx, -ry], [rx, ry], [-rx, ry]]
        .map(([x, y]) => toBoard(transformPoint(x, y, cx, cy, rect.rot || 0)))));
    }
    for (const shape of circles.filter(shape => shape.layer === 20)) {
      const center = toBoard(shape);
      loops.push(...circle(center.x, center.y, shape.radius));
    }
  };
  addShapes(board.plainWires, board.plainRects || [], board.plainCircles || []);
  for (const element of board.elements) {
    const pkg = findPackage(libraries, element.library, element.packageName);
    if (pkg) addShapes(pkg.wires, pkg.rects || [], pkg.circles || [],
      ({ x, y }) => transformPoint(x, y, element.x, element.y, element.rot, element.mirrored));
  }
  if (!remaining.length && !loops.length) return fallback ? rectangle(board.widthMm / 2, board.heightMm / 2, board.widthMm / 2, board.heightMm / 2) : [];
  while (remaining.length) {
    const loop = [...remaining.shift()!];
    while (Math.hypot(loop[0].x - loop.at(-1)!.x, loop[0].y - loop.at(-1)!.y) > 0.001) {
      const tail = loop.at(-1)!;
      const index = remaining.findIndex(points => [points[0], points.at(-1)!].some(point => Math.hypot(point.x - tail.x, point.y - tail.y) <= 0.001));
      if (index < 0) return [];
      const points = remaining.splice(index, 1)[0];
      if (Math.hypot(points[0].x - tail.x, points[0].y - tail.y) > 0.001) points.reverse();
      loop.push(...points.slice(1));
    }
    loops.push(copperPath(loop));
  }
  // Even/odd fill preserves board cutouts independently of outline winding.
  return Clipper.SimplifyPolygons(loops, PolyFillType.pftEvenOdd);
}

export interface CopperPour {
  signal: string;
  polygonId: string;
  layer: number;
  islands: CopperPaths[];
}

export function copperIslands(paths: CopperPaths): CopperPaths[] {
  if (!paths.length) return [];
  const tree = new ClipperLib.PolyTree();
  const engine = new Clipper();
  engine.AddPaths(paths, PolyType.ptSubject, true);
  if (!engine.Execute(ClipType.ctUnion, tree, PolyFillType.pftNonZero, PolyFillType.pftNonZero)) throw new Error('Výpočet měděných ostrůvků selhal.');
  const islands: CopperPaths[] = [];
  const visit = (node: ClipperLib.PolyNode) => {
    if (node.Contour().length && !node.IsHole()) {
      islands.push([node.Contour(), ...node.Childs().filter(child => child.IsHole()).map(child => child.Contour())]);
    }
    node.Childs().forEach(visit);
  };
  visit(tree);
  return islands;
}

export function computeCopperPours(board: EagleBoard, libraries: EagleLibrary[], project?: EagleProject): { pours: CopperPour[]; errors: string[]; warnings: string[] } {
  const polygons = board.signals.flatMap(signal => signal.polygons.map(polygon => ({ signal: signal.name, polygon })));
  if (!polygons.length) return { pours: [], errors: [], warnings: [] };
  const errors: string[] = [];
  const warnings: string[] = [];
  const outline = offsetCopper(boardOutline(board, libraries), -Math.max(0, board.drc.boardEdgeClearanceMm));
  if (!outline.length) return { pours: [], warnings: [], errors: ['Měď nelze rozlít: obrys Dimension není uzavřený nebo je menší než odstup od hrany.'] };
  const contacts = collectCopperContacts(board, libraries);
  const matrix = resolveDrcClearanceMatrix(board.drc);
  const context = project ? { ...project, board } : undefined;
  const signalRules = new Map(context ? board.signals.map(signal => [signal.name, resolveSignalRules(context, signal.name)] as const) : []);
  const signalClearance = (a: string, b: string, minimum: number) => {
    const own = signalRules.get(a), other = signalRules.get(b);
    return context && own && other ? Math.max(minimum, own.effectiveClearanceMm, other.effectiveClearanceMm,
      getClassPairClearanceMm(context, own.netClassId, other.netClassId, minimum)) : minimum;
  };
  const restrict = collectBoardRestrictZones(board, libraries);
  const pours: CopperPour[] = [];
  const cutouts = polygons.filter(({ polygon }) => polygon.pour === 'cutout');
  for (const { signal, polygon } of polygons.filter(({ polygon }) => polygon.pour !== 'cutout').sort((a, b) => (a.polygon.rank ?? 1) - (b.polygon.rank ?? 1))) {
    if (polygon.vertices.length < 3 || polygon.vertices.some(point => !Number.isFinite(point.x) || !Number.isFinite(point.y) || Math.max(Math.abs(point.x), Math.abs(point.y)) > 1e6)) {
      errors.push(`${signal}: polygon má neplatné vrcholy.`); continue;
    }
    const layer = polygon.layer;
    const isolate = Math.max(polygon.isolate ?? 0, board.drc.minClearanceMm, matrix.wireWireMm);
    const base = intersectCopper(Clipper.SimplifyPolygon(copperPath(polygon.vertices), PolyFillType.pftEvenOdd), outline);
    const forbidden: CopperPaths = [];
    const thermalGaps: CopperPaths = [];
    const spokes: CopperPaths = [];
    for (const contact of contacts) {
      if (!contact.layers.includes(layer)) continue;
      if (contact.signal !== signal) {
        const pairMinimum = contact.clearanceKind === 'smd' ? matrix.smdWireMm
          : contact.clearanceKind === 'pad' ? matrix.wirePadMm : contact.clearanceKind === 'via' ? matrix.wireViaMm : matrix.wireWireMm;
        forbidden.push(...offsetCopper(contact.paths, signalClearance(signal, contact.signal, Math.max(isolate, pairMinimum)) + 0.002));
      } else {
        if (contact.padKey && polygon.thermals !== false) {
          thermalGaps.push(...offsetCopper(contact.paths, isolate));
          const bounds = ClipperLib.JS.BoundsOfPaths(contact.paths);
          const rx = (bounds.right - bounds.left) / COPPER_SCALE / 2 + isolate + 0.02;
          const ry = (bounds.bottom - bounds.top) / COPPER_SCALE / 2 + isolate + 0.02;
          const half = Math.max(polygon.width, board.drc.minTraceWidthMm) / 2;
          spokes.push(...rectangle(contact.x, contact.y, rx, half), ...rectangle(contact.x, contact.y, half, ry));
        }
      }
    }
    for (const hole of board.holes) forbidden.push(...circle(hole.x, hole.y, hole.drill / 2 + isolate));
    for (const zone of restrict) {
      if (zone.layer !== 46 && !(layer === 1 && zone.blocksTop) && !(layer === 16 && zone.blocksBottom)) continue;
      let paths: CopperPaths = [];
      if (zone.kind === 'polygon') paths = [copperPath(zone.vertices!)];
      if (zone.kind === 'rect') paths = rectangle((zone.minX! + zone.maxX!) / 2, (zone.minY! + zone.maxY!) / 2, (zone.maxX! - zone.minX!) / 2, (zone.maxY! - zone.minY!) / 2);
      if (zone.kind === 'circle') paths = circle(zone.cx!, zone.cy!, zone.radius!);
      if (zone.kind === 'wire') paths = wireCopper({ id: '', layer, x1: zone.x1!, y1: zone.y1!, x2: zone.x2!, y2: zone.y2!, width: zone.width || 0.001 });
      forbidden.push(...offsetCopper(paths, isolate));
    }
    for (const cutout of cutouts.filter(item => item.polygon.layer === layer)) {
      forbidden.push(...Clipper.SimplifyPolygon(copperPath(cutout.polygon.vertices), PolyFillType.pftEvenOdd));
    }
    for (const previous of pours.filter(pour => pour.layer === layer && pour.signal !== signal)) {
      const previousIsolate = polygons.find(item => item.polygon.id === previous.polygonId)?.polygon.isolate ?? 0;
      forbidden.push(...offsetCopper(previous.islands.flat(), signalClearance(signal, previous.signal, Math.max(isolate, previousIsolate))));
    }
    const barriers = clipCopper(forbidden);
    let fill = subtractCopper(base, [...barriers, ...clipCopper(thermalGaps)]);
    if (spokes.length) fill = clipCopper([...fill, ...subtractCopper(intersectCopper(clipCopper(spokes), base), barriers)]);
    const minFeature = Math.max(polygon.width, board.drc.minTraceWidthMm) / 2 - 0.001;
    if (minFeature > 0) fill = intersectCopper(fill, offsetCopper(offsetCopper(fill, -minFeature), minFeature));
    if (polygon.pour === 'hatch') {
      const bounds = ClipperLib.JS.BoundsOfPaths(base);
      const width = Math.max(polygon.width, board.drc.minTraceWidthMm);
      const spacing = Math.max(polygon.spacing ?? 1.27, width * 2, 0.05);
      const bars: CopperPaths = [];
      const minX = bounds.left / COPPER_SCALE, maxX = bounds.right / COPPER_SCALE;
      const minY = bounds.top / COPPER_SCALE, maxY = bounds.bottom / COPPER_SCALE;
      if ((maxX - minX + maxY - minY) / spacing > 20000) {
        errors.push(`${signal}: příliš husté šrafování.`); continue;
      }
      for (let x = minX; x <= maxX; x += spacing) bars.push(...rectangle(x, (minY + maxY) / 2, width / 2, (maxY - minY) / 2));
      for (let y = minY; y <= maxY; y += spacing) bars.push(...rectangle((minX + maxX) / 2, y, (maxX - minX) / 2, width / 2));
      fill = intersectCopper(fill, clipCopper(bars));
    }
    pours.push({ signal, polygonId: polygon.id, layer, islands: copperIslands(fill) });
  }
  const connectedGroups = new Map<string, CopperPaths>();
  for (const pour of pours) {
    const key = JSON.stringify([pour.signal, pour.layer]);
    if (connectedGroups.has(key)) continue;
    const group = pours.filter(other => other.signal === pour.signal && other.layer === pour.layer);
    const anchors = clipCopper([
      ...contacts.filter(contact => contact.signal === pour.signal && contact.layers.includes(pour.layer)).flatMap(contact => contact.paths),
      ...group.filter(other => polygons.find(item => item.polygon.id === other.polygonId)?.polygon.orphans).flatMap(other => other.islands.flat()),
    ]);
    // Orphan removal uses the combined net: overlapping polygons can feed each other.
    connectedGroups.set(key, copperIslands(clipCopper(group.flatMap(other => other.islands.flat())))
      .filter(island => intersectCopper(island, anchors).length > 0).flat());
  }
  for (const pour of pours) {
    const connected = connectedGroups.get(JSON.stringify([pour.signal, pour.layer]))!;
    pour.islands = pour.islands.filter(island => intersectCopper(island, connected).length > 0);
    if (!pour.islands.length) warnings.push(`${pour.signal}: polygon na vrstvě ${pour.layer} nemá připojenou měď. Zkontrolujte signál, izolaci, vrstvu nebo volbu Ponechat ostrůvky.`);
  }
  return { pours, errors, warnings };
}

export function validateVia(via: EagleVia, board: EagleBoard): string | null {
  if (![via.x, via.y, via.drill, via.diameter].every(Number.isFinite) || via.drill <= 0 || via.diameter <= via.drill) return 'Zadejte platnou pozici a průměr větší než vrtání.';
  if (!viaLayers(via.extent).length) return 'Rozsah vrstev musí být například 1-16 nebo 2-15 (vzestupně).';
  if (via.drill < board.drc.minDrillMm || (via.diameter - via.drill) / 2 + 0.00001 < (board.drc.annularRingMm ?? 0.1)) return 'Prokov nesplňuje minimální vrtání nebo mezikruží v DRC.';
  return null;
}
