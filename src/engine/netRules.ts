import type {
  EagleDifferentialPair,
  EagleNetClass,
  EagleProject,
  EagleRouteConfig,
  EagleSignal,
  ResolvedSignalRules,
} from '../types/eagle';

export const DEFAULT_NET_CLASSES: EagleNetClass[] = [
  {
    id: 0,
    name: 'default',
    widthMm: 0.254,
    clearanceMm: 0.2,
    viaDrillMm: 0.35,
    viaDiameterMm: 0.7,
    allowedLayers: 'both',
    noRightAngles: false,
    highSpeed: false,
    lengthToleranceMm: 1.0,
  },
  {
    id: 1,
    name: 'Power',
    widthMm: 0.5,
    clearanceMm: 0.25,
    viaDrillMm: 0.4,
    viaDiameterMm: 0.85,
    allowedLayers: 'both',
    noRightAngles: false,
    highSpeed: false,
    lengthToleranceMm: 2.0,
  },
  {
    id: 2,
    name: 'HighSpeed',
    widthMm: 0.254,
    clearanceMm: 0.25,
    viaDrillMm: 0.3,
    viaDiameterMm: 0.65,
    allowedLayers: 'top',
    noRightAngles: true,
    highSpeed: true,
    lengthToleranceMm: 0.5,
  },
  {
    id: 3,
    name: 'DiffPair_90R',
    widthMm: 0.254,
    clearanceMm: 0.2,
    viaDrillMm: 0.3,
    viaDiameterMm: 0.65,
    allowedLayers: 'both',
    noRightAngles: true,
    highSpeed: true,
    lengthToleranceMm: 0.5,
  },
];

export function getProjectNetClasses(project: EagleProject): EagleNetClass[] {
  if (project.netClasses && project.netClasses.length > 0) {
    return project.netClasses;
  }
  return DEFAULT_NET_CLASSES;
}

export function getProjectDiffPairs(project: EagleProject): EagleDifferentialPair[] {
  return project.diffPairs || [];
}

/**
 * Resolves the effective routing constraints for a given signal name by merging:
 * 1. Global RouteConfig defaults
 * 2. Assigned EAGLE Net Class (from netRuleOverrides or schematic net.netClass)
 * 3. Per-net overrides (widthMm, allowedLayers, noRightAngles, viaDrillMm, lengthGroup, etc.)
 * 4. Differential Pair rules (if the signal belongs to a configured Diff Pair)
 */
export function resolveSignalRules(
  project: EagleProject,
  signalName: string,
  routeConfig?: Partial<EagleRouteConfig>
): ResolvedSignalRules {
  const classes = getProjectNetClasses(project);
  const override = project.netRuleOverrides?.[signalName];
  const schNet = project.schematic.nets.find((n) => n.name === signalName);
  const diffPair = getProjectDiffPairs(project).find(
    (dp) => dp.posSignal === signalName || dp.negSignal === signalName
  );
  const diffPairRole: 'pos' | 'neg' | undefined = diffPair
    ? diffPair.posSignal === signalName
      ? 'pos'
      : 'neg'
    : undefined;

  const netClassId = override?.netClassId ?? schNet?.netClass ?? 0;
  const cls = classes.find((c) => c.id === netClassId) || classes[0] || DEFAULT_NET_CLASSES[0];

  const defaultWidth =
    netClassId === 0
      ? (routeConfig?.traceWidthMm ?? cls.widthMm)
      : cls.widthMm;
  const defaultClearance =
    netClassId === 0
      ? (routeConfig?.clearanceMm ?? cls.clearanceMm)
      : cls.clearanceMm;
  const defaultViaDrill =
    netClassId === 0
      ? (routeConfig?.viaDrillMm ?? cls.viaDrillMm)
      : cls.viaDrillMm;
  const defaultViaDia =
    netClassId === 0
      ? (routeConfig?.viaDiameterMm ?? cls.viaDiameterMm)
      : cls.viaDiameterMm;

  const widthMm = override?.widthMm ?? diffPair?.widthMm ?? defaultWidth;
  const clearanceMm = override?.clearanceMm ?? defaultClearance;
  const viaDrillMm = override?.viaDrillMm ?? diffPair?.viaDrillMm ?? defaultViaDrill;
  const viaDiameterMm = Math.max(
    viaDrillMm + 0.25,
    override?.viaDiameterMm ?? diffPair?.viaDiameterMm ?? defaultViaDia
  );
  const allowedLayers = override?.allowedLayers ?? diffPair?.allowedLayers ?? cls.allowedLayers ?? 'both';
  const explicitRoutingLayersRaw =
    override?.routingLayers && override.routingLayers.length > 0
      ? override.routingLayers
      : diffPair?.routingLayers && diffPair.routingLayers.length > 0
      ? diffPair.routingLayers
      : cls.routingLayers && cls.routingLayers.length > 0
      ? cls.routingLayers
      : undefined;
  const routingLayers = explicitRoutingLayersRaw
    ? Array.from(new Set(explicitRoutingLayersRaw.filter((l) => l >= 1 && l <= 16))).sort((a, b) => a - b)
    : allowedLayers === 'top'
    ? [1]
    : allowedLayers === 'bottom'
    ? [16]
    : undefined;

  const noRightAngles = Boolean(override?.noRightAngles ?? diffPair?.noRightAngles ?? cls.noRightAngles);
  const highSpeed = Boolean(override?.highSpeed ?? (diffPair ? true : cls.highSpeed));
  const lengthToleranceMm =
    override?.lengthToleranceMm ?? diffPair?.maxSkewMm ?? cls.lengthToleranceMm ?? 0.5;

  const hasOverride = Boolean(
    override &&
      (override.widthMm !== undefined ||
        override.clearanceMm !== undefined ||
        override.viaDrillMm !== undefined ||
        override.viaDiameterMm !== undefined ||
        override.allowedLayers !== undefined ||
        (override.routingLayers !== undefined && override.routingLayers.length > 0) ||
        override.noRightAngles !== undefined ||
        override.highSpeed !== undefined ||
        override.lengthGroup !== undefined ||
        override.targetLengthMm !== undefined ||
        (override.netClassId !== undefined && override.netClassId !== (schNet?.netClass ?? 0)))
  );

  return {
    signalName,
    netClassId: cls.id,
    netClassName: cls.name,
    widthMm,
    clearanceMm,
    viaDrillMm,
    viaDiameterMm,
    allowedLayers,
    routingLayers,
    noRightAngles,
    highSpeed,
    lengthGroup: override?.lengthGroup,
    targetLengthMm: override?.targetLengthMm,
    lengthToleranceMm,
    diffPair,
    diffPairRole,
    hasOverride,
  };
}

/**
 * Computes total routed copper length of a signal in millimeters (excluding Layer 19 airwires).
 */
export function computeSignalCopperLengthMm(signal: EagleSignal | undefined): number {
  if (!signal) return 0;
  let total = 0;
  for (const w of signal.wires) {
    if (w.layer === 19) continue;
    total += Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
  }
  return Number(total.toFixed(2));
}

/**
 * Detects sharp ~90° (or sharper) corners between adjacent copper segments on the same layer.
 * Excludes multi-branch T-junctions (degree >= 3) and optional component pad centers.
 */
export function detectSharpCorners(
  signal: EagleSignal,
  padCoords?: Array<{ x: number; y: number }>
): Array<{ x: number; y: number; angleDeg: number }> {
  const copper = signal.wires.filter((w) => w.layer >= 1 && w.layer <= 16);
  const corners: Array<{ x: number; y: number; angleDeg: number }> = [];
  const eps = 0.08;

  const countIncidentAt = (x: number, y: number, layer: number): number => {
    let count = 0;
    for (const w of copper) {
      if (w.layer !== layer) continue;
      if (Math.hypot(w.x1 - x, w.y1 - y) <= eps || Math.hypot(w.x2 - x, w.y2 - y) <= eps) {
        count++;
      }
    }
    return count;
  };

  const isOnPad = (x: number, y: number): boolean => {
    if (!padCoords || padCoords.length === 0) return false;
    for (const p of padCoords) {
      if (Math.hypot(p.x - x, p.y - y) <= 0.35) return true;
    }
    return false;
  };

  for (let i = 0; i < copper.length; i++) {
    const a = copper[i];
    const aLen = Math.hypot(a.x2 - a.x1, a.y2 - a.y1);
    if (aLen < 0.05) continue;

    for (let j = i + 1; j < copper.length; j++) {
      const b = copper[j];
      if (a.layer !== b.layer) continue;
      const bLen = Math.hypot(b.x2 - b.x1, b.y2 - b.y1);
      if (bLen < 0.05) continue;

      // Find shared junction vertex and outgoing unit vectors from junction
      let jx = 0;
      let jy = 0;
      let ux = 0;
      let uy = 0;
      let vx = 0;
      let vy = 0;
      let matched = false;

      if (Math.hypot(a.x2 - b.x1, a.y2 - b.y1) <= eps) {
        jx = a.x2;
        jy = a.y2;
        ux = (a.x1 - a.x2) / aLen;
        uy = (a.y1 - a.y2) / aLen;
        vx = (b.x2 - b.x1) / bLen;
        vy = (b.y2 - b.y1) / bLen;
        matched = true;
      } else if (Math.hypot(a.x1 - b.x2, a.y1 - b.y2) <= eps) {
        jx = a.x1;
        jy = a.y1;
        ux = (a.x2 - a.x1) / aLen;
        uy = (a.y2 - a.y1) / aLen;
        vx = (b.x1 - b.x2) / bLen;
        vy = (b.y1 - b.y2) / bLen;
        matched = true;
      } else if (Math.hypot(a.x2 - b.x2, a.y2 - b.y2) <= eps) {
        jx = a.x2;
        jy = a.y2;
        ux = (a.x1 - a.x2) / aLen;
        uy = (a.y1 - a.y2) / aLen;
        vx = (b.x1 - b.x2) / bLen;
        vy = (b.y1 - b.y2) / bLen;
        matched = true;
      } else if (Math.hypot(a.x1 - b.x1, a.y1 - b.y1) <= eps) {
        jx = a.x1;
        jy = a.y1;
        ux = (a.x2 - a.x1) / aLen;
        uy = (a.y2 - a.y1) / aLen;
        vx = (b.x2 - b.x1) / bLen;
        vy = (b.y2 - b.y1) / bLen;
        matched = true;
      }

      if (!matched) continue;
      // Ignore T-junctions / star fanouts (degree >= 3) and direct pad centers
      if (countIncidentAt(jx, jy, a.layer) >= 3 || isOnPad(jx, jy)) continue;

      // Dot product of two outgoing vectors:
      // 180° straight = -1, 135° chamfered = -0.707, 90° right angle = 0, <90° acute = >0
      const dot = Math.max(-1, Math.min(1, ux * vx + uy * vy));
      const interiorAngleDeg = (Math.acos(dot) * 180) / Math.PI;
      if (interiorAngleDeg <= 96) {
        corners.push({ x: jx, y: jy, angleDeg: Math.round(interiorAngleDeg) });
      }
    }
  }
  return corners;
}

/**
 * Auto-detects standard EAGLE differential pair names:
 *  - *_P / *_N, *_DP / *_DM, *+ / *-, *_POS / *_NEG, D+ / D-
 */
export function autoDetectDifferentialPairs(
  signalNames: string[],
  existingPairs: EagleDifferentialPair[]
): EagleDifferentialPair[] {
  const used = new Set<string>();
  for (const dp of existingPairs) {
    used.add(dp.posSignal);
    used.add(dp.negSignal);
  }
  const nameSet = new Set(signalNames);
  const found: EagleDifferentialPair[] = [];

  const patterns: Array<[RegExp, string]> = [
    [/^(.+?)_DP$/i, '$1_DM'],
    [/^(.+?)_P$/i, '$1_N'],
    [/^(.+?)_POS$/i, '$1_NEG'],
    [/^(.+?)\+$/, '$1-'],
    [/^(.+?)P$/, '$1N'],
  ];

  for (const name of signalNames) {
    if (used.has(name)) continue;
    for (const [re, repl] of patterns) {
      if (!re.test(name)) continue;
      const mate = name.replace(re, repl);
      if (mate !== name && nameSet.has(mate) && !used.has(mate)) {
        const baseName = name.replace(re, '$1').replace(/_$/, '') || name;
        found.push({
          id: `dp_${baseName.toLowerCase()}_${Date.now().toString(36)}_${found.length}`,
          name: baseName,
          posSignal: name,
          negSignal: mate,
          widthMm: 0.254,
          gapMm: 0.2,
          maxSkewMm: 0.5,
          allowedLayers: 'both',
          noRightAngles: true,
          viaDrillMm: 0.3,
          viaDiameterMm: 0.65,
        });
        used.add(name);
        used.add(mate);
        break;
      }
    }
  }
  return found;
}
