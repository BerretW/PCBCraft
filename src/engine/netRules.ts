import type {
  EagleDifferentialPair,
  EagleNetClass,
  EagleProject,
  EagleRouteConfig,
  EagleSignal,
  NetClassType,
  ResolvedSignalRules,
} from '../types/eagle';
import { resolveEagleDruConstraints } from './eagleDru';

// ============================================================================
// RF & Analog Physics Calculators (Hammerstad-Jensen Microstrip, Wadell CPWG, IPC-2221)
// ============================================================================

/**
 * Hilberg / Wadell closed-form approximation for the ratio of complete elliptic
 * integrals of the first kind: K(k) / K'(k), where k' = sqrt(1 - k^2).
 */
function ellipticIntegralRatio(kRaw: number): number {
  const k = Math.max(1e-7, Math.min(1 - 1e-7, kRaw));
  if (k <= Math.SQRT1_2) {
    const kp = Math.sqrt(Math.max(1e-12, 1 - k * k));
    const num = 2 * (1 + Math.sqrt(kp));
    const den = Math.max(1e-12, 1 - Math.sqrt(kp));
    return Math.PI / Math.log(num / den);
  }
  const num = 2 * (1 + Math.sqrt(k));
  const den = Math.max(1e-12, 1 - Math.sqrt(k));
  return Math.log(num / den) / Math.PI;
}

/**
 * Computes single-ended Microstrip characteristic impedance Z0 (Ohms) using the
 * Hammerstad-Jensen model with copper foil thickness correction.
 */
export function computeMicrostripImpedanceOhm(
  widthMm: number,
  heightMm: number,
  er = 4.4,
  copperThicknessMm = 0.035
): number {
  const w = Math.max(0.02, widthMm);
  const h = Math.max(0.02, heightMm);
  const t = Math.max(0.001, copperThicknessMm);
  const epsR = Math.max(1.0, er);

  // Effective width accounting for finite copper thickness (IPC / Hammerstad)
  const wEff = w + (1.25 * t / Math.PI) * (1 + Math.log((2 * h) / t));
  const u = Math.max(0.01, wEff / h);

  let epsEff =
    (epsR + 1) / 2 +
    ((epsR - 1) / 2) * Math.pow(1 + 12 / u, -0.5);
  if (u < 1) {
    epsEff += 0.04 * (epsR - 1) * Math.pow(1 - u, 2) * 0.5;
  }

  let z0: number;
  if (u <= 1) {
    z0 = (60 / Math.sqrt(epsEff)) * Math.log(8 / u + 0.25 * u);
  } else {
    z0 = (120 * Math.PI) / (Math.sqrt(epsEff) * (u + 1.393 + 0.667 * Math.log(u + 1.444)));
  }
  return Number(Math.max(1, z0).toFixed(2));
}

/**
 * Solves for the required Microstrip trace width (mm) to achieve target impedance Z0 (Ohms).
 */
export function computeMicrostripWidthMm(
  targetZ0Ohm: number,
  heightMm: number,
  er = 4.4,
  copperThicknessMm = 0.035
): number {
  const target = Math.max(10, Math.min(200, targetZ0Ohm));
  let lo = 0.05;
  let hi = Math.max(25, heightMm * 14);
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) * 0.5;
    const z = computeMicrostripImpedanceOhm(mid, heightMm, er, copperThicknessMm);
    if (z > target) {
      lo = mid; // wider trace lowers Z0
    } else {
      hi = mid;
    }
  }
  return Number(((lo + hi) * 0.5).toFixed(3));
}

/**
 * Computes Conductor-Backed Coplanar Waveguide with Ground (CPWG) impedance Z0 (Ohms)
 * using conformal mapping (Wadell / Ghione-Naldi) with finite-thickness width adjustment.
 */
export function computeCpwgImpedanceOhm(
  widthMm: number,
  gapMm: number,
  heightMm: number,
  er = 4.4,
  copperThicknessMm = 0.035
): number {
  const w = Math.max(0.02, widthMm);
  const g = Math.max(0.04, gapMm);
  const h = Math.max(0.02, heightMm);
  const t = Math.max(0.001, copperThicknessMm);
  const epsR = Math.max(1.0, er);

  // Small copper thickness delta (increases effective center width slightly, narrows effective gap)
  const delta = Math.min(g * 0.35, (1.25 * t / Math.PI) * (1 + Math.log((4 * Math.PI * w) / t)));
  const wEff = w + delta * 0.5;
  const gEff = Math.max(0.02, g - delta * 0.5);

  const a = wEff;
  const b = wEff + 2 * gEff;
  const k0 = a / b;
  const k1 = Math.tanh((Math.PI * a) / (4 * h)) / Math.tanh((Math.PI * b) / (4 * h));

  const r0 = ellipticIntegralRatio(k0); // K(k0)/K'(k0)
  const r1 = ellipticIntegralRatio(k1); // K(k1)/K'(k1)

  const q = r1 / (r0 + r1);
  const epsEff = 1 + (epsR - 1) * q;
  const z0 = (60 * Math.PI) / (Math.sqrt(epsEff) * (r0 + r1));
  return Number(Math.max(1, z0).toFixed(2));
}

/**
 * Solves for the required CPWG center trace width (mm) to achieve target impedance Z0 (Ohms).
 */
export function computeCpwgWidthMm(
  targetZ0Ohm: number,
  gapMm: number,
  heightMm: number,
  er = 4.4,
  copperThicknessMm = 0.035
): number {
  const target = Math.max(10, Math.min(200, targetZ0Ohm));
  let lo = 0.05;
  let hi = Math.max(20, heightMm * 12);
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) * 0.5;
    const z = computeCpwgImpedanceOhm(mid, gapMm, heightMm, er, copperThicknessMm);
    if (z > target) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return Number(((lo + hi) * 0.5).toFixed(3));
}

/**
 * Computes the calculated impedance Z0 for a class or resolved rule set (returns null if not an RF class).
 */
export function computeClassCalculatedImpedanceOhm(cls: {
  classType?: NetClassType;
  widthMm: number;
  substrateHeightMm?: number;
  substrateEr?: number;
  copperThicknessMm?: number;
  coplanarGapMm?: number;
}): number | null {
  const h = cls.substrateHeightMm ?? 0.2;
  const er = cls.substrateEr ?? 4.4;
  const t = cls.copperThicknessMm ?? 0.035;
  if (cls.classType === 'rf-microstrip') {
    return computeMicrostripImpedanceOhm(cls.widthMm, h, er, t);
  }
  if (cls.classType === 'rf-cpwg') {
    const gap = cls.coplanarGapMm ?? 0.25;
    return computeCpwgImpedanceOhm(cls.widthMm, gap, h, er, t);
  }
  return null;
}

/**
 * Computes minimum trace width (mm) for a given continuous current (A) per IPC-2221.
 */
export function computeIpc2221WidthMm(
  currentA: number,
  tempRiseC = 10,
  copperThicknessMm = 0.035,
  internalLayer = false
): number {
  const I = Math.max(0.01, currentA);
  const dT = Math.max(1, tempRiseC);
  const k = internalLayer ? 0.024 : 0.048;
  const b = 0.44;
  const c = 0.725;
  const areaMilSq = Math.pow(I / (k * Math.pow(dT, b)), 1 / c);
  const oz = Math.max(0.25, copperThicknessMm / 0.035);
  const widthMil = areaMilSq / (oz * 1.378);
  return Number(Math.max(0.1, widthMil * 0.0254).toFixed(3));
}

/**
 * Computes maximum continuous current (A) for a given trace width (mm) per IPC-2221.
 */
export function computeIpc2221MaxCurrentA(
  widthMm: number,
  tempRiseC = 10,
  copperThicknessMm = 0.035,
  internalLayer = false
): number {
  const wMil = Math.max(1, widthMm / 0.0254);
  const oz = Math.max(0.25, copperThicknessMm / 0.035);
  const areaMilSq = wMil * oz * 1.378;
  const k = internalLayer ? 0.024 : 0.048;
  const I = k * Math.pow(Math.max(1, tempRiseC), 0.44) * Math.pow(areaMilSq, 0.725);
  return Number(I.toFixed(2));
}

export const SUBSTRATE_PRESETS: Array<{
  id: string;
  label: string;
  er: number;
  heightMm: number;
  copperThicknessMm: number;
}> = [
  { id: 'fr4_4l_jlc', label: 'FR4 4-vrstvá (JLC7628, H=0.21mm, εr=4.4)', er: 4.4, heightMm: 0.21, copperThicknessMm: 0.035 },
  { id: 'fr4_4l_3313', label: 'FR4 4-vrstvá (JLC3313, H=0.10mm, εr=4.05)', er: 4.05, heightMm: 0.1, copperThicknessMm: 0.035 },
  { id: 'fr4_2l_16', label: 'FR4 2-vrstvá (1.6mm, εr=4.4)', er: 4.4, heightMm: 1.6, copperThicknessMm: 0.035 },
  { id: 'fr4_2l_08', label: 'FR4 2-vrstvá tenká (0.8mm, εr=4.4)', er: 4.4, heightMm: 0.8, copperThicknessMm: 0.035 },
  { id: 'ro4350b_05', label: 'Rogers RO4350B RF (H=0.508mm, εr=3.48)', er: 3.48, heightMm: 0.508, copperThicknessMm: 0.035 },
  { id: 'isola_fr408', label: 'Isola FR408HR RF (H=0.254mm, εr=3.68)', er: 3.68, heightMm: 0.254, copperThicknessMm: 0.035 },
];

export const NET_CLASS_TYPE_META: Record<
  NetClassType,
  {
    label: string;
    shortBadge: string;
    badgeColor: string;
    description: string;
  }
> = {
  standard: {
    label: 'Standardní (Digitální)',
    shortBadge: 'STD',
    badgeColor: 'bg-slate-800/80 border-slate-600/60 text-slate-200',
    description: 'Běžné digitální a řídicí signály bez speciálních VF nebo nízkošumových omezení.',
  },
  power: {
    label: 'Napájení (Power / IPC-2221)',
    shortBadge: 'PWR',
    badgeColor: 'bg-amber-900/60 border-amber-500/60 text-amber-200',
    description: 'Silové napájecí větve s kontrolou proudové zatížitelnosti dle normy IPC-2221.',
  },
  'high-speed': {
    label: 'High-Speed / Sběrnice',
    shortBadge: 'HS',
    badgeColor: 'bg-sky-900/60 border-sky-500/60 text-sky-200',
    description: 'Rychlé sběrnice (SPI, USB, Clock) se zákazem 90° ohybů a srovnáváním délek.',
  },
  'rf-microstrip': {
    label: 'RF Mikropásek (50Ω / 75Ω Microstrip)',
    shortBadge: 'RF μS',
    badgeColor: 'bg-fuchsia-900/60 border-fuchsia-500/70 text-fuchsia-200',
    description: 'Vysokofrekvenční vedení s řízenou impedancí nad souvislou zemní plochou, max 0 prokovů a 3W odstupem.',
  },
  'rf-cpwg': {
    label: 'RF Koplanární vlnovod (CPWG + Via Fence)',
    shortBadge: 'RF CPWG',
    badgeColor: 'bg-rose-900/70 border-rose-500/70 text-rose-200',
    description: 'Stíněný VF vlnovod (vysílače, PA, LNA, antény) s automatickým GND Via Fence lemováním a řízenou impedancí.',
  },
  'analog-sensitive': {
    label: 'Citlivý Analog / Hi-Z Audio (Guard Trace)',
    shortBadge: 'ANALOG',
    badgeColor: 'bg-violet-900/60 border-violet-500/70 text-violet-200',
    description: 'Nízkošumové vstupy předzesilovačů, zpětné vazby a krystaly s automatickým stínicím Guard Trace (AGND) a izolací od digitálu.',
  },
  'analog-power': {
    label: 'Analogové napájení & Star-Ground (Audio PA)',
    shortBadge: 'STAR-GND',
    badgeColor: 'bg-teal-900/60 border-teal-500/70 text-teal-200',
    description: 'Hvězdicová zem (AGND) a čisté analogové napájení zesilovačů s nízkou impedancí a proudovou kontrolou.',
  },
};

export function inferNetClassType(cls: Partial<EagleNetClass>): NetClassType {
  if (cls.classType) return cls.classType;
  const n = (cls.name || '').toLowerCase();
  if (n.includes('cpwg') || cls.viaFenceEnabled) return 'rf-cpwg';
  if (n.includes('rf') || n.includes('50r') || n.includes('50ohm') || n.includes('microstrip') || cls.targetImpedanceOhm) {
    return 'rf-microstrip';
  }
  if (n.includes('star') || n.includes('agnd') || cls.starGround) return 'analog-power';
  if (n.includes('analog') || n.includes('audio') || n.includes('lna') || n.includes('preamp') || cls.guardTraceEnabled) {
    return 'analog-sensitive';
  }
  if (n.includes('power') || n.includes('pwr') || cls.currentCapacityA) return 'power';
  if (cls.highSpeed || n.includes('high') || n.includes('diff')) return 'high-speed';
  return 'standard';
}

export function createPresetNetClass(type: NetClassType, id: number): EagleNetClass {
  switch (type) {
    case 'rf-microstrip':
      return {
        id,
        name: 'RF_50R_Microstrip',
        classType: 'rf-microstrip',
        widthMm: 0.38,
        clearanceMm: 0.35,
        viaDrillMm: 0.3,
        viaDiameterMm: 0.65,
        allowedLayers: 'top',
        routingLayers: [1],
        noRightAngles: true,
        highSpeed: true,
        lengthToleranceMm: 0.5,
        targetImpedanceOhm: 50,
        substrateEr: 4.4,
        substrateHeightMm: 0.21,
        copperThicknessMm: 0.035,
        maxVias: 0,
        rfKeepoutClearanceMm: 0.9,
        referenceLayer: 2,
      };
    case 'rf-cpwg':
      return {
        id,
        name: 'RF_50R_CPWG',
        classType: 'rf-cpwg',
        widthMm: 0.34,
        clearanceMm: 0.3,
        viaDrillMm: 0.3,
        viaDiameterMm: 0.65,
        allowedLayers: 'top',
        routingLayers: [1],
        noRightAngles: true,
        highSpeed: true,
        lengthToleranceMm: 0.5,
        targetImpedanceOhm: 50,
        substrateEr: 4.4,
        substrateHeightMm: 0.21,
        copperThicknessMm: 0.035,
        coplanarGapMm: 0.25,
        maxVias: 0,
        rfKeepoutClearanceMm: 0.8,
        referenceLayer: 2,
        viaFenceEnabled: true,
        viaFencePitchMm: 2.5,
        viaFenceOffsetMm: 0.85,
        viaFenceNet: 'GND',
      };
    case 'analog-sensitive':
      return {
        id,
        name: 'Analog_LowNoise',
        classType: 'analog-sensitive',
        widthMm: 0.254,
        clearanceMm: 0.35,
        viaDrillMm: 0.3,
        viaDiameterMm: 0.65,
        allowedLayers: 'top',
        routingLayers: [1],
        noRightAngles: true,
        highSpeed: false,
        lengthToleranceMm: 1.0,
        maxVias: 0,
        analogIsolationMm: 0.85,
        maxLengthMm: 35,
        guardTraceEnabled: true,
        guardTraceNet: 'AGND',
        guardTraceGapMm: 0.25,
        guardTraceWidthMm: 0.25,
      };
    case 'analog-power':
      return {
        id,
        name: 'Analog_StarPower',
        classType: 'analog-power',
        widthMm: 0.65,
        clearanceMm: 0.35,
        viaDrillMm: 0.4,
        viaDiameterMm: 0.85,
        allowedLayers: 'both',
        noRightAngles: false,
        highSpeed: false,
        lengthToleranceMm: 2.0,
        analogIsolationMm: 0.6,
        starGround: true,
        currentCapacityA: 1.2,
      };
    case 'power':
      return {
        id,
        name: 'Power',
        classType: 'power',
        widthMm: 0.5,
        clearanceMm: 0.25,
        viaDrillMm: 0.4,
        viaDiameterMm: 0.85,
        allowedLayers: 'both',
        noRightAngles: false,
        highSpeed: false,
        lengthToleranceMm: 2.0,
        currentCapacityA: 1.0,
      };
    case 'high-speed':
      return {
        id,
        name: 'HighSpeed',
        classType: 'high-speed',
        widthMm: 0.254,
        clearanceMm: 0.25,
        viaDrillMm: 0.3,
        viaDiameterMm: 0.65,
        allowedLayers: 'top',
        routingLayers: [1],
        noRightAngles: true,
        highSpeed: true,
        lengthToleranceMm: 0.5,
      };
    default:
      return {
        id,
        name: id === 0 ? 'default' : `Class_${id}`,
        classType: 'standard',
        widthMm: 0.254,
        clearanceMm: 0.2,
        viaDrillMm: 0.35,
        viaDiameterMm: 0.7,
        allowedLayers: 'both',
        noRightAngles: false,
        highSpeed: false,
        lengthToleranceMm: 1.0,
      };
  }
}

export const DEFAULT_NET_CLASSES: EagleNetClass[] = [
  createPresetNetClass('standard', 0),
  createPresetNetClass('power', 1),
  createPresetNetClass('high-speed', 2),
  {
    id: 3,
    name: 'DiffPair_90R',
    classType: 'high-speed',
    widthMm: 0.254,
    clearanceMm: 0.2,
    viaDrillMm: 0.3,
    viaDiameterMm: 0.65,
    allowedLayers: 'both',
    noRightAngles: true,
    highSpeed: true,
    lengthToleranceMm: 0.5,
  },
  createPresetNetClass('rf-microstrip', 4),
  createPresetNetClass('rf-cpwg', 5),
  createPresetNetClass('analog-sensitive', 6),
  createPresetNetClass('analog-power', 7),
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
 * Resolves a complete 12-entry Autodesk EAGLE DRC clearance matrix from `board.drc`,
 * falling back cleanly to `drc.minClearanceMm` for any unspecified pair.
 */
export function resolveDrcClearanceMatrix(drc?: EagleProject['board']['drc']): {
  wireWireMm: number;
  wirePadMm: number;
  wireViaMm: number;
  padPadMm: number;
  padViaMm: number;
  viaViaMm: number;
  smdWireMm: number;
  smdPadMm: number;
  smdViaMm: number;
  smdSmdMm: number;
  drillClearanceMm: number;
  sameSignalViaViaMm: number;
} {
  const base = Math.max(0.05, Number.isFinite(drc?.minClearanceMm) ? (drc!.minClearanceMm as number) : 0.2);
  const m = drc?.clearanceMatrix;
  const pick = (v: number | undefined, fallback = base) =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback;
  return {
    wireWireMm: pick(m?.wireWireMm),
    wirePadMm: pick(m?.wirePadMm),
    wireViaMm: pick(m?.wireViaMm),
    padPadMm: pick(m?.padPadMm),
    padViaMm: pick(m?.padViaMm),
    viaViaMm: pick(m?.viaViaMm),
    smdWireMm: pick(m?.smdWireMm, pick(m?.wirePadMm)),
    smdPadMm: pick(m?.smdPadMm),
    smdViaMm: pick(m?.smdViaMm),
    smdSmdMm: pick(m?.smdSmdMm),
    drillClearanceMm: pick(m?.drillClearanceMm, Math.max(0.25, base)),
    sameSignalViaViaMm: pick(m?.sameSignalViaViaMm, Math.max(0.2, base)),
  };
}

/** Canonical symmetric key for a pair of EAGLE Net Class IDs (matches `<clearance class="..."/>`). */
export function makeClassPairKey(idA: number, idB: number): string {
  const a = Math.min(idA, idB);
  const b = Math.max(idA, idB);
  return `${a}:${b}`;
}

/**
 * Resolves the required minimum copper clearance between two net classes (`classIdA` ↔ `classIdB`):
 * 1. If an explicit entry exists in `project.classClearanceMatrix[min:max]`, use `max(matrixVal, baseDrcClearance)`.
 * 2. Otherwise fall back to `max(clsA.clearanceMm, clsB.clearanceMm, baseDrcClearance)`.
 */
export function getClassPairClearanceMm(
  project: EagleProject,
  classIdA: number,
  classIdB: number,
  baseDrcClearance = 0
): number {
  const key = makeClassPairKey(classIdA, classIdB);
  const explicit = project.classClearanceMatrix?.[key];
  if (typeof explicit === 'number' && Number.isFinite(explicit) && explicit > 0) {
    return Math.max(explicit, baseDrcClearance);
  }
  const classes = getProjectNetClasses(project);
  const clsA = classes.find((c) => c.id === classIdA);
  const clsB = classes.find((c) => c.id === classIdB);
  return Math.max(clsA?.clearanceMm ?? 0, clsB?.clearanceMm ?? 0, baseDrcClearance);
}

/**
 * Returns the maximum inter-class clearance involving `classId` across all project net classes.
 * Useful as a conservative bound when sizing routing corridors.
 */
export function getMaxClassClearanceForClass(project: EagleProject, classId: number): number {
  const classes = getProjectNetClasses(project);
  let maxClr = 0;
  for (const c of classes) {
    maxClr = Math.max(maxClr, getClassPairClearanceMm(project, classId, c.id, 0));
  }
  return maxClr;
}

/**
 * Resolves AutoRouter settings against the board DRU so no UI or class preference
 * can reduce a manufacturing minimum. This is the shared P0 floor for routing and DRC.
 */
export function resolveLegalAutorouterConfig(
  project: EagleProject,
  routeConfig: Partial<EagleRouteConfig>
): EagleRouteConfig {
  const drc = project.board.drc;
  const matrix = resolveDrcClearanceMatrix(drc);
  const dru = resolveEagleDruConstraints(drc);
  const minWidth = dru.minTraceWidthMm;
  const minDrill = dru.minDrillMm;
  const minClearance = Math.max(drc?.minClearanceMm ?? 0.2, matrix.wireWireMm);
  const minAnnularRing = dru.rlMinViaOuterMm;

  const traceWidthMm = Math.max(minWidth, routeConfig.traceWidthMm ?? minWidth);
  const clearanceMm = Math.max(minClearance, routeConfig.clearanceMm ?? minClearance);
  const viaDrillMm = Math.max(minDrill, routeConfig.viaDrillMm ?? minDrill);
  const viaDiameterMm = Math.max(
    viaDrillMm + 2 * minAnnularRing,
    routeConfig.viaDiameterMm ?? viaDrillMm + 2 * minAnnularRing
  );

  const physicalLayers = dru.activeCopperLayers;
  const requestedLayers = routeConfig.activeCopperLayers?.length
    ? routeConfig.activeCopperLayers
    : physicalLayers;
  const activeCopperLayers = Array.from(new Set(requestedLayers
    .filter((layer) => physicalLayers.includes(layer))
    .map((layer) => Math.round(layer))));

  return {
    traceWidthMm,
    powerTraceWidthMm: Math.max(traceWidthMm, routeConfig.powerTraceWidthMm ?? traceWidthMm),
    clearanceMm,
    viaDrillMm,
    viaDiameterMm,
    viaShape: routeConfig.viaShape ?? 'round',
    routingGridMm: routeConfig.routingGridMm ?? 0.254,
    topDirection: routeConfig.topDirection ?? '-',
    bottomDirection: routeConfig.bottomDirection ?? '|',
    activeCopperLayers: activeCopperLayers.length > 0 ? activeCopperLayers : physicalLayers,
    layerDirections: routeConfig.layerDirections,
    viaCost: routeConfig.viaCost ?? 14,
    effort: routeConfig.effort,
    maxThreads: routeConfig.maxThreads,
    ripupExisting: routeConfig.ripupExisting,
    skipPolygonNets: routeConfig.skipPolygonNets,
    respectBoardOutline: routeConfig.respectBoardOutline,
    optimizeTraces: routeConfig.optimizeTraces,
    wholeBoardRecovery: routeConfig.wholeBoardRecovery,
    traceStyle: routeConfig.traceStyle,
    handDrawnCurvature: routeConfig.handDrawnCurvature,
  };
}

/**
 * Resolves the effective routing constraints for a given signal name by merging:
 * 1. Global RouteConfig defaults
 * 2. Assigned EAGLE Net Class (from netRuleOverrides or schematic net.netClass)
 * 3. Per-net overrides (widthMm, allowedLayers, noRightAngles, RF/Analog params, etc.)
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
  const brdSig = project.board.signals.find((s) => s.name === signalName);
  const diffPair = getProjectDiffPairs(project).find(
    (dp) => dp.posSignal === signalName || dp.negSignal === signalName
  );
  const diffPairRole: 'pos' | 'neg' | undefined = diffPair
    ? diffPair.posSignal === signalName
      ? 'pos'
      : 'neg'
    : undefined;

  const netClassId = override?.netClassId ?? schNet?.netClass ?? brdSig?.netClass ?? 0;
  const cls = classes.find((c) => c.id === netClassId) || classes[0] || DEFAULT_NET_CLASSES[0];
  const classType = override?.classType ?? inferNetClassType(cls);
  const isRfClass = classType === 'rf-microstrip' || classType === 'rf-cpwg';
  const isAnalogSensitive = classType === 'analog-sensitive';

  // Class 0 is an actual EAGLE net class when supplied by the project, not a UI fallback.
  const hasExplicitClass = netClassId !== 0 || Boolean(project.netClasses?.some(c => c.id === netClassId));
  const classFloor = (value: number) => hasExplicitClass ? value : 0;
  const defaultWidth =
    netClassId === 0
      ? routeConfig?.traceWidthMm ?? cls.widthMm
      : cls.widthMm;
  const defaultClearance =
    netClassId === 0
      ? routeConfig?.clearanceMm ?? cls.clearanceMm
      : cls.clearanceMm;
  const defaultViaDrill =
    netClassId === 0
      ? routeConfig?.viaDrillMm ?? cls.viaDrillMm
      : cls.viaDrillMm;
  const defaultViaDia =
    netClassId === 0
      ? routeConfig?.viaDiameterMm ?? cls.viaDiameterMm
      : cls.viaDiameterMm;

  const drc = project.board.drc;
  const drcMatrix = resolveDrcClearanceMatrix(drc);
  const dru = resolveEagleDruConstraints(drc);
  const drcMinWidth = dru.minTraceWidthMm;
  const drcMinDrill = dru.minDrillMm;
  const drcMinClearance = Math.max(drc?.minClearanceMm ?? 0.2, drcMatrix.wireWireMm);
  const drcMinAnnularRing = dru.rlMinViaOuterMm;
  const physicalLayers = dru.activeCopperLayers;

  const widthMm = Math.max(drcMinWidth, classFloor(cls.widthMm), override?.widthMm ?? diffPair?.widthMm ?? defaultWidth);
  const clearanceMm = Math.max(
    drcMinClearance,
    classFloor(cls.clearanceMm),
    diffPair?.gapMm ?? 0,
    override?.clearanceMm ?? defaultClearance
  );
  const viaDrillMm = Math.max(drcMinDrill, classFloor(cls.viaDrillMm), override?.viaDrillMm ?? diffPair?.viaDrillMm ?? defaultViaDrill);
  const viaDiameterMm = Math.max(
    viaDrillMm + 2 * drcMinAnnularRing,
    classFloor(cls.viaDiameterMm),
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
    ? Array.from(new Set(explicitRoutingLayersRaw.filter((l) => physicalLayers.includes(l)))).sort((a, b) => a - b)
    : allowedLayers === 'top'
    ? [1]
    : allowedLayers === 'bottom'
    ? [16]
    : undefined;

  const noRightAngles = Boolean(
    override?.noRightAngles ?? diffPair?.noRightAngles ?? (isRfClass || isAnalogSensitive ? true : cls.noRightAngles)
  );
  const highSpeed = Boolean(override?.highSpeed ?? (diffPair || isRfClass ? true : cls.highSpeed));
  const lengthToleranceMm =
    override?.lengthToleranceMm ?? diffPair?.maxSkewMm ?? cls.lengthToleranceMm ?? 0.5;

  // RF & Analog resolved parameters
  const targetImpedanceOhm = override?.targetImpedanceOhm ?? cls.targetImpedanceOhm;
  const substrateEr = cls.substrateEr ?? (isRfClass ? 4.4 : undefined);
  const substrateHeightMm = cls.substrateHeightMm ?? (isRfClass ? 0.21 : undefined);
  const copperThicknessMm = cls.copperThicknessMm ?? 0.035;
  const coplanarGapMm = cls.coplanarGapMm ?? (classType === 'rf-cpwg' ? 0.25 : undefined);
  const maxVias = override?.maxVias ?? cls.maxVias;
  const rfKeepoutClearanceMm = override?.rfKeepoutClearanceMm ?? cls.rfKeepoutClearanceMm;
  const referenceLayer = override?.referenceLayer ?? cls.referenceLayer;
  const viaFenceEnabled = Boolean(override?.viaFenceEnabled ?? cls.viaFenceEnabled);
  const viaFencePitchMm = Math.max(0.8, cls.viaFencePitchMm ?? 2.5);
  const viaFenceOffsetMm = Math.max(0.35, cls.viaFenceOffsetMm ?? 0.85);
  const viaFenceNet = (cls.viaFenceNet || 'GND').trim() || 'GND';

  const guardTraceEnabled = Boolean(override?.guardTraceEnabled ?? cls.guardTraceEnabled);
  const guardTraceNet = (cls.guardTraceNet || 'AGND').trim() || 'AGND';
  const guardTraceGapMm = Math.max(0.12, cls.guardTraceGapMm ?? 0.25);
  const guardTraceWidthMm = Math.max(0.15, cls.guardTraceWidthMm ?? 0.25);
  const analogIsolationMm = override?.analogIsolationMm ?? cls.analogIsolationMm;
  const maxLengthMm = override?.maxLengthMm ?? cls.maxLengthMm;
  const starGround = Boolean(override?.starGround ?? cls.starGround);
  const currentCapacityA = override?.currentCapacityA ?? cls.currentCapacityA;

  const effectiveClearanceMm = Math.max(
    clearanceMm,
    rfKeepoutClearanceMm ?? 0,
    analogIsolationMm ?? 0
  );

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
        override.maxVias !== undefined ||
        override.maxLengthMm !== undefined ||
        override.targetImpedanceOhm !== undefined ||
        override.viaFenceEnabled !== undefined ||
        override.guardTraceEnabled !== undefined ||
        override.analogIsolationMm !== undefined ||
        override.rfKeepoutClearanceMm !== undefined ||
        (override.netClassId !== undefined && override.netClassId !== (schNet?.netClass ?? 0)))
  );

  return {
    signalName,
    netClassId: cls.id,
    netClassName: cls.name,
    classType,
    widthMm,
    clearanceMm,
    effectiveClearanceMm,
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
    hasExplicitClass,
    targetImpedanceOhm,
    substrateEr,
    substrateHeightMm,
    copperThicknessMm,
    coplanarGapMm,
    maxVias,
    rfKeepoutClearanceMm,
    referenceLayer,
    viaFenceEnabled,
    viaFencePitchMm,
    viaFenceOffsetMm,
    viaFenceNet,
    guardTraceEnabled,
    guardTraceNet,
    guardTraceGapMm,
    guardTraceWidthMm,
    analogIsolationMm,
    maxLengthMm,
    starGround,
    currentCapacityA,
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
    const chord = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
    if (w.curve && Math.abs(w.curve) > 0.05 && chord > 1e-6) {
      const halfRad = (Math.min(359, Math.abs(w.curve)) * Math.PI) / 360;
      const sinHalf = Math.sin(halfRad);
      total += sinHalf > 1e-5 ? chord * (halfRad / sinHalf) : chord;
    } else {
      total += chord;
    }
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

      let jx = 0;
      let jy = 0;
      let ux = 0;
      let uy = 0;
      let vx = 0;
      let vy = 0;
      let matched = false;

      const tangentAwayFrom = (w: typeof a, atStart: boolean): { x: number; y: number } => {
        const baseAngle = atStart
          ? Math.atan2(w.y2 - w.y1, w.x2 - w.x1)
          : Math.atan2(w.y1 - w.y2, w.x1 - w.x2);
        const halfRad = ((w.curve || 0) * Math.PI) / 360;
        const ang = atStart ? baseAngle - halfRad : baseAngle + halfRad;
        return { x: Math.cos(ang), y: Math.sin(ang) };
      };

      if (Math.hypot(a.x2 - b.x1, a.y2 - b.y1) <= eps) {
        jx = a.x2;
        jy = a.y2;
        const ta = tangentAwayFrom(a, false);
        const tb = tangentAwayFrom(b, true);
        ux = ta.x;
        uy = ta.y;
        vx = tb.x;
        vy = tb.y;
        matched = true;
      } else if (Math.hypot(a.x1 - b.x2, a.y1 - b.y2) <= eps) {
        jx = a.x1;
        jy = a.y1;
        const ta = tangentAwayFrom(a, true);
        const tb = tangentAwayFrom(b, false);
        ux = ta.x;
        uy = ta.y;
        vx = tb.x;
        vy = tb.y;
        matched = true;
      } else if (Math.hypot(a.x2 - b.x2, a.y2 - b.y2) <= eps) {
        jx = a.x2;
        jy = a.y2;
        const ta = tangentAwayFrom(a, false);
        const tb = tangentAwayFrom(b, false);
        ux = ta.x;
        uy = ta.y;
        vx = tb.x;
        vy = tb.y;
        matched = true;
      } else if (Math.hypot(a.x1 - b.x1, a.y1 - b.y1) <= eps) {
        jx = a.x1;
        jy = a.y1;
        const ta = tangentAwayFrom(a, true);
        const tb = tangentAwayFrom(b, true);
        ux = ta.x;
        uy = ta.y;
        vx = tb.x;
        vy = tb.y;
        matched = true;
      }

      if (!matched) continue;
      if (countIncidentAt(jx, jy, a.layer) >= 3 || isOnPad(jx, jy)) continue;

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
