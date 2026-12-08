import type {
  AutorouterEffort,
  AutorouterVariantResult,
  EagleLibrary,
  EagleProject,
  EagleRouteConfig,
  EagleSignal,
  EagleVia,
  EagleWire,
  ResolvedSignalRules,
} from '../types/eagle';
import {
  collectBoardRestrictZones,
  computeAirwires,
  computeEagleArcPoints,
  findPackage,
  pointTouchesRestrictZone,
  segmentTouchesRestrictZone,
  transformPoint,
} from './eagleCadOps';
import {
  computeSignalCopperLengthMm,
  getProjectDiffPairs,
  resolveSignalRules,
} from './netRules';

// ============================================================================
// Intelligent Multi-Variant PathFinder Rip-Up & Reroute PCB AutoRouter
// ============================================================================
// Features:
// 1. Multi-Terminal Steiner Tree Routing (connects to ANY existing copper of same signal)
// 2. PathFinder Negotiated Congestion Rip-Up & Reroute (resolves dense pin-escape deadlocks)
// 3. Targeted Blocker Rip-Up (identifies & moves blocking nets around unroutable airwires)
// 4. Board Outline (Layer 20) & Keepout Adherence + Pin-Crowd Repulsion Field
// 5. Power Net Class Auto-Detection (wider tracks for GND/VCC/+3V3/+5V with smart fallback)
// 6. Post-Route 45° Pull-Tight Smoothing, Redundant Via Pruning & Exact Geometric Zero-Crossing Guard
// 7. EAGLE-Style Multi-Variant Competition (Effort: Low / Medium / High) with Async Progress
// ============================================================================

interface PadObstacle {
  x: number;
  y: number;
  rx: number;
  ry: number;
  layerMask: number; // 1 = Top, 2 = Bottom, 3 = Both
  sigId: number; // -1 = unconnected/hole keepout
  element?: string;
  padName?: string;
}

interface RoutedTrackRecord {
  id: string;
  sigId: number;
  sigName: string;
  width: number;
  cellsCore: number[]; // flat cell indices occupied as copper core
  cellsHalo: number[]; // flat cell indices occupied as clearance halo (includes core)
  wires: EagleWire[];
  vias: EagleVia[];
  startPt: { x: number; y: number };
  endPt: { x: number; y: number };
  startMask: number;
  endMask: number;
  isPower: boolean;
}

export interface VariantSpec {
  id: string;
  label: string;
  topDirection: EagleRouteConfig['topDirection'];
  bottomDirection: EagleRouteConfig['bottomDirection'];
  ordering: 'short-first' | 'bus-grouped' | 'congested-first' | 'long-first';
  viaCostMult: number;
  strategyLabel: string;
}

export interface SmartAutorouterCallbacks {
  onVariantsInit?: (variants: AutorouterVariantResult[]) => void;
  onVariantUpdate?: (variant: AutorouterVariantResult) => void;
  onStatusText?: (text: string) => void;
  onActiveThreadsChange?: (activeThreads: number, maxThreads: number) => void;
  signal?: AbortSignal;
}

const POWER_NET_REGEX = /^(GND|AGND|DGND|PGND|VSS|VCC|VDD|VBUS|VIN|VBAT|\+?3V3|\+?3\.3V|\+?5V|\+?12V|\+?24V|V3P3|V5P0|PWR)/i;

function isPowerSignalName(name: string): boolean {
  return POWER_NET_REGEX.test(name.trim());
}

function normalizeDir(d: EagleRouteConfig['topDirection'] | EagleRouteConfig['bottomDirection']): '-' | '|' | '*' | 'off' {
  if (d === 'off') return 'off';
  if (d === '-' || d === 'horizontal') return '-';
  if (d === '|' || d === 'vertical') return '|';
  return '*';
}

// Exact 2D point-to-segment distance
function pointToSegmentDist(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-10) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

// Exact 2D segment-to-segment minimum distance (returns 0 if intersecting!)
function segmentToSegmentDist(
  ax1: number,
  ay1: number,
  ax2: number,
  ay2: number,
  bx1: number,
  by1: number,
  bx2: number,
  by2: number
): number {
  // Check proper intersection via orientation
  const cross = (ox: number, oy: number, ux: number, uy: number, vx: number, vy: number) =>
    (ux - ox) * (vy - oy) - (uy - oy) * (vx - ox);

  const d1 = cross(bx1, by1, bx2, by2, ax1, ay1);
  const d2 = cross(bx1, by1, bx2, by2, ax2, ay2);
  const d3 = cross(ax1, ay1, ax2, ay2, bx1, by1);
  const d4 = cross(ax1, ay1, ax2, ay2, bx2, by2);

  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return 0;
  }

  return Math.min(
    pointToSegmentDist(ax1, ay1, bx1, by1, bx2, by2),
    pointToSegmentDist(ax2, ay2, bx1, by1, bx2, by2),
    pointToSegmentDist(bx1, by1, ax1, ay1, ax2, ay2),
    pointToSegmentDist(bx2, by2, ax1, ay1, ax2, ay2)
  );
}

// Exact distance from segment to axis-aligned box [cx-rx..cx+rx, cy-ry..cy+ry]
function segmentToBoxDist(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number
): number {
  const minX = cx - rx;
  const maxX = cx + rx;
  const minY = cy - ry;
  const maxY = cy + ry;

  // Check if either endpoint is inside box
  if ((x1 >= minX && x1 <= maxX && y1 >= minY && y1 <= maxY) || (x2 >= minX && x2 <= maxX && y2 >= minY && y2 <= maxY)) {
    return 0;
  }

  // Distance to 4 edges of box (also detects intersection via 0 distance)
  return Math.min(
    segmentToSegmentDist(x1, y1, x2, y2, minX, minY, maxX, minY),
    segmentToSegmentDist(x1, y1, x2, y2, maxX, minY, maxX, maxY),
    segmentToSegmentDist(x1, y1, x2, y2, maxX, maxY, minX, maxY),
    segmentToSegmentDist(x1, y1, x2, y2, minX, maxY, minX, minY)
  );
}

// Extract closed polygon loops from Layer 20 Dimension wires
function extractBoardOutlinePolygons(plainWires: EagleWire[]): Array<Array<{ x: number; y: number }>> {
  const dimWires = plainWires.filter((w) => w.layer === 20);
  if (dimWires.length < 3) return [];

  const segments: Array<{ pts: { x: number; y: number }[]; used: boolean }> = dimWires.map((w) => ({
    pts: computeEagleArcPoints(w.x1, w.y1, w.x2, w.y2, w.curve, 10),
    used: false,
  }));

  const loops: Array<Array<{ x: number; y: number }>> = [];
  const eps = 0.25;

  for (let i = 0; i < segments.length; i++) {
    if (segments[i].used) continue;
    segments[i].used = true;
    const poly: { x: number; y: number }[] = [...segments[i].pts];

    let extended = true;
    while (extended) {
      extended = false;
      const tail = poly[poly.length - 1];
      for (let j = 0; j < segments.length; j++) {
        if (segments[j].used) continue;
        const pts = segments[j].pts;
        const first = pts[0];
        const last = pts[pts.length - 1];
        if (Math.hypot(tail.x - first.x, tail.y - first.y) <= eps) {
          segments[j].used = true;
          for (let k = 1; k < pts.length; k++) poly.push(pts[k]);
          extended = true;
          break;
        } else if (Math.hypot(tail.x - last.x, tail.y - last.y) <= eps) {
          segments[j].used = true;
          for (let k = pts.length - 2; k >= 0; k--) poly.push(pts[k]);
          extended = true;
          break;
        }
      }
    }

    if (poly.length >= 3) {
      const head = poly[0];
      const tail = poly[poly.length - 1];
      if (Math.hypot(head.x - tail.x, head.y - tail.y) <= eps * 2) {
        loops.push(poly);
      }
    }
  }
  return loops;
}

function pointInPolygon(x: number, y: number, poly: { x: number; y: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function distToPolygonEdges(x: number, y: number, poly: { x: number; y: number }[]): number {
  let minD = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const d = pointToSegmentDist(x, y, poly[j].x, poly[j].y, poly[i].x, poly[i].y);
    if (d < minD) minD = d;
  }
  return minD;
}

// Build list of competing EAGLE-style routing variants based on effort & user layer rules
export function buildAutorouterVariants(cfg: EagleRouteConfig): VariantSpec[] {
  const effort: AutorouterEffort = cfg.effort || 'medium';
  const top = normalizeDir(cfg.topDirection);
  const bot = normalizeDir(cfg.bottomDirection);

  // Single-layer mode: strictly honor disabled layer
  if (top === 'off' || bot === 'off') {
    const base: VariantSpec[] = [
      {
        id: 'var_1layer_short',
        label: `1-Layer (${top === 'off' ? 'Bot' : 'Top'}) — Short-First`,
        topDirection: top,
        bottomDirection: bot,
        ordering: 'short-first',
        viaCostMult: 1,
        strategyLabel: 'Nejkratší spoje + Rip-Up',
      },
      {
        id: 'var_1layer_cong',
        label: `1-Layer (${top === 'off' ? 'Bot' : 'Top'}) — Congested-First`,
        topDirection: top,
        bottomDirection: bot,
        ordering: 'congested-first',
        viaCostMult: 1,
        strategyLabel: 'Husté piny + Rip-Up',
      },
    ];
    return effort === 'low' ? base.slice(0, 1) : base;
  }

  const all: VariantSpec[] = [
    {
      id: 'var_user_hv',
      label: `Varianta 1: Top ${top} / Bot ${bot}`,
      topDirection: top,
      bottomDirection: bot,
      ordering: 'short-first',
      viaCostMult: top !== '*' && bot !== '*' ? 0.6 : 1.0,
      strategyLabel: 'H/V kanály + PathFinder Rip-Up',
    },
    {
      id: 'var_omni_bus',
      label: 'Varianta 2: Top * / Bot * (45° Bus)',
      topDirection: '*',
      bottomDirection: '*',
      ordering: 'bus-grouped',
      viaCostMult: 0.75,
      strategyLabel: 'Sběrnice & 45° bez směrové blokace',
    },
    {
      id: 'var_flipped_vh',
      label: `Varianta 3: Top ${top === '-' ? '|' : '-'} / Bot ${bot === '|' ? '-' : '|'}`,
      topDirection: top === '-' ? '|' : '-',
      bottomDirection: bot === '|' ? '-' : '|',
      ordering: 'short-first',
      viaCostMult: 0.6,
      strategyLabel: 'Otočené H/V směry vrstev',
    },
    {
      id: 'var_congested',
      label: 'Varianta 4: Husté IC piny (Escape-First)',
      topDirection: '*',
      bottomDirection: '*',
      ordering: 'congested-first',
      viaCostMult: 0.72,
      strategyLabel: 'Priorita hustých pouzder + nižší cena Via',
    },
    {
      id: 'var_min_via',
      label: 'Varianta 5: Minimum prokovů (Min-Via)',
      topDirection: '*',
      bottomDirection: '|',
      ordering: 'short-first',
      viaCostMult: 1.85,
      strategyLabel: 'Minimalizace prokovů na 2 vrstvách',
    },
    {
      id: 'var_long_power',
      label: 'Varianta 6: Dlouhé & Napájecí první',
      topDirection: '-',
      bottomDirection: '|',
      ordering: 'long-first',
      viaCostMult: 0.85,
      strategyLabel: 'Dlouhé páteřní spoje + PathFinder',
    },
    {
      id: 'var_ultra_omni_short',
      label: 'Varianta 7: Omni 45° + Nejkratší',
      topDirection: '*',
      bottomDirection: '*',
      ordering: 'short-first',
      viaCostMult: 0.52,
      strategyLabel: 'Volné 45° trasy + agresivní prokovy',
    },
    {
      id: 'var_ultra_hv_bus',
      label: 'Varianta 8: H/V Sběrnice (Bus-Grouped)',
      topDirection: '-',
      bottomDirection: '|',
      ordering: 'bus-grouped',
      viaCostMult: 0.68,
      strategyLabel: 'Paralelní sběrnice v H/V kanálech',
    },
    {
      id: 'var_ultra_vh_cong',
      label: 'Varianta 9: V/H Husté IC (Escape)',
      topDirection: '|',
      bottomDirection: '-',
      ordering: 'congested-first',
      viaCostMult: 0.62,
      strategyLabel: 'Vertikální Top + fanout hustých IC',
    },
    {
      id: 'var_ultra_min_via_bus',
      label: 'Varianta 10: Ultra Min-Via Sběrnice',
      topDirection: '*',
      bottomDirection: '-',
      ordering: 'bus-grouped',
      viaCostMult: 2.2,
      strategyLabel: 'Minimální počet prokovů pro sběrnice',
    },
    {
      id: 'var_ultra_long_omni',
      label: 'Varianta 11: Páteřní 45° (Long-First)',
      topDirection: '*',
      bottomDirection: '*',
      ordering: 'long-first',
      viaCostMult: 0.95,
      strategyLabel: 'Dlouhé napájecí/páteřní spoje 45°',
    },
    {
      id: 'var_ultra_cong_minvia',
      label: 'Varianta 12: Husté IC + Min-Via',
      topDirection: '-',
      bottomDirection: '*',
      ordering: 'congested-first',
      viaCostMult: 1.55,
      strategyLabel: 'Husté pouzdra + nízký počet prokovů',
    },
  ];

  if (effort === 'low') return all.slice(0, 2);
  if (effort === 'medium') return all.slice(0, 4);
  if (effort === 'high') return all.slice(0, 6);
  return all;
}

// ============================================================================
// Core Variant Solver (PathFinder Negotiated Congestion + Targeted Rip-Up + Optimizer)
// ============================================================================
export function solveSingleVariant(
  baseProject: EagleProject,
  libraries: EagleLibrary[],
  cfg: EagleRouteConfig,
  spec: VariantSpec
): {
  project: EagleProject;
  routedCount: number;
  unroutedCount: number;
  totalAirwires: number;
  viaCount: number;
  totalLengthMm: number;
  ripupIterations: number;
} {
  const topDir = normalizeDir(spec.topDirection);
  const botDir = normalizeDir(spec.bottomDirection);

  // Prepare working signal list (either preserving existing wires or ripping up first)
  const workingSignals: EagleSignal[] = baseProject.board.signals.map((s) => ({
    ...s,
    wires: cfg.ripupExisting ? [] : [...s.wires],
    vias: cfg.ripupExisting ? [] : [...s.vias],
    polygons: [...s.polygons],
  }));

  const workingBoard = {
    ...baseProject.board,
    signals: workingSignals,
  };

  // Identify signals already covered by a Copper Pour / Ground Plane if skipPolygonNets is enabled
  const skippedPolygonSignals = new Set<string>();
  if (cfg.skipPolygonNets) {
    for (const sig of workingSignals) {
      if (sig.polygons.length > 0) {
        skippedPolygonSignals.add(sig.name);
      }
    }
  }

  const initialAirwiresAll = computeAirwires(workingBoard, libraries);
  const initialAirwires = initialAirwiresAll.filter((aw) => !skippedPolygonSignals.has(aw.signal));
  const totalAirwires = initialAirwires.length;

  if (totalAirwires === 0 || (topDir === 'off' && botDir === 'off')) {
    return {
      project: { ...baseProject, board: workingBoard },
      routedCount: 0,
      unroutedCount: totalAirwires,
      totalAirwires,
      viaCount: 0,
      totalLengthMm: 0,
      ripupIterations: 0,
    };
  }

  // Build active copper layer stackup (1..16): union of configured layers, per-signal assigned layers, and existing wires
  const activeLayerSet = new Set<number>();
  if (cfg.activeCopperLayers && cfg.activeCopperLayers.length > 0) {
    for (const l of cfg.activeCopperLayers) {
      if (l >= 1 && l <= 16) activeLayerSet.add(Math.round(l));
    }
  } else {
    if (topDir !== 'off') activeLayerSet.add(1);
    if (botDir !== 'off') activeLayerSet.add(16);
  }
  if (topDir !== 'off') activeLayerSet.add(1);
  if (botDir !== 'off') activeLayerSet.add(16);
  // Auto-include any inner layer assigned to a signal, net class, or diff pair
  for (const sig of workingSignals) {
    const r = resolveSignalRules(baseProject, sig.name, cfg);
    if (r.routingLayers) {
      for (const l of r.routingLayers) {
        if (l >= 1 && l <= 16) activeLayerSet.add(Math.round(l));
      }
    }
    if (!cfg.ripupExisting) {
      for (const w of sig.wires) {
        if (w.layer >= 1 && w.layer <= 16) activeLayerSet.add(w.layer);
      }
    }
  }
  const activeLayers = Array.from(activeLayerSet).sort((a, b) => a - b);
  if (activeLayers.length === 0) {
    return {
      project: { ...baseProject, board: workingBoard },
      routedCount: 0,
      unroutedCount: totalAirwires,
      totalAirwires,
      viaCount: 0,
      totalLengthMm: 0,
      ripupIterations: 0,
    };
  }

  const numLayers = activeLayers.length;
  const layerNumToIdx = new Map<number, number>();
  activeLayers.forEach((lNum, idx) => layerNumToIdx.set(lNum, idx));
  const topIdx = layerNumToIdx.get(1) ?? -1;
  const botIdx = layerNumToIdx.get(16) ?? -1;
  const allLayersMask = (1 << numLayers) - 1;
  const getLayerPref = (layerIdx: number): '-' | '|' | '*' | 'off' => {
    const lNum = activeLayers[layerIdx];
    if (lNum === 1) return topDir;
    if (lNum === 16) return botDir;
    const customDir = cfg.layerDirections?.[lNum];
    return customDir || '*';
  };

  const sigNameToId = new Map<string, number>();
  workingSignals.forEach((s, idx) => sigNameToId.set(s.name, idx + 1));

  // Map (element::pad) -> sigId
  const padSignalMap = new Map<string, number>();
  for (const sig of workingSignals) {
    const sId = sigNameToId.get(sig.name) || -1;
    for (const ref of sig.contactrefs) {
      padSignalMap.set(`${ref.element}::${ref.pad}`, sId);
    }
  }

  // Collect all physical pads, holes, and workspace bounds
  const padObstacles: PadObstacle[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const expandBounds = (x: number, y: number, r = 0) => {
    if (x - r < minX) minX = x - r;
    if (y - r < minY) minY = y - r;
    if (x + r > maxX) maxX = x + r;
    if (y + r > maxY) maxY = y + r;
  };

  for (const w of workingBoard.plainWires) {
    expandBounds(w.x1, w.y1, 1.5);
    expandBounds(w.x2, w.y2, 1.5);
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = Math.max(workingBoard.widthMm || 60, 20);
    maxY = Math.max(workingBoard.heightMm || 40, 20);
  }

  // Track minimum pitch between distinct foreign pads for smart adaptive grid sizing
  let minPadPitch = 2.54;

  for (const el of workingBoard.elements) {
    expandBounds(el.x, el.y, 3);
    const pkg = findPackage(libraries, el.library, el.packageName);
    if (!pkg) continue;

    const elPadPts: { x: number; y: number }[] = [];

    for (const smd of pkg.smds) {
      const pt = transformPoint(smd.x, smd.y, el.x, el.y, el.rot, el.mirrored);
      const totalRot = (((el.rot + (smd.rot || 0)) % 180) + 180) % 180;
      const swapped = Math.abs(totalRot - 90) < 45;
      const rx = (swapped ? smd.dy : smd.dx) / 2;
      const ry = (swapped ? smd.dx : smd.dy) / 2;
      const effLayer = el.mirrored ? (smd.layer === 1 ? 16 : smd.layer === 16 ? 1 : smd.layer) : smd.layer;
      const smdLIdx = layerNumToIdx.get(effLayer);
      const layerMask = smdLIdx !== undefined ? 1 << smdLIdx : allLayersMask;
      const sigId = padSignalMap.get(`${el.name}::${smd.name}`) ?? -1;
      padObstacles.push({ x: pt.x, y: pt.y, rx, ry, layerMask, sigId, element: el.name, padName: smd.name });
      elPadPts.push(pt);
      expandBounds(pt.x, pt.y, Math.max(rx, ry) + 2);
    }

    for (const pad of pkg.pads) {
      const pt = transformPoint(pad.x, pad.y, el.x, el.y, el.rot, el.mirrored);
      const r = Math.max(pad.diameter, pad.drill) / 2;
      const sigId = padSignalMap.get(`${el.name}::${pad.name}`) ?? -1;
      padObstacles.push({ x: pt.x, y: pt.y, rx: r, ry: r, layerMask: allLayersMask, sigId, element: el.name, padName: pad.name });
      elPadPts.push(pt);
      expandBounds(pt.x, pt.y, r + 2);
    }

    // Estimate local pitch inside component
    for (let i = 0; i < elPadPts.length && i < 64; i++) {
      for (let j = i + 1; j < elPadPts.length && j < 64; j++) {
        const d = Math.hypot(elPadPts[i].x - elPadPts[j].x, elPadPts[i].y - elPadPts[j].y);
        if (d > 0.25 && d < minPadPitch) minPadPitch = d;
      }
    }

    for (const hole of pkg.holes) {
      const pt = transformPoint(hole.x, hole.y, el.x, el.y, el.rot, el.mirrored);
      const r = hole.drill / 2;
      padObstacles.push({ x: pt.x, y: pt.y, rx: r, ry: r, layerMask: allLayersMask, sigId: -1 });
      expandBounds(pt.x, pt.y, r + 2);
    }
  }

  for (const hole of workingBoard.holes) {
    const r = hole.drill / 2;
    padObstacles.push({ x: hole.x, y: hole.y, rx: r, ry: r, layerMask: allLayersMask, sigId: -1 });
    expandBounds(hole.x, hole.y, r + 2);
  }

  for (const sig of workingSignals) {
    for (const w of sig.wires) {
      expandBounds(w.x1, w.y1, 2);
      expandBounds(w.x2, w.y2, 2);
    }
    for (const v of sig.vias) {
      expandBounds(v.x, v.y, 2);
    }
  }

  minX -= 4;
  minY -= 4;
  maxX += 4;
  maxY += 4;

  // Adaptive fine grid step: scales cleanly for multi-layer boards (2L..16L) while staying ultra-fast
  const spanX = Math.max(10, maxX - minX);
  const spanY = Math.max(10, maxY - minY);
  const baseBudget =
    cfg.effort === 'ultra' ? 95000 : cfg.effort === 'high' ? 72000 : cfg.effort === 'medium' ? 48000 : 32000;
  const maxCellsPerLayer = Math.max(10000, Math.floor(baseBudget / Math.max(1, numLayers / 2)));
  const minStepForBudget = Math.sqrt((spanX * spanY) / maxCellsPerLayer);
  const pitchStep = minPadPitch < 0.9 ? Math.max(0.18, minPadPitch / 3.0) : Math.max(0.25, minPadPitch / 3.5);
  const desiredPitchStep = Math.min(cfg.routingGridMm || 0.35, pitchStep);
  const step = Math.max(0.18, desiredPitchStep, minStepForBudget);

  const cols = Math.ceil(spanX / step) + 1;
  const rows = Math.ceil(spanY / step) + 1;
  const layerSize = cols * rows;
  const totalCells = layerSize * numLayers;

  const toGx = (x: number) => Math.max(0, Math.min(cols - 1, Math.round((x - minX) / step)));
  const toGy = (y: number) => Math.max(0, Math.min(rows - 1, Math.round((y - minY) / step)));
  const toWorldX = (gx: number) => minX + gx * step;
  const toWorldY = (gy: number) => minY + gy * step;
  const cellIdx = (layerIdx: number, gx: number, gy: number) => layerIdx * layerSize + gy * cols + gx;

  // Extract Layer 20 Board Outline polygons & build out-of-board penalty mask
  const outlinePolys = cfg.respectBoardOutline !== false ? extractBoardOutlinePolygons(workingBoard.plainWires) : [];
  const mainOutline =
    outlinePolys.length > 0
      ? outlinePolys.reduce((best, cur) => (cur.length > best.length ? cur : best), outlinePolys[0])
      : null;

  const boardMask = new Uint8Array(layerSize); // 0 = inside board, 1 = edge margin, 2 = outside board
  const edgeClearance = Math.max(0.25, workingBoard.drc?.boardEdgeClearanceMm || 0.4);
  if (mainOutline) {
    for (let gy = 0; gy < rows; gy++) {
      const wy = toWorldY(gy);
      const rowOff = gy * cols;
      for (let gx = 0; gx < cols; gx++) {
        const wx = toWorldX(gx);
        if (!pointInPolygon(wx, wy, mainOutline)) {
          boardMask[rowOff + gx] = 2;
        } else if (distToPolygonEdges(wx, wy, mainOutline) < edgeClearance) {
          boardMask[rowOff + gx] = 1;
        }
      }
    }
  }

  // Fixed obstacle occupancy (pads, holes, keepouts/restricts, pre-existing protected wires/vias)
  const fixedCore = new Int16Array(totalCells);
  const fixedHalo1 = new Int16Array(totalCells);
  const fixedHalo2 = new Int16Array(totalCells);
  const viaRestrictMask = new Uint8Array(layerSize); // 1 = Via forbidden (Layer 43 vRestrict / 46 Milling)
  const pinCrowdPenalty = new Float32Array(totalCells);

  // Dynamic PathFinder multi-signal occupancy (exact per-signal slots so multiple tracks of the SAME net
  // can freely share pads and Steiner T-junctions with zero false self-conflicts!)
  const dynCoreSigA = new Int16Array(totalCells);
  const dynCoreCntA = new Uint16Array(totalCells);
  const dynCoreSigB = new Int16Array(totalCells);
  const dynCoreCntB = new Uint16Array(totalCells);
  const dynCoreOverflow = new Uint16Array(totalCells);

  const dynHaloSigA = new Int16Array(totalCells);
  const dynHaloCntA = new Uint16Array(totalCells);
  const dynHaloSigB = new Int16Array(totalCells);
  const dynHaloCntB = new Uint16Array(totalCells);
  const dynHaloOverflow = new Uint16Array(totalCells);

  const historyCost = new Float32Array(totalCells);

  const signalTraceWidth = Math.max(0.1, cfg.traceWidthMm || 0.254);
  const powerTraceWidth = Math.max(signalTraceWidth, cfg.powerTraceWidthMm ?? signalTraceWidth);
  const baseTraceRadius = signalTraceWidth / 2;
  const clearance = Math.max(0.1, cfg.clearanceMm ?? workingBoard.drc?.minClearanceMm ?? 0.2);

  const markFixedCore = (idx: number, sigId: number) => {
    if (sigId < 0) {
      fixedCore[idx] = -1;
      return;
    }
    if (fixedCore[idx] === 0) fixedCore[idx] = sigId;
    else if (fixedCore[idx] !== sigId) fixedCore[idx] = -1;
  };

  const markFixedHalo = (idx: number, sigId: number) => {
    if (sigId < 0) {
      fixedHalo1[idx] = -1;
      return;
    }
    const h1 = fixedHalo1[idx];
    if (h1 === 0) {
      fixedHalo1[idx] = sigId;
      return;
    }
    if (h1 === sigId || h1 === -1) return;
    const h2 = fixedHalo2[idx];
    if (h2 === 0) fixedHalo2[idx] = sigId;
    else if (h2 !== sigId) fixedHalo1[idx] = -1;
  };

  const stampFixedBox = (layerIdx: number, cx: number, cy: number, rx: number, ry: number, sigId: number, isPad: boolean) => {
    const haloMargin = clearance + baseTraceRadius;
    const crowdMargin = haloMargin + step * 2.2;
    const gx0 = toGx(cx - rx - crowdMargin);
    const gx1 = toGx(cx + rx + crowdMargin);
    const gy0 = toGy(cy - ry - crowdMargin);
    const gy1 = toGy(cy + ry + crowdMargin);
    for (let gy = gy0; gy <= gy1; gy++) {
      const wy = toWorldY(gy);
      const dy = Math.max(0, Math.abs(wy - cy) - ry);
      for (let gx = gx0; gx <= gx1; gx++) {
        const wx = toWorldX(gx);
        const dx = Math.max(0, Math.abs(wx - cx) - rx);
        const distFromBox = Math.hypot(dx, dy);
        const idx = cellIdx(layerIdx, gx, gy);
        if (distFromBox <= Math.max(0.04, step * 0.35)) {
          markFixedCore(idx, sigId);
        }
        if (distFromBox <= haloMargin) {
          markFixedHalo(idx, sigId);
        } else if (isPad && distFromBox <= crowdMargin) {
          const factor = 1 - (distFromBox - haloMargin) / Math.max(0.01, crowdMargin - haloMargin);
          pinCrowdPenalty[idx] = Math.min(3.0, pinCrowdPenalty[idx] + factor * 0.85);
        }
      }
    }
  };

  const stampFixedSegment = (
    layerIdx: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    width: number,
    sigId: number
  ) => {
    const rCore = Math.max(width / 2, step * 0.35);
    const rHalo = width / 2 + clearance + baseTraceRadius + step * 0.25;
    const gx0 = toGx(Math.min(x1, x2) - rHalo);
    const gx1 = toGx(Math.max(x1, x2) + rHalo);
    const gy0 = toGy(Math.min(y1, y2) - rHalo);
    const gy1 = toGy(Math.max(y1, y2) + rHalo);
    for (let gy = gy0; gy <= gy1; gy++) {
      const wy = toWorldY(gy);
      for (let gx = gx0; gx <= gx1; gx++) {
        const wx = toWorldX(gx);
        const d = pointToSegmentDist(wx, wy, x1, y1, x2, y2);
        if (d <= rHalo) {
          const idx = cellIdx(layerIdx, gx, gy);
          if (d <= rCore) markFixedCore(idx, sigId);
          markFixedHalo(idx, sigId);
        }
      }
    }
  };

  // 1. Stamp all pads & holes across all relevant active copper layers
  for (const p of padObstacles) {
    for (let lIdx = 0; lIdx < numLayers; lIdx++) {
      if (p.layerMask & (1 << lIdx)) {
        stampFixedBox(lIdx, p.x, p.y, p.rx, p.ry, p.sigId, true);
      }
    }
  }

  // 1b. Stamp Restrict & Milling Keepout Zones (Layers 41 tRestrict, 42 bRestrict, 43 vRestrict, 46 Milling)
  const restrictZones = collectBoardRestrictZones(workingBoard, libraries).filter(
    (z) => z.blocksTop || z.blocksBottom || z.blocksVias
  );
  if (restrictZones.length > 0) {
    const copperRestrictMargin = baseTraceRadius + clearance * 0.5;
    const viaRestrictMargin = Math.max(0.2, (cfg.viaDiameterMm || 0.7) / 2 + clearance * 0.5);
    for (const z of restrictZones) {
      let zMinX = Infinity;
      let zMaxX = -Infinity;
      let zMinY = Infinity;
      let zMaxY = -Infinity;
      if (z.kind === 'rect') {
        zMinX = z.minX ?? 0;
        zMaxX = z.maxX ?? 0;
        zMinY = z.minY ?? 0;
        zMaxY = z.maxY ?? 0;
      } else if (z.kind === 'circle') {
        const r = z.radius ?? 0;
        zMinX = (z.cx ?? 0) - r;
        zMaxX = (z.cx ?? 0) + r;
        zMinY = (z.cy ?? 0) - r;
        zMaxY = (z.cy ?? 0) + r;
      } else if (z.kind === 'wire') {
        const hw = (z.width ?? 0.2) / 2;
        zMinX = Math.min(z.x1 ?? 0, z.x2 ?? 0) - hw;
        zMaxX = Math.max(z.x1 ?? 0, z.x2 ?? 0) + hw;
        zMinY = Math.min(z.y1 ?? 0, z.y2 ?? 0) - hw;
        zMaxY = Math.max(z.y1 ?? 0, z.y2 ?? 0) + hw;
      } else if (z.kind === 'polygon' && z.vertices && z.vertices.length >= 3) {
        for (const v of z.vertices) {
          if (v.x < zMinX) zMinX = v.x;
          if (v.x > zMaxX) zMaxX = v.x;
          if (v.y < zMinY) zMinY = v.y;
          if (v.y > zMaxY) zMaxY = v.y;
        }
      }
      if (!Number.isFinite(zMinX)) continue;

      const padMargin = Math.max(copperRestrictMargin, viaRestrictMargin) + step;
      const gx0 = toGx(zMinX - padMargin);
      const gx1 = toGx(zMaxX + padMargin);
      const gy0 = toGy(zMinY - padMargin);
      const gy1 = toGy(zMaxY + padMargin);
      const isMilling = z.layer === 46;

      for (let gy = gy0; gy <= gy1; gy++) {
        const wy = toWorldY(gy);
        const rowOff = gy * cols;
        for (let gx = gx0; gx <= gx1; gx++) {
          const wx = toWorldX(gx);
          if (z.blocksTop || z.blocksBottom || isMilling) {
            if (pointTouchesRestrictZone(wx, wy, copperRestrictMargin, z)) {
              if (isMilling) {
                for (let lIdx = 0; lIdx < numLayers; lIdx++) {
                  const idx = cellIdx(lIdx, gx, gy);
                  fixedCore[idx] = -1;
                  fixedHalo1[idx] = -1;
                }
              } else {
                if (z.blocksTop && topIdx >= 0) {
                  const idx0 = cellIdx(topIdx, gx, gy);
                  fixedCore[idx0] = -1;
                  fixedHalo1[idx0] = -1;
                }
                if (z.blocksBottom && botIdx >= 0) {
                  const idx1 = cellIdx(botIdx, gx, gy);
                  fixedCore[idx1] = -1;
                  fixedHalo1[idx1] = -1;
                }
              }
            }
          }
          if (z.blocksVias) {
            if (pointTouchesRestrictZone(wx, wy, viaRestrictMargin, z)) {
              viaRestrictMask[rowOff + gx] = 1;
            }
          }
        }
      }
    }
  }

  // 2. Stamp pre-existing protected traces & vias (if ripupExisting is false)
  const fixedWiresBySig = new Map<number, EagleWire[]>();
  const fixedViasBySig = new Map<number, EagleVia[]>();
  for (const sig of workingSignals) {
    const sId = sigNameToId.get(sig.name) || -1;
    fixedWiresBySig.set(sId, [...sig.wires]);
    fixedViasBySig.set(sId, [...sig.vias]);
    for (const w of sig.wires) {
      const lIdx = layerNumToIdx.get(w.layer);
      if (lIdx !== undefined) {
        stampFixedSegment(lIdx, w.x1, w.y1, w.x2, w.y2, w.width || signalTraceWidth, sId);
      }
    }
    for (const v of sig.vias) {
      const vr = (v.diameter || cfg.viaDiameterMm) / 2;
      for (let lIdx = 0; lIdx < numLayers; lIdx++) {
        stampFixedBox(lIdx, v.x, v.y, vr, vr, sId, false);
      }
    }
  }

  // Collect per-track cell footprints for dynamic PathFinder stamping/unstamping
  const rasterizeTrackCells = (
    wires: EagleWire[],
    vias: EagleVia[],
    trackWidth: number
  ): { cellsCore: number[]; cellsHalo: number[] } => {
    const coreSet = new Set<number>();
    const haloSet = new Set<number>();
    const rCore = Math.max(trackWidth / 2, step * 0.35);
    const rHalo = trackWidth / 2 + clearance + baseTraceRadius + step * 0.22;

    for (const w of wires) {
      const layerIdx = layerNumToIdx.get(w.layer);
      if (layerIdx === undefined) continue;
      const gx0 = toGx(Math.min(w.x1, w.x2) - rHalo);
      const gx1 = toGx(Math.max(w.x1, w.x2) + rHalo);
      const gy0 = toGy(Math.min(w.y1, w.y2) - rHalo);
      const gy1 = toGy(Math.max(w.y1, w.y2) + rHalo);
      for (let gy = gy0; gy <= gy1; gy++) {
        const wy = toWorldY(gy);
        for (let gx = gx0; gx <= gx1; gx++) {
          const wx = toWorldX(gx);
          const d = pointToSegmentDist(wx, wy, w.x1, w.y1, w.x2, w.y2);
          if (d <= rHalo) {
            const idx = cellIdx(layerIdx, gx, gy);
            haloSet.add(idx);
            if (d <= rCore) coreSet.add(idx);
          }
        }
      }
    }

    const vrCore = Math.max(cfg.viaDiameterMm / 2, step * 0.4);
    const vrHalo = cfg.viaDiameterMm / 2 + clearance + baseTraceRadius + step * 0.22;
    for (const v of vias) {
      const gx0 = toGx(v.x - vrHalo);
      const gx1 = toGx(v.x + vrHalo);
      const gy0 = toGy(v.y - vrHalo);
      const gy1 = toGy(v.y + vrHalo);
      for (let gy = gy0; gy <= gy1; gy++) {
        const wy = toWorldY(gy);
        for (let gx = gx0; gx <= gx1; gx++) {
          const wx = toWorldX(gx);
          const d = Math.hypot(wx - v.x, wy - v.y);
          if (d <= vrHalo) {
            for (let lIdx = 0; lIdx < numLayers; lIdx++) {
              const idx = cellIdx(lIdx, gx, gy);
              haloSet.add(idx);
              if (d <= vrCore) coreSet.add(idx);
            }
          }
        }
      }
    }

    return {
      cellsCore: Array.from(coreSet),
      cellsHalo: Array.from(haloSet),
    };
  };

  const addSlot = (
    sigA: Int16Array,
    cntA: Uint16Array,
    sigB: Int16Array,
    cntB: Uint16Array,
    overflow: Uint16Array,
    idx: number,
    sigId: number
  ) => {
    if (sigA[idx] === sigId) {
      cntA[idx]++;
    } else if (cntA[idx] === 0) {
      sigA[idx] = sigId;
      cntA[idx] = 1;
    } else if (sigB[idx] === sigId) {
      cntB[idx]++;
    } else if (cntB[idx] === 0) {
      sigB[idx] = sigId;
      cntB[idx] = 1;
    } else {
      overflow[idx]++;
    }
  };

  const removeSlot = (
    sigA: Int16Array,
    cntA: Uint16Array,
    sigB: Int16Array,
    cntB: Uint16Array,
    overflow: Uint16Array,
    idx: number,
    sigId: number
  ) => {
    if (sigA[idx] === sigId && cntA[idx] > 0) {
      cntA[idx]--;
      if (cntA[idx] === 0) sigA[idx] = 0;
    } else if (sigB[idx] === sigId && cntB[idx] > 0) {
      cntB[idx]--;
      if (cntB[idx] === 0) sigB[idx] = 0;
    } else if (overflow[idx] > 0) {
      overflow[idx]--;
    }
  };

  const stampTrackDynamic = (rec: RoutedTrackRecord) => {
    for (let i = 0; i < rec.cellsCore.length; i++) {
      addSlot(dynCoreSigA, dynCoreCntA, dynCoreSigB, dynCoreCntB, dynCoreOverflow, rec.cellsCore[i], rec.sigId);
    }
    for (let i = 0; i < rec.cellsHalo.length; i++) {
      addSlot(dynHaloSigA, dynHaloCntA, dynHaloSigB, dynHaloCntB, dynHaloOverflow, rec.cellsHalo[i], rec.sigId);
    }
  };

  const unstampTrackDynamic = (rec: RoutedTrackRecord) => {
    for (let i = 0; i < rec.cellsCore.length; i++) {
      removeSlot(dynCoreSigA, dynCoreCntA, dynCoreSigB, dynCoreCntB, dynCoreOverflow, rec.cellsCore[i], rec.sigId);
    }
    for (let i = 0; i < rec.cellsHalo.length; i++) {
      removeSlot(dynHaloSigA, dynHaloCntA, dynHaloSigB, dynHaloCntB, dynHaloOverflow, rec.cellsHalo[i], rec.sigId);
    }
  };

  // Exact foreign-signal checks: multiple tracks of the SAME signal NEVER trigger a false conflict!
  const countForeignDynCore = (idx: number, sigId: number): number => {
    let n = dynCoreOverflow[idx];
    if (dynCoreCntA[idx] > 0 && dynCoreSigA[idx] !== sigId) n++;
    if (dynCoreCntB[idx] > 0 && dynCoreSigB[idx] !== sigId) n++;
    return n;
  };

  const countForeignDynHalo = (idx: number, sigId: number): number => {
    let n = dynHaloOverflow[idx];
    if (dynHaloCntA[idx] > 0 && dynHaloSigA[idx] !== sigId) n++;
    if (dynHaloCntB[idx] > 0 && dynHaloSigB[idx] !== sigId) n++;
    return n;
  };

  const distinctDynCoreNets = (idx: number): number =>
    (dynCoreCntA[idx] > 0 ? 1 : 0) + (dynCoreCntB[idx] > 0 ? 1 : 0) + dynCoreOverflow[idx];

  const distinctDynHaloNets = (idx: number): number =>
    (dynHaloCntA[idx] > 0 ? 1 : 0) + (dynHaloCntB[idx] > 0 ? 1 : 0) + dynHaloOverflow[idx];

  // Endpoint layer mask lookup across all active copper layers
  const getEndpointLayerMask = (x: number, y: number, sigId: number): number => {
    let mask = 0;
    for (const p of padObstacles) {
      if (p.sigId === sigId && Math.hypot(p.x - x, p.y - y) <= Math.max(p.rx, p.ry, 0.45) + 0.2) {
        mask |= p.layerMask;
      }
    }
    if (mask !== 0) return mask;
    const sig = workingSignals[sigId - 1];
    if (sig) {
      for (const v of sig.vias) {
        if (Math.hypot(v.x - x, v.y - y) < 0.45) mask |= allLayersMask;
      }
      for (const w of sig.wires) {
        if (Math.hypot(w.x1 - x, w.y1 - y) < 0.45 || Math.hypot(w.x2 - x, w.y2 - y) < 0.45) {
          const lIdx = layerNumToIdx.get(w.layer);
          if (lIdx !== undefined) mask |= 1 << lIdx;
        }
      }
    }
    return mask || allLayersMask;
  };

  // Pre-allocate A* working arrays with closed-set deduplication and growable binary heap
  const gScore = new Float32Array(totalCells);
  const visitedToken = new Int32Array(totalCells);
  const closedToken = new Int32Array(totalCells);
  const parentCell = new Int32Array(totalCells);
  const goalToken = new Int32Array(totalCells);
  let searchEpoch = 0;

  let heapNodes = new Int32Array(totalCells * 2 + 64);
  let heapF = new Float32Array(totalCells * 2 + 64);
  let heapSize = 0;

  const heapPush = (node: number, f: number) => {
    if (heapSize >= heapNodes.length) {
      const nextNodes = new Int32Array(heapNodes.length * 2);
      nextNodes.set(heapNodes);
      heapNodes = nextNodes;
      const nextF = new Float32Array(heapF.length * 2);
      nextF.set(heapF);
      heapF = nextF;
    }
    let i = heapSize++;
    heapNodes[i] = node;
    heapF[i] = f;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapF[p] <= heapF[i]) break;
      const tn = heapNodes[p];
      const tf = heapF[p];
      heapNodes[p] = heapNodes[i];
      heapF[p] = heapF[i];
      heapNodes[i] = tn;
      heapF[i] = tf;
      i = p;
    }
  };

  const heapPop = (): number => {
    const top = heapNodes[0];
    heapSize--;
    if (heapSize > 0) {
      heapNodes[0] = heapNodes[heapSize];
      heapF[0] = heapF[heapSize];
      let i = 0;
      while (true) {
        const l = (i << 1) + 1;
        const r = l + 1;
        let smallest = i;
        if (l < heapSize && heapF[l] < heapF[smallest]) smallest = l;
        if (r < heapSize && heapF[r] < heapF[smallest]) smallest = r;
        if (smallest === i) break;
        const tn = heapNodes[i];
        const tf = heapF[i];
        heapNodes[i] = heapNodes[smallest];
        heapF[i] = heapF[smallest];
        heapNodes[smallest] = tn;
        heapF[smallest] = tf;
        i = smallest;
      }
    }
    return top;
  };

  const DIRS: ReadonlyArray<{ dx: number; dy: number; baseCost: number }> = [
    { dx: 1, dy: 0, baseCost: 1.0 },
    { dx: -1, dy: 0, baseCost: 1.0 },
    { dx: 0, dy: 1, baseCost: 1.0 },
    { dx: 0, dy: -1, baseCost: 1.0 },
    { dx: 1, dy: 1, baseCost: Math.SQRT2 },
    { dx: -1, dy: 1, baseCost: Math.SQRT2 },
    { dx: 1, dy: -1, baseCost: Math.SQRT2 },
    { dx: -1, dy: -1, baseCost: Math.SQRT2 },
  ];

  const viaCellRadius = Math.max(0, Math.ceil((cfg.viaDiameterMm / 2 - baseTraceRadius) / step));
  const effViaCost = Math.max(4, Math.round((cfg.viaCost || 14) * spec.viaCostMult));

  // Pre-resolve per-signal rules (Net Classes, per-net overrides, Differential Pairs, High-Speed groups)
  const rulesBySigName = new Map<string, ResolvedSignalRules>();
  const rulesBySigId = new Map<number, ResolvedSignalRules>();
  for (const sig of workingSignals) {
    const r = resolveSignalRules(baseProject, sig.name, cfg);
    rulesBySigName.set(sig.name, r);
    const sId = sigNameToId.get(sig.name);
    if (sId) rulesBySigId.set(sId, r);
  }

  // Helper: determine target trace width for a signal (respects Net Class / per-net override / Diff Pair / Power fallback)
  const getDesiredTraceWidth = (sigName: string, isPower: boolean): number => {
    const r = rulesBySigName.get(sigName);
    if (r) {
      if (r.hasOverride || r.netClassId !== 0 || r.diffPair) {
        return Math.max(0.1, r.widthMm);
      }
    }
    return isPower ? powerTraceWidth : signalTraceWidth;
  };

  // Track all active routed connections (keyed by index in connection tasks list)
  interface ConnectionTask {
    id: string;
    sigId: number;
    sigName: string;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    startMask: number;
    endMask: number;
    isPower: boolean;
    length: number;
    congestionScore: number;
    bothInsideBoard: boolean;
    rules: ResolvedSignalRules;
  }

  // Compute local pin density around each airwire endpoint for intelligent ordering
  const pinDensityAt = (x: number, y: number): number => {
    let count = 0;
    for (const p of padObstacles) {
      if (Math.hypot(p.x - x, p.y - y) < 4.5) count++;
    }
    return count;
  };

  const tasks: ConnectionTask[] = initialAirwires.map((aw, idx) => {
    const sigId = sigNameToId.get(aw.signal) || -1;
    const bothInside =
      mainOutline !== null
        ? pointInPolygon(aw.x1, aw.y1, mainOutline) && pointInPolygon(aw.x2, aw.y2, mainOutline)
        : false;
    const rules = rulesBySigName.get(aw.signal) || resolveSignalRules(baseProject, aw.signal, cfg);
    return {
      id: `task_${idx}`,
      sigId,
      sigName: aw.signal,
      x1: aw.x1,
      y1: aw.y1,
      x2: aw.x2,
      y2: aw.y2,
      startMask: getEndpointLayerMask(aw.x1, aw.y1, sigId),
      endMask: getEndpointLayerMask(aw.x2, aw.y2, sigId),
      isPower: isPowerSignalName(aw.signal),
      length: Math.hypot(aw.x2 - aw.x1, aw.y2 - aw.y1),
      congestionScore: pinDensityAt(aw.x1, aw.y1) + pinDensityAt(aw.x2, aw.y2),
      bothInsideBoard: bothInside,
      rules,
    };
  });

  // Sort tasks: Differential Pairs ALWAYS first (P immediately followed by N so they couple tightly!),
  // followed by High-Speed & Layer-Locked nets, then variant ordering strategy.
  const orderedTasks = [...tasks].sort((a, b) => {
    const dpA = a.rules.diffPair;
    const dpB = b.rules.diffPair;
    if (dpA && !dpB) return -1;
    if (!dpA && dpB) return 1;
    if (dpA && dpB) {
      if (dpA.id !== dpB.id) return dpA.name.localeCompare(dpB.name);
      // Route positive ('pos') master first, then negative ('neg') coupled companion immediately after!
      if (a.rules.diffPairRole !== b.rules.diffPairRole) {
        return a.rules.diffPairRole === 'pos' ? -1 : 1;
      }
      return a.length - b.length;
    }

    // High-speed & layer-locked nets get priority over unconstrained nets
    const prioA = (a.rules.highSpeed ? 2 : 0) + (a.rules.allowedLayers !== 'both' ? 1 : 0);
    const prioB = (b.rules.highSpeed ? 2 : 0) + (b.rules.allowedLayers !== 'both' ? 1 : 0);
    if (prioA !== prioB) return prioB - prioA;

    if (spec.ordering === 'short-first') {
      return a.length - b.length;
    }
    if (spec.ordering === 'congested-first') {
      if (b.congestionScore !== a.congestionScore) return b.congestionScore - a.congestionScore;
      return a.length - b.length;
    }
    if (spec.ordering === 'long-first') {
      if (a.isPower !== b.isPower) return a.isPower ? -1 : 1;
      return b.length - a.length;
    }
    // bus-grouped: group nets with similar prefix/parallel vector (e.g. D0..D7, A0..A15) and route adjacent signals in clean parallel order
    const prefA = a.sigName.replace(/\d+$/, '');
    const prefB = b.sigName.replace(/\d+$/, '');
    if (prefA !== prefB) return a.length - b.length;
    const numA = parseInt(a.sigName.replace(/^\D+/, ''), 10) || 0;
    const numB = parseInt(b.sigName.replace(/^\D+/, ''), 10) || 0;
    return numA - numB;
  });

  const activeRecords = new Map<string, RoutedTrackRecord>();
  const runStamp = Date.now().toString(36);

  // Core A* pathfinder for one connection task, supporting:
  // - Multi-Terminal Steiner targeting (can connect to existing routed tracks of the SAME signal if they already belong to the destination component!)
  // - Negotiated Congestion sharing (allowSharing = true) vs Strict Zero-Conflict (allowSharing = false)
  const routeTaskAStar = (
    task: ConnectionTask,
    allowSharing: boolean,
    presentFactor: number,
    traceWidth: number,
    attemptTag: string
  ): RoutedTrackRecord | null => {
    const sigId = task.sigId;
    if (sigId <= 0) return null;

    const taskRules = task.rules;

    // Build exact bitmask of allowed copper layers for this signal!
    // Supports user-defined per-signal layers (e.g., GND -> [2], +5V -> [3], or multi-layer subsets)!
    let taskAllowedMask = 0;
    if (taskRules.routingLayers && taskRules.routingLayers.length > 0) {
      for (const lNum of taskRules.routingLayers) {
        const lIdx = layerNumToIdx.get(lNum);
        if (lIdx !== undefined && getLayerPref(lIdx) !== 'off') {
          taskAllowedMask |= 1 << lIdx;
        }
      }
    } else {
      for (let lIdx = 0; lIdx < numLayers; lIdx++) {
        const lNum = activeLayers[lIdx];
        if (getLayerPref(lIdx) === 'off') continue;
        if (taskRules.allowedLayers === 'top' && lNum !== 1) continue;
        if (taskRules.allowedLayers === 'bottom' && lNum !== 16) continue;
        taskAllowedMask |= 1 << lIdx;
      }
    }
    if (taskAllowedMask === 0) return null;

    // If a signal is assigned to an inner layer (e.g. GND -> Layer 2) and an endpoint is an SMD pad on Layer 1/16,
    // allow a short local pad-escape stub on the surface layer so A* drops a Via straight into the assigned inner layer!
    const startEscapeMask = (task.startMask & taskAllowedMask) === 0 ? task.startMask : 0;
    const endEscapeMask = (task.endMask & taskAllowedMask) === 0 ? task.endMask : 0;

    const taskViaDrill = Math.max(cfg.viaDrillMm, taskRules.viaDrillMm || cfg.viaDrillMm);
    const taskViaDiameter = Math.max(cfg.viaDiameterMm, taskRules.viaDiameterMm || cfg.viaDiameterMm, taskViaDrill + 0.25);
    const taskViaCellRadius = Math.max(
      viaCellRadius,
      Math.ceil((taskViaDiameter / 2 - baseTraceRadius) / step)
    );

    // Coupled Differential Pair guide
    let diffMateWires: EagleWire[] | null = null;
    let diffTargetSpacing = 0;
    let diffMateSigId = -1;
    if (taskRules.diffPair) {
      const mateName =
        taskRules.diffPair.posSignal === task.sigName
          ? taskRules.diffPair.negSignal
          : taskRules.diffPair.posSignal;
      diffMateSigId = sigNameToId.get(mateName) || -1;
      diffTargetSpacing = taskRules.diffPair.widthMm + taskRules.diffPair.gapMm;
      const mateWires: EagleWire[] = [];
      for (const rec of activeRecords.values()) {
        if (rec.sigId === diffMateSigId) {
          mateWires.push(...rec.wires);
        }
      }
      if (mateWires.length > 0) {
        diffMateWires = mateWires;
      }
    }

    const startGx = toGx(task.x1);
    const startGy = toGy(task.y1);
    const endGx = toGx(task.x2);
    const endGy = toGy(task.y2);

    // Compute exact pad half-extents for Pad-Aware Fanout Escape
    let startPadRx = step * 1.25;
    let startPadRy = step * 1.25;
    let endPadRx = step * 1.25;
    let endPadRy = step * 1.25;
    for (let i = 0; i < padObstacles.length; i++) {
      const p = padObstacles[i];
      if (p.sigId !== sigId) continue;
      if (Math.hypot(p.x - task.x1, p.y - task.y1) <= Math.max(p.rx, p.ry, 0.45) + 0.15) {
        startPadRx = Math.max(startPadRx, p.rx + step * 0.9);
        startPadRy = Math.max(startPadRy, p.ry + step * 0.9);
      }
      if (Math.hypot(p.x - task.x2, p.y - task.y2) <= Math.max(p.rx, p.ry, 0.45) + 0.15) {
        endPadRx = Math.max(endPadRx, p.rx + step * 0.9);
        endPadRy = Math.max(endPadRy, p.ry + step * 0.9);
      }
    }
    const startPadGxRad = Math.ceil(startPadRx / step) + 1;
    const startPadGyRad = Math.ceil(startPadRy / step) + 1;
    const endPadGxRad = Math.ceil(endPadRx / step) + 1;
    const endPadGyRad = Math.ceil(endPadRy / step) + 1;
    // Slightly wider surface-escape radius when escaping an SMD pad to drop a Via onto an inner assigned layer
    const smdViaEscapeExtra = Math.max(2.6, taskViaDiameter * 2.5 + step * 3);

    const evalCell = (layerIdx: number, gx: number, gy: number, ignoreLayerRestriction = false): number => {
      if (layerIdx < 0 || layerIdx >= numLayers) return -1;
      if (gx < 0 || gx >= cols || gy < 0 || gy >= rows) return -1;

      const layerBit = 1 << layerIdx;
      const inAllowed = (taskAllowedMask & layerBit) !== 0;
      let escapeSurfacePenalty = 0;

      if (!ignoreLayerRestriction && !inAllowed) {
        const wxCell = toWorldX(gx);
        const wyCell = toWorldY(gy);
        const okStartEsc =
          (startEscapeMask & layerBit) !== 0 &&
          Math.hypot(wxCell - task.x1, wyCell - task.y1) <= Math.max(startPadRx, startPadRy) + smdViaEscapeExtra;
        const okEndEsc =
          (endEscapeMask & layerBit) !== 0 &&
          Math.hypot(wxCell - task.x2, wyCell - task.y2) <= Math.max(endPadRx, endPadRy) + smdViaEscapeExtra;
        if (!okStartEsc && !okEndEsc) return -1;
        escapeSurfacePenalty = 2.4;
      }

      const flat2d = gy * cols + gx;
      const idx = layerIdx * layerSize + flat2d;

      const fc = fixedCore[idx];
      if (fc !== 0 && fc !== sigId) return -1;

      const nearStart = Math.abs(gx - startGx) <= startPadGxRad && Math.abs(gy - startGy) <= startPadGyRad;
      const nearEnd = Math.abs(gx - endGx) <= endPadGxRad && Math.abs(gy - endGy) <= endPadGyRad;
      let isEndpointEscape = false;
      if (nearStart) {
        const wxCell = toWorldX(gx);
        const wyCell = toWorldY(gy);
        if (Math.abs(wxCell - task.x1) <= startPadRx && Math.abs(wyCell - task.y1) <= startPadRy) {
          isEndpointEscape = true;
        }
      }
      if (!isEndpointEscape && nearEnd) {
        const wxCell = toWorldX(gx);
        const wyCell = toWorldY(gy);
        if (Math.abs(wxCell - task.x2) <= endPadRx && Math.abs(wyCell - task.y2) <= endPadRy) {
          isEndpointEscape = true;
        }
      }

      if (!isEndpointEscape) {
        const fh1 = fixedHalo1[idx];
        const fh2 = fixedHalo2[idx];
        if (fh1 === -1) return -1;
        if (fh1 !== 0 && fh1 !== sigId) return -1;
        if (fh2 !== 0 && fh2 !== sigId) return -1;
      }

      let extraCost = pinCrowdPenalty[idx] + escapeSurfacePenalty;
      if (mainOutline && task.bothInsideBoard && !nearStart && !nearEnd) {
        const bm = boardMask[flat2d];
        if (bm === 2) return -1;
        if (bm === 1) extraCost += 6.0;
      }

      const fCoreCount = countForeignDynCore(idx, sigId);
      const fHaloCount = countForeignDynHalo(idx, sigId);

      let mateHaloRelax = false;
      if (diffMateWires && diffMateSigId > 0 && fCoreCount === 0 && fHaloCount === 1) {
        const onlyMate =
          (dynHaloCntA[idx] > 0 && dynHaloSigA[idx] === diffMateSigId && dynHaloCntB[idx] === 0 && dynHaloOverflow[idx] === 0) ||
          (dynHaloCntB[idx] > 0 && dynHaloSigB[idx] === diffMateSigId && dynHaloCntA[idx] === 0 && dynHaloOverflow[idx] === 0);
        if (onlyMate) {
          const wxCell = toWorldX(gx);
          const wyCell = toWorldY(gy);
          const reqLayer = activeLayers[layerIdx];
          let minD = Infinity;
          for (let m = 0; m < diffMateWires.length; m++) {
            const mw = diffMateWires[m];
            if (mw.layer !== reqLayer) continue;
            const d = pointToSegmentDist(wxCell, wyCell, mw.x1, mw.y1, mw.x2, mw.y2);
            if (d < minD) minD = d;
          }
          if (minD >= diffTargetSpacing - 0.04) {
            mateHaloRelax = true;
          }
        }
      }

      if (!allowSharing) {
        if (fCoreCount > 0 || (!isEndpointEscape && !mateHaloRelax && fHaloCount > 0)) return -1;
      } else {
        if (fCoreCount > 0) {
          extraCost += (14.0 + historyCost[idx] * 2.4) * presentFactor * fCoreCount;
        } else if (fHaloCount > 0 && !isEndpointEscape && !mateHaloRelax) {
          extraCost += (5.0 + historyCost[idx] * 1.4) * presentFactor * fHaloCount;
        } else if (historyCost[idx] > 0) {
          extraCost += historyCost[idx] * 0.35;
        }
      }

      if (diffMateWires && !nearStart && !nearEnd) {
        const wxCell = toWorldX(gx);
        const wyCell = toWorldY(gy);
        const curLayerNum = activeLayers[layerIdx];
        let minSameLayer = Infinity;
        let minAnyLayer = Infinity;
        for (let m = 0; m < diffMateWires.length; m++) {
          const mw = diffMateWires[m];
          const d = pointToSegmentDist(wxCell, wyCell, mw.x1, mw.y1, mw.x2, mw.y2);
          if (d < minAnyLayer) minAnyLayer = d;
          if (mw.layer === curLayerNum && d < minSameLayer) minSameLayer = d;
        }
        if (minSameLayer <= diffTargetSpacing + step * 2.2) {
          const err = Math.abs(minSameLayer - diffTargetSpacing);
          extraCost += err * 0.35;
        } else if (minSameLayer < 8.0) {
          extraCost += Math.min(3.5, (minSameLayer - diffTargetSpacing) * 0.65);
        } else {
          extraCost += minAnyLayer < 3.0 ? 2.8 : 4.2;
        }
      }

      return extraCost;
    };

    const canPlaceViaAt = (gx: number, gy: number, fromLayerIdx: number, toLayerIdx: number): number => {
      if (numLayers < 2 || fromLayerIdx === toLayerIdx) return -1;
      if (gx < 0 || gx >= cols || gy < 0 || gy >= rows) return -1;
      if (viaRestrictMask[gy * cols + gx] !== 0) return -1;
      // Target layer must be legally usable here (allowed or end-escape)
      const cFrom = evalCell(fromLayerIdx, gx, gy, false);
      if (cFrom < 0) return -1;
      const cTo = evalCell(toLayerIdx, gx, gy, false);
      if (cTo < 0) return -1;
      let viaPenalty = cFrom + cTo;
      // Because plated through-hole vias span 1-16, verify drill clearance across ALL active layers!
      for (let lIdx = 0; lIdx < numLayers; lIdx++) {
        if (lIdx !== fromLayerIdx && lIdx !== toLayerIdx) {
          const cMid = evalCell(lIdx, gx, gy, true);
          if (cMid < 0) return -1;
        }
      }
      for (let dy = -taskViaCellRadius; dy <= taskViaCellRadius; dy++) {
        for (let dx = -taskViaCellRadius; dx <= taskViaCellRadius; dx++) {
          if (dx === 0 && dy === 0) continue;
          let sum = 0;
          for (let lIdx = 0; lIdx < numLayers; lIdx++) {
            const c = evalCell(lIdx, gx + dx, gy + dy, true);
            if (c < 0) return -1;
            sum += c;
          }
          if (sum > viaPenalty) viaPenalty = sum;
        }
      }
      return viaPenalty;
    };

    searchEpoch++;
    heapSize = 0;

    // Mark goal cells across all valid end layers (allowed or end-escape)
    const validEndMask = task.endMask & (taskAllowedMask | endEscapeMask);
    for (let lIdx = 0; lIdx < numLayers; lIdx++) {
      if (!(validEndMask & (1 << lIdx))) continue;
      goalToken[cellIdx(lIdx, endGx, endGy)] = searchEpoch;
    }

    // Steiner Tree bonus
    const targetAnchors: { gx: number; gy: number; wx: number; wy: number }[] = [
      { gx: endGx, gy: endGy, wx: task.x2, wy: task.y2 },
    ];
    const steinerSnapMap = new Map<number, { x: number; y: number }>();

    for (const rec of activeRecords.values()) {
      if (rec.sigId !== sigId || rec.id === task.id) continue;
      const touchesEnd =
        Math.hypot(rec.startPt.x - task.x2, rec.startPt.y - task.y2) < 0.45 ||
        Math.hypot(rec.endPt.x - task.x2, rec.endPt.y - task.y2) < 0.45 ||
        rec.wires.some((w) => pointToSegmentDist(task.x2, task.y2, w.x1, w.y1, w.x2, w.y2) < 0.45);
      if (touchesEnd) {
        for (const w of rec.wires) {
          const lIdx = layerNumToIdx.get(w.layer);
          if (lIdx === undefined || !(taskAllowedMask & (1 << lIdx))) continue;
          const samples = Math.max(2, Math.min(12, Math.ceil(Math.hypot(w.x2 - w.x1, w.y2 - w.y1) / (step * 3))));
          for (let s = 0; s <= samples; s++) {
            const t = s / samples;
            const px = w.x1 + (w.x2 - w.x1) * t;
            const py = w.y1 + (w.y2 - w.y1) * t;
            const gx = toGx(px);
            const gy = toGy(py);
            const idx = cellIdx(lIdx, gx, gy);
            goalToken[idx] = searchEpoch;
            steinerSnapMap.set(idx, { x: px, y: py });
            if (s === 0 || s === samples || s === Math.floor(samples / 2)) {
              targetAnchors.push({ gx, gy, wx: px, wy: py });
            }
          }
        }
      }
    }

    const anchorCount = Math.min(8, targetAnchors.length);
    const computeHeuristic = (gx: number, gy: number): number => {
      if (anchorCount === 1) {
        const adx = Math.abs(endGx - gx);
        const ady = Math.abs(endGy - gy);
        return (adx > ady ? adx : ady) + 0.41421356 * (adx < ady ? adx : ady);
      }
      let best = Infinity;
      for (let i = 0; i < anchorCount; i++) {
        const adx = Math.abs(targetAnchors[i].gx - gx);
        const ady = Math.abs(targetAnchors[i].gy - gy);
        const h = (adx > ady ? adx : ady) + 0.41421356 * (adx < ady ? adx : ady);
        if (h < best) best = h;
      }
      return best;
    };

    // Seed starting layer(s) (allowed or start-escape) + Bidirectional Steiner sources
    const steinerStartSnapMap = new Map<number, { x: number; y: number }>();
    const validStartMask = task.startMask & (taskAllowedMask | startEscapeMask);
    for (let lIdx = 0; lIdx < numLayers; lIdx++) {
      if (!(validStartMask & (1 << lIdx))) continue;
      const sIdx = cellIdx(lIdx, startGx, startGy);
      visitedToken[sIdx] = searchEpoch;
      gScore[sIdx] = 0;
      parentCell[sIdx] = -1;
      heapPush(sIdx, computeHeuristic(startGx, startGy));
    }

    for (const rec of activeRecords.values()) {
      if (rec.sigId !== sigId || rec.id === task.id) continue;
      const touchesStart =
        Math.hypot(rec.startPt.x - task.x1, rec.startPt.y - task.y1) < 0.45 ||
        Math.hypot(rec.endPt.x - task.x1, rec.endPt.y - task.y1) < 0.45 ||
        rec.wires.some((w) => pointToSegmentDist(task.x1, task.y1, w.x1, w.y1, w.x2, w.y2) < 0.45);
      if (touchesStart) {
        for (const w of rec.wires) {
          const lIdx = layerNumToIdx.get(w.layer);
          if (lIdx === undefined || !(taskAllowedMask & (1 << lIdx))) continue;
          const samples = Math.max(2, Math.min(8, Math.ceil(Math.hypot(w.x2 - w.x1, w.y2 - w.y1) / (step * 4))));
          for (let s = 0; s <= samples; s++) {
            const t = s / samples;
            const px = w.x1 + (w.x2 - w.x1) * t;
            const py = w.y1 + (w.y2 - w.y1) * t;
            const gx = toGx(px);
            const gy = toGy(py);
            const sIdx = cellIdx(lIdx, gx, gy);
            if (visitedToken[sIdx] !== searchEpoch) {
              visitedToken[sIdx] = searchEpoch;
              gScore[sIdx] = 0.05;
              parentCell[sIdx] = -1;
              steinerStartSnapMap.set(sIdx, { x: px, y: py });
              heapPush(sIdx, computeHeuristic(gx, gy));
            }
          }
        }
      }
    }

    let goalIdx = -1;
    let expansions = 0;
    const maxExpansions = allowSharing ? Math.min(totalCells, 36000) : Math.min(totalCells, 62000);
    const hWeight = allowSharing ? 1.32 : 1.15;

    while (heapSize > 0 && expansions < maxExpansions) {
      const curr = heapPop();
      if (closedToken[curr] === searchEpoch) continue;
      closedToken[curr] = searchEpoch;
      expansions++;

      if (goalToken[curr] === searchEpoch) {
        goalIdx = curr;
        break;
      }

      const currLayer = Math.floor(curr / layerSize);
      const rem = curr - currLayer * layerSize;
      const cy = Math.floor(rem / cols);
      const cx = rem - cy * cols;
      const currG = gScore[curr];

      const prev = parentCell[curr];
      let prevDx = 0;
      let prevDy = 0;
      if (prev >= 0) {
        const prevLayer = Math.floor(prev / layerSize);
        if (prevLayer === currLayer) {
          const pRem = prev - prevLayer * layerSize;
          const py = Math.floor(pRem / cols);
          const px = pRem - py * cols;
          prevDx = cx - px;
          prevDy = cy - py;
        }
      }

      const layerPref = getLayerPref(currLayer);

      for (let d = 0; d < DIRS.length; d++) {
        const dir = DIRS[d];
        const nx = cx + dir.dx;
        const ny = cy + dir.dy;

        const extra = evalCell(currLayer, nx, ny, false);
        if (extra < 0) continue;

        if (dir.dx !== 0 && dir.dy !== 0) {
          const cA = evalCell(currLayer, cx + dir.dx, cy, false);
          const cB = evalCell(currLayer, cx, cy + dir.dy, false);
          if (cA < 0 || cB < 0) continue;
        }

        if (taskRules.noRightAngles && prev >= 0 && (prevDx !== 0 || prevDy !== 0)) {
          const turnDot = prevDx * dir.dx + prevDy * dir.dy;
          if (turnDot <= 0) {
            const targetIsGoal = goalToken[cellIdx(currLayer, nx, ny)] === searchEpoch;
            if (!targetIsGoal) continue;
          }
        }

        let stepCost = dir.baseCost;
        if (!taskRules.noRightAngles && !taskRules.diffPair) {
          if (layerPref === '-' && dir.dy !== 0) {
            stepCost *= dir.dx === 0 ? 2.85 : 1.95;
          } else if (layerPref === '|' && dir.dx !== 0) {
            stepCost *= dir.dy === 0 ? 2.85 : 1.95;
          }
        }
        if (prev >= 0 && (prevDx !== dir.dx || prevDy !== dir.dy)) {
          stepCost += taskRules.noRightAngles ? 0.14 : 0.22;
        }

        const nIdx = cellIdx(currLayer, nx, ny);
        if (closedToken[nIdx] === searchEpoch) continue;
        const tentativeG = currG + stepCost + extra;
        if (visitedToken[nIdx] !== searchEpoch || tentativeG < gScore[nIdx]) {
          visitedToken[nIdx] = searchEpoch;
          gScore[nIdx] = tentativeG;
          parentCell[nIdx] = curr;
          heapPush(nIdx, tentativeG + computeHeuristic(nx, ny) * hWeight);
        }
      }

      // Via transitions to ANY other usable active layer (including inner layers 2..15!)
      const currIsEscapeOnly = (taskAllowedMask & (1 << currLayer)) === 0;
      for (let otherLayer = 0; otherLayer < numLayers; otherLayer++) {
        if (otherLayer === currLayer) continue;
        const otherBit = 1 << otherLayer;
        if (!((taskAllowedMask | endEscapeMask) & otherBit)) continue;
        const viaIdx = cellIdx(otherLayer, cx, cy);
        if (closedToken[viaIdx] === searchEpoch) continue;
        const viaExtra = canPlaceViaAt(cx, cy, currLayer, otherLayer);
        if (viaExtra >= 0) {
          const transitionCost =
            currIsEscapeOnly && (taskAllowedMask & otherBit) !== 0
              ? Math.max(3, effViaCost * 0.45)
              : effViaCost;
          const tentativeG = currG + transitionCost + viaExtra * 0.5;
          if (visitedToken[viaIdx] !== searchEpoch || tentativeG < gScore[viaIdx]) {
            visitedToken[viaIdx] = searchEpoch;
            gScore[viaIdx] = tentativeG;
            parentCell[viaIdx] = curr;
            heapPush(viaIdx, tentativeG + computeHeuristic(cx, cy) * hWeight);
          }
        }
      }
    }

    if (goalIdx < 0) return null;

    // Reconstruct path
    const pathNodes: Array<{ layerIdx: number; gx: number; gy: number; x: number; y: number }> = [];
    let traceNode = goalIdx;
    while (traceNode >= 0) {
      const lIdx = Math.floor(traceNode / layerSize);
      const rem = traceNode - lIdx * layerSize;
      const gy = Math.floor(rem / cols);
      const gx = rem - gy * cols;
      pathNodes.push({
        layerIdx: lIdx,
        gx,
        gy,
        x: toWorldX(gx),
        y: toWorldY(gy),
      });
      traceNode = parentCell[traceNode];
    }
    pathNodes.reverse();
    if (pathNodes.length === 0) return null;

    const startRootIdx = cellIdx(pathNodes[0].layerIdx, pathNodes[0].gx, pathNodes[0].gy);
    const steinerStart = steinerStartSnapMap.get(startRootIdx);
    const finalStartPt = steinerStart || { x: task.x1, y: task.y1 };
    pathNodes[0].x = finalStartPt.x;
    pathNodes[0].y = finalStartPt.y;
    const steinerEnd = steinerSnapMap.get(goalIdx);
    const finalEndPt = steinerEnd || { x: task.x2, y: task.y2 };
    pathNodes[pathNodes.length - 1].x = finalEndPt.x;
    pathNodes[pathNodes.length - 1].y = finalEndPt.y;

    const wires: EagleWire[] = [];
    const vias: EagleVia[] = [];
    let segStart = pathNodes[0];
    let prevNode = pathNodes[0];
    let segCounter = 0;

    const pushSeg = (a: { layerIdx: number; x: number; y: number }, b: { layerIdx: number; x: number; y: number }) => {
      if (Math.hypot(b.x - a.x, b.y - a.y) < 0.005) return;
      wires.push({
        id: `ar_${runStamp}_${task.id}_${attemptTag}_${segCounter++}`,
        x1: Number(a.x.toFixed(4)),
        y1: Number(a.y.toFixed(4)),
        x2: Number(b.x.toFixed(4)),
        y2: Number(b.y.toFixed(4)),
        width: traceWidth,
        layer: activeLayers[a.layerIdx],
      });
    };

    for (let i = 1; i < pathNodes.length; i++) {
      const curr = pathNodes[i];
      if (curr.layerIdx !== prevNode.layerIdx) {
        pushSeg(segStart, prevNode);
        const vx = Number(prevNode.x.toFixed(4));
        const vy = Number(prevNode.y.toFixed(4));
        vias.push({
          id: `ar_via_${runStamp}_${task.id}_${attemptTag}_${segCounter++}`,
          x: vx,
          y: vy,
          drill: taskViaDrill,
          diameter: taskViaDiameter,
          extent: '1-16',
          shape: cfg.viaShape,
        });
        curr.x = vx;
        curr.y = vy;
        segStart = curr;
        prevNode = curr;
        continue;
      }

      const dx1 = prevNode.gx - segStart.gx;
      const dy1 = prevNode.gy - segStart.gy;
      const dx2 = curr.gx - prevNode.gx;
      const dy2 = curr.gy - prevNode.gy;
      const isCollinear = dx1 * dy2 === dy1 * dx2 && dx1 * dx2 + dy1 * dy2 >= 0;
      const isLast = i === pathNodes.length - 1;
      if (
        !isCollinear ||
        (isLast && (Math.abs(curr.x - toWorldX(curr.gx)) > 0.02 || Math.abs(curr.y - toWorldY(curr.gy)) > 0.02))
      ) {
        pushSeg(segStart, prevNode);
        segStart = prevNode;
      }
      prevNode = curr;
    }
    pushSeg(segStart, prevNode);

    const { cellsCore, cellsHalo } = rasterizeTrackCells(wires, vias, traceWidth);
    return {
      id: task.id,
      sigId,
      sigName: task.sigName,
      width: traceWidth,
      cellsCore,
      cellsHalo,
      wires,
      vias,
      startPt: finalStartPt,
      endPt: finalEndPt,
      startMask: task.startMask,
      endMask: task.endMask,
      isPower: task.isPower,
    };
  };

  // Detect whether a routed track currently conflicts with ANY FOREIGN routed track
  const recordHasConflict = (rec: RoutedTrackRecord): boolean => {
    const startGx = toGx(rec.startPt.x);
    const startGy = toGy(rec.startPt.y);
    const endGx = toGx(rec.endPt.x);
    const endGy = toGy(rec.endPt.y);
    const recRules = rulesBySigId.get(rec.sigId);
    const mateName = recRules?.diffPair
      ? recRules.diffPairRole === 'pos'
        ? recRules.diffPair.negSignal
        : recRules.diffPair.posSignal
      : null;
    const mateSigId = mateName ? sigNameToId.get(mateName) ?? -1 : -1;

    for (let i = 0; i < rec.cellsCore.length; i++) {
      const idx = rec.cellsCore[i];
      if (countForeignDynCore(idx, rec.sigId) > 0) return true;
      let foreignHalo = dynHaloOverflow[idx];
      if (dynHaloCntA[idx] > 0 && dynHaloSigA[idx] !== rec.sigId && dynHaloSigA[idx] !== mateSigId) {
        foreignHalo++;
      }
      if (dynHaloCntB[idx] > 0 && dynHaloSigB[idx] !== rec.sigId && dynHaloSigB[idx] !== mateSigId) {
        foreignHalo++;
      }
      if (foreignHalo > 0) {
        const rem = idx % layerSize;
        const gy = Math.floor(rem / cols);
        const gx = rem - gy * cols;
        const nearStart = Math.abs(gx - startGx) <= 1 && Math.abs(gy - startGy) <= 1;
        const nearEnd = Math.abs(gx - endGx) <= 1 && Math.abs(gy - endGy) <= 1;
        if (!nearStart && !nearEnd) return true;
      }
    }
    return false;
  };

  // ============================================================================
  // PHASE 1: PathFinder Negotiated Congestion Rip-Up & Reroute Iterations
  // ============================================================================
  const maxRipupIters =
    cfg.effort === 'ultra' ? 26 : cfg.effort === 'high' ? 20 : cfg.effort === 'medium' ? 14 : 6;
  let presentFactor = 1.6;
  let ripupIterations = 0;

  // Initial pass (iteration 0): prefer strict zero-crossing routes FIRST so non-blocked nets
  // immediately claim clean channels; fall back to PathFinder sharing ONLY when a net is blocked!
  for (const task of orderedTasks) {
    const desiredW = getDesiredTraceWidth(task.sigName, task.isPower);
    const hasExplicitWidth = Boolean(task.rules.hasOverride || task.rules.netClassId !== 0 || task.rules.diffPair);
    let rec = routeTaskAStar(task, false, presentFactor, desiredW, 'i0s');
    if (!rec && !hasExplicitWidth && desiredW > signalTraceWidth) {
      rec = routeTaskAStar(task, false, presentFactor, signalTraceWidth, 'i0sf');
    }
    if (!rec) {
      rec = routeTaskAStar(task, true, presentFactor, desiredW, 'i0');
    }
    if (!rec && desiredW > signalTraceWidth) {
      rec = routeTaskAStar(task, true, presentFactor, signalTraceWidth, 'i0f');
    }
    if (rec) {
      activeRecords.set(task.id, rec);
      stampTrackDynamic(rec);
    }
  }

  // Negotiated congestion rip-up & reroute iterations
  for (let iter = 1; iter <= maxRipupIters; iter++) {
    const conflictedTasks: ConnectionTask[] = [];
    const unroutedTasks: ConnectionTask[] = [];

    for (const task of orderedTasks) {
      const rec = activeRecords.get(task.id);
      if (!rec) {
        unroutedTasks.push(task);
      } else if (recordHasConflict(rec)) {
        conflictedTasks.push(task);
      }
    }

    if (conflictedTasks.length === 0 && unroutedTasks.length === 0) {
      break; // 100% converged, zero conflicts!
    }

    ripupIterations = iter;

    // Update PathFinder historical congestion penalties ONLY where 2+ DISTINCT signals collide
    for (let i = 0; i < totalCells; i++) {
      const dCore = distinctDynCoreNets(i);
      if (dCore > 1) {
        historyCost[i] = Math.min(80, historyCost[i] + 1.8 * (dCore - 1));
      } else {
        const dHalo = distinctDynHaloNets(i);
        if (dHalo > 1) {
          historyCost[i] = Math.min(40, historyCost[i] + 0.65 * (dHalo - 1));
        }
      }
    }

    presentFactor = Math.min(45, presentFactor * 1.48);

    // Reroute unrouted tasks first, then conflicted tasks (rotate order slightly to break symmetry deadlocks)
    const toReroute = [...unroutedTasks, ...conflictedTasks];
    if (iter % 2 === 0) toReroute.reverse();

    for (const task of toReroute) {
      const old = activeRecords.get(task.id);
      if (old) {
        unstampTrackDynamic(old);
        activeRecords.delete(task.id);
      }

      const desiredW = getDesiredTraceWidth(task.sigName, task.isPower);
      // In final 2 iterations, try strict conflict-free first before falling back to high-cost sharing
      let nextRec =
        iter >= maxRipupIters - 1
          ? routeTaskAStar(task, false, presentFactor, desiredW, `i${iter}s`)
          : null;
      if (!nextRec) {
        nextRec = routeTaskAStar(task, true, presentFactor, desiredW, `i${iter}`);
      }
      if (!nextRec && desiredW > signalTraceWidth) {
        nextRec = routeTaskAStar(task, true, presentFactor, signalTraceWidth, `i${iter}f`);
      }

      if (nextRec) {
        activeRecords.set(task.id, nextRec);
        stampTrackDynamic(nextRec);
      }
    }
  }

  // ============================================================================
  // PHASE 2: Strict Zero-Conflict Legalization & Targeted Blocker Rip-Up
  // ============================================================================
  // Remove any remaining tracks that still overlap a foreign track so the board is 100% DRC-clean
  const remainingUnrouted: ConnectionTask[] = [];
  for (const task of orderedTasks) {
    const rec = activeRecords.get(task.id);
    if (!rec) {
      remainingUnrouted.push(task);
    } else if (recordHasConflict(rec)) {
      unstampTrackDynamic(rec);
      activeRecords.delete(task.id);
      remainingUnrouted.push(task);
    }
  }

  // Try strict conflict-free routing for all remaining unrouted tasks
  const stillFailed: ConnectionTask[] = [];
  for (const task of remainingUnrouted) {
    const desiredW = getDesiredTraceWidth(task.sigName, task.isPower);
    let rec = routeTaskAStar(task, false, 1, desiredW, 'leg');
    if (!rec && desiredW > signalTraceWidth) {
      rec = routeTaskAStar(task, false, 1, signalTraceWidth, 'legf');
    }
    if (rec) {
      activeRecords.set(task.id, rec);
      stampTrackDynamic(rec);
    } else {
      stillFailed.push(task);
    }
  }

  // Targeted Blocker Rip-Up: for each still-blocked airwire, probe which 1..3 routed nets block it,
  // temporarily rip them up, route the blocked net strictly, then re-route the blockers strictly!
  const maxTargetedAttempts =
    cfg.effort === 'ultra' ? 28 : cfg.effort === 'high' ? 20 : cfg.effort === 'medium' ? 10 : 4;
  for (let fi = 0; fi < stillFailed.length && fi < maxTargetedAttempts; fi++) {
    const blockedTask = stillFailed[fi];
    const blockedDesiredW = getDesiredTraceWidth(blockedTask.sigName, blockedTask.isPower);
    // Probe path using soft sharing to discover exact blocking nets
    const probe =
      routeTaskAStar(blockedTask, true, 12, blockedDesiredW, `probe${fi}`) ||
      (blockedDesiredW > signalTraceWidth
        ? routeTaskAStar(blockedTask, true, 12, signalTraceWidth, `probe${fi}f`)
        : null);
    if (!probe) continue;

    // Find which active records collide with probe's cells
    const probeCellSet = new Set(probe.cellsCore);
    const blockerIds: string[] = [];
    for (const [recId, rec] of activeRecords.entries()) {
      if (rec.sigId === blockedTask.sigId) continue;
      let touches = false;
      for (let k = 0; k < rec.cellsHalo.length; k++) {
        if (probeCellSet.has(rec.cellsHalo[k])) {
          touches = true;
          break;
        }
      }
      if (touches) {
        blockerIds.push(recId);
        if (blockerIds.length > 3) break;
      }
    }

    if (blockerIds.length === 0 || blockerIds.length > 3) continue;

    // Save & unstamp blockers
    const savedBlockers: RoutedTrackRecord[] = [];
    for (const bId of blockerIds) {
      const bRec = activeRecords.get(bId);
      if (bRec) {
        savedBlockers.push(bRec);
        unstampTrackDynamic(bRec);
        activeRecords.delete(bId);
      }
    }

    // Attempt to route blockedTask strictly at its configured width first
    const newBlockedRec =
      routeTaskAStar(blockedTask, false, 1, blockedDesiredW, `tb${fi}`) ||
      (blockedDesiredW > signalTraceWidth
        ? routeTaskAStar(blockedTask, false, 1, signalTraceWidth, `tb${fi}f`)
        : null);
    if (!newBlockedRec) {
      // Restore blockers
      for (const sb of savedBlockers) {
        activeRecords.set(sb.id, sb);
        stampTrackDynamic(sb);
      }
      continue;
    }

    activeRecords.set(newBlockedRec.id, newBlockedRec);
    stampTrackDynamic(newBlockedRec);

    // Re-route every displaced blocker strictly!
    const reroutedBlockers: RoutedTrackRecord[] = [];
    let allRestored = true;
    for (const sb of savedBlockers) {
      const bTask = tasks.find((t) => t.id === sb.id);
      if (!bTask) {
        allRestored = false;
        break;
      }
      const nextB = routeTaskAStar(bTask, false, 1, sb.width, `tbr${fi}`);
      if (!nextB) {
        allRestored = false;
        break;
      }
      reroutedBlockers.push(nextB);
      activeRecords.set(nextB.id, nextB);
      stampTrackDynamic(nextB);
    }

    if (!allRestored) {
      // Rollback transaction completely
      for (const rb of reroutedBlockers) {
        unstampTrackDynamic(rb);
        activeRecords.delete(rb.id);
      }
      unstampTrackDynamic(newBlockedRec);
      activeRecords.delete(newBlockedRec.id);
      for (const sb of savedBlockers) {
        activeRecords.set(sb.id, sb);
        stampTrackDynamic(sb);
      }
    } else {
      ripupIterations++;
    }
  }

  // ============================================================================
  // PHASE 3: Exact Geometric Zero-Crossing Guard + Post-Route 45° Optimizer (All 1..16 Layers)
  // ============================================================================
  const allCommittedWiresByLayer = new Map<number, Array<{ sigId: number; w: EagleWire }>>();
  for (let l = 1; l <= 16; l++) allCommittedWiresByLayer.set(l, []);
  const allCommittedVias: Array<{ sigId: number; v: EagleVia }> = [];

  for (const [sId, wList] of fixedWiresBySig.entries()) {
    for (const w of wList) {
      if (w.layer >= 1 && w.layer <= 16) allCommittedWiresByLayer.get(w.layer)!.push({ sigId: sId, w });
    }
  }
  for (const [sId, vList] of fixedViasBySig.entries()) {
    for (const v of vList) allCommittedVias.push({ sigId: sId, v });
  }

  // Exact geometric clearance check for a single segment on any copper layer 1..16
  const isSegmentClean = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    layer: number,
    width: number,
    sigId: number,
    strictClearance: number
  ): boolean => {
    const r = width / 2;
    const rulesA = rulesBySigId.get(sigId);
    const isGuardMode = strictClearance <= 0.05;
    const minWireDist = Math.max(0.02, strictClearance);

    const layerWires = allCommittedWiresByLayer.get(layer) || [];
    for (let i = 0; i < layerWires.length; i++) {
      const fw = layerWires[i];
      if (fw.sigId === sigId) continue;
      const d = segmentToSegmentDist(x1, y1, x2, y2, fw.w.x1, fw.w.y1, fw.w.x2, fw.w.y2);
      const rulesB = rulesBySigId.get(fw.sigId);
      const areDiffMates = Boolean(
        rulesA?.diffPair && rulesB?.diffPair && rulesA.diffPair.id === rulesB.diffPair.id
      );
      let effClr: number;
      if (areDiffMates && rulesA?.diffPair) {
        effClr = isGuardMode
          ? Math.min(minWireDist * 0.55, Math.max(0.03, rulesA.diffPair.gapMm * 0.5))
          : Math.max(0.05, rulesA.diffPair.gapMm * 0.72);
      } else {
        const netClr = isGuardMode
          ? minWireDist * 0.55
          : Math.max(minWireDist, rulesA?.clearanceMm || 0, rulesB?.clearanceMm || 0) * 0.6;
        effClr = netClr;
      }
      const req = r + (fw.w.width || signalTraceWidth) / 2 + effClr;
      if (d < req) return false;
    }

    const lIdx = layerNumToIdx.get(layer);
    const layerBit = lIdx !== undefined ? 1 << lIdx : 0;
    for (let i = 0; i < padObstacles.length; i++) {
      const p = padObstacles[i];
      if (p.sigId === sigId || (layerBit !== 0 && !(p.layerMask & layerBit))) continue;
      const d = segmentToBoxDist(x1, y1, x2, y2, p.x, p.y, p.rx, p.ry);
      if (d < r + Math.min(0.06, minWireDist * 0.35)) return false;
    }

    for (let i = 0; i < allCommittedVias.length; i++) {
      const fv = allCommittedVias[i];
      if (fv.sigId === sigId) continue;
      const d = pointToSegmentDist(fv.v.x, fv.v.y, x1, y1, x2, y2);
      if (d < r + (fv.v.diameter || cfg.viaDiameterMm) / 2 + minWireDist * 0.5) return false;
    }

    if (restrictZones.length > 0) {
      const rMargin = r + minWireDist * 0.25;
      for (let i = 0; i < restrictZones.length; i++) {
        const z = restrictZones[i];
        const blocks = z.layer === 46 ? true : layer === 1 ? z.blocksTop : layer === 16 ? z.blocksBottom : false;
        if (!blocks) continue;
        if (segmentTouchesRestrictZone(x1, y1, x2, y2, rMargin, z)) return false;
      }
    }

    return true;
  };

  const isSharpBend = (
    a: { x: number; y: number },
    b: { x: number; y: number },
    c: { x: number; y: number }
  ): boolean => {
    const ux = a.x - b.x;
    const uy = a.y - b.y;
    const vx = c.x - b.x;
    const vy = c.y - b.y;
    const lu = Math.hypot(ux, uy);
    const lv = Math.hypot(vx, vy);
    if (lu < 0.04 || lv < 0.04) return false;
    const dot = (ux * vx + uy * vy) / (lu * lv);
    return dot >= -0.14;
  };

  const chamferSharpCorners = (
    pts: { x: number; y: number }[],
    layer: number,
    width: number,
    sigId: number,
    clr: number
  ): { x: number; y: number }[] => {
    if (pts.length <= 2) return pts;
    const out: { x: number; y: number }[] = [pts[0]];
    for (let k = 1; k < pts.length - 1; k++) {
      const prev = out[out.length - 1];
      const curr = pts[k];
      const next = pts[k + 1];
      if (!isSharpBend(prev, curr, next)) {
        out.push(curr);
        continue;
      }
      const l1 = Math.hypot(curr.x - prev.x, curr.y - prev.y);
      const l2 = Math.hypot(next.x - curr.x, next.y - curr.y);
      const maxChamfer = Math.min(l1 * 0.45, l2 * 0.45, Math.max(0.45, width * 1.8));
      let chamfered = false;
      for (const factor of [1.0, 0.65, 0.35]) {
        const c = maxChamfer * factor;
        if (c < 0.08) continue;
        const pA = {
          x: curr.x - ((curr.x - prev.x) / l1) * c,
          y: curr.y - ((curr.y - prev.y) / l1) * c,
        };
        const pB = {
          x: curr.x + ((next.x - curr.x) / l2) * c,
          y: curr.y + ((next.y - curr.y) / l2) * c,
        };
        if (isSegmentClean(pA.x, pA.y, pB.x, pB.y, layer, width, sigId, Math.max(0.03, clr * 0.45))) {
          out.push(pA, pB);
          chamfered = true;
          break;
        }
      }
      if (!chamfered) {
        out.push(curr);
      }
    }
    out.push(pts[pts.length - 1]);
    return out;
  };

  const smoothSingleLayerChain = (
    pts: { x: number; y: number }[],
    layer: number,
    width: number,
    sigId: number,
    noRightAngles = false
  ): { x: number; y: number }[] => {
    if (pts.length <= 2) return pts;
    const sigClr = Math.max(clearance, rulesBySigId.get(sigId)?.clearanceMm || 0);
    const result: { x: number; y: number }[] = [pts[0]];
    let i = 0;
    while (i < pts.length - 1) {
      let jumped = false;
      for (let j = pts.length - 1; j > i + 1; j--) {
        const a = pts[i];
        const b = pts[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const absDx = Math.abs(dx);
        const absDy = Math.abs(dy);
        const isOctilinear = absDx < 0.02 || absDy < 0.02 || Math.abs(absDx - absDy) < 0.04;
        const prevAnchor = result.length >= 2 ? result[result.length - 2] : null;
        const nextAnchor = j + 1 < pts.length ? pts[j + 1] : null;

        if (
          isOctilinear &&
          (!noRightAngles ||
            ((!prevAnchor || !isSharpBend(prevAnchor, a, b)) &&
              (!nextAnchor || !isSharpBend(a, b, nextAnchor)))) &&
          isSegmentClean(a.x, a.y, b.x, b.y, layer, width, sigId, sigClr)
        ) {
          result.push(b);
          i = j;
          jumped = true;
          break;
        }

        if (absDx > 0.05 && absDy > 0.05) {
          const diag = Math.min(absDx, absDy);
          const mid1 =
            absDx >= absDy
              ? { x: a.x + Math.sign(dx) * (absDx - diag), y: a.y }
              : { x: a.x, y: a.y + Math.sign(dy) * (absDy - diag) };
          const mid2 = {
            x: a.x + Math.sign(dx) * diag,
            y: a.y + Math.sign(dy) * diag,
          };

          if (
            (!noRightAngles ||
              ((!prevAnchor || !isSharpBend(prevAnchor, a, mid1)) &&
                !isSharpBend(a, mid1, b) &&
                (!nextAnchor || !isSharpBend(mid1, b, nextAnchor)))) &&
            isSegmentClean(a.x, a.y, mid1.x, mid1.y, layer, width, sigId, sigClr) &&
            isSegmentClean(mid1.x, mid1.y, b.x, b.y, layer, width, sigId, sigClr)
          ) {
            result.push(mid1, b);
            i = j;
            jumped = true;
            break;
          }
          if (
            (!noRightAngles ||
              ((!prevAnchor || !isSharpBend(prevAnchor, a, mid2)) &&
                !isSharpBend(a, mid2, b) &&
                (!nextAnchor || !isSharpBend(mid2, b, nextAnchor)))) &&
            isSegmentClean(a.x, a.y, mid2.x, mid2.y, layer, width, sigId, sigClr) &&
            isSegmentClean(mid2.x, mid2.y, b.x, b.y, layer, width, sigId, sigClr)
          ) {
            result.push(mid2, b);
            i = j;
            jumped = true;
            break;
          }
        }
      }
      if (!jumped) {
        result.push(pts[i + 1]);
        i++;
      }
    }
    return noRightAngles ? chamferSharpCorners(result, layer, width, sigId, sigClr) : result;
  };

  interface CommittedRecord {
    rec: RoutedTrackRecord;
    width: number;
    wires: EagleWire[];
    vias: EagleVia[];
  }
  const committedRecords: CommittedRecord[] = [];
  let routedCount = 0;

  for (const rec of activeRecords.values()) {
    const sig = workingSignals[rec.sigId - 1];
    if (!sig) continue;

    let effectiveWidth = rec.width;
    let geometricallySafe = true;
    for (const w of rec.wires) {
      if (!isSegmentClean(w.x1, w.y1, w.x2, w.y2, w.layer, effectiveWidth, rec.sigId, 0.04)) {
        geometricallySafe = false;
        break;
      }
    }
    if (!geometricallySafe && effectiveWidth > signalTraceWidth) {
      effectiveWidth = signalTraceWidth;
      geometricallySafe = true;
      for (const w of rec.wires) {
        if (!isSegmentClean(w.x1, w.y1, w.x2, w.y2, w.layer, effectiveWidth, rec.sigId, 0.04)) {
          geometricallySafe = false;
          break;
        }
      }
    }
    if (!geometricallySafe) continue;

    const wires = effectiveWidth === rec.width ? rec.wires : rec.wires.map((w) => ({ ...w, width: effectiveWidth }));
    const vias = rec.vias;
    committedRecords.push({ rec, width: effectiveWidth, wires, vias });
    for (const w of wires) {
      allCommittedWiresByLayer.get(w.layer)?.push({ sigId: rec.sigId, w });
    }
    for (const v of vias) {
      allCommittedVias.push({ sigId: rec.sigId, v });
    }
    routedCount++;
  }

  for (const entry of committedRecords) {
    const { rec, width, wires } = entry;
    const sigRules = rulesBySigId.get(rec.sigId);
    const noRightAngles = Boolean(sigRules?.noRightAngles);
    if (cfg.optimizeTraces === false && !noRightAngles) continue;
    if (wires.length < 2) continue;

    const sigViaDrill = Math.max(cfg.viaDrillMm, sigRules?.viaDrillMm ?? cfg.viaDrillMm);
    const sigViaDia = Math.max(sigViaDrill + 0.25, sigRules?.viaDiameterMm ?? cfg.viaDiameterMm);
    const sigClr = Math.max(clearance, sigRules?.clearanceMm ?? clearance);

    const runs: Array<{ layer: number; pts: { x: number; y: number }[] }> = [];
    for (const w of wires) {
      const l = w.layer;
      const lastRun = runs[runs.length - 1];
      if (lastRun && lastRun.layer === l) {
        lastRun.pts.push({ x: w.x2, y: w.y2 });
      } else {
        runs.push({ layer: l, pts: [{ x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 }] });
      }
    }

    // Redundant Via Pruning (never collapses an assigned inner-layer run back onto a non-assigned surface layer!)
    const assignedSet =
      sigRules?.routingLayers && sigRules.routingLayers.length > 0 ? new Set(sigRules.routingLayers) : null;
    if (cfg.optimizeTraces !== false && runs.length >= 3) {
      for (let rIdx = 1; rIdx < runs.length - 1; rIdx++) {
        const prevRun = runs[rIdx - 1];
        const midRun = runs[rIdx];
        const nextRun = runs[rIdx + 1];
        if (assignedSet && !assignedSet.has(prevRun.layer)) continue;
        if (prevRun.layer === nextRun.layer && midRun.pts.length >= 2) {
          const pStart = midRun.pts[0];
          const pEnd = midRun.pts[midRun.pts.length - 1];
          const directPts = smoothSingleLayerChain([pStart, pEnd], prevRun.layer, width, rec.sigId, noRightAngles);
          let canCollapse = directPts.length >= 2;
          for (let k = 0; k < directPts.length - 1 && canCollapse; k++) {
            if (
              !isSegmentClean(
                directPts[k].x,
                directPts[k].y,
                directPts[k + 1].x,
                directPts[k + 1].y,
                prevRun.layer,
                width,
                rec.sigId,
                sigClr
              )
            ) {
              canCollapse = false;
            }
          }
          if (canCollapse) {
            prevRun.pts.push(...directPts.slice(1), ...nextRun.pts.slice(1));
            runs.splice(rIdx, 2);
            rIdx--;
          }
        }
      }
    }

    const rebuiltWires: EagleWire[] = [];
    const rebuiltVias: EagleVia[] = [];
    let wIdx = 0;

    for (let rIdx = 0; rIdx < runs.length; rIdx++) {
      const run = runs[rIdx];
      const smoothed =
        cfg.optimizeTraces !== false
          ? smoothSingleLayerChain(run.pts, run.layer, width, rec.sigId, noRightAngles)
          : chamferSharpCorners(run.pts, run.layer, width, rec.sigId, sigClr);
      for (let k = 0; k < smoothed.length - 1; k++) {
        const a = smoothed[k];
        const b = smoothed[k + 1];
        if (Math.hypot(b.x - a.x, b.y - a.y) < 0.005) continue;
        rebuiltWires.push({
          id: `ar_opt_${runStamp}_${rec.id}_${wIdx++}`,
          x1: Number(a.x.toFixed(4)),
          y1: Number(a.y.toFixed(4)),
          x2: Number(b.x.toFixed(4)),
          y2: Number(b.y.toFixed(4)),
          width,
          layer: run.layer,
        });
      }
      if (rIdx < runs.length - 1) {
        const viaPt = smoothed[smoothed.length - 1];
        rebuiltVias.push({
          id: `ar_vopt_${runStamp}_${rec.id}_${rIdx}`,
          x: Number(viaPt.x.toFixed(4)),
          y: Number(viaPt.y.toFixed(4)),
          drill: sigViaDrill,
          diameter: sigViaDia,
          extent: '1-16',
          shape: cfg.viaShape,
        });
      }
    }

    if (rebuiltWires.length > 0) {
      const oldWireIds = new Set(entry.wires.map((w) => w.id));
      const oldViaIds = new Set(entry.vias.map((v) => v.id));
      for (const [lKey, list] of allCommittedWiresByLayer.entries()) {
        allCommittedWiresByLayer.set(
          lKey,
          list.filter((x) => !oldWireIds.has(x.w.id))
        );
      }
      for (let vi = allCommittedVias.length - 1; vi >= 0; vi--) {
        if (oldViaIds.has(allCommittedVias[vi].v.id)) allCommittedVias.splice(vi, 1);
      }
      entry.wires = rebuiltWires;
      entry.vias = rebuiltVias;
      for (const w of rebuiltWires) {
        allCommittedWiresByLayer.get(w.layer)?.push({ sigId: rec.sigId, w });
      }
      for (const v of rebuiltVias) {
        allCommittedVias.push({ sigId: rec.sigId, v });
      }
    }
  }

  // Write final smoothed copper to workingSignals & measure stats
  let viaCount = 0;
  let totalLengthMm = 0;
  for (const entry of committedRecords) {
    const sig = workingSignals[entry.rec.sigId - 1];
    if (!sig) continue;
    for (const w of entry.wires) {
      sig.wires.push(w);
      totalLengthMm += Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
    }
    for (const v of entry.vias) {
      sig.vias.push(v);
      viaCount++;
    }
  }

  // Post-commit recovery pass: if any airwires remain (e.g. a Steiner branch shifted or a track was rejected by geometric guard),
  // attempt one final strict conflict-free route directly against the committed board!
  const midAirwires = computeAirwires(workingBoard, libraries).filter(
    (aw) => !skippedPolygonSignals.has(aw.signal)
  );
  if (midAirwires.length > 0) {
    // Rebuild dynamic occupancy from ONLY the actually committed records so removed/rejected tracks don't block recovery
    dynCoreSigA.fill(0);
    dynCoreCntA.fill(0);
    dynCoreSigB.fill(0);
    dynCoreCntB.fill(0);
    dynCoreOverflow.fill(0);
    dynHaloSigA.fill(0);
    dynHaloCntA.fill(0);
    dynHaloSigB.fill(0);
    dynHaloCntB.fill(0);
    dynHaloOverflow.fill(0);
    activeRecords.clear();

    for (const sig of workingSignals) {
      const sId = sigNameToId.get(sig.name) || -1;
      if (sId <= 0 || (sig.wires.length === 0 && sig.vias.length === 0)) continue;
      const sigW = getDesiredTraceWidth(sig.name, isPowerSignalName(sig.name));
      const { cellsCore, cellsHalo } = rasterizeTrackCells(sig.wires, sig.vias, sigW);
      const syntheticRec: RoutedTrackRecord = {
        id: `committed_${sId}`,
        sigId: sId,
        sigName: sig.name,
        width: sigW,
        cellsCore,
        cellsHalo,
        wires: sig.wires,
        vias: sig.vias,
        startPt: { x: sig.wires[0]?.x1 ?? 0, y: sig.wires[0]?.y1 ?? 0 },
        endPt: { x: sig.wires[0]?.x2 ?? 0, y: sig.wires[0]?.y2 ?? 0 },
        startMask: 3,
        endMask: 3,
        isPower: isPowerSignalName(sig.name),
      };
      activeRecords.set(syntheticRec.id, syntheticRec);
      stampTrackDynamic(syntheticRec);
    }

    for (let ri = 0; ri < midAirwires.length; ri++) {
      const aw = midAirwires[ri];
      const sigId = sigNameToId.get(aw.signal) || -1;
      const sig = workingSignals[sigId - 1];
      if (!sig || sigId <= 0) continue;
      const sigRules = rulesBySigName.get(aw.signal) || resolveSignalRules(baseProject, aw.signal, cfg);
      const recoveryTask: ConnectionTask = {
        id: `rec_${ri}`,
        sigId,
        sigName: aw.signal,
        x1: aw.x1,
        y1: aw.y1,
        x2: aw.x2,
        y2: aw.y2,
        startMask: getEndpointLayerMask(aw.x1, aw.y1, sigId),
        endMask: getEndpointLayerMask(aw.x2, aw.y2, sigId),
        isPower: isPowerSignalName(aw.signal),
        length: Math.hypot(aw.x2 - aw.x1, aw.y2 - aw.y1),
        congestionScore: 0,
        bothInsideBoard:
          mainOutline !== null
            ? pointInPolygon(aw.x1, aw.y1, mainOutline) && pointInPolygon(aw.x2, aw.y2, mainOutline)
            : false,
        rules: sigRules,
      };
      const desiredW = getDesiredTraceWidth(aw.signal, recoveryTask.isPower);
      const rec =
        routeTaskAStar(recoveryTask, false, 1, desiredW, `rec${ri}`) ||
        (desiredW > signalTraceWidth
          ? routeTaskAStar(recoveryTask, false, 1, signalTraceWidth, `rec${ri}f`)
          : null);
      if (!rec) continue;
      let safe = true;
      for (const w of rec.wires) {
        if (!isSegmentClean(w.x1, w.y1, w.x2, w.y2, w.layer, rec.width, sigId, 0.03)) {
          safe = false;
          break;
        }
      }
      if (!safe) continue;

      let finalRecWires = rec.wires;
      if (sigRules.noRightAngles && rec.wires.length >= 2) {
        const recRuns: Array<{ layer: number; pts: { x: number; y: number }[] }> = [];
        for (const w of rec.wires) {
          const l = w.layer;
          const last = recRuns[recRuns.length - 1];
          if (last && last.layer === l) last.pts.push({ x: w.x2, y: w.y2 });
          else recRuns.push({ layer: l, pts: [{ x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 }] });
        }
        const chamfered: EagleWire[] = [];
        let cwIdx = 0;
        for (const r of recRuns) {
          const cPts = chamferSharpCorners(r.pts, r.layer, rec.width, sigId, sigRules.clearanceMm);
          for (let k = 0; k < cPts.length - 1; k++) {
            if (Math.hypot(cPts[k + 1].x - cPts[k].x, cPts[k + 1].y - cPts[k].y) < 0.005) continue;
            chamfered.push({
              id: `ar_rc_${runStamp}_${ri}_${cwIdx++}`,
              x1: Number(cPts[k].x.toFixed(4)),
              y1: Number(cPts[k].y.toFixed(4)),
              x2: Number(cPts[k + 1].x.toFixed(4)),
              y2: Number(cPts[k + 1].y.toFixed(4)),
              width: rec.width,
              layer: r.layer,
            });
          }
        }
        if (chamfered.length > 0) finalRecWires = chamfered;
      }

      for (const w of finalRecWires) {
        sig.wires.push(w);
        allCommittedWiresByLayer.get(w.layer)?.push({ sigId, w });
        totalLengthMm += Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
      }
      for (const v of rec.vias) {
        sig.vias.push(v);
        allCommittedVias.push({ sigId, v });
        viaCount++;
      }
      activeRecords.set(rec.id, rec);
      stampTrackDynamic(rec);
      routedCount++;
    }
  }

  // ============================================================================
  // PHASE 4: Automatic 45°-Chamfered Serpentine Length Matching (Diff Pairs & HS)
  // ============================================================================
  let meanderCounter = 0;

  const isMeanderPolyClean = (
    poly: { x: number; y: number }[],
    layer: number,
    width: number,
    sigId: number,
    sig: EagleSignal,
    replacedWireId: string,
    clr: number,
    keepInsideBoard: boolean
  ): boolean => {
    for (let k = 0; k < poly.length - 1; k++) {
      const a = poly[k];
      const b = poly[k + 1];
      if (keepInsideBoard && mainOutline && !pointInPolygon(b.x, b.y, mainOutline)) {
        return false;
      }
      if (!isSegmentClean(a.x, a.y, b.x, b.y, layer, width, sigId, clr)) {
        return false;
      }
    }

    const minSelfDist = width + Math.max(0.14, clr * 0.75);
    const startPt = poly[0];
    const endPt = poly[poly.length - 1];
    for (const sw of sig.wires) {
      if (sw.id === replacedWireId || sw.layer !== layer) continue;
      const sharesStart =
        Math.hypot(sw.x1 - startPt.x, sw.y1 - startPt.y) < 0.08 ||
        Math.hypot(sw.x2 - startPt.x, sw.y2 - startPt.y) < 0.08;
      const sharesEnd =
        Math.hypot(sw.x1 - endPt.x, sw.y1 - endPt.y) < 0.08 ||
        Math.hypot(sw.x2 - endPt.x, sw.y2 - endPt.y) < 0.08;

      for (let k = 1; k < poly.length - 2; k++) {
        const a = poly[k];
        const b = poly[k + 1];
        if (k === 1 && sharesStart) continue;
        if (k === poly.length - 3 && sharesEnd) continue;
        if (segmentToSegmentDist(a.x, a.y, b.x, b.y, sw.x1, sw.y1, sw.x2, sw.y2) < minSelfDist) {
          return false;
        }
      }
    }
    return true;
  };

  const addSerpentineLength = (
    sig: EagleSignal,
    sigId: number,
    neededExtraMm: number,
    rules: ResolvedSignalRules
  ): number => {
    let remaining = neededExtraMm;
    if (remaining <= 0.05) return 0;

    const clr = Math.max(clearance, rules.clearanceMm || clearance);
    let addedTotal = 0;

    for (let pass = 0; pass < 4 && remaining > 0.06; pass++) {
      const candidates = sig.wires
        .filter((w) => w.layer >= 1 && w.layer <= 16 && !w.id.startsWith('ar_mnd_'))
        .map((w) => ({ w, len: Math.hypot(w.x2 - w.x1, w.y2 - w.y1) }))
        .filter((item) => item.len >= 1.8)
        .sort((a, b) => b.len - a.len);

      let placedOnPass = false;

      for (const { w, len } of candidates) {
        if (remaining <= 0.06) break;
        const layer = w.layer;
        const traceW = w.width || rules.widthMm || signalTraceWidth;
        const ux = (w.x2 - w.x1) / len;
        const uy = (w.y2 - w.y1) / len;
        const keepInside =
          mainOutline !== null &&
          pointInPolygon(w.x1, w.y1, mainOutline) &&
          pointInPolygon(w.x2, w.y2, mainOutline);

        const endMargin = Math.max(0.55, traceW * 1.6);
        const usableLen = len - 2 * endMargin;
        if (usableLen < 1.1) continue;

        // 45° chamfered trombone wave parameters: every single corner is strictly 135° (no 90° angles!)
        const chamfer = Math.max(0.22, Math.min(0.4, traceW * 0.95));
        const flat = Math.max(0.25, traceW * 1.1);
        const wavePitch = 4 * chamfer + flat + Math.max(0.28, traceW + clr * 0.9);
        const maxWaves = Math.min(8, Math.max(1, Math.floor(usableLen / wavePitch)));

        // Try alternating & single-sided wave configurations with decreasing amplitude until DRC-clean
        const sideModes: Array<(k: number) => number> = [
          (k) => (k % 2 === 0 ? 1 : -1),
          (k) => (k % 2 === 0 ? -1 : 1),
          () => 1,
          () => -1,
        ];

        for (let numWaves = maxWaves; numWaves >= 1 && !placedOnPass; numWaves--) {
          // Exact amplitude h needed so `numWaves` waves add `remaining` mm:
          // extra per wave = 2*h + 4*c*(sqrt(2)-2)  =>  h = (extraPerWave - 4*c*(sqrt(2)-2)) / 2
          const extraPerWaveTarget = remaining / numWaves;
          const idealH = (extraPerWaveTarget - 4 * chamfer * (Math.SQRT2 - 2)) / 2;
          const maxH = Math.min(4.2, Math.max(2 * chamfer + 0.15, idealH));
          const minH = 2 * chamfer + 0.08;
          if (maxH < minH) continue;

          // Test full ideal amplitude first, then progressively smaller amplitudes if obstacles limit clearance
          const ampSteps = [maxH, maxH * 0.78, maxH * 0.58, maxH * 0.42, minH];
          const totalSpan = numWaves * wavePitch - Math.max(0.28, traceW + clr * 0.9);
          const startS = (len - totalSpan) / 2;

          for (const h of ampSteps) {
            if (h < minH) continue;
            for (const sideFn of sideModes) {
              const poly: { x: number; y: number }[] = [{ x: w.x1, y: w.y1 }];
              let s = startS;
              for (let wk = 0; wk < numWaves; wk++) {
                const dir = sideFn(wk);
                const nx = -uy * dir;
                const ny = ux * dir;
                const pt = (along: number, perp: number) => ({
                  x: Number((w.x1 + ux * along + nx * perp).toFixed(4)),
                  y: Number((w.y1 + uy * along + ny * perp).toFixed(4)),
                });
                const riser = h - 2 * chamfer;
                poly.push(pt(s, 0));
                poly.push(pt(s + chamfer, chamfer));
                if (riser > 0.03) {
                  poly.push(pt(s + chamfer, h - chamfer));
                }
                poly.push(pt(s + 2 * chamfer, h));
                poly.push(pt(s + 2 * chamfer + flat, h));
                if (riser > 0.03) {
                  poly.push(pt(s + 3 * chamfer + flat, h - chamfer));
                }
                poly.push(pt(s + 3 * chamfer + flat, chamfer));
                poly.push(pt(s + 4 * chamfer + flat, 0));
                s += wavePitch;
              }
              poly.push({ x: w.x2, y: w.y2 });

              if (!isMeanderPolyClean(poly, layer, traceW, sigId, sig, w.id, clr, keepInside)) {
                continue;
              }

              // Compute exact added length
              let polyLen = 0;
              for (let k = 0; k < poly.length - 1; k++) {
                polyLen += Math.hypot(poly[k + 1].x - poly[k].x, poly[k + 1].y - poly[k].y);
              }
              const added = polyLen - len;
              if (added <= 0.04) continue;

              // Replace original wire `w` with the serpentine segments in sig.wires AND allCommittedWiresByLayer
              const idxInSig = sig.wires.findIndex((sw) => sw.id === w.id);
              if (idxInSig === -1) break;
              const newWires: EagleWire[] = [];
              for (let k = 0; k < poly.length - 1; k++) {
                const a = poly[k];
                const b = poly[k + 1];
                if (Math.hypot(b.x - a.x, b.y - a.y) < 0.005) continue;
                newWires.push({
                  id: `ar_mnd_${runStamp}_${meanderCounter++}`,
                  x1: a.x,
                  y1: a.y,
                  x2: b.x,
                  y2: b.y,
                  width: traceW,
                  layer,
                });
              }

              sig.wires.splice(idxInSig, 1, ...newWires);
              const existingLayerWires = allCommittedWiresByLayer.get(layer) || [];
              allCommittedWiresByLayer.set(
                layer,
                existingLayerWires.filter((x) => x.w.id !== w.id)
              );
              for (const nw of newWires) {
                allCommittedWiresByLayer.get(layer)?.push({ sigId, w: nw });
              }

              remaining -= added;
              addedTotal += added;
              totalLengthMm += added;
              placedOnPass = true;
              break;
            }
            if (placedOnPass) break;
          }
        }
        if (placedOnPass) break;
      }

      if (!placedOnPass) break;
    }

    return addedTotal;
  };

  // 4A. Differential Pair Length Matching
  const configuredDiffPairs = getProjectDiffPairs(baseProject);
  for (const dp of configuredDiffPairs) {
    const posSig = workingSignals.find((s) => s.name === dp.posSignal);
    const negSig = workingSignals.find((s) => s.name === dp.negSignal);
    if (!posSig || !negSig) continue;
    const posLen = computeSignalCopperLengthMm(posSig);
    const negLen = computeSignalCopperLengthMm(negSig);
    if (posLen <= 0 || negLen <= 0) continue;

    const skew = Math.abs(posLen - negLen);
    if (skew > dp.maxSkewMm) {
      const shorterSig = posLen < negLen ? posSig : negSig;
      const shorterId = sigNameToId.get(shorterSig.name) || -1;
      const shorterRules = rulesBySigName.get(shorterSig.name);
      if (shorterId > 0 && shorterRules) {
        addSerpentineLength(shorterSig, shorterId, skew, shorterRules);
      }
    }
  }

  // 4B. High-Speed Length Match Groups & Explicit Target Lengths
  const lengthGroups = new Map<string, Array<{ sig: EagleSignal; sigId: number; rules: ResolvedSignalRules }>>();
  for (const sig of workingSignals) {
    const rules = rulesBySigName.get(sig.name);
    const sigId = sigNameToId.get(sig.name) || -1;
    if (!rules || sigId <= 0) continue;
    if (computeSignalCopperLengthMm(sig) <= 0) continue;

    if (rules.lengthGroup) {
      const key = rules.lengthGroup.trim();
      if (!lengthGroups.has(key)) lengthGroups.set(key, []);
      lengthGroups.get(key)!.push({ sig, sigId, rules });
    } else if (rules.targetLengthMm && rules.targetLengthMm > 0) {
      const curLen = computeSignalCopperLengthMm(sig);
      const diff = rules.targetLengthMm - curLen;
      if (diff > rules.lengthToleranceMm) {
        addSerpentineLength(sig, sigId, diff, rules);
      }
    }
  }

  for (const members of lengthGroups.values()) {
    if (members.length < 2 && !members[0]?.rules.targetLengthMm) continue;
    let targetLen = 0;
    for (const m of members) {
      targetLen = Math.max(targetLen, computeSignalCopperLengthMm(m.sig));
      if (m.rules.targetLengthMm && m.rules.targetLengthMm > targetLen) {
        targetLen = m.rules.targetLengthMm;
      }
    }
    for (const m of members) {
      const curLen = computeSignalCopperLengthMm(m.sig);
      const diff = targetLen - curLen;
      if (diff > m.rules.lengthToleranceMm) {
        addSerpentineLength(m.sig, m.sigId, diff, m.rules);
      }
    }
  }

  const finalProject: EagleProject = {
    ...baseProject,
    board: workingBoard,
  };
  const remainingAirwires = computeAirwires(finalProject.board, libraries).filter(
    (aw) => !skippedPolygonSignals.has(aw.signal)
  );

  return {
    project: finalProject,
    routedCount,
    unroutedCount: remainingAirwires.length,
    totalAirwires,
    viaCount,
    totalLengthMm: Number(totalLengthMm.toFixed(2)),
    ripupIterations,
  };
}

// ============================================================================
// Public API: Multi-Core Parallel Async EAGLE AutoRouter (Web Worker Pool)
// ============================================================================
export function getDetectedCpuCores(): number {
  if (typeof navigator !== 'undefined' && typeof navigator.hardwareConcurrency === 'number') {
    return Math.max(1, Math.min(32, navigator.hardwareConcurrency));
  }
  return 4;
}

export async function runSmartAutorouterAsync(
  project: EagleProject,
  libraries: EagleLibrary[],
  config: EagleRouteConfig,
  callbacks?: SmartAutorouterCallbacks
): Promise<AutorouterVariantResult[]> {
  const specs = buildAutorouterVariants(config);
  const initialResults: AutorouterVariantResult[] = specs.map((s) => ({
    id: s.id,
    label: s.label,
    topDirection: s.topDirection,
    bottomDirection: s.bottomDirection,
    strategy: s.strategyLabel,
    routedCount: 0,
    unroutedCount: 0,
    totalAirwires: 0,
    completionPct: 0,
    viaCount: 0,
    totalLengthMm: 0,
    ripupIterations: 0,
    elapsedMs: 0,
    status: 'queued',
  }));

  callbacks?.onVariantsInit?.(initialResults);
  const completed: AutorouterVariantResult[] = [...initialResults];

  const sortCompleted = () =>
    [...completed].sort((a, b) => {
      if (a.status === 'done' && b.status !== 'done') return -1;
      if (b.status === 'done' && a.status !== 'done') return 1;
      if (b.completionPct !== a.completionPct) return b.completionPct - a.completionPct;
      if (a.unroutedCount !== b.unroutedCount) return a.unroutedCount - b.unroutedCount;
      if (a.viaCount !== b.viaCount) return a.viaCount - b.viaCount;
      return a.totalLengthMm - b.totalLengthMm;
    });

  const detectedCores = getDetectedCpuCores();
  const requestedThreads =
    config.maxThreads && config.maxThreads > 0 ? Math.min(32, Math.round(config.maxThreads)) : detectedCores;
  const workerCount = Math.max(1, Math.min(specs.length, requestedThreads));

  const applyVariantResult = (
    idx: number,
    res: ReturnType<typeof solveSingleVariant>,
    elapsedMs: number
  ) => {
    const completionPct =
      res.totalAirwires === 0
        ? 100
        : Math.max(0, Math.min(100, Math.round(((res.totalAirwires - res.unroutedCount) / res.totalAirwires) * 1000) / 10));

    completed[idx] = {
      ...completed[idx],
      routedCount: res.routedCount,
      unroutedCount: res.unroutedCount,
      totalAirwires: res.totalAirwires,
      completionPct,
      viaCount: res.viaCount,
      totalLengthMm: res.totalLengthMm,
      ripupIterations: res.ripupIterations,
      elapsedMs,
      status: 'done',
      project: res.project,
    };
    callbacks?.onVariantUpdate?.(completed[idx]);
  };

  // True multi-core parallel execution using Vite Module Web Workers
  const canUseWorkers = typeof Worker !== 'undefined' && workerCount >= 1;
  if (canUseWorkers) {
    try {
      const workerResult = await new Promise<boolean>((resolve) => {
        const workers: Worker[] = [];
        let nextSpecIndex = 0;
        let finishedCount = 0;
        let runningWorkers = 0;
        let settled = false;
        const activeTaskByWorker = new Map<Worker, number>();

        const cleanupAllWorkers = () => {
          for (const w of workers) {
            try {
              w.terminate();
            } catch {
              // ignore
            }
          }
          workers.length = 0;
          callbacks?.onActiveThreadsChange?.(0, workerCount);
        };

        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          callbacks?.signal?.removeEventListener('abort', onAbort);
          cleanupAllWorkers();
          resolve(ok);
        };

        const updateParallelStatus = () => {
          if (callbacks?.signal?.aborted) return;
          callbacks?.onActiveThreadsChange?.(runningWorkers, workerCount);
          const doneNow = completed.filter((v) => v.status === 'done').length;
          callbacks?.onStatusText?.(
            `Paralelní výpočet na ${runningWorkers} ${
              runningWorkers === 1 ? 'jádře' : runningWorkers < 5 ? 'jádrech' : 'jádrech'
            } CPU (${doneNow}/${specs.length} variant hotovo)...`
          );
        };

        const onAbort = () => {
          for (let i = 0; i < completed.length; i++) {
            if (completed[i].status === 'queued' || completed[i].status === 'running') {
              completed[i] = { ...completed[i], status: 'stopped' };
              callbacks?.onVariantUpdate?.(completed[i]);
            }
          }
          finish(true);
        };

        if (callbacks?.signal?.aborted) {
          onAbort();
          return;
        }
        callbacks?.signal?.addEventListener('abort', onAbort, { once: true });

        const dispatchNext = (worker: Worker) => {
          if (settled || callbacks?.signal?.aborted) return;
          if (nextSpecIndex >= specs.length) {
            runningWorkers = Math.max(0, runningWorkers - 1);
            activeTaskByWorker.delete(worker);
            try {
              worker.terminate();
            } catch {
              // ignore
            }
            updateParallelStatus();
            if (finishedCount >= specs.length) {
              finish(true);
            }
            return;
          }

          const idx = nextSpecIndex++;
          const spec = specs[idx];
          activeTaskByWorker.set(worker, idx);
          completed[idx] = { ...completed[idx], status: 'running' };
          callbacks?.onVariantUpdate?.(completed[idx]);
          updateParallelStatus();

          worker.postMessage({
            index: idx,
            project,
            libraries,
            config,
            spec,
          });
        };

        for (let wIdx = 0; wIdx < workerCount; wIdx++) {
          const worker = new Worker(new URL('./autorouter.worker.ts', import.meta.url), {
            type: 'module',
          });
          workers.push(worker);
          runningWorkers++;

          worker.onmessage = (
            ev: MessageEvent<{
              index: number;
              elapsedMs: number;
              result?: ReturnType<typeof solveSingleVariant>;
              error?: string;
            }>
          ) => {
            if (settled) return;
            const { index, elapsedMs, result, error } = ev.data;
            finishedCount++;
            if (result && !error) {
              applyVariantResult(index, result, elapsedMs);
            } else {
              completed[index] = { ...completed[index], status: 'stopped', elapsedMs };
              callbacks?.onVariantUpdate?.(completed[index]);
            }
            if (finishedCount >= specs.length) {
              finish(true);
            } else {
              dispatchNext(worker);
            }
          };

          worker.onerror = () => {
            // If worker fails to spawn/load before any variant finishes, cleanly fall back to main thread
            if (finishedCount === 0 && activeTaskByWorker.size <= workerCount) {
              finish(false);
              return;
            }
            const failedIdx = activeTaskByWorker.get(worker);
            if (failedIdx !== undefined && completed[failedIdx]?.status === 'running') {
              finishedCount++;
              completed[failedIdx] = { ...completed[failedIdx], status: 'stopped' };
              callbacks?.onVariantUpdate?.(completed[failedIdx]);
            }
            runningWorkers = Math.max(0, runningWorkers - 1);
            if (finishedCount >= specs.length || runningWorkers === 0) {
              finish(true);
            }
          };

          dispatchNext(worker);
        }
      });

      if (workerResult) {
        return sortCompleted();
      }
    } catch {
      // Fall through cleanly to sequential main-thread execution below
    }
  }

  // Fallback: single-threaded async yielding execution if Web Workers are unavailable
  const yieldToUi = () => new Promise<void>((resolve) => setTimeout(resolve, 16));
  callbacks?.onActiveThreadsChange?.(1, 1);

  for (let i = 0; i < specs.length; i++) {
    if (callbacks?.signal?.aborted) {
      completed[i] = { ...completed[i], status: 'stopped' };
      callbacks?.onVariantUpdate?.(completed[i]);
      continue;
    }

    const spec = specs[i];
    completed[i] = { ...completed[i], status: 'running' };
    callbacks?.onVariantUpdate?.(completed[i]);
    callbacks?.onStatusText?.(`Routuji ${spec.label} (${spec.strategyLabel})...`);
    await yieldToUi();

    if (callbacks?.signal?.aborted) {
      completed[i] = { ...completed[i], status: 'stopped' };
      callbacks?.onVariantUpdate?.(completed[i]);
      continue;
    }

    const t0 = performance.now();
    const res = solveSingleVariant(project, libraries, config, spec);
    const elapsedMs = Math.round(performance.now() - t0);
    applyVariantResult(i, res, elapsedMs);
    await yieldToUi();
  }

  callbacks?.onActiveThreadsChange?.(0, 1);
  return sortCompleted();
}

// ============================================================================
// Public API: Synchronous Smart AutoRouter (for Quick-Run / CLI `AUTO`)
// ============================================================================
export function runSmartAutorouterSync(
  project: EagleProject,
  libraries: EagleLibrary[],
  configOrWidth: Partial<EagleRouteConfig> | number = 0.254
): {
  project: EagleProject;
  routedCount: number;
  unroutedCount: number;
  viaCount: number;
  totalLengthMm: number;
  ripupIterations: number;
  winningVariant: string;
} {
  const cfg: EagleRouteConfig =
    typeof configOrWidth === 'number'
      ? {
          traceWidthMm: configOrWidth,
          powerTraceWidthMm: Math.max(configOrWidth, 0.4),
          clearanceMm: project.board.drc?.minClearanceMm || 0.2,
          viaDrillMm: 0.35,
          viaDiameterMm: 0.7,
          viaShape: 'round',
          routingGridMm: 0.35,
          topDirection: '-',
          bottomDirection: '|',
          viaCost: 14,
          effort: 'medium',
          ripupExisting: false,
          skipPolygonNets: false,
          respectBoardOutline: true,
          optimizeTraces: true,
        }
      : {
          traceWidthMm: configOrWidth.traceWidthMm ?? 0.254,
          powerTraceWidthMm: configOrWidth.powerTraceWidthMm ?? Math.max(configOrWidth.traceWidthMm ?? 0.254, 0.4),
          clearanceMm: configOrWidth.clearanceMm ?? (project.board.drc?.minClearanceMm || 0.2),
          viaDrillMm: configOrWidth.viaDrillMm ?? 0.35,
          viaDiameterMm: configOrWidth.viaDiameterMm ?? 0.7,
          viaShape: configOrWidth.viaShape ?? 'round',
          routingGridMm: configOrWidth.routingGridMm ?? 0.35,
          topDirection: configOrWidth.topDirection ?? '-',
          bottomDirection: configOrWidth.bottomDirection ?? '|',
          viaCost: configOrWidth.viaCost ?? 14,
          effort: configOrWidth.effort ?? 'medium',
          ripupExisting: configOrWidth.ripupExisting ?? false,
          skipPolygonNets: configOrWidth.skipPolygonNets ?? false,
          respectBoardOutline: configOrWidth.respectBoardOutline ?? true,
          optimizeTraces: configOrWidth.optimizeTraces ?? true,
          activeCopperLayers: configOrWidth.activeCopperLayers,
          layerDirections: configOrWidth.layerDirections,
        };

  // Run top 2-3 variants synchronously and pick the mathematically best winner
  const specs = buildAutorouterVariants({ ...cfg, effort: cfg.effort === 'high' ? 'medium' : cfg.effort });
  let bestRes: ReturnType<typeof solveSingleVariant> | null = null;
  let bestLabel = specs[0]?.label || 'TopRouter';

  for (const spec of specs) {
    const res = solveSingleVariant(project, libraries, cfg, spec);
    if (
      !bestRes ||
      res.unroutedCount < bestRes.unroutedCount ||
      (res.unroutedCount === bestRes.unroutedCount && res.viaCount < bestRes.viaCount) ||
      (res.unroutedCount === bestRes.unroutedCount &&
        res.viaCount === bestRes.viaCount &&
        res.totalLengthMm < bestRes.totalLengthMm)
    ) {
      bestRes = res;
      bestLabel = spec.label;
    }
    // Early exit if 100% routed with very few vias
    if (res.unroutedCount === 0 && res.viaCount <= Math.ceil(res.totalAirwires * 0.4)) {
      break;
    }
  }

  if (!bestRes) {
    return {
      project,
      routedCount: 0,
      unroutedCount: 0,
      viaCount: 0,
      totalLengthMm: 0,
      ripupIterations: 0,
      winningVariant: bestLabel,
    };
  }

  return {
    project: bestRes.project,
    routedCount: bestRes.routedCount,
    unroutedCount: bestRes.unroutedCount,
    viaCount: bestRes.viaCount,
    totalLengthMm: bestRes.totalLengthMm,
    ripupIterations: bestRes.ripupIterations,
    winningVariant: bestLabel,
  };
}
