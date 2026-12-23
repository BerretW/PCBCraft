import type {
  EagleDrcSettings,
  EagleElement,
  EaglePad,
  EagleSmd,
  EagleVia,
} from '../types/eagle';
import { resolveEagleDruConstraints } from './eagleDru';

export interface ResolvedViaGeometry {
  drillMm: number;
  diameterMm: number;
  minDiameterMm: number;
  ringMm: number;
  isLegal: boolean;
}

export interface ResolvedPadGeometry {
  x: number;
  y: number;
  rx: number;
  ry: number;
  rotationDeg: number;
  drillMm: number;
  diameterMm: number;
  ringMm: number;
  isRound: boolean;
  shape: EaglePad['shape'];
}

export interface ResolvedSmdGeometry {
  x: number;
  y: number;
  rx: number;
  ry: number;
  roundness: number;
  layer: number;
  isRound: boolean;
}

export interface AdaptiveRoutingPlan {
  globalStepMm: number;
  fineStepMm: number;
  localRadiusMm: number;
  fanoutMode: 'fine-pitch' | 'standard';
}

function finitePositive(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

function transformLocalPoint(
  lx: number,
  ly: number,
  element: EagleElement
): { x: number; y: number } {
  const mx = element.mirrored ? -lx : lx;
  const rad = (element.rot * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: element.x + mx * cos - ly * sin,
    y: element.y + mx * sin + ly * cos,
  };
}

export function selectAdaptiveRoutingStep(
  padPitch: number,
  userGridMm: number,
  traceWidthMm: number,
  clearanceMm: number,
  boardAreaMm2: number
): number {
  const pitch = Number.isFinite(padPitch) && padPitch > 0 ? padPitch : 2.54;
  const userGrid = Number.isFinite(userGridMm) && userGridMm > 0.05
    ? userGridMm
    : 0.35;
  const effectivePitch =
    boardAreaMm2 > 10000 && pitch >= 1.1
      ? pitch
      : pitch;

  let pitchStep: number;
  if (effectivePitch <= 0.68) {
    pitchStep = Math.max(0.05, effectivePitch / 5);
  } else if (effectivePitch < 0.95) {
    pitchStep = Math.max(0.1, effectivePitch / 3.5);
  } else {
    pitchStep = Math.min(0.254, Math.max(0.127, effectivePitch / 10));
  }

  const tracePitch = Math.max(0.05, traceWidthMm + clearanceMm);
  const alignedStep = pitch >= 1.1
    ? [1.27 / 8, 1.27 / 6, 1.27 / 5, 1.27 / 4, 1.27 / 3, 1.27 / 2]
      .filter((candidate) => candidate + 0.015 >= pitchStep)
      .reduce((best, candidate) =>
        Math.ceil(tracePitch / candidate) * candidate < Math.ceil(tracePitch / best) * best
          ? candidate
          : best,
      pitchStep)
    : pitchStep;

  return Math.max(0.05, Math.min(userGrid, alignedStep));
}

export function buildAdaptiveRoutingPlan(
  padPitch: number,
  userGridMm: number,
  traceWidthMm: number,
  clearanceMm: number,
  boardAreaMm2: number
): AdaptiveRoutingPlan {
  const globalStepMm = selectAdaptiveRoutingStep(
    padPitch,
    userGridMm,
    traceWidthMm,
    clearanceMm,
    boardAreaMm2
  );
  const finePitch = Number.isFinite(padPitch) && padPitch > 0 && padPitch <= 0.68;
  const fineStepMm = finePitch
    ? Math.max(0.05, Math.min(0.127, padPitch / 5))
    : Math.max(0.127, globalStepMm);
  return {
    globalStepMm,
    fineStepMm,
    localRadiusMm: finePitch ? 4 + Math.max(traceWidthMm, clearanceMm) * 3 : 8,
    fanoutMode: finePitch ? 'fine-pitch' : 'standard',
  };
}

export function getRoutingBusKey(signalName: string, lengthGroup?: string): string {
  const explicit = lengthGroup?.trim();
  if (explicit) return `group:${explicit.toUpperCase()}`;
  const match = signalName.trim().match(/^(.+?)(\d+)$/);
  return match ? `numeric:${match[1].toUpperCase()}` : `name:${signalName.trim().toUpperCase()}`;
}

export function compareBusSignalNames(
  nameA: string,
  nameB: string,
  lengthGroupA?: string,
  lengthGroupB?: string
): number {
  const keyA = getRoutingBusKey(nameA, lengthGroupA);
  const keyB = getRoutingBusKey(nameB, lengthGroupB);
  if (keyA !== keyB) return keyA.localeCompare(keyB);
  const indexA = Number(nameA.match(/(\d+)$/)?.[1] ?? Number.MAX_SAFE_INTEGER);
  const indexB = Number(nameB.match(/(\d+)$/)?.[1] ?? Number.MAX_SAFE_INTEGER);
  if (indexA !== indexB) return indexA - indexB;
  return nameA.localeCompare(nameB);
}

export function pointToPadShapeDistance(
  px: number,
  py: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  shape: EaglePad['shape'] = 'round',
  rotationDeg = 0
): number {
  const rad = (-rotationDeg * Math.PI) / 180;
  const dx = px - cx;
  const dy = py - cy;
  const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
  const ly = dx * Math.sin(rad) + dy * Math.cos(rad);

  if (shape === 'round') {
    const ellipse = rx === ry
      ? Math.max(0, Math.hypot(lx, ly) - rx)
      : (() => {
          const ex = lx / Math.max(rx, 1e-6);
          const ey = ly / Math.max(ry, 1e-6);
          const normalized = Math.hypot(ex, ey);
          return normalized <= 1
            ? 0
            : Math.max(0, Math.hypot(lx, ly) - Math.max(rx, ry));
        })();
    return ellipse;
  }
  if (shape === 'octagon') {
    const chamfer = 0.293;
    const vertices = [
      { x: cx + (rx * chamfer), y: cy - ry },
      { x: cx + rx, y: cy - (ry * chamfer) },
      { x: cx + rx, y: cy + (ry * chamfer) },
      { x: cx + (rx * chamfer), y: cy + ry },
      { x: cx - (rx * chamfer), y: cy + ry },
      { x: cx - rx, y: cy + (ry * chamfer) },
      { x: cx - rx, y: cy - (ry * chamfer) },
      { x: cx - (rx * chamfer), y: cy - ry },
    ];
    const unrotated = vertices.map((vertex) => {
      const vx = vertex.x - cx;
      const vy = vertex.y - cy;
      const rr = (rotationDeg * Math.PI) / 180;
      return {
        x: cx + vx * Math.cos(rr) - vy * Math.sin(rr),
        y: cy + vx * Math.sin(rr) + vy * Math.cos(rr),
      };
    });
    let inside = false;
    let minDistance = Infinity;
    for (let i = 0, j = unrotated.length - 1; i < unrotated.length; j = i++) {
      const a = unrotated[j];
      const b = unrotated[i];
      if ((a.y > py) !== (b.y > py)) {
        const intersectionX = (b.x - a.x) * (py - a.y) / (b.y - a.y) + a.x;
        if (px < intersectionX) inside = !inside;
      }
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const lenSq = dx * dx + dy * dy;
      const t = lenSq > 0 ? Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / lenSq)) : 0;
      minDistance = Math.min(minDistance, Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy)));
    }
    return inside ? 0 : minDistance;
  }
  return Math.hypot(Math.max(0, Math.abs(lx) - rx), Math.max(0, Math.abs(ly) - ry));
}

export function segmentToPadShapeDistance(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  shape: EaglePad['shape'] = 'round',
  rotationDeg = 0
): number {
  if (pointToPadShapeDistance(x1, y1, cx, cy, rx, ry, shape, rotationDeg) === 0 ||
      pointToPadShapeDistance(x2, y2, cx, cy, rx, ry, shape, rotationDeg) === 0) return 0;
  const samples = 12;
  let minDistance = Infinity;
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const x = x1 + (x2 - x1) * t;
    const y = y1 + (y2 - y1) * t;
    minDistance = Math.min(
      minDistance,
      pointToPadShapeDistance(x, y, cx, cy, rx, ry, shape, rotationDeg)
    );
  }
  return minDistance;
}

export function resolveViaGeometry(
  via: Pick<EagleVia, 'drill' | 'diameter'>,
  drc: EagleDrcSettings | undefined
): ResolvedViaGeometry {
  const dru = resolveEagleDruConstraints(drc);
  const drillMm = Math.max(dru.minDrillMm, finitePositive(via.drill, dru.minDrillMm));
  const rvOuter = Math.max(0.01, dru.rvViaOuter);
  const ringMm = Math.max(dru.rlMinViaOuterMm, Math.min(dru.rlMaxViaOuterMm, drillMm * rvOuter));
  const minDiameterMm = drillMm + 2 * ringMm;
  const diameterMm = finitePositive(via.diameter, minDiameterMm);
  return {
    drillMm,
    diameterMm,
    minDiameterMm,
    ringMm,
    isLegal: diameterMm + 0.00001 >= minDiameterMm,
  };
}

export function resolvePadGeometry(
  pad: EaglePad,
  element: EagleElement,
  drc: EagleDrcSettings | undefined
): ResolvedPadGeometry {
  const pt = transformLocalPoint(pad.x, pad.y, element);
  const dru = resolveEagleDruConstraints(drc);
  const drillMm = finitePositive(pad.drill, dru.minDrillMm);
  const ringMm = Math.max(dru.rlMinPadTopMm, Math.min(dru.rlMaxPadTopMm, drillMm * dru.rvPadTop));

  const legacyAutoDiameter =
    Math.abs(pad.diameter - drillMm * 1.8) < 0.03 ||
    pad.diameter > drillMm + 0.62;
  const diameterMm = legacyAutoDiameter
    ? drillMm + 2 * ringMm
    : finitePositive(pad.diameter, drillMm + 2 * ringMm);
  const shape = pad.shape ?? 'round';

  let rx = diameterMm / 2;
  let ry = diameterMm / 2;
  if (shape === 'square') {
    rx = diameterMm / 2;
    ry = diameterMm / 2;
  } else if (shape === 'long') {
    rx = Math.max(diameterMm / 2, drillMm);
    ry = drillMm / 2;
  }

  const padRot = ((pad.rot ?? 0) + element.rot) % 360;
  if (Math.abs(padRot % 180) === 90) {
    [rx, ry] = [ry, rx];
  }

  return {
    x: pt.x,
    y: pt.y,
    rx,
    ry,
    rotationDeg: padRot,
    drillMm,
    diameterMm,
    ringMm,
    isRound: shape === 'round' || shape === 'octagon',
    shape,
  };
}

export function resolveSmdGeometry(
  smd: EagleSmd,
  element: EagleElement
): ResolvedSmdGeometry {
  const pt = transformLocalPoint(smd.x, smd.y, element);
  const totalRot = (((element.rot + (smd.rot ?? 0)) % 180) + 180) % 180;
  const swapped = Math.abs(totalRot - 90) < 45;
  let rx = (swapped ? smd.dy : smd.dx) / 2;
  let ry = (swapped ? smd.dx : smd.dy) / 2;
  if (!Number.isFinite(rx) || rx < 0) rx = 0.1;
  if (!Number.isFinite(ry) || ry < 0) ry = 0.1;
  const roundness = Math.max(0, Math.min(100, finitePositive(smd.roundness, 0)));
  const effLayer = element.mirrored
    ? smd.layer === 1 ? 16 : smd.layer === 16 ? 1 : smd.layer
    : smd.layer;
  return {
    x: pt.x,
    y: pt.y,
    rx,
    ry,
    roundness,
    layer: effLayer,
    isRound: roundness >= 85 && Math.abs(rx - ry) < 0.05,
  };
}
