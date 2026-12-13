import type {
  AutorouterTraceStyle,
  EagleBoard,
  EagleLibrary,
  EagleProject,
  EagleRouteConfig,
  EagleWire,
  WireBendStyle,
} from '../types/eagle';
import { collectBoardRestrictZones, findTraceRestrictZone, computeBendPoints, computeEagleArcPoints, findPackage, transformPoint } from './eagleCadOps';
import { regionalMinWidth } from './routingRegions';
import { getClassPairClearanceMm, resolveSignalRules } from './netRules';

export interface CurvedSegmentSpec {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  curve?: number;
}

const round4 = (v: number): number => Math.round(v * 10000) / 10000;

export function computeWireArcLengthMm(w: Pick<EagleWire, 'x1' | 'y1' | 'x2' | 'y2' | 'curve'>): number {
  const chord = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
  if (chord < 1e-6) return 0;
  const c = w.curve;
  if (!c || Math.abs(c) < 0.05) return chord;
  const clamped = Math.min(359, Math.abs(c));
  const halfRad = (clamped * Math.PI) / 360;
  const sinHalf = Math.sin(halfRad);
  if (sinHalf < 1e-5) return chord;
  return chord * (halfRad / sinHalf);
}

/**
 * Computes the unit tangent vector at the end (x2, y2) of a straight or curved EAGLE wire.
 */
export function getWireEndTangent(w: Pick<EagleWire, 'x1' | 'y1' | 'x2' | 'y2' | 'curve'>): { tx: number; ty: number } | null {
  const dx = w.x2 - w.x1;
  const dy = w.y2 - w.y1;
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-4) return null;
  const baseAngle = Math.atan2(dy, dx);
  const halfCurveRad = ((w.curve || 0) * Math.PI) / 360;
  // For EAGLE arc, start tangent is (baseAngle - halfCurveRad), end tangent is (baseAngle + halfCurveRad)
  const endAngle = baseAngle + halfCurveRad;
  return { tx: Math.cos(endAngle), ty: Math.sin(endAngle) };
}

/**
 * Generates straight or smooth curved/hand-drawn segments for manual routing (Bend Styles 0..6).
 * - 0..4: standard EAGLE orthogonal / 45° / direct straight bends
 * - 5: Smooth Curved Arc (filleted elbow or tangent-continuous circular arc)
 * - 6: Hand-Drawn Organic (vintage fluid S-curve / natural curved arc sweep)
 */
export function computeCurvedBendSegments(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  bendStyle: WireBendStyle,
  prevTangent?: { tx: number; ty: number } | null
): CurvedSegmentSpec[] {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy);
  if (dist < 0.02) return [];

  if (bendStyle <= 4) {
    const pts = computeBendPoints(x1, y1, x2, y2, bendStyle as 0 | 1 | 2 | 3 | 4);
    const out: CurvedSegmentSpec[] = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (Math.hypot(b.x - a.x, b.y - a.y) > 0.01) {
        out.push({ x1: round4(a.x), y1: round4(a.y), x2: round4(b.x), y2: round4(b.y) });
      }
    }
    return out;
  }

  // Bend 5: Smooth Curved Arc (EAGLE-style tangent arc or filleted corner)
  if (bendStyle === 5) {
    if (prevTangent) {
      const chordAngle = Math.atan2(dy, dx);
      const tangAngle = Math.atan2(prevTangent.ty, prevTangent.tx);
      let delta = chordAngle - tangAngle;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      // Single tangent circular arc has subtended angle = 2 * delta
      const curveDeg = (2 * delta * 180) / Math.PI;
      if (Math.abs(curveDeg) < 2.5) {
        return [{ x1: round4(x1), y1: round4(y1), x2: round4(x2), y2: round4(y2) }];
      }
      if (Math.abs(curveDeg) <= 155) {
        return [
          {
            x1: round4(x1),
            y1: round4(y1),
            x2: round4(x2),
            y2: round4(y2),
            curve: round4(curveDeg),
          },
        ];
      }
    }

    // Without tangent or sharp turnback: create a smooth rounded elbow
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);
    if (absX < 0.08 || absY < 0.08) {
      return [{ x1: round4(x1), y1: round4(y1), x2: round4(x2), y2: round4(y2) }];
    }
    const r = Math.min(absX, absY);
    const sx = Math.sign(dx);
    const sy = Math.sign(dy);
    // Start along longer axis then sweep a 90° quarter-circle into target
    if (absX >= absY) {
      const midX = x2 - sx * r;
      const turnSign = sx * sy > 0 ? 1 : -1;
      const segs: CurvedSegmentSpec[] = [];
      if (Math.abs(midX - x1) > 0.05) {
        segs.push({ x1: round4(x1), y1: round4(y1), x2: round4(midX), y2: round4(y1) });
      }
      segs.push({
        x1: round4(midX),
        y1: round4(y1),
        x2: round4(x2),
        y2: round4(y2),
        curve: turnSign * 90,
      });
      return segs;
    } else {
      const midY = y2 - sy * r;
      const turnSign = sx * sy > 0 ? -1 : 1;
      const segs: CurvedSegmentSpec[] = [];
      if (Math.abs(midY - y1) > 0.05) {
        segs.push({ x1: round4(x1), y1: round4(y1), x2: round4(x1), y2: round4(midY) });
      }
      segs.push({
        x1: round4(x1),
        y1: round4(midY),
        x2: round4(x2),
        y2: round4(y2),
        curve: turnSign * 90,
      });
      return segs;
    }
  }

  // Bend 6: Hand-Drawn Organic (fluid vintage PCB sweeping S-curve or bowed arc)
  if (prevTangent) {
    const chordAngle = Math.atan2(dy, dx);
    const tangAngle = Math.atan2(prevTangent.ty, prevTangent.tx);
    let delta = chordAngle - tangAngle;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    const degDelta = (delta * 180) / Math.PI;

    // Gentle tangent continuation: single sweeping organic arc
    if (Math.abs(degDelta) >= 3 && Math.abs(degDelta) <= 68) {
      return [
        {
          x1: round4(x1),
          y1: round4(y1),
          x2: round4(x2),
          y2: round4(y2),
          curve: round4(degDelta * 2),
        },
      ];
    }

    // Almost collinear continuation: subtle hand-drawn natural wave
    if (Math.abs(degDelta) < 3 && dist > 2.2) {
      const seed = Math.sin(x1 * 1.7 + y1 * 2.3 + x2 * 0.9) >= 0 ? 1 : -1;
      const bow = seed * Math.min(18, Math.max(7, dist * 1.3));
      return [
        {
          x1: round4(x1),
          y1: round4(y1),
          x2: round4(x2),
          y2: round4(y2),
          curve: round4(bow),
        },
      ];
    }
  }

  // Smooth organic S-curve (two C1-continuous circular arcs) when moving diagonally,
  // or gentle hand-drawn bow when moving nearly straight!
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  const ratio = Math.min(absX, absY) / Math.max(absX, absY, 0.001);

  if (ratio > 0.14 && dist >= 1.6) {
    // Organic S-curve: departs horizontally (if wider) or vertically (if taller), inflects smoothly at midpoint, arrives tangentially
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    const sx = Math.sign(dx) || 1;
    const sy = Math.sign(dy) || 1;
    if (absX >= absY) {
      const alpha = Math.atan2(my - y1, mx - x1);
      // Departure tangent along X axis (0 or pi)
      const departAngle = sx > 0 ? 0 : Math.PI;
      let d1 = alpha - departAngle;
      while (d1 > Math.PI) d1 -= Math.PI * 2;
      while (d1 < -Math.PI) d1 += Math.PI * 2;
      const c1 = Math.max(-130, Math.min(130, (2 * d1 * 180) / Math.PI));
      return [
        { x1: round4(x1), y1: round4(y1), x2: round4(mx), y2: round4(my), curve: round4(c1) },
        { x1: round4(mx), y1: round4(my), x2: round4(x2), y2: round4(y2), curve: round4(-c1) },
      ];
    } else {
      const alpha = Math.atan2(my - y1, mx - x1);
      const departAngle = sy > 0 ? Math.PI / 2 : -Math.PI / 2;
      let d1 = alpha - departAngle;
      while (d1 > Math.PI) d1 -= Math.PI * 2;
      while (d1 < -Math.PI) d1 += Math.PI * 2;
      const c1 = Math.max(-130, Math.min(130, (2 * d1 * 180) / Math.PI));
      return [
        { x1: round4(x1), y1: round4(y1), x2: round4(mx), y2: round4(my), curve: round4(c1) },
        { x1: round4(mx), y1: round4(my), x2: round4(x2), y2: round4(y2), curve: round4(-c1) },
      ];
    }
  }

  // Nearly straight hand-drawn stroke: subtle natural bow
  const bowSign = Math.sin(x1 * 0.85 + y1 * 1.35 + x2 * 0.45 + y2 * 0.75) >= 0 ? 1 : -1;
  const bowDeg = dist > 1.2 ? bowSign * Math.min(16, Math.max(5, dist * 1.15)) : 0;
  return [
    {
      x1: round4(x1),
      y1: round4(y1),
      x2: round4(x2),
      y2: round4(y2),
      ...(Math.abs(bowDeg) > 1 ? { curve: round4(bowDeg) } : {}),
    },
  ];
}

// ============================================================================
// Freehand Pen Stroke -> Smooth Native EAGLE Curved Arcs
// ============================================================================

function pointToSegDist(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-10) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function rdpSimplify(pts: { x: number; y: number }[], eps: number): { x: number; y: number }[] {
  if (pts.length <= 2) return pts;
  const first = pts[0];
  const last = pts[pts.length - 1];
  let maxD = -1;
  let maxIdx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = pointToSegDist(pts[i].x, pts[i].y, first.x, first.y, last.x, last.y);
    if (d > maxD) {
      maxD = d;
      maxIdx = i;
    }
  }
  if (maxD > eps) {
    const left = rdpSimplify(pts.slice(0, maxIdx + 1), eps);
    const right = rdpSimplify(pts.slice(maxIdx), eps);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

function chaikinSmooth(pts: { x: number; y: number }[], iterations: number): { x: number; y: number }[] {
  let cur = pts;
  for (let iter = 0; iter < iterations; iter++) {
    if (cur.length < 3) break;
    const next: { x: number; y: number }[] = [cur[0]];
    for (let i = 0; i < cur.length - 1; i++) {
      const a = cur[i];
      const b = cur[i + 1];
      if (i > 0) {
        next.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 });
      }
      if (i < cur.length - 2) {
        next.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
      }
    }
    next.push(cur[cur.length - 1]);
    cur = next;
  }
  return cur;
}

/**
 * Given a freehand polyline drawn by mouse drag, smooths hand jitter while pinning
 * exact start/end points (pads!) and converts bends into clean circular EAGLE arcs.
 */
export function fitFreehandStrokeToArcs(
  rawPoints: { x: number; y: number }[],
  toleranceMm = 0.28
): CurvedSegmentSpec[] {
  if (rawPoints.length < 2) return [];
  // Deduplicate tiny jitter samples
  const dedup: { x: number; y: number }[] = [rawPoints[0]];
  for (let i = 1; i < rawPoints.length; i++) {
    const prev = dedup[dedup.length - 1];
    if (Math.hypot(rawPoints[i].x - prev.x, rawPoints[i].y - prev.y) >= 0.15) {
      dedup.push(rawPoints[i]);
    }
  }
  const endPt = rawPoints[rawPoints.length - 1];
  if (Math.hypot(endPt.x - dedup[dedup.length - 1].x, endPt.y - dedup[dedup.length - 1].y) > 0.01) {
    dedup.push(endPt);
  }
  if (dedup.length < 2) return [];

  // 1. Light Chaikin smoothing to iron out mouse pixel jitter while keeping exact endpoints
  const smoothed = chaikinSmooth(dedup, 2);
  // 2. Simplify into clean control vertices
  const simp = rdpSimplify(smoothed, Math.max(0.18, toleranceMm));
  if (simp.length === 2) {
    // Check if the original stroke actually had a bow (mid-point deviation from chord)
    const mid = smoothed[Math.floor(smoothed.length / 2)];
    const a = simp[0];
    const b = simp[1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const chord = Math.hypot(dx, dy);
    if (chord > 0.5) {
      // Signed perpendicular offset of mid point from chord
      const cross = ((mid.x - a.x) * dy - (mid.y - a.y) * dx) / chord;
      if (Math.abs(cross) > 0.08) {
        // Sagitta s = (chord / 2) * tan(theta / 4) => theta = 4 * atan(2 * s / chord)
        // Positive cross means midpoint is to the RIGHT of a->b, which corresponds to positive EAGLE curve!
        const thetaRad = 4 * Math.atan((2 * cross) / chord);
        const curveDeg = Math.max(-170, Math.min(170, (thetaRad * 180) / Math.PI));
        return [
          {
            x1: round4(a.x),
            y1: round4(a.y),
            x2: round4(b.x),
            y2: round4(b.y),
            ...(Math.abs(curveDeg) > 1.5 ? { curve: round4(curveDeg) } : {}),
          },
        ];
      }
    }
    return [{ x1: round4(a.x), y1: round4(a.y), x2: round4(b.x), y2: round4(b.y) }];
  }

  // 3. Fillet every interior corner of the simplified polyline into generous tangent circular arcs
  return filletPolylineUnconstrained(simp, 0.48);
}

function filletPolylineUnconstrained(
  pts: { x: number; y: number }[],
  maxFrac = 0.46
): CurvedSegmentSpec[] {
  const n = pts.length;
  if (n < 2) return [];
  if (n === 2) {
    return [{ x1: round4(pts[0].x), y1: round4(pts[0].y), x2: round4(pts[1].x), y2: round4(pts[1].y) }];
  }

  // Precompute max setback per interior vertex so adjacent fillets never overlap
  const setbacks = new Array<number>(n).fill(0);
  const angles = new Array<number>(n).fill(0);

  for (let i = 1; i < n - 1; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const c = pts[i + 1];
    const l1 = Math.hypot(b.x - a.x, b.y - a.y);
    const l2 = Math.hypot(c.x - b.x, c.y - b.y);
    if (l1 < 0.08 || l2 < 0.08) continue;
    const u1x = (b.x - a.x) / l1;
    const u1y = (b.y - a.y) / l1;
    const u2x = (c.x - b.x) / l2;
    const u2y = (c.y - b.y) / l2;
    const alpha = Math.atan2(u1x * u2y - u1y * u2x, u1x * u2x + u1y * u2y);
    const absDeg = Math.abs((alpha * 180) / Math.PI);
    if (absDeg < 4 || absDeg > 172) continue;
    angles[i] = alpha;
    setbacks[i] = Math.min(l1, l2) * maxFrac;
  }

  // Ensure adjacent setbacks on the same leg never exceed 96% of leg length
  for (let i = 0; i < n - 1; i++) {
    const legLen = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    const sum = setbacks[i] + setbacks[i + 1];
    if (sum > legLen * 0.96 && sum > 1e-6) {
      const scale = (legLen * 0.96) / sum;
      setbacks[i] *= scale;
      setbacks[i + 1] *= scale;
    }
  }

  const out: CurvedSegmentSpec[] = [];
  let cursor = { x: pts[0].x, y: pts[0].y };

  for (let i = 1; i < n - 1; i++) {
    const b = pts[i];
    const d = setbacks[i];
    if (d < 0.04) {
      if (Math.hypot(b.x - cursor.x, b.y - cursor.y) > 0.02) {
        out.push({ x1: round4(cursor.x), y1: round4(cursor.y), x2: round4(b.x), y2: round4(b.y) });
        cursor = b;
      }
      continue;
    }
    const a = pts[i - 1];
    const c = pts[i + 1];
    const l1 = Math.hypot(b.x - a.x, b.y - a.y);
    const l2 = Math.hypot(c.x - b.x, c.y - b.y);
    const p1 = { x: b.x - ((b.x - a.x) / l1) * d, y: b.y - ((b.y - a.y) / l1) * d };
    const p2 = { x: b.x + ((c.x - b.x) / l2) * d, y: b.y + ((c.y - b.y) / l2) * d };

    if (Math.hypot(p1.x - cursor.x, p1.y - cursor.y) > 0.025) {
      out.push({ x1: round4(cursor.x), y1: round4(cursor.y), x2: round4(p1.x), y2: round4(p1.y) });
    }
    const curveDeg = (angles[i] * 180) / Math.PI;
    out.push({
      x1: round4(p1.x),
      y1: round4(p1.y),
      x2: round4(p2.x),
      y2: round4(p2.y),
      curve: round4(curveDeg),
    });
    cursor = p2;
  }

  const last = pts[n - 1];
  if (Math.hypot(last.x - cursor.x, last.y - cursor.y) > 0.02) {
    out.push({ x1: round4(cursor.x), y1: round4(cursor.y), x2: round4(last.x), y2: round4(last.y) });
  }
  return out;
}

// ============================================================================
// Obstacle-Aware AutoRouter & Board Post-Processor: Rounded & Hand-Drawn Mode
// ============================================================================

interface ObstaclePad {
  x: number;
  y: number;
  r: number;
  layer: number; // 0 = THT (all layers), 1..16 = SMD
  signal: string;
}

interface ObstacleVia {
  x: number;
  y: number;
  r: number;
  signal: string;
}

interface ObstacleWireSeg {
  sigName: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  hw: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function segToSegDist(
  ax1: number,
  ay1: number,
  ax2: number,
  ay2: number,
  bx1: number,
  by1: number,
  bx2: number,
  by2: number
): number {
  const cross = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) =>
    (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const d1 = cross(ax1, ay1, ax2, ay2, bx1, by1);
  const d2 = cross(ax1, ay1, ax2, ay2, bx2, by2);
  const d3 = cross(bx1, by1, bx2, by2, ax1, ay1);
  const d4 = cross(bx1, by1, bx2, by2, ax2, ay2);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return 0;
  }
  return Math.min(
    pointToSegDist(ax1, ay1, bx1, by1, bx2, by2),
    pointToSegDist(ax2, ay2, bx1, by1, bx2, by2),
    pointToSegDist(bx1, by1, ax1, ay1, ax2, ay2),
    pointToSegDist(bx2, by2, ax1, ay1, ax2, ay2)
  );
}

function pointKey(x: number, y: number): string {
  return `${Math.round(x * 100)}:${Math.round(y * 100)}`;
}

interface TraceChain {
  layer: number;
  width: number;
  pts: { x: number; y: number }[];
  wireIds: string[];
  originalWires: EagleWire[];
}

/**
 * Extracts maximal unbranched same-layer, same-width straight chains from a signal's wires,
 * splitting cleanly at T-junctions, pads, vias, and already-curved arcs.
 */
function extractTraceChains(
  wires: EagleWire[],
  pinnedKeys: Set<string>
): { chains: TraceChain[]; untouched: EagleWire[] } {
  const untouched: EagleWire[] = [];
  const candidates: EagleWire[] = [];

  for (const w of wires) {
    if (w.layer < 1 || w.layer > 16 || w.id.startsWith('ar_grd_') || (w.curve && Math.abs(w.curve) > 0.5)) {
      untouched.push(w);
    } else if (Math.hypot(w.x2 - w.x1, w.y2 - w.y1) > 0.01) {
      candidates.push(w);
    }
  }

  // Group by layer + quantized width
  const groups = new Map<string, EagleWire[]>();
  for (const w of candidates) {
    const gk = `${w.layer}|${Math.round((w.width || 0.254) * 1000)}`;
    let list = groups.get(gk);
    if (!list) {
      list = [];
      groups.set(gk, list);
    }
    list.push(w);
  }

  const chains: TraceChain[] = [];

  for (const groupWires of groups.values()) {
    // Build adjacency by quantized endpoint
    const adj = new Map<string, number[]>();
    const addAdj = (k: string, idx: number) => {
      let l = adj.get(k);
      if (!l) {
        l = [];
        adj.set(k, l);
      }
      l.push(idx);
    };
    groupWires.forEach((w, idx) => {
      addAdj(pointKey(w.x1, w.y1), idx);
      addAdj(pointKey(w.x2, w.y2), idx);
    });

    const used = new Uint8Array(groupWires.length);

    const isJunctionOrPin = (k: string): boolean => {
      const deg = adj.get(k)?.length || 0;
      return deg !== 2 || pinnedKeys.has(k);
    };

    const walkFrom = (startIdx: number, startFromP1: boolean) => {
      const firstW = groupWires[startIdx];
      used[startIdx] = 1;
      const pts: { x: number; y: number }[] = startFromP1
        ? [{ x: firstW.x1, y: firstW.y1 }, { x: firstW.x2, y: firstW.y2 }]
        : [{ x: firstW.x2, y: firstW.y2 }, { x: firstW.x1, y: firstW.y1 }];
      const orig: EagleWire[] = [firstW];
      const ids: string[] = [firstW.id];

      while (true) {
        const tip = pts[pts.length - 1];
        const tk = pointKey(tip.x, tip.y);
        if (isJunctionOrPin(tk)) break;
        const neighbors = adj.get(tk) || [];
        const nextIdx = neighbors.find((ni) => !used[ni]);
        if (nextIdx === undefined) break;
        used[nextIdx] = 1;
        const nw = groupWires[nextIdx];
        orig.push(nw);
        ids.push(nw.id);
        const k1 = pointKey(nw.x1, nw.y1);
        if (k1 === tk) {
          pts.push({ x: nw.x2, y: nw.y2 });
        } else {
          pts.push({ x: nw.x1, y: nw.y1 });
        }
      }

      chains.push({
        layer: firstW.layer,
        width: firstW.width,
        pts,
        wireIds: ids,
        originalWires: orig,
      });
    };

    // Start from terminal/junction/pin endpoints first
    for (let i = 0; i < groupWires.length; i++) {
      if (used[i]) continue;
      const w = groupWires[i];
      if (isJunctionOrPin(pointKey(w.x1, w.y1))) {
        walkFrom(i, true);
      } else if (isJunctionOrPin(pointKey(w.x2, w.y2))) {
        walkFrom(i, false);
      }
    }
    // Any remaining closed loops
    for (let i = 0; i < groupWires.length; i++) {
      if (!used[i]) walkFrom(i, true);
    }
  }

  return { chains, untouched };
}

/**
 * Deterministic pseudo-random sign & magnitude from spatial coordinates
 * so hand-drawn curves look organic yet stable across re-renders.
 */
function seededOrganicVal(x1: number, y1: number, x2: number, y2: number, idx: number): number {
  const s = Math.sin(x1 * 12.9898 + y1 * 78.233 + x2 * 37.719 + y2 * 93.173 + idx * 19.19) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1; // [-1, 1]
}

/**
 * Transforms routed PCB traces on a board into smooth rounded arcs ('rounded') or
 * authentic vintage hand-drawn organic curves ('hand_drawn'), verifying every single
 * relaxed segment and circular arc against foreign pads, vias, copper traces, and board outline
 * so ZERO new DRC shorts are ever introduced!
 */
export function applyHandDrawnStyleToBoard(
  project: EagleProject,
  libraries: EagleLibrary[],
  config: Partial<EagleRouteConfig>,
  style: AutorouterTraceStyle,
  curvatureInput?: number,
  selectWire: (wire: EagleWire) => boolean = () => true
): { board: EagleBoard; totalLengthMm: number; curvedSegmentsCount: number } {
  const board = project.board;
  const restrictZones = collectBoardRestrictZones(board, libraries);
  const curvature = Math.max(0.2, Math.min(1.0, curvatureInput ?? config.handDrawnCurvature ?? 0.78));
  const baseClearance = Math.max(0.12, config.clearanceMm ?? board.drc?.minClearanceMm ?? 0.2);

  if (style === 'standard') {
    let totalLen = 0;
    for (const s of board.signals) {
      for (const w of s.wires) totalLen += computeWireArcLengthMm(w);
    }
    return { board, totalLengthMm: totalLen, curvedSegmentsCount: 0 };
  }

  // 1. Collect all obstacle pads and vias
  const padSignalMap = new Map<string, string>();
  for (const sig of board.signals) {
    for (const cr of sig.contactrefs) {
      padSignalMap.set(`${cr.element}:${cr.pad}`, sig.name);
    }
  }
  const obstaclePads: ObstaclePad[] = [];
  for (const el of board.elements) {
    const pkg = findPackage(libraries, el.library, el.packageName);
    if (!pkg) continue;
    for (const pad of pkg.pads) {
      const wp = transformPoint(pad.x, pad.y, el.x, el.y, el.rot, el.mirrored);
      const r = Math.max(pad.diameter || 1.2, (pad.drill || 0.8) + 0.4) / 2;
      obstaclePads.push({
        x: wp.x,
        y: wp.y,
        r,
        layer: 0,
        signal: padSignalMap.get(`${el.name}:${pad.name}`) || '',
      });
    }
    for (const smd of pkg.smds) {
      const wp = transformPoint(smd.x, smd.y, el.x, el.y, el.rot, el.mirrored);
      const r = Math.max(smd.dx, smd.dy) / 2;
      const layer = el.mirrored ? (smd.layer === 1 ? 16 : 1) : smd.layer;
      obstaclePads.push({
        x: wp.x,
        y: wp.y,
        r,
        layer,
        signal: padSignalMap.get(`${el.name}:${smd.name}`) || '',
      });
    }
  }

  const obstacleVias: ObstacleVia[] = [];
  const pinnedBySignal = new Map<string, Set<string>>();
  const addPinKey = (sig: string, x: number, y: number) => {
    let set = pinnedBySignal.get(sig);
    if (!set) {
      set = new Set();
      pinnedBySignal.set(sig, set);
    }
    set.add(pointKey(x, y));
  };

  for (const p of obstaclePads) {
    if (p.signal) addPinKey(p.signal, p.x, p.y);
  }
  for (const sig of board.signals) {
    for (const v of sig.vias) {
      obstacleVias.push({
        x: v.x,
        y: v.y,
        r: Math.max(v.diameter || 0.65, v.drill || 0.35) / 2,
        signal: sig.name,
      });
      addPinKey(sig.name, v.x, v.y);
    }
  }

  // Board outline bounds (soft guard against bowing outside board edges)
  const dimWires = board.plainWires.filter((w) => w.layer === 20);
  let outlineMinX = 0;
  let outlineMaxX = board.widthMm || 80;
  let outlineMinY = 0;
  let outlineMaxY = board.heightMm || 60;
  if (dimWires.length > 0) {
    outlineMinX = Math.min(...dimWires.flatMap((w) => [w.x1, w.x2]));
    outlineMaxX = Math.max(...dimWires.flatMap((w) => [w.x1, w.x2]));
    outlineMinY = Math.min(...dimWires.flatMap((w) => [w.y1, w.y2]));
    outlineMaxY = Math.max(...dimWires.flatMap((w) => [w.y1, w.y2]));
  }
  const edgeGuard = Math.max(0.25, (board.drc?.boardEdgeClearanceMm ?? 0.4) * 0.75);

  // Build mutable layer spatial list of all copper segments (updated live as signals are smoothed!)
  const layerSegs = new Map<number, ObstacleWireSeg[]>();
  const pushWireToSpatial = (sigName: string, w: EagleWire) => {
    if (w.layer < 1 || w.layer > 16) return;
    let list = layerSegs.get(w.layer);
    if (!list) {
      list = [];
      layerSegs.set(w.layer, list);
    }
    const hw = (w.width || 0.254) / 2;
    const pts =
      w.curve && Math.abs(w.curve) > 0.2
        ? computeEagleArcPoints(w.x1, w.y1, w.x2, w.y2, w.curve, 8)
        : [
            { x: w.x1, y: w.y1 },
            { x: w.x2, y: w.y2 },
          ];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      list.push({
        sigName,
        x1: a.x,
        y1: a.y,
        x2: b.x,
        y2: b.y,
        hw,
        minX: Math.min(a.x, b.x) - hw,
        maxX: Math.max(a.x, b.x) + hw,
        minY: Math.min(a.y, b.y) - hw,
        maxY: Math.max(a.y, b.y) + hw,
      });
    }
  };

  for (const sig of board.signals) {
    for (const w of sig.wires) {
      pushWireToSpatial(sig.name, w);
    }
  }

  // Clearance verifier for a sampled polyline candidate on a specific signal + layer
  const isCandidatePolylineClear = (
    pts: { x: number; y: number }[],
    sigName: string,
    layer: number,
    width: number,
    reqClearance: number
  ): boolean => {
    const hw = width / 2;
    const foreignSegs = layerSegs.get(layer) || [];

    for (let k = 0; k < pts.length - 1; k++) {
      const ax = pts[k].x;
      const ay = pts[k].y;
      const bx = pts[k + 1].x;
      const by = pts[k + 1].y;
      const probe = { id: '', x1: ax, y1: ay, x2: bx, y2: by, width, layer };
      if (findTraceRestrictZone(restrictZones, probe, sigName) || regionalMinWidth(board, probe) > width + 0.00001) return false;

      // Stay inside board edge envelope (allow if endpoints were already near edge)
      if (
        (ax < outlineMinX + edgeGuard && bx < outlineMinX + edgeGuard) ||
        (ax > outlineMaxX - edgeGuard && bx > outlineMaxX - edgeGuard) ||
        (ay < outlineMinY + edgeGuard && by < outlineMinY + edgeGuard) ||
        (ay > outlineMaxY - edgeGuard && by > outlineMaxY - edgeGuard)
      ) {
        // Only reject if interior points push further out than endpoints
        if (k > 0 && k < pts.length - 2) return false;
      }

      const segMinX = Math.min(ax, bx) - hw - reqClearance;
      const segMaxX = Math.max(ax, bx) + hw + reqClearance;
      const segMinY = Math.min(ay, by) - hw - reqClearance;
      const segMaxY = Math.max(ay, by) + hw + reqClearance;

      // Check foreign pads
      for (let pIdx = 0; pIdx < obstaclePads.length; pIdx++) {
        const pad = obstaclePads[pIdx];
        if (pad.signal === sigName) continue;
        if (pad.layer !== 0 && pad.layer !== layer) continue;
        if (pad.x + pad.r < segMinX || pad.x - pad.r > segMaxX || pad.y + pad.r < segMinY || pad.y - pad.r > segMaxY) {
          continue;
        }
        const d = pointToSegDist(pad.x, pad.y, ax, ay, bx, by);
        if (d < pad.r + hw + reqClearance) return false;
      }

      // Check foreign vias
      for (let vIdx = 0; vIdx < obstacleVias.length; vIdx++) {
        const via = obstacleVias[vIdx];
        if (via.signal === sigName) continue;
        if (via.x + via.r < segMinX || via.x - via.r > segMaxX || via.y + via.r < segMinY || via.y - via.r > segMaxY) {
          continue;
        }
        const d = pointToSegDist(via.x, via.y, ax, ay, bx, by);
        if (d < via.r + hw + reqClearance) return false;
      }

      // Check foreign copper segments on same layer (respecting CLASS × CLASS clearance matrix & diff-pair gaps)
      const rulesA = rulesBySignal.get(sigName);
      for (let sIdx = 0; sIdx < foreignSegs.length; sIdx++) {
        const fs = foreignSegs[sIdx];
        if (fs.sigName === sigName) continue;
        const rulesB = rulesBySignal.get(fs.sigName);
        let pairClr = reqClearance;
        if (rulesA && rulesB) {
          if (rulesA.diffPair && rulesB.diffPair && rulesA.diffPair.id === rulesB.diffPair.id) {
            pairClr = Math.min(reqClearance, Math.max(0.05, rulesA.diffPair.gapMm * 0.9));
          } else {
            pairClr = Math.max(
              reqClearance,
              rulesB.effectiveClearanceMm || rulesB.clearanceMm,
              getClassPairClearanceMm(project, rulesA.netClassId, rulesB.netClassId, reqClearance)
            );
          }
        }
        if (
          fs.maxX < Math.min(ax, bx) - hw - pairClr ||
          fs.minX > Math.max(ax, bx) + hw + pairClr ||
          fs.maxY < Math.min(ay, by) - hw - pairClr ||
          fs.minY > Math.max(ay, by) + hw + pairClr
        ) {
          continue;
        }
        const d = segToSegDist(ax, ay, bx, by, fs.x1, fs.y1, fs.x2, fs.y2);
        if (d < hw + fs.hw + pairClr) return false;
      }
    }
    return true;
  };

  const isArcClear = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    curveDeg: number,
    sigName: string,
    layer: number,
    width: number,
    reqClearance: number
  ): boolean => {
    const pts = computeEagleArcPoints(x1, y1, x2, y2, curveDeg, 10);
    return isCandidatePolylineClear(pts, sigName, layer, width, reqClearance);
  };

  const rulesBySignal = new Map<string, ReturnType<typeof resolveSignalRules>>();
  for (const sig of board.signals) {
    rulesBySignal.set(sig.name, resolveSignalRules(project, sig.name, config));
  }

  let curvedSegmentsCount = 0;
  let wireSeq = 0;
  const stamp = Date.now().toString(36).slice(-4);
  const nextSignals = board.signals.map((sig) => {
    if (sig.wires.length === 0) return sig;

    const sigRules = rulesBySignal.get(sig.name) || resolveSignalRules(project, sig.name, config);
    const reqClr = Math.max(baseClearance, sigRules.effectiveClearanceMm || sigRules.clearanceMm) * 1.04;
    const isImpedanceSensitive = Boolean(
      sigRules.diffPair ||
        sigRules.targetImpedanceOhm ||
        sigRules.lengthGroup ||
        sigRules.targetLengthMm
    );
    const pinned = pinnedBySignal.get(sig.name) || new Set<string>();
    const { chains, untouched } = extractTraceChains(sig.wires.filter(selectWire), pinned);
    untouched.push(...sig.wires.filter(wire => !selectWire(wire)));

    if (chains.length === 0) return sig;

    // Remove this signal's old wires from layerSegs before rebuilding them so self-checks don't block
    for (const [lNum, segList] of layerSegs.entries()) {
      layerSegs.set(
        lNum,
        segList.filter((s) => s.sigName !== sig.name)
      );
    }

    const newSigWires: EagleWire[] = [...untouched];

    for (let cIdx = 0; cIdx < chains.length; cIdx++) {
      const chain = chains[cIdx];
      let pts = chain.pts.map((p) => ({ ...p }));

      // PASS A: Merge collinear points & relax tiny staircase zig-zags (if obstacle-clear!)
      if (pts.length >= 3) {
        // Collinear cleanup
        const merged: { x: number; y: number }[] = [pts[0]];
        for (let i = 1; i < pts.length - 1; i++) {
          const prev = merged[merged.length - 1];
          const cur = pts[i];
          const next = pts[i + 1];
          const l1 = Math.hypot(cur.x - prev.x, cur.y - prev.y);
          const l2 = Math.hypot(next.x - cur.x, next.y - cur.y);
          if (l1 < 0.03) continue;
          const cross = Math.abs(((cur.x - prev.x) * (next.y - cur.y) - (cur.y - prev.y) * (next.x - cur.x)) / Math.max(1e-6, l1 * l2));
          if (cross < 0.015) continue;
          merged.push(cur);
        }
        merged.push(pts[pts.length - 1]);
        pts = merged;

        // Organic staircase relaxation (skipping intermediate micro-jogs when clear)
        if (style === 'hand_drawn' && !isImpedanceSensitive && pts.length >= 3) {
          const relaxed: { x: number; y: number }[] = [pts[0]];
          let i = 0;
          while (i < pts.length - 1) {
            let jumped = false;
            // Try skipping 1 or 2 short staircase elbows for fluid sweeping runs
            const maxLook = Math.min(pts.length - 1, i + 3);
            for (let target = maxLook; target >= i + 2; target--) {
              const a = pts[i];
              const b = pts[target];
              const chordLen = Math.hypot(b.x - a.x, b.y - a.y);
              // Keep skips local/organic (up to 14mm) so overall topology stays neat
              if (chordLen <= 14 * curvature + 2) {
                if (isCandidatePolylineClear([a, b], sig.name, chain.layer, chain.width, reqClr)) {
                  relaxed.push(b);
                  i = target;
                  jumped = true;
                  break;
                }
              }
            }
            if (!jumped) {
              relaxed.push(pts[i + 1]);
              i++;
            }
          }
          pts = relaxed;
        }
      }

      // PASS B: Obstacle-Aware Circular Arc Corner Fillets
      const n = pts.length;
      const setbacks = new Array<number>(n).fill(0);
      const turnAngles = new Array<number>(n).fill(0);
      const maxLegFraction = style === 'hand_drawn' ? 0.34 + 0.14 * curvature : 0.24 + 0.16 * curvature;
      const maxFilletCapMm = style === 'hand_drawn' ? 2.5 + 7.5 * curvature : 1.5 + 4.0 * curvature;

      for (let i = 1; i < n - 1; i++) {
        const a = pts[i - 1];
        const b = pts[i];
        const c = pts[i + 1];
        const l1 = Math.hypot(b.x - a.x, b.y - a.y);
        const l2 = Math.hypot(c.x - b.x, c.y - b.y);
        if (l1 < 0.16 || l2 < 0.16) continue;
        const u1x = (b.x - a.x) / l1;
        const u1y = (b.y - a.y) / l1;
        const u2x = (c.x - b.x) / l2;
        const u2y = (c.y - b.y) / l2;
        const alpha = Math.atan2(u1x * u2y - u1y * u2x, u1x * u2x + u1y * u2y);
        const absDeg = Math.abs((alpha * 180) / Math.PI);
        if (absDeg < 5 || absDeg > 170) continue;

        turnAngles[i] = alpha;
        setbacks[i] = Math.min(Math.min(l1, l2) * maxLegFraction, maxFilletCapMm);
      }

      // Prevent adjacent setbacks on the same segment from overlapping
      for (let i = 0; i < n - 1; i++) {
        const legLen = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
        const sum = setbacks[i] + setbacks[i + 1];
        if (sum > legLen * 0.94 && sum > 1e-6) {
          const scale = (legLen * 0.94) / sum;
          setbacks[i] *= scale;
          setbacks[i + 1] *= scale;
        }
      }

      // Verify each corner fillet against foreign obstacles (shrinking radius if tight!)
      for (let i = 1; i < n - 1; i++) {
        let d = setbacks[i];
        if (d < 0.08) {
          setbacks[i] = 0;
          continue;
        }
        const a = pts[i - 1];
        const b = pts[i];
        const c = pts[i + 1];
        const l1 = Math.hypot(b.x - a.x, b.y - a.y);
        const l2 = Math.hypot(c.x - b.x, c.y - b.y);
        const curveDeg = (turnAngles[i] * 180) / Math.PI;

        let accepted = 0;
        for (let attempt = 0; attempt < 4; attempt++) {
          const tryD = d * Math.pow(0.6, attempt);
          if (tryD < 0.08) break;
          const p1x = b.x - ((b.x - a.x) / l1) * tryD;
          const p1y = b.y - ((b.y - a.y) / l1) * tryD;
          const p2x = b.x + ((c.x - b.x) / l2) * tryD;
          const p2y = b.y + ((c.y - b.y) / l2) * tryD;
          if (isArcClear(p1x, p1y, p2x, p2y, curveDeg, sig.name, chain.layer, chain.width, reqClr)) {
            accepted = tryD;
            break;
          }
        }
        setbacks[i] = accepted;
      }

      // Emit straight + filleted arc segments for this chain
      const chainSpecs: CurvedSegmentSpec[] = [];
      let cursor = { x: pts[0].x, y: pts[0].y };
      for (let i = 1; i < n - 1; i++) {
        const b = pts[i];
        const d = setbacks[i];
        if (d < 0.08) {
          if (Math.hypot(b.x - cursor.x, b.y - cursor.y) > 0.02) {
            chainSpecs.push({ x1: cursor.x, y1: cursor.y, x2: b.x, y2: b.y });
            cursor = b;
          }
          continue;
        }
        const a = pts[i - 1];
        const c = pts[i + 1];
        const l1 = Math.hypot(b.x - a.x, b.y - a.y);
        const l2 = Math.hypot(c.x - b.x, c.y - b.y);
        const p1 = { x: b.x - ((b.x - a.x) / l1) * d, y: b.y - ((b.y - a.y) / l1) * d };
        const p2 = { x: b.x + ((c.x - b.x) / l2) * d, y: b.y + ((c.y - b.y) / l2) * d };
        if (Math.hypot(p1.x - cursor.x, p1.y - cursor.y) > 0.025) {
          chainSpecs.push({ x1: cursor.x, y1: cursor.y, x2: p1.x, y2: p1.y });
        }
        chainSpecs.push({
          x1: p1.x,
          y1: p1.y,
          x2: p2.x,
          y2: p2.y,
          curve: (turnAngles[i] * 180) / Math.PI,
        });
        cursor = p2;
      }
      const lastPt = pts[n - 1];
      if (Math.hypot(lastPt.x - cursor.x, lastPt.y - cursor.y) > 0.02) {
        chainSpecs.push({ x1: cursor.x, y1: cursor.y, x2: lastPt.x, y2: lastPt.y });
      }

      // PASS C: Subtle Hand-Drawn Organic Bowing on long straight spans (vintage tape feel!)
      if (style === 'hand_drawn' && !isImpedanceSensitive) {
        for (let sIdx = 0; sIdx < chainSpecs.length; sIdx++) {
          const seg = chainSpecs[sIdx];
          if (seg.curve && Math.abs(seg.curve) > 0.5) continue;
          const len = Math.hypot(seg.x2 - seg.x1, seg.y2 - seg.y1);
          if (len < 2.2) continue;

          // Choose a gentle organic bow angle proportional to curvature, alternating naturally
          const rVal = seededOrganicVal(seg.x1, seg.y1, seg.x2, seg.y2, cIdx * 31 + sIdx);
          // Prefer direction consistent with adjacent arc if present, else gentle organic wave
          const sign = rVal >= 0 ? 1 : -1;
          // Target sagitta around 0.25..0.95 mm depending on length & curvature
          const targetSagitta = Math.min(len * 0.08, (0.28 + 0.65 * curvature) * (0.65 + 0.35 * Math.abs(rVal)));
          const baseCurveDeg = Math.min(26, (4 * Math.atan((2 * targetSagitta) / len) * 180) / Math.PI);

          for (const mult of [1.0, -1.0, 0.55, -0.55]) {
            const tryCurve = sign * mult * baseCurveDeg;
            if (Math.abs(tryCurve) < 2.5) continue;
            if (isArcClear(seg.x1, seg.y1, seg.x2, seg.y2, tryCurve, sig.name, chain.layer, chain.width, reqClr)) {
              seg.curve = tryCurve;
              break;
            }
          }
        }
      }

      for (const sp of chainSpecs) {
        const cleanCurve = sp.curve && Math.abs(sp.curve) >= 0.4 ? round4(sp.curve) : undefined;
        if (cleanCurve !== undefined) curvedSegmentsCount++;
        const w: EagleWire = {
          id: `hd_${stamp}_${wireSeq++}`,
          x1: round4(sp.x1),
          y1: round4(sp.y1),
          x2: round4(sp.x2),
          y2: round4(sp.y2),
          width: chain.width,
          layer: chain.layer,
          ...(cleanCurve !== undefined ? { curve: cleanCurve } : {}),
        };
        newSigWires.push(w);
      }
    }

    // Re-insert this signal's smoothed wires into spatial index so subsequent signals respect our curves!
    for (const w of newSigWires) {
      pushWireToSpatial(sig.name, w);
    }

    return {
      ...sig,
      wires: newSigWires,
    };
  });

  let totalLengthMm = 0;
  for (const s of nextSignals) {
    for (const w of s.wires) {
      totalLengthMm += computeWireArcLengthMm(w);
    }
  }

  return {
    board: {
      ...board,
      signals: nextSignals,
    },
    totalLengthMm: Number(totalLengthMm.toFixed(2)),
    curvedSegmentsCount,
  };
}
