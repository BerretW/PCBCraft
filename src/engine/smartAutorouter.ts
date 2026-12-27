import { channelGrid, octagonRoutingMargin, routeChannels } from './channelRouting';
import type {
  AutorouterDiagnosticReport,
  AutorouterEffort,
  AutorouterRecommendation,
  AutorouterUnroutedDiagnostic,
  AutorouterVariantResult,
  EagleLibrary,
  EaglePad,
  EagleProject,
  EagleRoutingAnchor,
  EagleRouteConfig,
  EagleSignal,
  EagleVia,
  EagleWire,
  ResolvedSignalRules,
  RuleViolation,
  UnroutedRootCause,
} from '../types/eagle';
import {
  analyzeDrc,
  collectBoardRestrictZones,
  computeAirwires,
  computeEagleArcPoints,
  findPackage,
  findTraceRestrictZone,
  pointTouchesRestrictZone,
  runDrc,
  segmentTouchesRestrictZone,
  transformPoint,
} from './eagleCadOps';
import {
  computeSignalCopperLengthMm,
  getClassPairClearanceMm,
  getMaxClassClearanceForClass,
  getProjectDiffPairs,
  resolveDrcClearanceMatrix,
  resolveLegalAutorouterConfig,
  resolveSignalRules,
} from './netRules';
import { applyHandDrawnStyleToBoard } from './handDrawnTraces';
import { applyRegionalWidths, findViaRoutingRegion, getRoutingRegions, isRegionalTraceDirectionAllowed, regionalTraceStyle } from './routingRegions';
import { boardOutline, collectCopperContacts, COPPER_SCALE, intersectCopper, offsetCopper, wireCopper } from './copperPour';
import { buildAdaptiveRoutingPlan, buildSteinerIslands, compareBusSignalNames, obstaclePointDistance, obstacleSegmentDistance, routingGridBudgetFloor, type ResolvedPadGeometry, resolvePadGeometry, resolveSmdGeometry, resolveViaGeometry } from './routingGeometry';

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
  kind: 'smd' | 'pad' | 'hole';
  isRound?: boolean;
  shape?: EaglePad['shape'];
  rotationDeg?: number;
  padGeometry?: ResolvedPadGeometry;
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
  ordering: 'short-first' | 'backbone-first' | 'bus-grouped' | 'congested-first' | 'long-first';
  viaCostMult: number;
  strategyLabel: string;
}

// Clearance and pour IDs can be positional. Match the actual finding and
// consume each occurrence once so a second identical violation remains visible.
export function newRoutingViolations(before: readonly RuleViolation[], after: readonly RuleViolation[]): RuleViolation[] {
  const key = (v: RuleViolation) => JSON.stringify([v.code, v.severity, v.targetName, v.x, v.y, v.message]);
  const counts = new Map<string, number>();
  for (const v of before) {
    const k = key(v);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return after.filter(v => {
    // A skipped optional transition adds no unsafe copper and must not reject an otherwise legal route.
    if (v.code === 'DRC-AIRWIRE' || (v.code === 'DRC-PAD-TRANSITION' && v.severity === 'warning')) return false;
    const k = key(v);
    const count = counts.get(k) ?? 0;
    if (!count) return true;
    counts.set(k, count - 1);
    return false;
  });
}

type RouteQuality = Pick<AutorouterVariantResult, 'unroutedCount' | 'drcCopperViolations' | 'viaCount' | 'totalLengthMm'>;

export function compareAutorouterQuality(a: RouteQuality, b: RouteQuality): number {
  return (
    (a.drcCopperViolations ?? 0) - (b.drcCopperViolations ?? 0) ||
    a.unroutedCount - b.unroutedCount ||
    a.viaCount - b.viaCount ||
    a.totalLengthMm - b.totalLengthMm
  );
}

// Running/stopped previews have not passed the final DRC and must never be applied.
export function isAutorouterVariantApplicable(variant: AutorouterVariantResult | null | undefined): boolean {
  return variant?.status === 'done' && Boolean(variant.project && variant.report) && variant.drcCopperViolations === 0;
}

export function simplifyOctilinearPath(
  nodes: Array<{ lIdx: number; x: number; y: number }>,
  canShortcut: (start: { lIdx: number; x: number; y: number }, end: { lIdx: number; x: number; y: number }) => boolean,
  maxLookahead = 96
): Array<{ lIdx: number; x: number; y: number }> {
  if (nodes.length <= 2) return nodes;
  const simplified = [nodes[0]];
  let current = 0;

  while (current < nodes.length - 1) {
    const start = nodes[current];
    let lastOnLayer = current;
    while (lastOnLayer + 1 < nodes.length && nodes[lastOnLayer + 1].lIdx === start.lIdx) lastOnLayer++;

    let next = current + 1;
    let replacement = [nodes[next]];
    for (let candidate = Math.min(lastOnLayer, current + maxLookahead); candidate > current + 1; candidate--) {
      const end = nodes[candidate];
      const signedDx = end.x - start.x;
      const signedDy = end.y - start.y;
      const dx = Math.abs(signedDx);
      const dy = Math.abs(signedDy);
      const octilinear = dx < 0.02 || dy < 0.02 || Math.abs(dx - dy) < 0.04;
      if (octilinear && canShortcut(start, end)) {
        next = candidate;
        replacement = [end];
        break;
      }
      if (octilinear) continue;

      const diagonal = Math.min(dx, dy);
      const midpoints = [
        dx >= dy
          ? { lIdx: start.lIdx, x: start.x + Math.sign(signedDx) * (dx - diagonal), y: start.y }
          : { lIdx: start.lIdx, x: start.x, y: start.y + Math.sign(signedDy) * (dy - diagonal) },
        {
          lIdx: start.lIdx,
          x: start.x + Math.sign(signedDx) * diagonal,
          y: start.y + Math.sign(signedDy) * diagonal,
        },
      ];
      for (const midpoint of midpoints) {
        if (
          Math.hypot(midpoint.x - start.x, midpoint.y - start.y) < 0.02 ||
          Math.hypot(end.x - midpoint.x, end.y - midpoint.y) < 0.02
        ) continue;
        if (canShortcut(start, midpoint) && canShortcut(midpoint, end)) {
          next = candidate;
          replacement = [midpoint, end];
          break;
        }
      }
      if (next === candidate) break;
    }

    simplified.push(...replacement);
    current = next;
  }
  return simplified;
}

/**
 * Final, bounded layer-transfer pass. An unbranched path containing layer changes
 * can be replaced by a single-layer shortcut if its length does not increase.
 * Exact DRC and pad connectivity are the acceptance oracle, not the grid.
 * Intentionally leave partial nets, existing copper, pours and specialized
 * routing rules alone.
 */
export function optimizeFinalViaTransitions(
  project: EagleProject,
  libraries: EagleLibrary[],
  cfg: EagleRouteConfig,
  preExistingWireIds: ReadonlySet<string>,
  preExistingViaIds: ReadonlySet<string>,
  canPlace: (wire: EagleWire, signal: string, board: EagleProject) => boolean = () => true,
): EagleProject {
  if (cfg.optimizeTraces === false || cfg.traceStyle === 'rounded' || cfg.traceStyle === 'hand_drawn' ||
      getRoutingRegions(project.board).length || project.board.signals.some(sig => sig.polygons.length) ||
      !project.board.signals.some(sig => sig.vias.length && sig.contactrefs.length >= 2)) return project;
  const rules = new Map(project.board.signals.map(sig => [sig.name, resolveSignalRules(project, sig.name, cfg)]));
  // Moving shielded signal copper can invalidate a previously generated fence/guard.
  if ([...rules.values()].some(rule => rule.viaFenceEnabled || rule.guardTraceEnabled)) return project;

  let current = project;
  let analysis = analyzeDrc(current, libraries);
  const padContacts = collectCopperContacts(project.board, libraries).filter(contact => contact.padKey);
  const key = (x: number, y: number) => `${Math.round(x * 10000)}:${Math.round(y * 10000)}`;
  const length = (w: EagleWire) => Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
  let validationBudget = 48;
  for (let pass = 0; pass < 3 && validationBudget > 0; pass++) {
    let improved = false;
    for (let sigIndex = 0; sigIndex < current.board.signals.length && validationBudget > 0; sigIndex++) {
      const sig = current.board.signals[sigIndex];
      const rule = rules.get(sig.name)!;
      if (!sig.vias.length || sig.contactrefs.length < 2 || analysis.airwires.some(aw => aw.signal === sig.name) ||
          sig.wires.some(w => preExistingWireIds.has(w.id) || w.curve || (w.layer !== 1 && w.layer !== 16)) ||
          sig.vias.some(v => preExistingViaIds.has(v.id) || v.extent !== '1-16') ||
          rule.allowedLayers !== 'both' || rule.routingLayers?.length ||
          rule.diffPair || rule.lengthGroup || rule.targetLengthMm !== undefined ||
          rule.targetImpedanceOhm !== undefined || rule.highSpeed || rule.noRightAngles ||
          rule.starGround || rule.viaFenceEnabled || rule.guardTraceEnabled) continue;
      const pads = new Map(padContacts.filter(p => p.signal === sig.name).map(p => [key(p.x, p.y), p]));
      type Node = { x: number; y: number; layer: number; edges: Edge[] };
      type Edge = { a: Node; b: Node; wire?: EagleWire; via?: EagleVia };
      const nodes = new Map<string, Node>();
      const getNode = (x: number, y: number, layer: number): Node => {
        const k = `${layer}:${key(x, y)}`;
        const old = nodes.get(k);
        if (old) return old;
        const node = { x, y, layer, edges: [] };
        nodes.set(k, node);
        return node;
      };
      const addEdge = (edge: Edge) => {
        edge.a.edges.push(edge);
        edge.b.edges.push(edge);
      };
      for (const w of sig.wires) {
        addEdge({ a: getNode(w.x1, w.y1, w.layer), b: getNode(w.x2, w.y2, w.layer), wire: w });
      }
      for (const v of sig.vias) {
        addEdge({ a: getNode(v.x, v.y, 1), b: getNode(v.x, v.y, 16), via: v });
      }
      const nodePad = (node: Node) => pads.get(key(node.x, node.y));
      const canConnectOn = (node: Node, layer: number) => node.layer === layer || nodePad(node)?.layers.includes(layer);
      type Candidate = { wires: EagleWire[]; oldWires: Set<EagleWire>; oldVias: Set<EagleVia>; delta: number };
      const candidates: Candidate[] = [];
      const seen = new Set<string>();
      // Traverse short unbranched subpaths on both layers, rather than only
      // adjacent via pairs. Stop at pads and junctions so their copper stays
      // connected; they can be shortcut endpoints but never interior nodes.
      // Bound enumeration as well as exact validations on very large nets.
      let pathBudget = 10000;
      for (const start of nodes.values()) {
        if (pathBudget <= 0) break;
        for (const first of start.edges) {
          if (pathBudget <= 0) break;
          const oldWires = new Set<EagleWire>();
          const oldVias = new Set<EagleVia>();
          const visited = new Set([start]);
          let at = start;
          let edge: Edge | undefined = first;
          let oldLength = 0;
          let width: number | undefined;
          for (let step = 0; edge && step < 24 && pathBudget > 0; step++, pathBudget--) {
            const next: Node = edge.a === at ? edge.b : edge.a;
            if (visited.has(next)) break;
            visited.add(next);
            if (edge.wire) {
              if (width !== undefined && edge.wire.width !== width) break;
              width = edge.wire.width;
              oldWires.add(edge.wire);
              oldLength += length(edge.wire);
            }
            if (edge.via) oldVias.add(edge.via);
            if (oldVias.size && oldWires.size && width !== undefined) {
              for (const layer of [1, 16]) {
                if (!canConnectOn(start, layer) || !canConnectOn(next, layer)) continue;
                const keys = [ ...oldWires, ...oldVias ].map(item => item.id).sort();
                const pathKey = `${layer}:${keys.join('|')}`;
                if (seen.has(pathKey)) continue;
                seen.add(pathKey);
                const dx = next.x - start.x, dy = next.y - start.y;
                const diagonal = Math.min(Math.abs(dx), Math.abs(dy));
                const midA = { x: start.x + Math.sign(dx) * diagonal, y: start.y + Math.sign(dy) * diagonal };
                const midB = { x: next.x - Math.sign(dx) * diagonal, y: next.y - Math.sign(dy) * diagonal };
                const firstWire = [...oldWires][0];
                for (const mid of [midA, midB]) {
                  const pts = [start, mid, next];
                  const wires = pts.slice(1).flatMap((point, index) => {
                    const from = pts[index];
                    if (Math.hypot(point.x - from.x, point.y - from.y) < 0.00005) return [];
                    return [{ ...firstWire, id: `${firstWire.id}_viaopt_${index}`, x1: from.x, y1: from.y,
                      x2: point.x, y2: point.y, layer }];
                  });
                  const delta = wires.reduce((n, w) => n + length(w), 0) - oldLength;
                  if (wires.length && delta <= 1e-8) candidates.push({ wires, oldWires: new Set(oldWires),
                    oldVias: new Set(oldVias), delta });
                }
              }
            }
            if (next.edges.length !== 2 || nodePad(next)) break;
            at = next;
            edge = next.edges.find(e => e !== edge);
          }
        }
      }
      candidates.sort((a, b) => b.oldVias.size - a.oldVias.size || a.delta - b.delta);
      for (const { wires, oldWires, oldVias } of candidates) {
        if (validationBudget <= 0) break;
        if (!wires.every(w => canPlace(w, sig.name, current))) continue;
        const candidateSig = { ...sig,
          wires: [...sig.wires.filter(w => !oldWires.has(w)), ...wires],
          vias: sig.vias.filter(v => !oldVias.has(v)),
        };
        const candidate = { ...current, board: { ...current.board,
          signals: current.board.signals.map((s, i) => i === sigIndex ? candidateSig : s),
        } };
        validationBudget--;
        const checked = analyzeDrc(candidate, libraries);
        if (checked.airwires.some(aw => aw.signal === sig.name) ||
            checked.airwires.length > analysis.airwires.length ||
            newRoutingViolations(analysis.violations, checked.violations).length) continue;
        current = candidate;
        analysis = checked;
        improved = true;
        break;
      }
    }
    if (!improved) break;
  }
  return current;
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

type Outline = Array<Array<{ x: number; y: number }>>;

function pointInPolygon(x: number, y: number, outline: Outline): boolean {
  let inside = false;
  for (const poly of outline) {
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x;
      const yi = poly[i].y;
      const xj = poly[j].x;
      const yj = poly[j].y;
      const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
      if (intersect) inside = !inside;
    }
  }
  return inside;
}

function distToPolygonEdges(x: number, y: number, outline: Outline): number {
  let minD = Infinity;
  for (const poly of outline) {
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const d = pointToSegmentDist(x, y, poly[j].x, poly[j].y, poly[i].x, poly[i].y);
      if (d < minD) minD = d;
    }
  }
  return minD;
}

function routingOutline(board: EagleProject['board'], libraries: EagleLibrary[]): Outline | null {
  const paths = boardOutline(board, libraries, false);
  if (!paths.length && !boardOutline(board, libraries).length) {
    throw new Error('Obrys Dimension není uzavřený; autorouter nemůže bezpečně určit hranice desky.');
  }
  return paths.length
    ? paths.map(path => path.map(point => ({ x: point.X / COPPER_SCALE, y: point.Y / COPPER_SCALE })))
    : null;
}

// Build list of competing EAGLE-style routing variants based on effort & user layer rules
export function buildAutorouterVariants(cfg: EagleRouteConfig): VariantSpec[] {
  const effort: AutorouterEffort = cfg.effort || 'medium';
  const top = normalizeDir(cfg.topDirection);
  const bot = normalizeDir(cfg.bottomDirection);
  const styleSuffix =
    cfg.traceStyle === 'hand_drawn'
      ? ' · Hand-Drawn'
      : cfg.traceStyle === 'rounded'
        ? ' · Zaoblené'
        : '';
  const withStyle = (list: VariantSpec[]) =>
    styleSuffix ? list.map((v) => ({ ...v, strategyLabel: `${v.strategyLabel}${styleSuffix}` })) : list;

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
    return withStyle(effort === 'low' ? base.slice(0, 1) : base);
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
      label: 'Varianta 4: Dokončení spojů (flexibilní VIA)',
      topDirection: '*',
      bottomDirection: '*',
      ordering: 'congested-first',
      viaCostMult: 0.15,
      strategyLabel: 'Přednost dokončení spojů před počtem VIA',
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
      id: 'var_backbone',
      label: 'Varianta 6: Páteře sběrnic + Rip-Up',
      topDirection: '|',
      bottomDirection: '-',
      ordering: 'backbone-first',
      viaCostMult: 1.85,
      strategyLabel: 'Přímé paralelní páteře před odbočkami',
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

  if (effort === 'low') return withStyle(all.slice(0, 2));
  if (effort === 'medium') return withStyle(all.slice(0, 4));
  if (effort === 'high') return withStyle(all.slice(0, 6));
  return withStyle(all);
}

// ============================================================================
// Core Variant Solver (PathFinder Negotiated Congestion + Targeted Rip-Up + Optimizer)
// ============================================================================
export interface VariantProgressSnapshot {
  phaseLabel: string;
  routedCount: number;
  unroutedCount: number;
  totalAirwires: number;
  viaCount: number;
  totalLengthMm: number;
  ripupIterations: number;
  elapsedMs: number;
  project: EagleProject;
}

export function solveSingleVariant(
  rawBaseProject: EagleProject,
  libraries: EagleLibrary[],
  rawCfg: EagleRouteConfig,
  spec: VariantSpec,
  onProgress?: (snap: VariantProgressSnapshot) => void
): {
  project: EagleProject;
  routedCount: number;
  unroutedCount: number;
  totalAirwires: number;
  viaCount: number;
  totalLengthMm: number;
  ripupIterations: number;
  drcCopperViolations: number;
  report: AutorouterDiagnosticReport;
} {
  const variantStartMs = performance.now();
  let lastProgressEmitMs = variantStartMs;
  const topDir = normalizeDir(spec.topDirection);
  const botDir = normalizeDir(spec.bottomDirection);

  const rawDrc = rawBaseProject.board.drc || {
    minClearanceMm: 0.2,
    minTraceWidthMm: 0.15,
    minDrillMm: 0.3,
    boardEdgeClearanceMm: 0.5,
  };
  const baseProject: EagleProject = {
    ...rawBaseProject,
    board: {
      ...rawBaseProject.board,
      drc: rawDrc,
    },
  };
  const cfg = resolveLegalAutorouterConfig(baseProject, rawCfg);

  // Prepare working signal list (either preserving existing wires or ripping up first)
  const preExistingWireIds = new Set<string>();
  const preExistingViaIds = new Set<string>();
  const workingSignals: EagleSignal[] = baseProject.board.signals.map((s) => {
    const keptWires = cfg.ripupExisting ? [] : [...s.wires];
    const keptVias = cfg.ripupExisting ? [] : [...s.vias];
    for (const w of keptWires) preExistingWireIds.add(w.id);
    for (const v of keptVias) preExistingViaIds.add(v.id);
    return {
      ...s,
      wires: keptWires,
      vias: keptVias,
      polygons: [...s.polygons],
    };
  });

  const workingBoard = {
    ...baseProject.board,
    signals: workingSignals,
  };
  const routingRegions = getRoutingRegions(workingBoard);
  const directionalRoutingRegions = routingRegions.filter(region => region.rules.traceDirection);
  const preExistingProject: EagleProject = {
    ...baseProject,
    board: {
      ...baseProject.board,
      signals: workingSignals.map((s) => ({
        ...s,
        wires: [...s.wires],
        vias: [...s.vias],
        polygons: [...s.polygons],
      })),
    },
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

  const initialAirwiresAll = computeAirwires(workingBoard, libraries, [], baseProject);
  const initialAirwires = initialAirwiresAll.filter((aw) => !skippedPolygonSignals.has(aw.signal));
  const totalAirwires = initialAirwiresAll.length;

  const finishWithoutRouting = (reason: string) => {
    const analysis = analyzeDrc(preExistingProject, libraries);
    const emptyPreFlight = analysis.violations.filter((v) => v.code !== 'DRC-AIRWIRE');
    return {
      project: { ...baseProject, board: workingBoard },
      routedCount: Math.max(0, totalAirwires - analysis.airwires.length),
      unroutedCount: analysis.airwires.length,
      totalAirwires,
      viaCount: 0,
      totalLengthMm: 0,
      ripupIterations: 0,
      drcCopperViolations: 0,
      report: {
        generatedAt: new Date().toISOString(),
        preFlightConflicts: emptyPreFlight,
        postRouteCopperViolations: emptyPreFlight,
        remainingAirwires: analysis.airwires,
        drcSanitizedCount: 0,
        drcNeckdownCount: 0,
        unroutedDiagnostics: [],
        recommendations: [],
        summaryText: `${reason} Po rozlití mědi zbývá ${analysis.airwires.length} airwires.`,
      },
    };
  };
  if (initialAirwires.length === 0 || (topDir === 'off' && botDir === 'off')) {
    return finishWithoutRouting('Žádné dostupné spoje k routování.');
  }

  // Intermediate routing checks use the same copper objects and rules, but defer polygon pours until final analysis.
  const runRoutingDrc = (project: EagleProject) => runDrc({
    ...project,
    board: {
      ...project.board,
      signals: project.board.signals.map(signal => ({ ...signal, polygons: [] })),
    },
  }, libraries);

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
    return finishWithoutRouting('Žádná aktivní vrstva mědi.');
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
    if (customDir) return customDir;
    // On multi-layer H/V boards, alternate orthogonal routing highways across inner layers
    // instead of chaotic omni-directional '*' so inner layers act as clean Manhattan channels!
    if (topDir === '-' || topDir === '|') {
      return layerIdx % 2 === 0 ? topDir : topDir === '-' ? '|' : '-';
    }
    if (botDir === '-' || botDir === '|') {
      const distFromBot = numLayers - 1 - layerIdx;
      return distFromBot % 2 === 0 ? botDir : botDir === '-' ? '|' : '-';
    }
    return '*';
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
  const mainOutline = cfg.respectBoardOutline !== false ? routingOutline(workingBoard, libraries) : null;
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
  for (const ring of mainOutline || []) {
    for (const point of ring) expandBounds(point.x, point.y, 1.5);
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = Math.max(workingBoard.widthMm || 60, 20);
    maxY = Math.max(workingBoard.heightMm || 40, 20);
  }

  // Track minimum pitch AND per-component dominant pitch for smart adaptive grid sizing
  let minPadPitch = 2.54;
  const componentPitches: number[] = [];
  for (const el of workingBoard.elements) {
    expandBounds(el.x, el.y, 3);
    const pkg = findPackage(libraries, el.library, el.packageName);
    if (!pkg) continue;

    const elPadPts: { x: number; y: number }[] = [];

    for (const smd of pkg.smds) {
      const resolved = resolveSmdGeometry(smd, el);
      const { x: px, y: py, rx, ry, layer: effLayer, isRound } = resolved;
      const smdLIdx = layerNumToIdx.get(effLayer);
      const layerMask = smdLIdx !== undefined ? 1 << smdLIdx : allLayersMask;
      const sigId = padSignalMap.get(`${el.name}::${smd.name}`) ?? -1;
      padObstacles.push({
        x: px,
        y: py,
        rx,
        ry,
        layerMask,
        sigId,
        kind: 'smd',
        isRound,
        shape: isRound ? 'round' : 'square',
        rotationDeg: el.rot + (smd.rot ?? 0),
        element: el.name,
        padName: smd.name,
      });
      elPadPts.push({ x: px, y: py });
      expandBounds(px, py, Math.max(rx, ry) + 2);
    }

    for (const pad of pkg.pads) {
      const resolved = resolvePadGeometry(pad, el, workingBoard.drc);
      const r = Math.max(resolved.rx, resolved.ry);
      const sigId = padSignalMap.get(`${el.name}::${pad.name}`) ?? -1;
      padObstacles.push({
        x: resolved.x,
        y: resolved.y,
        rx: resolved.rx,
        ry: resolved.ry,
        padGeometry: resolved,
        layerMask: allLayersMask,
        sigId,
        kind: 'pad',
        isRound: resolved.isRound,
        shape: resolved.shape,
        rotationDeg: resolved.rotationDeg,
        element: el.name,
        padName: pad.name,
      });
      elPadPts.push({ x: resolved.x, y: resolved.y });
      expandBounds(resolved.x, resolved.y, r + 2);
    }

    // Estimate local pitch inside component
    let elMinPitch = Infinity;
    for (let i = 0; i < elPadPts.length && i < 64; i++) {
      for (let j = i + 1; j < elPadPts.length && j < 64; j++) {
        const d = Math.hypot(elPadPts[i].x - elPadPts[j].x, elPadPts[i].y - elPadPts[j].y);
        if (d > 0.25) {
          if (d < minPadPitch) minPadPitch = d;
          if (d < elMinPitch) elMinPitch = d;
        }
      }
    }
    if (Number.isFinite(elMinPitch) && elPadPts.length >= 3) {
      componentPitches.push(elMinPitch);
    }

    for (const hole of pkg.holes) {
      const pt = transformPoint(hole.x, hole.y, el.x, el.y, el.rot, el.mirrored);
      const r = hole.drill / 2;
      padObstacles.push({ x: pt.x, y: pt.y, rx: r, ry: r, layerMask: allLayersMask, sigId: -1, kind: 'hole', isRound: true });
      expandBounds(pt.x, pt.y, r + 2);
    }
  }

  for (const hole of workingBoard.holes) {
    const r = hole.drill / 2;
    padObstacles.push({ x: hole.x, y: hole.y, rx: r, ry: r, layerMask: allLayersMask, sigId: -1, kind: 'hole', isRound: true });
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

  // Pitch-locked adaptive grid step: aligns with 1.27mm / 2.54mm THT & SMD pin lattices
  // so every DIP/connector pin AND every 1.27mm mid-channel between pins lands dead-center on grid lines!
  const rawSpanX = Math.max(10, maxX - minX);
  const rawSpanY = Math.max(10, maxY - minY);
  const boardAreaMm2 = rawSpanX * rawSpanY;
  const userGridMm = cfg.routingGridMm || 0.254;
  componentPitches.sort((a, b) => a - b);
  const dominantPadPitch =
    componentPitches.length > 0 ? componentPitches[Math.floor(componentPitches.length * 0.5)] : minPadPitch;

  const isUltraFineGrid = userGridMm < 0.2 || (minPadPitch <= 0.68 && boardAreaMm2 <= 10000);
  const baseBudget = isUltraFineGrid
    ? cfg.effort === 'ultra'
      ? 1150000
      : cfg.effort === 'high'
      ? 920000
      : cfg.effort === 'medium'
      ? 740000
      : 560000
    : boardAreaMm2 > 15000 && dominantPadPitch >= 2.0
    ? cfg.effort === 'ultra'
      ? 760000
      : cfg.effort === 'high'
      ? 420000
      : cfg.effort === 'medium'
      ? 240000
      : 200000
    : cfg.effort === 'ultra'
    ? 900000
    : cfg.effort === 'high'
    ? 700000
    : cfg.effort === 'medium'
    ? 520000
    : 320000;
  // Keep full per-layer grid resolution on 2L and 4L boards (never coarsen a 4L board to a 0.635mm grid!).
  // Only gently cap per-layer cells on 6L–16L boards so total TypedArray memory stays fast and bounded.
  const totalCellCap = isUltraFineGrid ? 2200000 : 1400000;
  const minStepForBudget = routingGridBudgetFloor(rawSpanX, rawSpanY, userGridMm, baseBudget, totalCellCap, numLayers);

  // On compact boards with fine-pitch SMD (<= 0.68mm e.g. USB-C), auto-refine grid to 0.10mm;
  // on large mixed boards (> 100cm2) dominated by 2.54mm/1.27mm components, pick a 1.27mm lattice divisor
  // that maximizes trace-to-trace packing density (avoiding quantization dead-zones like 0.3175mm for 0.42mm pitch!).
  const effectivePitchForAuto = boardAreaMm2 > 10000 && dominantPadPitch >= 1.1 ? dominantPadPitch : minPadPitch;
  const adaptivePlan = buildAdaptiveRoutingPlan(
    effectivePitchForAuto,
    userGridMm,
    cfg.traceWidthMm,
    cfg.clearanceMm,
    boardAreaMm2
  );
  const desiredPitchStep = adaptivePlan.globalStepMm;
  const rawStep = Math.max(0.05, desiredPitchStep, minStepForBudget);

  // Lock step to a 1.27mm lattice divisor that achieves the TIGHTEST quantized trace-to-trace pitch!
  const estTraceW = Math.max(0.1, cfg.traceWidthMm || 0.254);
  const estClr = Math.max(0.06, cfg.clearanceMm ?? workingBoard.drc?.minClearanceMm ?? 0.2);
  const estMinTracePitch = estTraceW + estClr + 0.015;
  let step = rawStep;
  if (dominantPadPitch >= 1.1 && userGridMm >= 0.15) {
    const pitchDivisors = [1.27 / 8, 1.27 / 6, 1.27 / 5, 1.27 / 4, 1.27 / 3, 1.27 / 2]; // 0.1588, 0.2117, 0.254, 0.3175, 0.4233, 0.635 mm
    // A lattice adjustment may improve packing, but must not silently make the
    // selected grid coarser. Only the memory budget can require a larger step.
    const maxStep = Math.max(userGridMm, rawStep);
    const feasible = pitchDivisors.filter((cand) => cand + 0.015 >= rawStep && cand + 1e-9 >= minStepForBudget && cand <= maxStep + 1e-9);
    if (feasible.length > 0) {
      let bestCand = feasible[0];
      let bestQuantPitch = Math.ceil(estMinTracePitch / bestCand) * bestCand;
      for (let i = 1; i < feasible.length; i++) {
        const cand = feasible[i];
        // Only consider coarser divisor if it actually improves quantized trace packing density (and stays <= 0.45mm)
        if (cand > 0.45) break;
        const qPitch = Math.ceil(estMinTracePitch / cand) * cand;
        if (qPitch + 0.02 < bestQuantPitch) {
          bestCand = cand;
          bestQuantPitch = qPitch;
        }
      }
      step = bestCand;
    }
  }

  // Phase-align minX and minY to the dominant pad coordinate lattice modulo `step`
  if (padObstacles.length > 0) {
    const findDominantPhase = (coords: number[]): number => {
      const bins = 32;
      const counts = new Int32Array(bins);
      const sums = new Float64Array(bins);
      for (let i = 0; i < coords.length; i++) {
        const rem = ((coords[i] % step) + step) % step;
        const b = Math.min(bins - 1, Math.floor((rem / step) * bins));
        counts[b]++;
        sums[b] += rem;
      }
      let bestBin = 0;
      for (let b = 1; b < bins; b++) {
        if (counts[b] > counts[bestBin]) bestBin = b;
      }
      return counts[bestBin] > 0 ? sums[bestBin] / counts[bestBin] : 0;
    };
    const phaseX = findDominantPhase(padObstacles.map((p) => p.x));
    const phaseY = findDominantPhase(padObstacles.map((p) => p.y));
    const curRemX = ((minX % step) + step) % step;
    const curRemY = ((minY % step) + step) % step;
    minX -= ((curRemX - phaseX + step) % step);
    minY -= ((curRemY - phaseY + step) % step);
  }

  const spanX = Math.max(10, maxX - minX);
  const spanY = Math.max(10, maxY - minY);
  const cols = Math.ceil(spanX / step) + 1;
  const rows = Math.ceil(spanY / step) + 1;
  const layerSize = cols * rows;
  const totalCells = layerSize * numLayers;

  const toGx = (x: number) => Math.max(0, Math.min(cols - 1, Math.round((x - minX) / step)));
  const toGy = (y: number) => Math.max(0, Math.min(rows - 1, Math.round((y - minY) / step)));
  const toWorldX = (gx: number) => minX + gx * step;
  const toWorldY = (gy: number) => minY + gy * step;
  const cellIdx = (layerIdx: number, gx: number, gy: number) => layerIdx * layerSize + gy * cols + gx;

  // Build out-of-board penalty mask, including cutouts.
  const boardMask = new Uint8Array(layerSize); // 0 = inside board, 1 = edge margin, 2 = outside board
  const boardEdgeDistances = new Float32Array(layerSize);
  const edgeClearance = Math.max(0, workingBoard.drc?.boardEdgeClearanceMm ?? 0.4);
  if (mainOutline) {
    for (let gy = 0; gy < rows; gy++) {
      const wy = toWorldY(gy);
      const rowOff = gy * cols;
      for (let gx = 0; gx < cols; gx++) {
        const wx = toWorldX(gx);
        if (!pointInPolygon(wx, wy, mainOutline)) {
          boardMask[rowOff + gx] = 2;
        } else {
          const distance = distToPolygonEdges(wx, wy, mainOutline);
          boardEdgeDistances[rowOff + gx] = distance;
          if (distance < edgeClearance) boardMask[rowOff + gx] = 1;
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
  const drcClr = resolveDrcClearanceMatrix(workingBoard.drc);
  const clearance = Math.max(0.06, cfg.clearanceMm ?? drcClr.wireWireMm ?? workingBoard.drc?.minClearanceMm ?? 0.2);
  const wireWireClr = Math.max(clearance, drcClr.wireWireMm);
  const wirePadClr = Math.max(clearance, drcClr.wirePadMm);
  const smdWireClr = Math.max(clearance, drcClr.smdWireMm);
  const wireViaClr = Math.max(clearance, drcClr.wireViaMm);
  const drillClr = Math.max(clearance, drcClr.drillClearanceMm);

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

  const minLegalTraceRadius = Math.min(
    baseTraceRadius,
    Math.max(0.06, (workingBoard.drc?.minTraceWidthMm || 0.15) / 2)
  );

  const stampFixedBox = (
    layerIdx: number,
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    sigId: number,
    isPad: boolean,
    isRound = false,
    objClearanceMm = clearance,
    obstacle?: PadObstacle
  ) => {
    const haloMargin = Math.max(0.08, objClearanceMm + minLegalTraceRadius - 0.012);
    const crowdMargin = haloMargin + step * 1.8;
    const gx0 = toGx(cx - rx - crowdMargin);
    const gx1 = toGx(cx + rx + crowdMargin);
    const gy0 = toGy(cy - ry - crowdMargin);
    const gy1 = toGy(cy + ry + crowdMargin);
    const useCircular = isRound && Math.abs(rx - ry) < 0.05;
    for (let gy = gy0; gy <= gy1; gy++) {
      const wy = toWorldY(gy);
      const dyAbs = Math.abs(wy - cy);
      const dyBox = Math.max(0, dyAbs - ry);
      for (let gx = gx0; gx <= gx1; gx++) {
        const wx = toWorldX(gx);
        const dxAbs = Math.abs(wx - cx);
        const distFromShape = obstacle?.padGeometry ? obstaclePointDistance(obstacle, wx, wy) : useCircular
          ? Math.max(0, Math.hypot(dxAbs, dyAbs) - rx)
          : Math.hypot(Math.max(0, dxAbs - rx), dyBox);
        const idx = cellIdx(layerIdx, gx, gy);
        if (distFromShape <= Math.max(0.04, step * 0.35)) {
          markFixedCore(idx, sigId);
        }
        if (distFromShape <= haloMargin) {
          markFixedHalo(idx, sigId);
        } else if (isPad && distFromShape <= crowdMargin) {
          const factor = 1 - (distFromShape - haloMargin) / Math.max(0.01, crowdMargin - haloMargin);
          pinCrowdPenalty[idx] = Math.min(2.2, pinCrowdPenalty[idx] + factor * 0.55);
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
    const rHalo = width / 2 + wireWireClr + baseTraceRadius + 0.02;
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

  // 1. Stamp all pads & holes across all relevant active copper layers using DRC clearance matrix
  // Build 4mm spatial hash for pads/holes once (reused in A* wide-track checks, Phase 3 & Phase 6!)
  const SH_CELL = 4.0;
  const shKey = (bx: number, by: number) => ((bx + 4096) << 14) | (by + 4096);
  const padHash = new Map<number, PadObstacle[]>();
  for (const p of padObstacles) {
    const baseObjClr = p.kind === 'hole' ? drillClr : p.kind === 'smd' ? smdWireClr : wirePadClr;
    const pClass = p.sigId > 0 ? resolveSignalRules(baseProject, workingSignals[p.sigId - 1].name, cfg).netClassId : undefined;
    const objClr = pClass !== undefined && baseProject.netClasses?.length
      ? getClassPairClearanceMm(baseProject, 0, pClass, baseObjClr) : baseObjClr;
    for (let lIdx = 0; lIdx < numLayers; lIdx++) {
      if (p.layerMask & (1 << lIdx)) {
        stampFixedBox(lIdx, p.x, p.y, p.rx, p.ry, p.sigId, p.kind !== 'hole', Boolean(p.isRound), objClr, p);
      }
    }
    const bx0 = Math.floor((p.x - p.rx) / SH_CELL);
    const bx1 = Math.floor((p.x + p.rx) / SH_CELL);
    const by0 = Math.floor((p.y - p.ry) / SH_CELL);
    const by1 = Math.floor((p.y + p.ry) / SH_CELL);
    for (let by = by0; by <= by1; by++) {
      for (let bx = bx0; bx <= bx1; bx++) {
        const k = shKey(bx, by);
        let b = padHash.get(k);
        if (!b) {
          b = [];
          padHash.set(k, b);
        }
        b.push(p);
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
      const platedSlotSigId =
        isMilling && z.platedSlotSignal ? (sigNameToId.get(z.platedSlotSignal) ?? -1) : -1;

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
                  if (platedSlotSigId > 0) {
                    // Plated slotted hole inside a component pad (e.g. USB-C shield / DC jack):
                    // allow the owning signal to connect cleanly while still blocking all foreign signals!
                    markFixedCore(idx, platedSlotSigId);
                    markFixedHalo(idx, platedSlotSigId);
                  } else {
                    fixedCore[idx] = -1;
                    fixedHalo1[idx] = -1;
                  }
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
        stampFixedBox(lIdx, v.x, v.y, vr, vr, sId, false, true, wireViaClr);
      }
    }
  }

  // Collect per-track cell footprints for dynamic PathFinder stamping/unstamping
  const isNearAnyPad = (wx: number, wy: number, radius: number): boolean => {
    const bx0 = Math.floor((wx - radius) / SH_CELL);
    const bx1 = Math.floor((wx + radius) / SH_CELL);
    const by0 = Math.floor((wy - radius) / SH_CELL);
    const by1 = Math.floor((wy + radius) / SH_CELL);
    for (let by = by0; by <= by1; by++) {
      for (let bx = bx0; bx <= bx1; bx++) {
        const bucket = padHash.get(shKey(bx, by));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const p = bucket[i];
          if (Math.abs(wx - p.x) <= p.rx + radius && Math.abs(wy - p.y) <= p.ry + radius) {
            return true;
          }
        }
      }
    }
    return false;
  };

  // For class 0 (default), rasterize its own class-0↔class-0 clearance so default traces pack at 1× pitch;
  // non-default classes (e.g. power/HV/RF) rasterize their full max-class clearance moat AND check wideDynOffsets in A*!
  const getRasterClearanceForClass = (netClassId: number): number =>
    netClassId === 0
      ? getClassPairClearanceMm(baseProject, 0, 0, wireWireClr)
      : getMaxClassClearanceForClass(baseProject, netClassId);

  const rasterizeTrackCells = (
    wires: EagleWire[],
    vias: EagleVia[],
    trackWidth: number,
    extraClearanceMm = wireWireClr
  ): { cellsCore: number[]; cellsHalo: number[] } => {
    const coreSet = new Set<number>();
    const haloSet = new Set<number>();
    const effClr = Math.min(1.5, Math.max(wireWireClr, extraClearanceMm));
    const hasWideIsolation = effClr > wireWireClr + 0.05;
    const rCore = Math.max(trackWidth / 2, step * 0.35);
    const rHaloBase = trackWidth / 2 + wireWireClr + baseTraceRadius + 0.015;
    const rHaloWide = trackWidth / 2 + effClr + baseTraceRadius + 0.015;

    for (const w of wires) {
      const layerIdx = layerNumToIdx.get(w.layer);
      if (layerIdx === undefined) continue;
      const isDiagSeg = Math.abs(w.x2 - w.x1) > 0.04 && Math.abs(w.y2 - w.y1) > 0.04;
      const effHaloBase = isDiagSeg ? Math.max(rHaloBase, step * 0.72) : rHaloBase;
      const effHaloWide = Math.max(effHaloBase, rHaloWide);
      const gx0 = toGx(Math.min(w.x1, w.x2) - effHaloWide);
      const gx1 = toGx(Math.max(w.x1, w.x2) + effHaloWide);
      const gy0 = toGy(Math.min(w.y1, w.y2) - effHaloWide);
      const gy1 = toGy(Math.max(w.y1, w.y2) + effHaloWide);
      for (let gy = gy0; gy <= gy1; gy++) {
        const wy = toWorldY(gy);
        for (let gx = gx0; gx <= gx1; gx++) {
          const wx = toWorldX(gx);
          const d = pointToSegmentDist(wx, wy, w.x1, w.y1, w.x2, w.y2);
          if (d <= effHaloWide) {
            // Apply pad-fanout neckdown within 2.2mm of component pads so fine-pitch (1.27mm) IC pins aren't blocked by wide RF/Analog halos
            const localHalo = hasWideIsolation && isNearAnyPad(wx, wy, 2.2) ? effHaloBase : effHaloWide;
            if (d <= localHalo) {
              const idx = cellIdx(layerIdx, gx, gy);
              haloSet.add(idx);
              if (d <= rCore) coreSet.add(idx);
            }
          }
        }
      }
    }

    const vrCore = Math.max(cfg.viaDiameterMm / 2, step * 0.4);
    const vrHalo = cfg.viaDiameterMm / 2 + Math.max(wireViaClr, drcClr.viaViaMm) + baseTraceRadius + 0.015;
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

  const recordsBySigId = new Map<number, Set<RoutedTrackRecord>>();

  const stampTrackDynamic = (rec: RoutedTrackRecord) => {
    let sigSet = recordsBySigId.get(rec.sigId);
    if (!sigSet) {
      sigSet = new Set();
      recordsBySigId.set(rec.sigId, sigSet);
    }
    sigSet.add(rec);
    for (let i = 0; i < rec.cellsCore.length; i++) {
      addSlot(dynCoreSigA, dynCoreCntA, dynCoreSigB, dynCoreCntB, dynCoreOverflow, rec.cellsCore[i], rec.sigId);
    }
    for (let i = 0; i < rec.cellsHalo.length; i++) {
      addSlot(dynHaloSigA, dynHaloCntA, dynHaloSigB, dynHaloCntB, dynHaloOverflow, rec.cellsHalo[i], rec.sigId);
    }
  };

  const unstampTrackDynamic = (rec: RoutedTrackRecord) => {
    recordsBySigId.get(rec.sigId)?.delete(rec);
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
      if (p.sigId === sigId && obstaclePointDistance(p,x,y) <= 0.0005) {
        mask |= p.layerMask;
      }
    }
    if (mask !== 0) return mask;
    const sig = workingSignals[sigId - 1];
    if (sig) {
      for (const v of sig.vias) {
        if (Math.hypot(v.x - x, v.y - y) <= v.diameter/2+0.0005) {
          const [lo,hi]=v.extent.split('-').map(Number);
          for(let idx=0;idx<activeLayers.length;idx++) if(activeLayers[idx]>=lo&&activeLayers[idx]<=hi) mask|=1<<idx;
        }
      }
      for (const w of sig.wires) {
        if (pointToSegmentDist(x,y,w.x1,w.y1,w.x2,w.y2) <= w.width/2+0.0005) {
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
  const effViaCost = Math.max(1, Math.round((cfg.viaCost || 14) * spec.viaCostMult));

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
      if (r.hasOverride || r.hasExplicitClass || r.diffPair) {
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

  // The shared fine raster requires an empty rectangular board and ordinary
  // two-layer routing. Protected copper and specialised rules stay on the
  // existing general path, including the final checked recovery steps.
  const prepareChannels = () => {
    if (!cfg.wholeBoardRecovery || !mainOutline || topIdx !== 0 || botIdx !== 1 || numLayers !== 2 ||
        preExistingWireIds.size || preExistingViaIds.size || topDir === 'off' || botDir === 'off' ||
        routingRegions.length || cfg.viaShape !== 'round' || (cfg.traceStyle && cfg.traceStyle !== 'standard') ||
        restrictZones.some(z => z.kind !== 'polygon' && z.kind !== 'wire') ||
        !tasks.length || tasks.some(({ bothInsideBoard, rules: r }) =>
          !bothInsideBoard || r.diffPair || r.highSpeed || r.viaFenceEnabled || r.guardTraceEnabled ||
          r.allowedLayers !== 'both' || r.routingLayers?.length || r.starGround || r.noRightAngles ||
          r.maxVias !== undefined || r.lengthGroup || r.targetLengthMm !== undefined ||
          r.targetImpedanceOhm !== undefined || (r.classType !== 'standard' && r.classType !== 'power'))) return;
    let gap = Math.max(clearance, ...Object.values(drcClr));
    const profiles = workingSignals.map((signal, i) => {
      const rule = rulesBySigId.get(i + 1)!;
      gap = Math.max(gap, rule.effectiveClearanceMm, getMaxClassClearanceForClass(baseProject, rule.netClassId));
      return {
        width: getDesiredTraceWidth(signal.name, isPowerSignalName(signal.name)),
        diameter: rule.viaDiameterMm,
        drill: rule.viaDrillMm,
      };
    });
    const grid = channelGrid(mainOutline, Math.min(...profiles.map(r => r.width)) + gap, userGridMm);
    if (grid) return { grid, gap, profiles };
  };
  const fine = prepareChannels();

  // Sort tasks: RF (CPWG/Microstrip) FIRST, then Differential Pairs (P->N), then Sensitive Analog,
  // then High-Speed & Layer-Locked / Star-Ground nets, then variant ordering strategy.
  const getClassRoutePriority = (r: ResolvedSignalRules): number => {
    if (r.classType === 'rf-cpwg') return 60;
    if (r.classType === 'rf-microstrip') return 55;
    if (r.diffPair) return 50;
    if (r.classType === 'analog-sensitive') return 40;
    if (r.highSpeed) return 30;
    if (r.classType === 'analog-power' || r.starGround) return 20;
    if (r.allowedLayers !== 'both' || (r.routingLayers && r.routingLayers.length > 0)) return 15;
    return 0;
  };

  const orderedTasks = (fine ? [] : [...tasks]).sort((a, b) => {
    const pA = getClassRoutePriority(a.rules);
    const pB = getClassRoutePriority(b.rules);
    if (pA !== pB) return pB - pA;

    const dpA = a.rules.diffPair;
    const dpB = b.rules.diffPair;
    if (dpA && dpB) {
      if (dpA.id !== dpB.id) return dpA.name.localeCompare(dpB.name);
      // Route positive ('pos') master first, then negative ('neg') coupled companion immediately after!
      if (a.rules.diffPairRole !== b.rules.diffPairRole) {
        return a.rules.diffPairRole === 'pos' ? -1 : 1;
      }
      return a.length - b.length;
    }

    if (spec.ordering === 'backbone-first') {
      const trunkRank = (t: ConnectionTask) => {
        const count = workingSignals[t.sigId - 1]?.contactrefs.length ?? 0;
        const aligned = Math.min(Math.abs(t.x2 - t.x1), Math.abs(t.y2 - t.y1)) <= step * 0.6;
        return count >= 4 && aligned ? 2 : aligned ? 1 : 0;
      };
      const rankA = trunkRank(a), rankB = trunkRank(b);
      if (rankA !== rankB) return rankB - rankA;
      if (rankA === 2) return b.length - a.length || compareBusSignalNames(a.sigName, b.sigName);
      return a.length - b.length;
    }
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
    return compareBusSignalNames(
      a.sigName,
      b.sigName,
      a.rules.lengthGroup,
      b.rules.lengthGroup
    );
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
    const requestedWidth = traceWidth;
    traceWidth = Math.max(traceWidth, ...getRoutingRegions(workingBoard).map(region => region.rules.minWidthMm || 0));
    const sigId = task.sigId;
    if (sigId <= 0 || (mainOutline && !task.bothInsideBoard)) return null;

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

    // Compute exact pad half-extents for Pad-Aware Fanout Escape (only inside the pad copper itself)
    let startPadRx = step * 0.55;
    let startPadRy = step * 0.55;
    let endPadRx = step * 0.55;
    let endPadRy = step * 0.55;
    for (let i = 0; i < padObstacles.length; i++) {
      const p = padObstacles[i];
      if (p.sigId !== sigId) continue;
      if (Math.hypot(p.x - task.x1, p.y - task.y1) <= Math.max(p.rx, p.ry, 0.45) + 0.15) {
        startPadRx = Math.max(startPadRx, p.rx + 0.04);
        startPadRy = Math.max(startPadRy, p.ry + 0.04);
      }
      if (Math.hypot(p.x - task.x2, p.y - task.y2) <= Math.max(p.rx, p.ry, 0.45) + 0.15) {
        endPadRx = Math.max(endPadRx, p.rx + 0.04);
        endPadRy = Math.max(endPadRy, p.ry + 0.04);
      }
    }
    const escapeHaloReach = Math.max(step * 1.35, smdWireClr + minLegalTraceRadius + step * 0.85);
    const escapePadCells = Math.max(1, Math.ceil(escapeHaloReach / step));
    const startPadGxRad = Math.ceil(startPadRx / step);
    const startPadGyRad = Math.ceil(startPadRy / step);
    const endPadGxRad = Math.ceil(endPadRx / step);
    const endPadGyRad = Math.ceil(endPadRy / step);
    // Wider surface-escape radius when escaping an SMD pad to drop a Via onto an inner assigned layer
    const smdViaEscapeExtra = Math.max(5.5, taskViaDiameter * 4.5 + step * 6);
    const wideTrackExtraRadius = Math.max(0, traceWidth / 2 - minLegalTraceRadius);
    const needsExactWidePadCheck =
      wideTrackExtraRadius > 0.04 &&
      Boolean(taskRules.hasOverride || taskRules.hasExplicitClass || taskRules.diffPair || traceWidth > signalTraceWidth + 0.04);
    const taskRasterClr = Math.max(taskRules.effectiveClearanceMm, getRasterClearanceForClass(taskRules.netClassId));
    const reqDynSpanMm = traceWidth / 2 + taskRasterClr + baseTraceRadius + 0.008;
    const wideDynOffsets: Array<{ dx: number; dy: number }> = [];
    if (reqDynSpanMm > step + 0.002) {
      const rDynCells = Math.min(3, Math.ceil(reqDynSpanMm / step));
      for (let dy = -rDynCells; dy <= rDynCells; dy++) {
        for (let dx = -rDynCells; dx <= rDynCells; dx++) {
          if (dx === 0 && dy === 0) continue;
          if (Math.hypot(dx * step, dy * step) < reqDynSpanMm) {
            wideDynOffsets.push({ dx, dy });
          }
        }
      }
    }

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

      const nearStart =
        Math.abs(gx - startGx) <= startPadGxRad + escapePadCells &&
        Math.abs(gy - startGy) <= startPadGyRad + escapePadCells;
      const nearEnd =
        Math.abs(gx - endGx) <= endPadGxRad + escapePadCells &&
        Math.abs(gy - endGy) <= endPadGyRad + escapePadCells;
      let isEndpointEscape = false;
      if (nearStart) {
        const wxCell = toWorldX(gx);
        const wyCell = toWorldY(gy);
        const dxS = Math.abs(wxCell - task.x1);
        const dyS = Math.abs(wyCell - task.y1);
        if (dxS <= startPadRx && dyS <= startPadRy) {
          isEndpointEscape = true;
        } else if (startPadRx >= startPadRy && gy === startGy && dxS <= startPadRx + escapeHaloReach) {
          isEndpointEscape = true;
        } else if (startPadRy > startPadRx && gx === startGx && dyS <= startPadRy + escapeHaloReach) {
          isEndpointEscape = true;
        }
      }
      if (!isEndpointEscape && nearEnd) {
        const wxCell = toWorldX(gx);
        const wyCell = toWorldY(gy);
        const dxE = Math.abs(wxCell - task.x2);
        const dyE = Math.abs(wyCell - task.y2);
        if (dxE <= endPadRx && dyE <= endPadRy) {
          isEndpointEscape = true;
        } else if (endPadRx >= endPadRy && gy === endGy && dxE <= endPadRx + escapeHaloReach) {
          isEndpointEscape = true;
        } else if (endPadRy > endPadRx && gx === endGx && dyE <= endPadRy + escapeHaloReach) {
          isEndpointEscape = true;
        }
      }

      if (!isEndpointEscape) {
        const fh1 = fixedHalo1[idx];
        const fh2 = fixedHalo2[idx];
        if (fh1 === -1) return -1;
        if (fh1 !== 0 && fh1 !== sigId) return -1;
        if (fh2 !== 0 && fh2 !== sigId) return -1;

        // Exact geometric pad-clearance guard for wide/fixed-width power tracks (e.g. 0.508mm +5V):
        // fixedHalo1 uses minLegalTraceRadius (for default-class neckdown), so wide tracks that cannot neck down
        // verify exact pad edge distance via 4mm padHash — zero false blocking AND zero Phase 6E rip-ups!
        if (needsExactWidePadCheck && pinCrowdPenalty[idx] > 0) {
          const wxCell = toWorldX(gx);
          const wyCell = toWorldY(gy);
          const halfW = traceWidth / 2;
          const qRad = halfW + Math.max(wirePadClr, smdWireClr, drillClr) + 0.2;
          const pbx0 = Math.floor((wxCell - qRad) / SH_CELL);
          const pbx1 = Math.floor((wxCell + qRad) / SH_CELL);
          const pby0 = Math.floor((wyCell - qRad) / SH_CELL);
          const pby1 = Math.floor((wyCell + qRad) / SH_CELL);
          for (let pby = pby0; pby <= pby1; pby++) {
            for (let pbx = pbx0; pbx <= pbx1; pbx++) {
              const pBucket = padHash.get(shKey(pbx, pby));
              if (!pBucket) continue;
              for (let pi = 0; pi < pBucket.length; pi++) {
                const p = pBucket[pi];
                if (p.sigId === sigId) continue;
                if (!(p.layerMask & layerBit)) continue;
                const objClr = p.kind === 'hole' ? drillClr : p.kind === 'smd' ? smdWireClr : wirePadClr;
                const reqDist = halfW + objClr - 0.01;
                const dxAbs = Math.abs(wxCell - p.x);
                const dyAbs = Math.abs(wyCell - p.y);
                if (dxAbs > p.rx + reqDist || dyAbs > p.ry + reqDist) continue;
                const distFromShape =
                  obstaclePointDistance(p, wxCell, wyCell);
                if (distFromShape < reqDist) return -1;
              }
            }
          }
        }
      }

      let extraCost = pinCrowdPenalty[idx] + escapeSurfacePenalty;
      if (mainOutline && task.bothInsideBoard) {
        const bm = boardMask[flat2d];
        if (bm !== 0 || boardEdgeDistances[flat2d] < edgeClearance + traceWidth / 2) return -1;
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
        if (fCoreCount > 0 || (!mateHaloRelax && fHaloCount > 0)) return -1;
      } else {
        if (fCoreCount > 0) {
          extraCost += (14.0 + historyCost[idx] * 2.4) * presentFactor * fCoreCount;
        } else if (fHaloCount > 0 && !mateHaloRelax) {
          extraCost += (5.0 + historyCost[idx] * 1.4) * presentFactor * fHaloCount;
        } else if (historyCost[idx] > 0) {
          extraCost += historyCost[idx] * 0.35;
        }
      }

      if (wideDynOffsets.length > 0) {
        const lOff = layerIdx * layerSize;
        for (let wi = 0; wi < wideDynOffsets.length; wi++) {
          const ngx = gx + wideDynOffsets[wi].dx;
          const ngy = gy + wideDynOffsets[wi].dy;
          if (ngx < 0 || ngx >= cols || ngy < 0 || ngy >= rows) continue;
          const nIdx = lOff + ngy * cols + ngx;
          const nfCore = countForeignDynCore(nIdx, sigId);
          if (nfCore > 0) {
            if (!allowSharing) return -1;
            extraCost += (8.0 + historyCost[nIdx] * 1.8) * presentFactor * nfCore;
          }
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

    // Precompute circular via footprint offsets (exact Euclidean radius instead of an oversized square box!)
    const extraViaRadMm = Math.max(0, taskViaDiameter / 2 - baseTraceRadius);
    const viaOffsets: Array<{ dx: number; dy: number }> = [];
    const maxViaCellR = Math.min(taskViaCellRadius, Math.ceil((extraViaRadMm + step * 0.1) / step));
    const maxViaDistMm = extraViaRadMm + step * 0.1;
    for (let dy = -maxViaCellR; dy <= maxViaCellR; dy++) {
      for (let dx = -maxViaCellR; dx <= maxViaCellR; dx++) {
        if (dx === 0 && dy === 0) continue;
        if (Math.hypot(dx * step, dy * step) <= maxViaDistMm) {
          viaOffsets.push({ dx, dy });
        }
      }
    }

    // Shared through-hole via body check at (gx, gy): computed ONCE per A* node even on 4-16 layer boards!
    // Returns -1 if blocked by via-restrict, board edge, or foreign copper on any layer; otherwise max halo/core penalty.
    const computeViaBodyPenaltyAt = (gx: number, gy: number): number => {
      if (numLayers < 2) return -1;
      if (gx < 0 || gx >= cols || gy < 0 || gy >= rows) return -1;
      const flatCenter = gy * cols + gx;
      if (viaRestrictMask[flatCenter] !== 0) return -1;
      if (mainOutline && task.bothInsideBoard &&
          (boardMask[flatCenter] === 2 || boardEdgeDistances[flatCenter] < edgeClearance + taskViaDiameter / 2)) return -1;
      if (findViaRoutingRegion(workingBoard, { x: toWorldX(gx), y: toWorldY(gy), diameter: taskViaDiameter })) return -1;
      // Verify center cell is drill-legal on ALL active layers (through-hole via spans 1-16)
      for (let lIdx = 0; lIdx < numLayers; lIdx++) {
        const cMid = evalCell(lIdx, gx, gy, true);
        if (cMid < 0) return -1;
      }
      let viaPenalty = 0;
      for (let oi = 0; oi < viaOffsets.length; oi++) {
        const ngx = gx + viaOffsets[oi].dx;
        const ngy = gy + viaOffsets[oi].dy;
        if (ngx < 0 || ngx >= cols || ngy < 0 || ngy >= rows) return -1;
        const nFlat = ngy * cols + ngx;
        if (mainOutline && task.bothInsideBoard && boardMask[nFlat] === 2) return -1;
        let sum = 0;
        for (let lIdx = 0; lIdx < numLayers; lIdx++) {
          const nIdx = lIdx * layerSize + nFlat;
          const nfc = fixedCore[nIdx];
          if (nfc !== 0 && nfc !== sigId) return -1;
          const nfh1 = fixedHalo1[nIdx];
          if (nfh1 === -1 || (nfh1 !== 0 && nfh1 !== sigId)) return -1;
          const nfh2 = fixedHalo2[nIdx];
          if (nfh2 !== 0 && nfh2 !== sigId) return -1;
          const fCore = countForeignDynCore(nIdx, sigId);
          const fHalo = countForeignDynHalo(nIdx, sigId);
          if (!allowSharing) {
            if (fCore > 0 || fHalo > 0) return -1;
          } else {
            if (fCore > 0) sum += (14.0 + historyCost[nIdx] * 2.4) * presentFactor * fCore;
            else if (fHalo > 0) sum += (5.0 + historyCost[nIdx] * 1.4) * presentFactor * fHalo;
          }
        }
        if (sum > viaPenalty) viaPenalty = sum;
      }
      return viaPenalty;
    };

    // Full Transitive Multi-Island Steiner Tree discovery (O(W) spatial-hashed for large power/GND nets!)
    const allSigWires: EagleWire[] = [...(fixedWiresBySig.get(sigId) || [])];
    const sigActiveRecs = recordsBySigId.get(sigId);
    if (sigActiveRecs) {
      for (const rec of sigActiveRecs) {
        if (rec.id === task.id) continue;
        for (let wIdx = 0; wIdx < rec.wires.length; wIdx++) {
          allSigWires.push(rec.wires[wIdx]);
        }
      }
    }

    const allSigVias = [...(fixedViasBySig.get(sigId) || [])];
    if (sigActiveRecs) for (const rec of sigActiveRecs) if (rec.id !== task.id) allSigVias.push(...rec.vias);
    const bridges = [
      ...padObstacles.filter(p => p.sigId === sigId),
      ...allSigVias.map(v => ({ x:v.x,y:v.y,rx:v.diameter/2,ry:v.diameter/2,isRound:v.shape !== 'square',
        layerMask: activeLayers.reduce((mask,layer,idx) => {
          const [lo,hi]=v.extent.split('-').map(Number);
          return layer>=lo&&layer<=hi ? mask|(1<<idx) : mask;
        },0) })),
    ];
    const islandAt = buildSteinerIslands(allSigWires,bridges,layer => {
      const idx=layerNumToIdx.get(layer);
      return idx===undefined?0:1<<idx;
    });
    const startIslandSet = islandAt(task.x1,task.y1,task.startMask);
    const endIslandSet = islandAt(task.x2,task.y2,task.endMask);
    for(const i of startIslandSet) endIslandSet.delete(i);

    const validEndMask = task.endMask & (taskAllowedMask | endEscapeMask);
    const validStartMask = task.startMask & (taskAllowedMask | startEscapeMask);

    // Fast target/start escape pre-check in strict mode (allowSharing === false):
    // If an isolated endpoint is locally boxed in within a 7-cell radius, fail in < 0.02 ms instead of flood-filling!
    if (!allowSharing && endIslandSet.size === 0) {
      const manhattanTotal = Math.abs(endGx - startGx) + Math.abs(endGy - startGy);
      if (manhattanTotal > 12) {
        const probeCanEscape = (px0: number, py0: number, layerMask0: number): boolean => {
          const probeMax = 90;
          const probeQueue: number[] = [];
          const probeVisited = new Set<number>();
          for (let lIdx = 0; lIdx < numLayers; lIdx++) {
            if (!(layerMask0 & (1 << lIdx))) continue;
            const eIdx = cellIdx(lIdx, px0, py0);
            probeVisited.add(eIdx);
            probeQueue.push(eIdx);
          }
          let qHead = 0;
          while (qHead < probeQueue.length && qHead < probeMax) {
            const cur = probeQueue[qHead++];
            const cLayer = Math.floor(cur / layerSize);
            const rem = cur - cLayer * layerSize;
            const cy = Math.floor(rem / cols);
            const cx = rem - cy * cols;
            if (Math.abs(cx - px0) + Math.abs(cy - py0) >= 7) return true;
            for (let d = 0; d < 4; d++) {
              const nx = cx + DIRS[d].dx;
              const ny = cy + DIRS[d].dy;
              if (evalCell(cLayer, nx, ny, false) < 0) continue;
              const nIdx = cellIdx(cLayer, nx, ny);
              if (!probeVisited.has(nIdx)) {
                probeVisited.add(nIdx);
                probeQueue.push(nIdx);
              }
            }
            const cFromProbe = evalCell(cLayer, cx, cy, false);
            if (cFromProbe >= 0 && computeViaBodyPenaltyAt(cx, cy) >= 0) {
              for (let oLayer = 0; oLayer < numLayers; oLayer++) {
                if (oLayer === cLayer) continue;
                if (!((taskAllowedMask | layerMask0) & (1 << oLayer))) continue;
                const vIdx = cellIdx(oLayer, cx, cy);
                if (!probeVisited.has(vIdx) && evalCell(oLayer, cx, cy, false) >= 0) {
                  probeVisited.add(vIdx);
                  probeQueue.push(vIdx);
                }
              }
            }
          }
          return false;
        };
        if (!probeCanEscape(endGx, endGy, validEndMask)) return null;
        if (startIslandSet.size === 0 && !probeCanEscape(startGx, startGy, validStartMask)) return null;
      }
    }

    const steinerSnapMap = new Map<number, { x: number; y: number }>();
    const steinerStartSnapMap = new Map<number, { x: number; y: number }>();
    const distCells = Math.abs(endGx - startGx) + Math.abs(endGy - startGy);

    // Two-stage Adaptive Weighted A*:
    // Stage 0: Fast corridor bounding-box search (converges 95%+ of nets in 200..2,000 expansions!)
    // Stage 1: Full-board fallback with stronger greedy guidance & higher expansion cap for long cross-board nets!
    const hasSharedAllowedLayer = (task.startMask & task.endMask & taskAllowedMask) !== 0;
    const forbidVias = taskRules.maxVias === 0 && hasSharedAllowedLayer;
    const taskViaMult =
      taskRules.maxVias !== undefined && taskRules.maxVias <= 1
        ? 2.4
        : taskRules.classType === 'rf-cpwg' ||
            taskRules.classType === 'rf-microstrip' ||
            taskRules.classType === 'analog-sensitive'
          ? 2.0
          : 1.0;

    let goalIdx = -1;
    const useTwoStage = distCells > 24 && startIslandSet.size === 0 && endIslandSet.size === 0;
    const maxStages = useTwoStage ? 2 : 1;

    for (let stage = 0; stage < maxStages && goalIdx < 0; stage++) {
      searchEpoch++;
      heapSize = 0;
      steinerSnapMap.clear();
      steinerStartSnapMap.clear();

      // Mark goal cells across all valid end layers
      for (let lIdx = 0; lIdx < numLayers; lIdx++) {
        if (!(validEndMask & (1 << lIdx))) continue;
        goalToken[cellIdx(lIdx, endGx, endGy)] = searchEpoch;
      }

      const targetAnchors: { gx: number; gy: number; wx: number; wy: number }[] = [
        { gx: endGx, gy: endGy, wx: task.x2, wy: task.y2 },
      ];
      for (const wIdx of endIslandSet) {
        const w = allSigWires[wIdx];
        const lIdx = layerNumToIdx.get(w.layer);
        if (lIdx === undefined || !(taskAllowedMask & (1 << lIdx))) continue;
        const samples = Math.max(2, Math.min(14, Math.ceil(Math.hypot(w.x2 - w.x1, w.y2 - w.y1) / (step * 2.5))));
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

      const anchorCount = Math.min(12, targetAnchors.length);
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

      // Seed starting layer(s) + Transitive Start-Island Steiner sources
      for (let lIdx = 0; lIdx < numLayers; lIdx++) {
        if (!(validStartMask & (1 << lIdx))) continue;
        const sIdx = cellIdx(lIdx, startGx, startGy);
        visitedToken[sIdx] = searchEpoch;
        gScore[sIdx] = 0;
        parentCell[sIdx] = -1;
        heapPush(sIdx, computeHeuristic(startGx, startGy));
      }

      for (const wIdx of startIslandSet) {
        const w = allSigWires[wIdx];
        const lIdx = layerNumToIdx.get(w.layer);
        if (lIdx === undefined || !(taskAllowedMask & (1 << lIdx))) continue;
        const samples = Math.max(2, Math.min(12, Math.ceil(Math.hypot(w.x2 - w.x1, w.y2 - w.y1) / (step * 3))));
        for (let s = 0; s <= samples; s++) {
          const t = s / samples;
          const px = w.x1 + (w.x2 - w.x1) * t;
          const py = w.y1 + (w.y2 - w.y1) * t;
          const gx = toGx(px);
          const gy = toGy(py);
          const sIdx = cellIdx(lIdx, gx, gy);
          if (visitedToken[sIdx] !== searchEpoch && goalToken[sIdx] !== searchEpoch) {
            visitedToken[sIdx] = searchEpoch;
            gScore[sIdx] = 0.05;
            parentCell[sIdx] = -1;
            steinerStartSnapMap.set(sIdx, { x: px, y: py });
            heapPush(sIdx, computeHeuristic(gx, gy));
          }
        }
      }

      const bounded = useTwoStage && stage === 0;
      const boxMargin = Math.max(24, Math.round(distCells * (allowSharing ? 0.30 : 0.38)));
      const boxMinGx = bounded ? Math.max(0, Math.min(startGx, endGx) - boxMargin) : 0;
      const boxMaxGx = bounded ? Math.min(cols - 1, Math.max(startGx, endGx) + boxMargin) : cols - 1;
      const boxMinGy = bounded ? Math.max(0, Math.min(startGy, endGy) - boxMargin) : 0;
      const boxMaxGy = bounded ? Math.min(rows - 1, Math.max(startGy, endGy) + boxMargin) : rows - 1;

      const hWeight =
        stage === 1
          ? allowSharing
            ? Math.min(3.6, 2.75 + Math.min(1.0, presentFactor * 0.04))
            : 1.95
          : allowSharing
          ? Math.min(2.85, 1.95 + Math.max(0, distCells - 35) * 0.0045 + Math.min(0.65, presentFactor * 0.02))
          : Math.min(1.75, 1.35 + Math.max(0, distCells - 60) * 0.0025);

      const layerExpMult = numLayers > 2 ? Math.min(2.2, 1 + (numLayers - 2) * 0.35) : 1;
      const maxExpansions =
        stage === 1
          ? Math.min(totalCells, Math.round(Math.max(80000, distCells * 320) * layerExpMult))
          : allowSharing
          ? Math.min(totalCells, Math.round(Math.max(14000, distCells * 95) * layerExpMult))
          : Math.min(totalCells, Math.round(Math.max(36000, distCells * 175) * layerExpMult));

      let expansions = 0;

      while (heapSize > 0 && expansions < maxExpansions) {
        const curr = heapPop();
        if (closedToken[curr] === searchEpoch) continue;
        closedToken[curr] = searchEpoch;
        expansions++;

        if (goalToken[curr] === searchEpoch) {
          goalIdx = curr;
          break;
        }

        const currLayer = (curr / layerSize) | 0;
        const rem = curr - currLayer * layerSize;
        const cy = (rem / cols) | 0;
        const cx = rem - cy * cols;
        const currG = gScore[curr];

        const prev = parentCell[curr];
        let prevDx = 0;
        let prevDy = 0;
        let prevWasVia = false;
        if (prev >= 0) {
          const prevLayer = (prev / layerSize) | 0;
          if (prevLayer === currLayer) {
            const pRem = prev - prevLayer * layerSize;
            const py = (pRem / cols) | 0;
            const px = pRem - py * cols;
            prevDx = cx - px;
            prevDy = cy - py;
          } else {
            prevWasVia = true;
          }
        }

        const layerPref = getLayerPref(currLayer);

        // Cache the 4 cardinal neighbor evaluations so diagonals reuse them (cuts evalCell calls in half: 16 -> 8!)
        const cRight = cx + 1 <= boxMaxGx ? evalCell(currLayer, cx + 1, cy, false) : -1;
        const cLeft = cx - 1 >= boxMinGx ? evalCell(currLayer, cx - 1, cy, false) : -1;
        const cDown = cy + 1 <= boxMaxGy ? evalCell(currLayer, cx, cy + 1, false) : -1;
        const cUp = cy - 1 >= boxMinGy ? evalCell(currLayer, cx, cy - 1, false) : -1;

        for (let d = 0; d < 8; d++) {
          const dir = DIRS[d];
          const nx = cx + dir.dx;
          const ny = cy + dir.dy;
          if (nx < boxMinGx || nx > boxMaxGx || ny < boxMinGy || ny > boxMaxGy) continue;
          if (directionalRoutingRegions.length && !isRegionalTraceDirectionAllowed(
            directionalRoutingRegions, toWorldX(cx), toWorldY(cy), toWorldX(nx), toWorldY(ny)
          )) continue;

          let extra: number;
          if (d === 0) extra = cRight;
          else if (d === 1) extra = cLeft;
          else if (d === 2) extra = cDown;
          else if (d === 3) extra = cUp;
          else {
            const cA = dir.dx > 0 ? cRight : cLeft;
            const cB = dir.dy > 0 ? cDown : cUp;
            if (cA < 0 || cB < 0) continue;
            const diagExtra = evalCell(currLayer, nx, ny, false);
            if (diagExtra < 0) continue;
            extra = diagExtra + (cA + cB) * 0.5;
          }
          if (extra < 0) continue;

          const nIdx = currLayer * layerSize + ny * cols + nx;
          if (closedToken[nIdx] === searchEpoch) continue;

          if (taskRules.noRightAngles && prev >= 0 && (prevDx !== 0 || prevDy !== 0)) {
            const turnDot = prevDx * dir.dx + prevDy * dir.dy;
            if (turnDot <= 0 && goalToken[nIdx] !== searchEpoch) continue;
          }

          let stepCost = dir.baseCost;
          if (!taskRules.noRightAngles && !taskRules.diffPair) {
            // Strong Manhattan highways in Phase 1; relax non-preferred direction cost in strict Phase 2 recovery
            // so the last stubborn nets can snake cleanly through open same-layer gaps without extra vias!
            const nonPrefOrth = allowSharing ? 2.65 : 1.22;
            const nonPrefDiag = allowSharing ? 1.85 : 1.12;
            if (layerPref === '-' && dir.dy !== 0) {
              stepCost *= dir.dx === 0 ? nonPrefOrth : nonPrefDiag;
            } else if (layerPref === '|' && dir.dx !== 0) {
              stepCost *= dir.dy === 0 ? nonPrefOrth : nonPrefDiag;
            }
          }
          if (prev >= 0 && !prevWasVia && (prevDx !== dir.dx || prevDy !== dir.dy)) {
            const previousLength = Math.hypot(prevDx, prevDy);
            const nextLength = Math.hypot(dir.dx, dir.dy);
            const cosine = (prevDx * dir.dx + prevDy * dir.dy) / (previousLength * nextLength);
            stepCost += 0.95 * (1 - cosine);
          }

          const tentativeG = currG + stepCost + extra;
          if (visitedToken[nIdx] !== searchEpoch || tentativeG < gScore[nIdx]) {
            visitedToken[nIdx] = searchEpoch;
            gScore[nIdx] = tentativeG;
            parentCell[nIdx] = curr;
            heapPush(nIdx, tentativeG + computeHeuristic(nx, ny) * hWeight);
          }
        }

        // Via transitions to ANY other usable active layer (skip redundant back-to-back via at same cell)
        if (!forbidVias && !prevWasVia && numLayers >= 2) {
          const cFromVia = evalCell(currLayer, cx, cy, false);
          if (cFromVia >= 0) {
            const bodyPen = computeViaBodyPenaltyAt(cx, cy);
            if (bodyPen >= 0) {
              const currIsEscapeOnly = (taskAllowedMask & (1 << currLayer)) === 0;
              for (let otherLayer = 0; otherLayer < numLayers; otherLayer++) {
                if (otherLayer === currLayer) continue;
                const otherBit = 1 << otherLayer;
                if (!((taskAllowedMask | endEscapeMask) & otherBit)) continue;
                const viaIdx = otherLayer * layerSize + cy * cols + cx;
                if (closedToken[viaIdx] === searchEpoch) continue;
                const cToVia = evalCell(otherLayer, cx, cy, false);
                if (cToVia < 0) continue;
                const viaExtra = Math.max(bodyPen, cFromVia + cToVia);
                const transitionCost =
                  currIsEscapeOnly && (taskAllowedMask & otherBit) !== 0
                    ? Math.max(3, effViaCost * 0.45)
                    : effViaCost * taskViaMult;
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
    const steinerEnd = steinerSnapMap.get(goalIdx);
    const finalEndPt = steinerEnd || { x: task.x2, y: task.y2 };

    // Snap near-pad grid vertices onto the exact SMD/TH pad axial centerline so fine-pitch pads (e.g. 0.5-0.65mm USB J1)
    // are entered dead-center between adjacent pads rather than off-axis on a shifted grid line.
    if (!steinerStart && pathNodes.length >= 2) {
      const l0 = pathNodes[0].layerIdx;
      for (let i = 0; i < Math.min(3, pathNodes.length - 1); i++) {
        if (pathNodes[i].layerIdx !== l0) break;
        const dx = Math.abs(pathNodes[i].x - finalStartPt.x);
        const dy = Math.abs(pathNodes[i].y - finalStartPt.y);
        if (startPadRx >= startPadRy && dx <= startPadRx + step * 1.25 && dy <= Math.max(startPadRy, step * 0.75)) {
          pathNodes[i].y = finalStartPt.y;
        } else if (startPadRy > startPadRx && dy <= startPadRy + step * 1.25 && dx <= Math.max(startPadRx, step * 0.75)) {
          pathNodes[i].x = finalStartPt.x;
        }
      }
    }
    if (!steinerEnd && pathNodes.length >= 2) {
      const lEnd = pathNodes[pathNodes.length - 1].layerIdx;
      for (let i = pathNodes.length - 1; i >= Math.max(1, pathNodes.length - 3); i--) {
        if (pathNodes[i].layerIdx !== lEnd) break;
        const dx = Math.abs(pathNodes[i].x - finalEndPt.x);
        const dy = Math.abs(pathNodes[i].y - finalEndPt.y);
        if (endPadRx >= endPadRy && dx <= endPadRx + step * 1.25 && dy <= Math.max(endPadRy, step * 0.75)) {
          pathNodes[i].y = finalEndPt.y;
        } else if (endPadRy > endPadRx && dy <= endPadRy + step * 1.25 && dx <= Math.max(endPadRx, step * 0.75)) {
          pathNodes[i].x = finalEndPt.x;
        }
      }
    }

    const wires: EagleWire[] = [];
    const vias: EagleVia[] = [];
    let segStart = pathNodes[0];
    let prevNode = pathNodes[0];
    let segCounter = 0;

    const pushSeg = (a: { layerIdx: number; x: number; y: number }, b: { layerIdx: number; x: number; y: number }) => {
      if (Math.hypot(b.x - a.x, b.y - a.y) < 0.005) return;
      wires.push(...applyRegionalWidths(workingBoard, {
        id: `ar_${runStamp}_${task.id}_${attemptTag}_${segCounter++}`,
        x1: Number(a.x.toFixed(4)),
        y1: Number(a.y.toFixed(4)),
        x2: Number(b.x.toFixed(4)),
        y2: Number(b.y.toFixed(4)),
        width: requestedWidth,
        layer: activeLayers[a.layerIdx],
      }));
    };

    // Emit short pad-center/Steiner micro-snap to the first grid vertex so grid runs never skew off-axis
    if (Math.hypot(finalStartPt.x - pathNodes[0].x, finalStartPt.y - pathNodes[0].y) >= 0.005) {
      pushSeg({ layerIdx: pathNodes[0].layerIdx, x: finalStartPt.x, y: finalStartPt.y }, pathNodes[0]);
    }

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
      if (!isCollinear) {
        pushSeg(segStart, prevNode);
        segStart = prevNode;
      }
      prevNode = curr;
    }
    pushSeg(segStart, prevNode);

    const lastNode = pathNodes[pathNodes.length - 1];
    if (Math.hypot(finalEndPt.x - lastNode.x, finalEndPt.y - lastNode.y) >= 0.005) {
      pushSeg(lastNode, { layerIdx: lastNode.layerIdx, x: finalEndPt.x, y: finalEndPt.y });
    }

    const { cellsCore, cellsHalo } = rasterizeTrackCells(
      wires,
      vias,
      traceWidth,
      taskRasterClr
    );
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
      if (foreignHalo > 0) return true;
    }
    return false;
  };

  // ============================================================================
  // PHASE 1: PathFinder Negotiated Congestion Rip-Up & Reroute Iterations
  // ============================================================================
  const maxRipupIters =
    cfg.effort === 'ultra' ? 24 : cfg.effort === 'high' ? 18 : cfg.effort === 'medium' ? 14 : 8;
  let presentFactor = 2.6;
  let ripupIterations = 0;

  const emitLiveProgress = (phaseLabel: string, force = false) => {
    if (!onProgress || fine) return;
    const now = performance.now();
    if (!force && now - lastProgressEmitMs < 70) return;
    lastProgressEmitMs = now;

    const sigMap = new Map<string, { wires: EagleWire[]; vias: EagleVia[] }>();
    for (const sig of workingSignals) {
      const sId = sigNameToId.get(sig.name) || -1;
      sigMap.set(sig.name, {
        wires: [...(fixedWiresBySig.get(sId) || [])],
        vias: [...(fixedViasBySig.get(sId) || [])],
      });
    }

    let snapViaCount = 0;
    let snapLengthMm = 0;
    for (const rec of activeRecords.values()) {
      const entry = sigMap.get(rec.sigName);
      if (!entry) continue;
      for (const w of rec.wires) {
        entry.wires.push(w);
        snapLengthMm += Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
      }
      for (const v of rec.vias) {
        entry.vias.push(v);
        snapViaCount++;
      }
    }

    const snapSignals: EagleSignal[] = workingSignals.map((s) => {
      const entry = sigMap.get(s.name);
      return {
        ...s,
        wires: entry ? entry.wires : s.wires,
        vias: entry ? entry.vias : s.vias,
      };
    });

    const snapProject: EagleProject = {
      ...baseProject,
      board: {
        ...workingBoard,
        signals: snapSignals,
      },
    };

    const routedNow = activeRecords.size;
    const unroutedNow = Math.max(0, totalAirwires - routedNow);
    onProgress({
      phaseLabel,
      routedCount: routedNow,
      unroutedCount: unroutedNow,
      totalAirwires,
      viaCount: snapViaCount,
      totalLengthMm: Number(snapLengthMm.toFixed(1)),
      ripupIterations,
      elapsedMs: Math.max(1, Math.round(now - variantStartMs)),
      project: snapProject,
    });
  };

  // Detect whether a routed track's Steiner T-junction endpoint was orphaned when a trunk track moved
  const hasOrphanedSteinerAnchor = (rec: RoutedTrackRecord, task: ConnectionTask): boolean => {
    const isAnchorValid = (pt: { x:number;y:number }, origX:number, origY:number, origMask:number):boolean => {
      let mask=0;
      for(const w of rec.wires) if(pointToSegmentDist(pt.x,pt.y,w.x1,w.y1,w.x2,w.y2)<=w.width/2+0.0005) {
        const idx=layerNumToIdx.get(w.layer); if(idx!==undefined)mask|=1<<idx;
      }
      for(const v of rec.vias)if(Math.hypot(pt.x-v.x,pt.y-v.y)<=v.diameter/2+0.0005)mask|=allLayersMask;
      if(!mask)return false;
      if((mask&origMask)&&Math.hypot(pt.x-origX,pt.y-origY)<=0.0005)return true;
      if(padObstacles.some(p=>p.sigId===rec.sigId&&(p.layerMask&mask)&&obstaclePointDistance(p,pt.x,pt.y)<=rec.width/2+0.0005))return true;
      const connectedTo = (w:EagleWire) => {
        const idx=layerNumToIdx.get(w.layer);
        return idx!==undefined&&(mask&(1<<idx))&&pointToSegmentDist(pt.x,pt.y,w.x1,w.y1,w.x2,w.y2)<=(rec.width+w.width)/2+0.0005;
      };
      if((fixedWiresBySig.get(rec.sigId)||[]).some(connectedTo))return true;
      if((fixedViasBySig.get(rec.sigId)||[]).some(v=>Math.hypot(pt.x-v.x,pt.y-v.y)<=(rec.width+v.diameter)/2+0.0005))return true;
      for(const other of recordsBySigId.get(rec.sigId)||[]){
        if(other.id===rec.id)continue;
        if(other.wires.some(connectedTo)||other.vias.some(v=>Math.hypot(pt.x-v.x,pt.y-v.y)<=(rec.width+v.diameter)/2+0.0005))return true;
      }
      return false;
    };
    return !isAnchorValid(rec.startPt,task.x1,task.y1,task.startMask)||!isAnchorValid(rec.endPt,task.x2,task.y2,task.endMask);
  };

  // Initial pass (iteration 0): use PathFinder with presentFactor=2.2 so non-blocked nets
  // automatically claim 100% conflict-free channels in a single pass while blocked nets cross
  // blockers in <500 expansions instead of flood-filling 55,000 cells!
  let pass0Idx = 0;
  for (const task of orderedTasks) {
    pass0Idx++;
    const desiredW = getDesiredTraceWidth(task.sigName, task.isPower);
    const hasExplicitWidth = Boolean(task.rules.hasOverride || task.rules.hasExplicitClass || task.rules.diffPair);
    const backboneTask = spec.ordering === 'backbone-first' &&
      Math.min(Math.abs(task.x2 - task.x1), Math.abs(task.y2 - task.y1)) <= step * 0.6;
    let rec = backboneTask ? routeTaskAStar(task, false, presentFactor, desiredW, 'i0b') : null;
    if (!rec) rec = routeTaskAStar(task, true, presentFactor, desiredW, 'i0');
    if (!rec && !hasExplicitWidth && desiredW > signalTraceWidth) {
      rec = routeTaskAStar(task, true, presentFactor, signalTraceWidth, 'i0f');
    }
    if (rec) {
      activeRecords.set(task.id, rec);
      stampTrackDynamic(rec);
    }
    emitLiveProgress(`Pass 1 (${pass0Idx}/${orderedTasks.length})`);
  }
  emitLiveProgress(`Pass 1 (${activeRecords.size}/${orderedTasks.length})`, true);

  // Negotiated congestion rip-up & reroute iterations
  const histVisitToken = new Int32Array(totalCells);
  let histEpoch = 0;

  for (let iter = 1; iter <= maxRipupIters; iter++) {
    const conflictedTasks: ConnectionTask[] = [];
    const unroutedTasks: ConnectionTask[] = [];

    for (const task of orderedTasks) {
      const rec = activeRecords.get(task.id);
      if (!rec) {
        unroutedTasks.push(task);
      } else if (recordHasConflict(rec) || hasOrphanedSteinerAnchor(rec, task)) {
        conflictedTasks.push(task);
      }
    }

    if (conflictedTasks.length === 0 && unroutedTasks.length === 0) {
      break; // 100% converged, zero conflicts!
    }

    ripupIterations = iter;
    emitLiveProgress(`Rip-Up #${iter}/${maxRipupIters} (${conflictedTasks.length} kolizí)`);

    // Update PathFinder historical congestion penalties incrementally ONLY on cells touched by conflicted tracks!
    histEpoch++;
    for (let ti = 0; ti < conflictedTasks.length; ti++) {
      const rec = activeRecords.get(conflictedTasks[ti].id);
      if (!rec) continue;
      for (let ci = 0; ci < rec.cellsHalo.length; ci++) {
        const idx = rec.cellsHalo[ci];
        if (histVisitToken[idx] === histEpoch) continue;
        histVisitToken[idx] = histEpoch;
        const dCore = distinctDynCoreNets(idx);
        if (dCore > 1) {
          historyCost[idx] = Math.min(90, historyCost[idx] + 2.4 * (dCore - 1));
        } else {
          const dHalo = distinctDynHaloNets(idx);
          if (dHalo > 1) {
            historyCost[idx] = Math.min(48, historyCost[idx] + 0.9 * (dHalo - 1));
          }
        }
      }
    }

    presentFactor = Math.min(60, presentFactor * 1.55);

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
      const hasExplicitWidth = Boolean(task.rules.hasOverride || task.rules.hasExplicitClass || task.rules.diffPair);
      // In final 2 iterations, try strict conflict-free first before falling back to high-cost sharing
      let nextRec =
        iter >= maxRipupIters - 1
          ? routeTaskAStar(task, false, presentFactor, desiredW, `i${iter}s`)
          : null;
      if (!nextRec) {
        nextRec = routeTaskAStar(task, true, presentFactor, desiredW, `i${iter}`);
      }
      if (!nextRec && !hasExplicitWidth && desiredW > signalTraceWidth) {
        nextRec = routeTaskAStar(task, true, presentFactor, signalTraceWidth, `i${iter}f`);
      }

      if (nextRec) {
        activeRecords.set(task.id, nextRec);
        stampTrackDynamic(nextRec);
      }
      emitLiveProgress(`Rip-Up #${iter}/${maxRipupIters}`);
    }
  }

  // ============================================================================
  // PHASE 2: Strict Zero-Conflict Legalization & Multi-Round Targeted Blocker Rip-Up
  // ============================================================================
  emitLiveProgress('Legalizace & čištění kolizí', true);
  // Remove any remaining tracks that still overlap a foreign track or lost their Steiner anchor
  const remainingUnrouted: ConnectionTask[] = [];
  for (const task of orderedTasks) {
    const rec = activeRecords.get(task.id);
    if (!rec) {
      remainingUnrouted.push(task);
    } else if (recordHasConflict(rec) || hasOrphanedSteinerAnchor(rec, task)) {
      unstampTrackDynamic(rec);
      activeRecords.delete(task.id);
      remainingUnrouted.push(task);
    }
  }

  // Try strict conflict-free routing for all remaining unrouted tasks (short-first clears tight pin escapes!)
  remainingUnrouted.sort((a, b) => a.length - b.length);
  let stillFailed: ConnectionTask[] = [];
  for (const task of remainingUnrouted) {
    const desiredW = getDesiredTraceWidth(task.sigName, task.isPower);
    const hasExplicitWidth = Boolean(task.rules.hasOverride || task.rules.hasExplicitClass || task.rules.diffPair);
    let rec = routeTaskAStar(task, false, 1, desiredW, 'leg');
    if (!rec && !hasExplicitWidth && desiredW > signalTraceWidth) {
      rec = routeTaskAStar(task, false, 1, signalTraceWidth, 'legf');
    }
    if (rec) {
      activeRecords.set(task.id, rec);
      stampTrackDynamic(rec);
    } else {
      stillFailed.push(task);
    }
  }

  // Multi-Round Targeted Blocker Rip-Up: for each still-blocked airwire, probe which 1..8 routed nets block it,
  // temporarily rip them up, route the blocked net strictly, then re-route the blockers strictly!
  const taskById = new Map<string, ConnectionTask>();
  for (const t of tasks) taskById.set(t.id, t);

  const maxBlockerRounds = cfg.effort === 'low' ? 2 : 3;
  const maxBlockersAllowed = cfg.effort === 'low' ? 7 : 9;
  for (let bRound = 0; bRound < maxBlockerRounds && stillFailed.length > 0; bRound++) {
    let roundProgress = 0;
    const nextStillFailed: ConnectionTask[] = [];
    const maxTargetedAttempts =
      cfg.effort === 'low' ? Math.max(stillFailed.length, 48) : Math.max(stillFailed.length * 2, 160);

    for (let fi = 0; fi < stillFailed.length; fi++) {
      const blockedTask = stillFailed[fi];
      if (fi >= maxTargetedAttempts) {
        nextStillFailed.push(blockedTask);
        continue;
      }

      const blockedDesiredW = getDesiredTraceWidth(blockedTask.sigName, blockedTask.isPower);
      const blockedHasExplicitW = Boolean(
        blockedTask.rules.hasOverride || blockedTask.rules.hasExplicitClass || blockedTask.rules.diffPair
      );

      // Quick strict re-try first (previous blocker moves in this round often open a free corridor!)
      if (bRound > 0 || roundProgress > 0) {
        const directRec =
          routeTaskAStar(blockedTask, false, 1, blockedDesiredW, `tbd${bRound}_${fi}`) ||
          (!blockedHasExplicitW && blockedDesiredW > signalTraceWidth
            ? routeTaskAStar(blockedTask, false, 1, signalTraceWidth, `tbd${bRound}_${fi}f`)
            : null);
        if (directRec) {
          activeRecords.set(directRec.id, directRec);
          stampTrackDynamic(directRec);
          roundProgress++;
          emitLiveProgress(`Blocker Rip-Up (${activeRecords.size}/${orderedTasks.length})`);
          continue;
        }
      }

      // Probe path using soft sharing to discover exact blocking nets
      const probe =
        routeTaskAStar(blockedTask, true, 14 + bRound * 8, blockedDesiredW, `probe${bRound}_${fi}`) ||
        (!blockedHasExplicitW && blockedDesiredW > signalTraceWidth
          ? routeTaskAStar(blockedTask, true, 14 + bRound * 8, signalTraceWidth, `probe${bRound}_${fi}f`)
          : null);
      if (!probe) {
        nextStillFailed.push(blockedTask);
        continue;
      }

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
          if (blockerIds.length > maxBlockersAllowed) break;
        }
      }

      if (blockerIds.length === 0 || blockerIds.length > maxBlockersAllowed) {
        nextStillFailed.push(blockedTask);
        continue;
      }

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

      // Attempt to route blockedTask strictly at its configured width first, then signal width if allowed
      const newBlockedRec =
        routeTaskAStar(blockedTask, false, 1, blockedDesiredW, `tb${bRound}_${fi}`) ||
        (!blockedHasExplicitW && blockedDesiredW > signalTraceWidth
          ? routeTaskAStar(blockedTask, false, 1, signalTraceWidth, `tb${bRound}_${fi}f`)
          : null);
      if (!newBlockedRec) {
        // Restore blockers
        for (const sb of savedBlockers) {
          activeRecords.set(sb.id, sb);
          stampTrackDynamic(sb);
        }
        nextStillFailed.push(blockedTask);
        continue;
      }

      activeRecords.set(newBlockedRec.id, newBlockedRec);
      stampTrackDynamic(newBlockedRec);

      // Re-route every displaced blocker strictly!
      const reroutedBlockers: RoutedTrackRecord[] = [];
      let allRestored = true;
      for (const sb of savedBlockers) {
        const bTask = taskById.get(sb.id);
        if (!bTask) {
          allRestored = false;
          break;
        }
        const bHasExplicitW = Boolean(bTask.rules.hasOverride || bTask.rules.hasExplicitClass || bTask.rules.diffPair);
        const nextB =
          routeTaskAStar(bTask, false, 1, sb.width, `tbr${bRound}_${fi}`) ||
          (!bHasExplicitW && sb.width > signalTraceWidth
            ? routeTaskAStar(bTask, false, 1, signalTraceWidth, `tbr${bRound}_${fi}f`)
            : null);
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
        nextStillFailed.push(blockedTask);
      } else {
        ripupIterations++;
        roundProgress++;
        emitLiveProgress(`Blocker Rip-Up (${activeRecords.size}/${orderedTasks.length})`);
      }
    }

    stillFailed = nextStillFailed;
    if (roundProgress === 0) break;
  }

  // ============================================================================
  // PHASE 3: Exact Geometric Zero-Crossing Guard + Post-Route 45° Optimizer (All 1..16 Layers)
  // ============================================================================
  emitLiveProgress('45° Optimalizace & Stínění', true);
  const allCommittedWiresByLayer = new Map<number, Array<{ sigId: number; w: EagleWire }>>();
  for (let l = 1; l <= 16; l++) allCommittedWiresByLayer.set(l, []);
  const allCommittedVias: Array<{ sigId: number; v: EagleVia }> = [];

  // Wire & via spatial hashes (reuses 4mm SH_CELL / shKey / padHash built above)
  const wireHashByLayer = new Map<number, Map<number, Array<{ sigId: number; w: EagleWire }>>>();
  for (let l = 1; l <= 16; l++) wireHashByLayer.set(l, new Map());
  const viaHash = new Map<number, Array<{ sigId: number; v: EagleVia }>>();

  const insertWireHash = (entry: { sigId: number; w: EagleWire }) => {
    const lMap = wireHashByLayer.get(entry.w.layer);
    if (!lMap) return;
    const hw = (entry.w.width || signalTraceWidth) / 2;
    const bx0 = Math.floor((Math.min(entry.w.x1, entry.w.x2) - hw) / SH_CELL);
    const bx1 = Math.floor((Math.max(entry.w.x1, entry.w.x2) + hw) / SH_CELL);
    const by0 = Math.floor((Math.min(entry.w.y1, entry.w.y2) - hw) / SH_CELL);
    const by1 = Math.floor((Math.max(entry.w.y1, entry.w.y2) + hw) / SH_CELL);
    for (let by = by0; by <= by1; by++) {
      for (let bx = bx0; bx <= bx1; bx++) {
        const k = shKey(bx, by);
        let b = lMap.get(k);
        if (!b) {
          b = [];
          lMap.set(k, b);
        }
        b.push(entry);
      }
    }
  };

  const removeWiresFromHash = (layer: number, removedIds: Set<string>) => {
    const lMap = wireHashByLayer.get(layer);
    if (!lMap || removedIds.size === 0) return;
    for (const [k, b] of lMap.entries()) {
      let hasAny = false;
      for (let i = 0; i < b.length; i++) {
        if (removedIds.has(b[i].w.id)) {
          hasAny = true;
          break;
        }
      }
      if (hasAny) {
        lMap.set(
          k,
          b.filter((x) => !removedIds.has(x.w.id))
        );
      }
    }
  };

  const insertViaHash = (entry: { sigId: number; v: EagleVia }) => {
    const vr = (entry.v.diameter || cfg.viaDiameterMm) / 2;
    const bx0 = Math.floor((entry.v.x - vr) / SH_CELL);
    const bx1 = Math.floor((entry.v.x + vr) / SH_CELL);
    const by0 = Math.floor((entry.v.y - vr) / SH_CELL);
    const by1 = Math.floor((entry.v.y + vr) / SH_CELL);
    for (let by = by0; by <= by1; by++) {
      for (let bx = bx0; bx <= bx1; bx++) {
        const k = shKey(bx, by);
        let b = viaHash.get(k);
        if (!b) {
          b = [];
          viaHash.set(k, b);
        }
        b.push(entry);
      }
    }
  };

  const removeViasFromHash = (removedIds: Set<string>) => {
    if (removedIds.size === 0) return;
    for (const [k, b] of viaHash.entries()) {
      let hasAny = false;
      for (let i = 0; i < b.length; i++) {
        if (removedIds.has(b[i].v.id)) {
          hasAny = true;
          break;
        }
      }
      if (hasAny) {
        viaHash.set(
          k,
          b.filter((x) => !removedIds.has(x.v.id))
        );
      }
    }
  };

  for (const [sId, wList] of fixedWiresBySig.entries()) {
    for (const w of wList) {
      if (w.layer >= 1 && w.layer <= 16) {
        const e = { sigId: sId, w };
        allCommittedWiresByLayer.get(w.layer)!.push(e);
        insertWireHash(e);
      }
    }
  }
  for (const [sId, vList] of fixedViasBySig.entries()) {
    for (const v of vList) {
      const e = { sigId: sId, v };
      allCommittedVias.push(e);
      insertViaHash(e);
    }
  }

  // Exact geometric clearance check for a single segment on any copper layer 1..16 (Spatial-Hash accelerated)
  const octagonAllowance = (p: PadObstacle) => fine ? octagonRoutingMargin(p) : 0;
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
    if (directionalRoutingRegions.length && !isRegionalTraceDirectionAllowed(directionalRoutingRegions, x1, y1, x2, y2)) return false;
    if (mainOutline) {
      const startInside = pointInPolygon(x1, y1, mainOutline);
      const endInside = pointInPolygon(x2, y2, mainOutline);
      if (!startInside || !endInside) return false;
      for (const ring of mainOutline) {
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          if (segmentToSegmentDist(x1, y1, x2, y2, ring[j].x, ring[j].y, ring[i].x, ring[i].y) < r + edgeClearance) return false;
        }
      }
    }
    const rulesA = rulesBySigId.get(sigId);
    const sigNameA = rulesA?.signalName || workingSignals[sigId - 1]?.name || '';
    const isGuardMode = strictClearance <= 0.05;
    const minWireDist = Math.max(0.02, strictClearance);
    const aabbMargin = r + Math.max(minWireDist, 1.6);
    const segMinX = Math.min(x1, x2) - aabbMargin;
    const segMaxX = Math.max(x1, x2) + aabbMargin;
    const segMinY = Math.min(y1, y2) - aabbMargin;
    const segMaxY = Math.max(y1, y2) + aabbMargin;

    const bx0 = Math.floor(segMinX / SH_CELL);
    const bx1 = Math.floor(segMaxX / SH_CELL);
    const by0 = Math.floor(segMinY / SH_CELL);
    const by1 = Math.floor(segMaxY / SH_CELL);

    const lHash = wireHashByLayer.get(layer);
    if (lHash) {
      for (let by = by0; by <= by1; by++) {
        for (let bx = bx0; bx <= bx1; bx++) {
          const bucket = lHash.get(shKey(bx, by));
          if (!bucket) continue;
          for (let i = 0; i < bucket.length; i++) {
            const fw = bucket[i];
            if (fw.sigId === sigId) continue;
            const wObj = fw.w;
            if (
              Math.max(wObj.x1, wObj.x2) < segMinX ||
              Math.min(wObj.x1, wObj.x2) > segMaxX ||
              Math.max(wObj.y1, wObj.y2) < segMinY ||
              Math.min(wObj.y1, wObj.y2) > segMaxY
            ) {
              continue;
            }
            const d = segmentToSegmentDist(x1, y1, x2, y2, wObj.x1, wObj.y1, wObj.x2, wObj.y2);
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
              const isShieldPair =
                /^(GND|AGND|RF_GND)$/i.test(rulesA?.signalName || '') ||
                /^(GND|AGND|RF_GND)$/i.test(rulesB?.signalName || '');
              const clrA = isShieldPair ? rulesA?.clearanceMm || 0 : rulesA?.effectiveClearanceMm || rulesA?.clearanceMm || 0;
              const clrB = isShieldPair ? rulesB?.clearanceMm || 0 : rulesB?.effectiveClearanceMm || rulesB?.clearanceMm || 0;
              const classPairClr =
                rulesA && rulesB
                  ? getClassPairClearanceMm(baseProject, rulesA.netClassId, rulesB.netClassId, wireWireClr)
                  : wireWireClr;
              effClr = isGuardMode
                ? minWireDist * 0.55
                : Math.max(minWireDist, clrA, clrB, classPairClr);
            }
            const req = r + (wObj.width || signalTraceWidth) / 2 + effClr + (isGuardMode ? 0 : 0.006);
            if (d < req) return false;
          }
        }
      }
    }

    const lIdx = layerNumToIdx.get(layer);
    const layerBit = lIdx !== undefined ? 1 << lIdx : 0;
    for (let by = by0; by <= by1; by++) {
      for (let bx = bx0; bx <= bx1; bx++) {
        const pBucket = padHash.get(shKey(bx, by));
        if (pBucket) {
          for (let i = 0; i < pBucket.length; i++) {
            const p = pBucket[i];
            if (p.sigId === sigId || (layerBit !== 0 && !(p.layerMask & layerBit))) continue;
            if (p.x + p.rx < segMinX || p.x - p.rx > segMaxX || p.y + p.ry < segMinY || p.y - p.ry > segMaxY) {
              continue;
            }
            const basePadClr = p.kind === 'hole' ? drillClr : p.kind === 'smd' ? smdWireClr : wirePadClr;
            const rulesP = p.sigId > 0 ? rulesBySigId.get(p.sigId) : undefined;
            const classPadClr =
              p.kind !== 'hole' && rulesA && rulesP
                ? getClassPairClearanceMm(baseProject, rulesA.netClassId, rulesP.netClassId, basePadClr)
                : basePadClr;
            const reqPadClr = isGuardMode ? 0.008 : Math.max(0.12, Math.max(minWireDist, classPadClr)) + 0.006;
            const d = obstacleSegmentDistance(p, x1, y1, x2, y2) - octagonAllowance(p);
            if (d < r + reqPadClr) return false;
          }
        }
        const vBucket = viaHash.get(shKey(bx, by));
        if (vBucket) {
          for (let i = 0; i < vBucket.length; i++) {
            const fv = vBucket[i];
            if (fv.sigId === sigId) continue;
            if (fv.v.x < segMinX || fv.v.x > segMaxX || fv.v.y < segMinY || fv.v.y > segMaxY) continue;
            const rulesV = rulesBySigId.get(fv.sigId);
            const classViaClr =
              rulesA && rulesV
                ? getClassPairClearanceMm(baseProject, rulesA.netClassId, rulesV.netClassId, wireViaClr)
                : wireViaClr;
            const reqViaClr = isGuardMode ? 0.012 : Math.max(0.12, Math.max(minWireDist, classViaClr)) + 0.006;
            const d = pointToSegmentDist(fv.v.x, fv.v.y, x1, y1, x2, y2);
            if (d < r + (fv.v.diameter || cfg.viaDiameterMm) / 2 + reqViaClr) return false;
          }
        }
      }
    }

    if (restrictZones.length > 0) {
      const rMargin = r + minWireDist * 0.25;
      for (let i = 0; i < restrictZones.length; i++) {
        const z = restrictZones[i];
        const blocks = z.layer === 46 ? true : layer === 1 ? z.blocksTop : layer === 16 ? z.blocksBottom : false;
        if (!blocks) continue;
        if (z.layer === 46 && z.platedSlotSignal && z.platedSlotSignal === sigNameA) continue;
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
        if (isSegmentClean(pA.x, pA.y, pB.x, pB.y, layer, width, sigId, Math.max(0.08, clr))) {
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

  const branchAnchorsBySigId = new Map<number, { x: number; y: number }[]>();

  const smoothSingleLayerChain = (
    pts: { x: number; y: number }[],
    layer: number,
    width: number,
    sigId: number,
    noRightAngles = false
  ): { x: number; y: number }[] => {
    if (pts.length <= 2) return pts;
    const anchors = branchAnchorsBySigId.get(sigId);
    if (anchors && anchors.length > 0) {
      for (let m = 1; m < pts.length - 1; m++) {
        const pm = pts[m];
        if (anchors.some((anc) => Math.hypot(pm.x - anc.x, pm.y - anc.y) < 0.06)) {
          const left = smoothSingleLayerChain(pts.slice(0, m + 1), layer, width, sigId, noRightAngles);
          const right = smoothSingleLayerChain(pts.slice(m), layer, width, sigId, noRightAngles);
          return [...left, ...right.slice(1)];
        }
      }
    }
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
    const recRules = rulesBySigId.get(rec.sigId);
    const hasExplicitRecW = Boolean(recRules && (recRules.hasOverride || recRules.hasExplicitClass || recRules.diffPair));
    if (!geometricallySafe && !hasExplicitRecW && effectiveWidth > signalTraceWidth) {
      effectiveWidth = signalTraceWidth;
      geometricallySafe = true;
      for (const w of rec.wires) {
        if (!isSegmentClean(w.x1, w.y1, w.x2, w.y2, w.layer, effectiveWidth, rec.sigId, 0.04)) {
          geometricallySafe = false;
          break;
        }
      }
    }
    if (geometricallySafe && mainOutline) {
      for (const via of rec.vias) {
        if (!pointInPolygon(via.x, via.y, mainOutline) ||
            distToPolygonEdges(via.x, via.y, mainOutline) < via.diameter / 2 + edgeClearance) {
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
      const e = { sigId: rec.sigId, w };
      allCommittedWiresByLayer.get(w.layer)?.push(e);
      insertWireHash(e);
    }
    for (const v of vias) {
      const e = { sigId: rec.sigId, v };
      allCommittedVias.push(e);
      insertViaHash(e);
    }
    routedCount++;
  }

  for (const p of padObstacles) {
    if (p.sigId <= 0) continue;
    let list = branchAnchorsBySigId.get(p.sigId);
    if (!list) {
      list = [];
      branchAnchorsBySigId.set(p.sigId, list);
    }
    list.push({ x: p.x, y: p.y });
  }
  for (const entry of committedRecords) {
    let list = branchAnchorsBySigId.get(entry.rec.sigId);
    if (!list) {
      list = [];
      branchAnchorsBySigId.set(entry.rec.sigId, list);
    }
    if (entry.wires.length > 0) {
      const firstW = entry.wires[0];
      const lastW = entry.wires[entry.wires.length - 1];
      list.push({ x: firstW.x1, y: firstW.y1 }, { x: lastW.x2, y: lastW.y2 });
    }
    for (const v of entry.vias) {
      list.push({ x: v.x, y: v.y });
    }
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

    // Redundant Via Pruning (never collapses an assigned inner-layer run or a run with a Steiner T-junction branch!)
    const sigAnchors = branchAnchorsBySigId.get(rec.sigId) || [];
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
          // Do not collapse midRun if a Steiner T-junction branch attaches to the interior of midRun!
          let hasInteriorBranch = false;
          for (let k = 0; k < midRun.pts.length - 1 && !hasInteriorBranch; k++) {
            const a = midRun.pts[k];
            const b = midRun.pts[k + 1];
            for (let ai = 0; ai < sigAnchors.length; ai++) {
              const anc = sigAnchors[ai];
              if (
                Math.hypot(anc.x - pStart.x, anc.y - pStart.y) > 0.1 &&
                Math.hypot(anc.x - pEnd.x, anc.y - pEnd.y) > 0.1 &&
                pointToSegmentDist(anc.x, anc.y, a.x, a.y, b.x, b.y) <= 0.12
              ) {
                hasInteriorBranch = true;
                break;
              }
            }
          }
          if (hasInteriorBranch) continue;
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
      if (sigAnchors.length > 0 && run.pts.length >= 2) {
        const expandedPts: { x: number; y: number }[] = [run.pts[0]];
        for (let k = 0; k < run.pts.length - 1; k++) {
          const a = run.pts[k];
          const b = run.pts[k + 1];
          const segLen = Math.hypot(b.x - a.x, b.y - a.y);
          if (segLen > 0.12) {
            const midHits: Array<{ t: number; pt: { x: number; y: number } }> = [];
            for (const anc of sigAnchors) {
              if (Math.hypot(anc.x - a.x, anc.y - a.y) < 0.06 || Math.hypot(anc.x - b.x, anc.y - b.y) < 0.06) {
                continue;
              }
              if (pointToSegmentDist(anc.x, anc.y, a.x, a.y, b.x, b.y) < 0.08) {
                const t = ((anc.x - a.x) * (b.x - a.x) + (anc.y - a.y) * (b.y - a.y)) / (segLen * segLen);
                if (t > 0.01 && t < 0.99) {
                  midHits.push({ t, pt: { x: anc.x, y: anc.y } });
                }
              }
            }
            midHits.sort((u, v) => u.t - v.t);
            for (const h of midHits) expandedPts.push(h.pt);
          }
          expandedPts.push(b);
        }
        run.pts = expandedPts;
      }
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
      const touchedLayers = new Set(entry.wires.map((w) => w.layer));
      for (const lKey of touchedLayers) {
        const list = allCommittedWiresByLayer.get(lKey);
        if (list) {
          allCommittedWiresByLayer.set(
            lKey,
            list.filter((x) => !oldWireIds.has(x.w.id))
          );
        }
        removeWiresFromHash(lKey, oldWireIds);
      }
      if (oldViaIds.size > 0) {
        for (let vi = allCommittedVias.length - 1; vi >= 0; vi--) {
          if (oldViaIds.has(allCommittedVias[vi].v.id)) allCommittedVias.splice(vi, 1);
        }
        removeViasFromHash(oldViaIds);
      }
      entry.wires = rebuiltWires;
      entry.vias = rebuiltVias;
      for (const w of rebuiltWires) {
        const e = { sigId: rec.sigId, w };
        allCommittedWiresByLayer.get(w.layer)?.push(e);
        insertWireHash(e);
      }
      for (const v of rebuiltVias) {
        const e = { sigId: rec.sigId, v };
        allCommittedVias.push(e);
        insertViaHash(e);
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
  // attempt strict conflict-free routing (including DRC-legal neckdown) directly against the committed board!
  const midAirwires = fine ? [] : computeAirwires(workingBoard, libraries, [], baseProject).filter(
    (aw) => !skippedPolygonSignals.has(aw.signal)
  );
  if (midAirwires.length > 0) {
    // Rebuild dynamic occupancy from the actually committed records so removed/rejected tracks don't block recovery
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
    recordsBySigId.clear();

    for (let ci = 0; ci < committedRecords.length; ci++) {
      const entry = committedRecords[ci];
      const recRules = rulesBySigId.get(entry.rec.sigId);
      const recClassMaxClr = recRules ? getRasterClearanceForClass(recRules.netClassId) : wireWireClr;
      const { cellsCore, cellsHalo } = rasterizeTrackCells(
        entry.wires,
        entry.vias,
        entry.width,
        Math.max(recRules?.effectiveClearanceMm || wireWireClr, recClassMaxClr)
      );
      const committedRec: RoutedTrackRecord = {
        ...entry.rec,
        id: `c_${ci}_${entry.rec.id}`,
        width: entry.width,
        cellsCore,
        cellsHalo,
        wires: entry.wires,
        vias: entry.vias,
      };
      activeRecords.set(committedRec.id, committedRec);
      stampTrackDynamic(committedRec);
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
      if ((cfg.optimizeTraces !== false || sigRules.noRightAngles) && rec.wires.length >= 2) {
        const recRuns: Array<{ layer: number; pts: { x: number; y: number }[] }> = [];
        for (const w of rec.wires) {
          const l = w.layer;
          const last = recRuns[recRuns.length - 1];
          if (last && last.layer === l) last.pts.push({ x: w.x2, y: w.y2 });
          else recRuns.push({ layer: l, pts: [{ x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 }] });
        }
        const smoothedRec: EagleWire[] = [];
        let cwIdx = 0;
        for (const r of recRuns) {
          const cPts =
            cfg.optimizeTraces !== false
              ? smoothSingleLayerChain(r.pts, r.layer, rec.width, sigId, Boolean(sigRules.noRightAngles))
              : chamferSharpCorners(r.pts, r.layer, rec.width, sigId, sigRules.clearanceMm);
          for (let k = 0; k < cPts.length - 1; k++) {
            if (Math.hypot(cPts[k + 1].x - cPts[k].x, cPts[k + 1].y - cPts[k].y) < 0.005) continue;
            smoothedRec.push({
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
        if (smoothedRec.length > 0) finalRecWires = smoothedRec;
      }

      for (const w of finalRecWires) {
        sig.wires.push(w);
        const e = { sigId, w };
        allCommittedWiresByLayer.get(w.layer)?.push(e);
        insertWireHash(e);
        totalLengthMm += Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
      }
      for (const v of rec.vias) {
        sig.vias.push(v);
        const e = { sigId, v };
        allCommittedVias.push(e);
        insertViaHash(e);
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

  // ============================================================================
  // PHASE 5: Automatic RF CPWG Via Fence Stitching & Analog Guard Trace Synthesis
  // ============================================================================
  const isPointClearForFenceVia = (
    vx: number,
    vy: number,
    viaDia: number,
    fenceSigId: number,
    rfSigId: number,
    minDistFromRfEdge: number
  ): boolean => {
    const r = viaDia / 2;
    if (mainOutline) {
      if (!pointInPolygon(vx, vy, mainOutline)) return false;
      if (distToPolygonEdges(vx, vy, mainOutline) < r + edgeClearance) return false;
    }
    const gx = toGx(vx);
    const gy = toGy(vy);
    if (viaRestrictMask[gy * cols + gx] !== 0) return false;
    if (findViaRoutingRegion(workingBoard, { x: vx, y: vy, diameter: viaDia })) return false;
    if (restrictZones.length > 0) {
      for (let i = 0; i < restrictZones.length; i++) {
        const z = restrictZones[i];
        if ((z.blocksVias || z.blocksTop || z.blocksBottom || z.layer === 46) && pointTouchesRestrictZone(vx, vy, r + 0.15, z)) {
          return false;
        }
      }
    }
    // Check pads across all layers
    for (let i = 0; i < padObstacles.length; i++) {
      const p = padObstacles[i];
      if (p.sigId === fenceSigId) continue;
      const dx = Math.max(0, Math.abs(vx - p.x) - p.rx);
      const dy = Math.max(0, Math.abs(vy - p.y) - p.ry);
      if (Math.hypot(dx, dy) < r + clearance + 0.12) return false;
    }
    // Check all committed wires on ALL layers (plated via spans 1-16)
    for (const layerWires of allCommittedWiresByLayer.values()) {
      for (let i = 0; i < layerWires.length; i++) {
        const fw = layerWires[i];
        if (fw.sigId === fenceSigId) continue;
        const d = pointToSegmentDist(vx, vy, fw.w.x1, fw.w.y1, fw.w.x2, fw.w.y2);
        const reqClr = fw.sigId === rfSigId ? minDistFromRfEdge : r + (fw.w.width || signalTraceWidth) / 2 + clearance + 0.08;
        if (d < reqClr) return false;
      }
    }
    // Check existing vias (avoid crowding same-net or foreign vias)
    for (let i = 0; i < allCommittedVias.length; i++) {
      const fv = allCommittedVias[i];
      const d = Math.hypot(vx - fv.v.x, vy - fv.v.y);
      const minD =
        fv.sigId === fenceSigId
          ? Math.max(viaDia + 0.35, 0.9)
          : r + (fv.v.diameter || cfg.viaDiameterMm) / 2 + clearance + 0.12;
      if (d < minD) return false;
    }
    return true;
  };

  let fenceViaCounter = 0;
  let guardWireCounter = 0;

  // 5A. RF CPWG Via Fence Stitching
  for (const sig of workingSignals) {
    const rules = rulesBySigName.get(sig.name);
    const rfSigId = sigNameToId.get(sig.name) || -1;
    if (!rules || !rules.viaFenceEnabled || rfSigId <= 0) continue;

    const copperWires = sig.wires.filter((w) => w.layer >= 1 && w.layer <= 16);
    if (copperWires.length === 0) continue;

    const targetFenceNet = rules.viaFenceNet || 'GND';
    const fenceSig =
      workingSignals.find((s) => s.name.toUpperCase() === targetFenceNet.toUpperCase()) ||
      workingSignals.find((s) => /^(GND|AGND|RF_GND)$/i.test(s.name));
    if (!fenceSig) continue;
    const fenceSigId = sigNameToId.get(fenceSig.name) || -1;
    if (fenceSigId <= 0 || fenceSigId === rfSigId) continue;

    const fenceSigRules = rulesBySigName.get(fenceSig.name);
    const minFenceDrill = Math.max(
      workingBoard.drc?.minDrillMm || 0.3,
      fenceSigRules?.viaDrillMm || 0.3,
      rules.viaDrillMm || 0.3
    );
    const fenceViaDrill = Math.max(0.3, minFenceDrill);
    const fenceViaDia = Math.max(fenceViaDrill + 0.25, Math.min(0.75, rules.viaDiameterMm || 0.65));
    const pitch = Math.max(1.2, rules.viaFencePitchMm || 2.5);

    for (const w of copperWires) {
      const segLen = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
      if (segLen < 1.2) continue;
      const ux = (w.x2 - w.x1) / segLen;
      const uy = (w.y2 - w.y1) / segLen;
      const nx = -uy;
      const ny = ux;

      const offsetDist = Math.max(
        w.width / 2 + (rules.coplanarGapMm ?? 0.22) + fenceViaDia / 2 + 0.12,
        w.width / 2 + (rules.viaFenceOffsetMm || 0.85)
      );
      const minRfDist = w.width / 2 + fenceViaDia / 2 + Math.max(0.18, (rules.coplanarGapMm ?? 0.22) * 0.85);
      const margin = Math.min(segLen * 0.25, Math.max(0.55, fenceViaDia * 0.9));
      const usable = segLen - 2 * margin;
      if (usable < 0.2) continue;
      const count = Math.max(1, Math.floor(usable / pitch) + 1);
      const actualStep = count > 1 ? usable / (count - 1) : 0;

      for (let k = 0; k < count; k++) {
        const along = count === 1 ? segLen * 0.5 : margin + k * actualStep;
        const bx = w.x1 + ux * along;
        const by = w.y1 + uy * along;

        for (const side of [-1, 1]) {
          const vx = Number((bx + nx * offsetDist * side).toFixed(4));
          const vy = Number((by + ny * offsetDist * side).toFixed(4));
          if (isPointClearForFenceVia(vx, vy, fenceViaDia, fenceSigId, rfSigId, minRfDist)) {
            const newVia: EagleVia = {
              id: `ar_rfv_${runStamp}_${fenceViaCounter++}`,
              x: vx,
              y: vy,
              drill: fenceViaDrill,
              diameter: fenceViaDia,
              extent: '1-16',
              shape: 'round',
            };
            fenceSig.vias.push(newVia);
            allCommittedVias.push({ sigId: fenceSigId, v: newVia });
            viaCount++;
          }
        }
      }
    }
  }

  // 5B. Analog Low-Noise Guard Traces (continuous mitered flanking AGND/GND copper tracks around sensitive signals)
  for (const sig of workingSignals) {
    const rules = rulesBySigName.get(sig.name);
    const anaSigId = sigNameToId.get(sig.name) || -1;
    if (!rules || !rules.guardTraceEnabled || anaSigId <= 0) continue;

    const copperWires = sig.wires.filter((w) => w.layer >= 1 && w.layer <= 16);
    if (copperWires.length === 0) continue;

    const targetGuardNet = rules.guardTraceNet || 'AGND';
    const guardSig =
      workingSignals.find((s) => s.name.toUpperCase() === targetGuardNet.toUpperCase()) ||
      workingSignals.find((s) => /^(AGND|GND)$/i.test(s.name));
    if (!guardSig) continue;
    const guardSigId = sigNameToId.get(guardSig.name) || -1;
    if (guardSigId <= 0 || guardSigId === anaSigId) continue;

    const guardSigRules = rulesBySigName.get(guardSig.name);
    const guardViaDrill = Math.max(
      workingBoard.drc?.minDrillMm || 0.3,
      guardSigRules?.viaDrillMm || 0.3
    );
    const guardViaDia = Math.max(guardViaDrill + 0.25, 0.6);

    const guardW = Math.max(0.18, Math.min(0.45, rules.guardTraceWidthMm || 0.25));
    const guardGap = Math.max(0.18, rules.guardTraceGapMm || 0.25);

    const isGuardSegSafe = (gx1: number, gy1: number, gx2: number, gy2: number, layer: number): boolean => {
      if (mainOutline) {
        if (!pointInPolygon(gx1, gy1, mainOutline) || !pointInPolygon(gx2, gy2, mainOutline)) return false;
        for (const ring of mainOutline) {
          for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            if (segmentToSegmentDist(gx1, gy1, gx2, gy2, ring[j].x, ring[j].y, ring[i].x, ring[i].y) < guardW / 2 + edgeClearance) return false;
          }
        }
      }
      // Check foreign wires on same layer (allow guardGap to the protected analog net, standard clearance to others)
      const layerWires = allCommittedWiresByLayer.get(layer) || [];
      for (let i = 0; i < layerWires.length; i++) {
        const fw = layerWires[i];
        if (fw.sigId === guardSigId) continue;
        const d = segmentToSegmentDist(gx1, gy1, gx2, gy2, fw.w.x1, fw.w.y1, fw.w.x2, fw.w.y2);
        const minGap = fw.sigId === anaSigId ? guardGap * 0.82 : Math.max(clearance, 0.2);
        if (d < guardW / 2 + (fw.w.width || signalTraceWidth) / 2 + minGap) return false;
      }
      // Check foreign pads on same layer
      const lIdx = layerNumToIdx.get(layer);
      const lBit = lIdx !== undefined ? 1 << lIdx : 0;
      for (let i = 0; i < padObstacles.length; i++) {
        const p = padObstacles[i];
        if (p.sigId === guardSigId || (lBit !== 0 && !(p.layerMask & lBit))) continue;
        const d = obstacleSegmentDistance(p, gx1, gy1, gx2, gy2);
        if (d < guardW / 2 + clearance + 0.12) return false;
      }
      // Check foreign vias
      for (let i = 0; i < allCommittedVias.length; i++) {
        const fv = allCommittedVias[i];
        if (fv.sigId === guardSigId) continue;
        const d = pointToSegmentDist(fv.v.x, fv.v.y, gx1, gy1, gx2, gy2);
        if (d < guardW / 2 + (fv.v.diameter || cfg.viaDiameterMm) / 2 + clearance + 0.08) return false;
      }
      if (restrictZones.length > 0) {
        for (let i = 0; i < restrictZones.length; i++) {
          const z = restrictZones[i];
          const blocks = z.layer === 46 ? true : layer === 1 ? z.blocksTop : layer === 16 ? z.blocksBottom : false;
          if (blocks && segmentTouchesRestrictZone(gx1, gy1, gx2, gy2, guardW / 2 + 0.1, z)) return false;
        }
      }
      return true;
    };

    // Chain contiguous same-layer wires into continuous polylines so Guard Traces have smooth mitered 45° corners!
    const usedWire = new Array<boolean>(copperWires.length).fill(false);
    const polylines: Array<{ layer: number; width: number; pts: { x: number; y: number }[] }> = [];
    for (let i = 0; i < copperWires.length; i++) {
      if (usedWire[i]) continue;
      usedWire[i] = true;
      const w0 = copperWires[i];
      const pts: { x: number; y: number }[] = [
        { x: w0.x1, y: w0.y1 },
        { x: w0.x2, y: w0.y2 },
      ];
      let extended = true;
      while (extended) {
        extended = false;
        for (let j = 0; j < copperWires.length; j++) {
          if (usedWire[j] || copperWires[j].layer !== w0.layer) continue;
          const wj = copperWires[j];
          const head = pts[0];
          const tail = pts[pts.length - 1];
          if (Math.hypot(tail.x - wj.x1, tail.y - wj.y1) < 0.05) {
            pts.push({ x: wj.x2, y: wj.y2 });
            usedWire[j] = true;
            extended = true;
          } else if (Math.hypot(tail.x - wj.x2, tail.y - wj.y2) < 0.05) {
            pts.push({ x: wj.x1, y: wj.y1 });
            usedWire[j] = true;
            extended = true;
          } else if (Math.hypot(head.x - wj.x2, head.y - wj.y2) < 0.05) {
            pts.unshift({ x: wj.x1, y: wj.y1 });
            usedWire[j] = true;
            extended = true;
          } else if (Math.hypot(head.x - wj.x1, head.y - wj.y1) < 0.05) {
            pts.unshift({ x: wj.x2, y: wj.y2 });
            usedWire[j] = true;
            extended = true;
          }
        }
      }
      polylines.push({ layer: w0.layer, width: w0.width || rules.widthMm, pts });
    }

    const computePadAwareTrim = (pt: { x: number; y: number }): number => {
      let reqTrim = 0.85;
      for (let i = 0; i < padObstacles.length; i++) {
        const p = padObstacles[i];
        if (Math.abs(pt.x - p.x) <= p.rx + 0.55 && Math.abs(pt.y - p.y) <= p.ry + 0.55) {
          reqTrim = Math.max(reqTrim, Math.max(p.rx, p.ry) + guardW / 2 + clearance + 0.22);
        }
      }
      return reqTrim;
    };

    for (const poly of polylines) {
      if (poly.pts.length < 2) continue;
      // Trim start and end of the polyline based on the pad radius so the guard rail stops neatly outside component pads
      const startTrim = computePadAwareTrim(poly.pts[0]);
      const endTrim = computePadAwareTrim(poly.pts[poly.pts.length - 1]);
      const trimmedPts = poly.pts.map((p) => ({ ...p }));
      while (trimmedPts.length >= 2) {
        const firstLen = Math.hypot(trimmedPts[1].x - trimmedPts[0].x, trimmedPts[1].y - trimmedPts[0].y);
        if (firstLen > startTrim + 0.3) {
          trimmedPts[0].x += ((trimmedPts[1].x - trimmedPts[0].x) / firstLen) * startTrim;
          trimmedPts[0].y += ((trimmedPts[1].y - trimmedPts[0].y) / firstLen) * startTrim;
          break;
        } else if (trimmedPts.length > 2 && firstLen < startTrim) {
          trimmedPts.shift();
        } else {
          break;
        }
      }
      while (trimmedPts.length >= 2) {
        const lastIdx = trimmedPts.length - 1;
        const lastLen = Math.hypot(
          trimmedPts[lastIdx].x - trimmedPts[lastIdx - 1].x,
          trimmedPts[lastIdx].y - trimmedPts[lastIdx - 1].y
        );
        if (lastLen > endTrim + 0.3) {
          trimmedPts[lastIdx].x -= ((trimmedPts[lastIdx].x - trimmedPts[lastIdx - 1].x) / lastLen) * endTrim;
          trimmedPts[lastIdx].y -= ((trimmedPts[lastIdx].y - trimmedPts[lastIdx - 1].y) / lastLen) * endTrim;
          break;
        } else if (trimmedPts.length > 2 && lastLen < endTrim) {
          trimmedPts.pop();
        } else {
          break;
        }
      }

      // Compute unit normals for each segment in trimmedPts
      const segNormals: { nx: number; ny: number }[] = [];
      let validPoly = true;
      for (let k = 0; k < trimmedPts.length - 1; k++) {
        const dx = trimmedPts[k + 1].x - trimmedPts[k].x;
        const dy = trimmedPts[k + 1].y - trimmedPts[k].y;
        const l = Math.hypot(dx, dy);
        if (l < 0.15) {
          validPoly = false;
          break;
        }
        segNormals.push({ nx: -dy / l, ny: dx / l });
      }
      if (!validPoly || segNormals.length === 0) continue;

      const offset = poly.width / 2 + guardGap + guardW / 2;

      for (const side of [-1, 1]) {
        const offsetPts: { x: number; y: number }[] = [];
        for (let k = 0; k < trimmedPts.length; k++) {
          if (k === 0) {
            const n = segNormals[0];
            offsetPts.push({
              x: trimmedPts[0].x + n.nx * offset * side,
              y: trimmedPts[0].y + n.ny * offset * side,
            });
          } else if (k === trimmedPts.length - 1) {
            const n = segNormals[segNormals.length - 1];
            offsetPts.push({
              x: trimmedPts[k].x + n.nx * offset * side,
              y: trimmedPts[k].y + n.ny * offset * side,
            });
          } else {
            const n1 = segNormals[k - 1];
            const n2 = segNormals[k];
            let bx = n1.nx + n2.nx;
            let by = n1.ny + n2.ny;
            const bLen = Math.hypot(bx, by);
            if (bLen < 1e-4) {
              bx = n1.nx;
              by = n1.ny;
            } else {
              bx /= bLen;
              by /= bLen;
            }
            const cosHalf = Math.max(0.55, bx * n1.nx + by * n1.ny);
            const miterDist = offset / cosHalf;
            offsetPts.push({
              x: trimmedPts[k].x + bx * miterDist * side,
              y: trimmedPts[k].y + by * miterDist * side,
            });
          }
        }

        // Collect contiguous safe segments along offsetPts
        let currentChain: EagleWire[] = [];
        let chainLen = 0;

        const commitGuardChain = () => {
          if (currentChain.length > 0 && chainLen >= 1.1) {
            for (const gw of currentChain) {
              guardSig.wires.push(gw);
              allCommittedWiresByLayer.get(poly.layer)?.push({ sigId: guardSigId, w: gw });
              totalLengthMm += Math.hypot(gw.x2 - gw.x1, gw.y2 - gw.y1);
            }
            const midSeg = currentChain[Math.floor(currentChain.length / 2)];
            const vx = Number(((midSeg.x1 + midSeg.x2) / 2).toFixed(4));
            const vy = Number(((midSeg.y1 + midSeg.y2) / 2).toFixed(4));
            if (
              guardSig.polygons.length > 0 &&
              isPointClearForFenceVia(
                vx,
                vy,
                guardViaDia,
                guardSigId,
                anaSigId,
                poly.width / 2 + guardViaDia / 2 + guardGap * 0.8
              )
            ) {
              const gVia: EagleVia = {
                id: `ar_grv_${runStamp}_${fenceViaCounter++}`,
                x: vx,
                y: vy,
                drill: guardViaDrill,
                diameter: guardViaDia,
                extent: '1-16',
                shape: 'round',
              };
              guardSig.vias.push(gVia);
              allCommittedVias.push({ sigId: guardSigId, v: gVia });
              viaCount++;
            }
          }
          currentChain = [];
          chainLen = 0;
        };

        for (let k = 0; k < offsetPts.length - 1; k++) {
          const a = offsetPts[k];
          const b = offsetPts[k + 1];
          const segL = Math.hypot(b.x - a.x, b.y - a.y);
          if (segL >= 0.4 && isGuardSegSafe(a.x, a.y, b.x, b.y, poly.layer)) {
            currentChain.push({
              id: `ar_grd_${runStamp}_${guardWireCounter++}`,
              x1: Number(a.x.toFixed(4)),
              y1: Number(a.y.toFixed(4)),
              x2: Number(b.x.toFixed(4)),
              y2: Number(b.y.toFixed(4)),
              width: guardW,
              layer: poly.layer,
            });
            chainLen += segL;
          } else {
            commitGuardChain();
          }
        }
        commitGuardChain();
      }
    }
  }

  let finalProject: EagleProject = {
    ...baseProject,
    board: workingBoard,
  };

  // Optional Rounded / Hand-Drawn organic curve post-processing (obstacle-aware, zero new shorts)
  if (cfg.traceStyle === 'rounded' || cfg.traceStyle === 'hand_drawn') {
    onProgress?.({
      phaseLabel:
        cfg.traceStyle === 'hand_drawn'
          ? 'Tvaruji organické ručně kreslené oblouky (Hand-Drawn)...'
          : 'Zaobluji rohy měděných tras (Rounded Arcs)...',
      routedCount,
      unroutedCount: Math.max(0, totalAirwires - routedCount),
      totalAirwires,
      viaCount,
      totalLengthMm: Number(totalLengthMm.toFixed(2)),
      ripupIterations,
      elapsedMs: Math.round(performance.now() - variantStartMs),
      project: finalProject,
    });
    const styled = applyHandDrawnStyleToBoard(
      finalProject,
      libraries,
      cfg,
      cfg.traceStyle,
      cfg.handDrawnCurvature,
      wire => regionalTraceStyle(finalProject.board, wire, cfg.traceStyle) === cfg.traceStyle
    );
    finalProject = {
      ...finalProject,
      board: styled.board,
    };
    totalLengthMm = styled.totalLengthMm;
  }

  // ============================================================================
  // PHASE 6: DRC Verification, Width/Via Sanitizer & Conflict Enforcer
  // ============================================================================
  const preFlightViolations = runRoutingDrc(preExistingProject).filter(
    (v) => v.code !== 'DRC-AIRWIRE'
  );

  const minDrcWidth = Math.max(0.1, finalProject.board.drc?.minTraceWidthMm || 0.15);
  const minDrcDrill = Math.max(0.15, finalProject.board.drc?.minDrillMm || 0.25);
  const minDrcAnnular = Math.max(0.12, finalProject.board.drc?.annularRingMm || 0.15);
  const DRC_TOL = 0.014; // 14 µm margin inside runDrc's 15 µm tolerance

  // Per-signal legal DRC floors (strictly matches runDrc so explicit NetClasses like 'power' are NEVER violated!)
  const getMinLegalWidth = (sigName: string): number => {
    const r = rulesBySigName.get(sigName);
    const hasExplicit = Boolean(r && (r.hasOverride || r.hasExplicitClass || r.diffPair));
    return hasExplicit ? Math.max(minDrcWidth, r!.widthMm) : minDrcWidth;
  };
  const getMinLegalDrill = (sigName: string): number => {
    const r = rulesBySigName.get(sigName);
    const hasExplicit = Boolean(r && (r.hasOverride || r.hasExplicitClass || r.diffPair));
    return hasExplicit ? Math.max(minDrcDrill, r!.viaDrillMm) : minDrcDrill;
  };
  const getMinLegalViaDia = (sigName: string): number => {
    const d = getMinLegalDrill(sigName);
    const resolved = resolveViaGeometry({ drill: d, diameter: d + 2 * minDrcAnnular }, finalProject.board.drc);
    return Math.max(0.45, resolved.minDiameterMm);
  };

  let drcSanitizedCount = 0;
  let drcNeckdownCount = 0;

  // 6A. Enforce minimum DRC & NetClass width and drill/annular ring on all AutoRouter-generated wires and vias
  for (const sig of finalProject.board.signals) {
    const sigMinW = getMinLegalWidth(sig.name);
    const sigMinDrill = getMinLegalDrill(sig.name);
    for (const w of sig.wires) {
      if (preExistingWireIds.has(w.id)) continue;
      const reqW = w.id.startsWith('ar_grd_') ? minDrcWidth : sigMinW;
      if (w.width < reqW) {
        w.width = reqW;
      }
    }
    for (const v of sig.vias) {
      if (preExistingViaIds.has(v.id)) continue;
      if (v.drill < sigMinDrill) {
        v.drill = sigMinDrill;
      }
      const resolved = resolveViaGeometry(v, finalProject.board.drc);
      if (v.diameter < resolved.minDiameterMm) {
        v.diameter = Number(resolved.minDiameterMm.toFixed(4));
      }
    }
  }

  // Helper: compute max clearance deficit of a wire against all pads/holes, foreign vias, and foreign wires on its layer
  const getPairReqMm = (baseObjClr: number, sigNameA: string, sigNameB: string): number => {
    if (!sigNameB) return baseObjClr;
    const rA = rulesBySigName.get(sigNameA);
    const rB = rulesBySigName.get(sigNameB);
    if (rA?.diffPair && rB?.diffPair && rA.diffPair.id === rB.diffPair.id) {
      return Math.min(baseObjClr, rA.diffPair.gapMm * 0.9);
    }
    const cA = rA?.netClassId ?? 0;
    const cB = rB?.netClassId ?? 0;
    const clsClr = getClassPairClearanceMm(finalProject, cA, cB, 0);
    const key = `${Math.min(cA, cB)}:${Math.max(cA, cB)}`;
    const hasExplicitClassPair = finalProject.classClearanceMatrix?.[key] !== undefined;
    return hasExplicitClassPair
      ? Math.max(baseObjClr, finalProject.classClearanceMatrix![key])
      : Math.max(baseObjClr, clsClr);
  };

  const computeWireDrcDeficit = (
    w: EagleWire,
    sigName: string,
    testWidth: number,
    testCurve: number | undefined
  ): number => {
    if (w.id.startsWith('ar_grd_')) return 0; // Guard traces are exempt in runDrc
    const hw = testWidth / 2;
    const subSegs =
      testCurve && Math.abs(testCurve) > 0.2
        ? (() => {
            const arcPts = computeEagleArcPoints(w.x1, w.y1, w.x2, w.y2, testCurve, 8);
            const segs: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
            for (let k = 0; k < arcPts.length - 1; k++) {
              segs.push({ x1: arcPts[k].x, y1: arcPts[k].y, x2: arcPts[k + 1].x, y2: arcPts[k + 1].y });
            }
            return segs;
          })()
        : [{ x1: w.x1, y1: w.y1, x2: w.x2, y2: w.y2 }];

    let maxDeficit = 0;
    const lIdx = layerNumToIdx.get(w.layer);
    const layerBit = lIdx !== undefined ? 1 << lIdx : 0;
    const rA = rulesBySigName.get(sigName);
    const classIdA = rA?.netClassId ?? 0;

    for (const seg of subSegs) {
      // Check restrict zones on layer 1 / 16 / 46 (exempt plated slots belonging to this signal)
      if ((w.layer === 1 || w.layer === 16) && restrictZones.length > 0) {
        for (const z of restrictZones) {
          const blocks = w.layer === 1 ? z.blocksTop : z.blocksBottom;
          if (!blocks) continue;
          if (z.layer === 46 && z.platedSlotSignal && z.platedSlotSignal === sigName) continue;
          if (segmentTouchesRestrictZone(seg.x1, seg.y1, seg.x2, seg.y2, hw, z)) {
            return 10; // Hard restrict zone hit
          }
        }
      }

      const qMargin = hw + Math.max(drcClr.wirePadMm, drcClr.wireViaMm, drcClr.drillClearanceMm, 1.0);
      const qBx0 = Math.floor((Math.min(seg.x1, seg.x2) - qMargin) / SH_CELL);
      const qBx1 = Math.floor((Math.max(seg.x1, seg.x2) + qMargin) / SH_CELL);
      const qBy0 = Math.floor((Math.min(seg.y1, seg.y2) - qMargin) / SH_CELL);
      const qBy1 = Math.floor((Math.max(seg.y1, seg.y2) + qMargin) / SH_CELL);

      // Check pads & holes + foreign vias via spatial hash
      for (let by = qBy0; by <= qBy1; by++) {
        for (let bx = qBx0; bx <= qBx1; bx++) {
          const pBucket = padHash.get(shKey(bx, by));
          if (pBucket) {
            for (let i = 0; i < pBucket.length; i++) {
              const p = pBucket[i];
              const pSigName = p.sigId > 0 ? workingSignals[p.sigId - 1]?.name || '' : '';
              if (pSigName && pSigName === sigName) continue;
              if (layerBit !== 0 && !(p.layerMask & layerBit)) continue;
              const baseObjClr =
                p.kind === 'hole'
                  ? drcClr.drillClearanceMm
                  : p.kind === 'smd'
                    ? drcClr.smdWireMm
                    : drcClr.wirePadMm;
              const pClassId = pSigName ? (rulesBySigName.get(pSigName)?.netClassId ?? 0) : 0;
              const pairKey = `${Math.min(classIdA, pClassId)}:${Math.max(classIdA, pClassId)}`;
              const effReq =
                p.kind === 'hole' ? baseObjClr
                  : finalProject.netClasses?.length || finalProject.classClearanceMatrix?.[pairKey] !== undefined
                    ? getPairReqMm(baseObjClr, sigName, pSigName) : baseObjClr;
              if (
                Math.max(seg.x1, seg.x2) + hw + effReq < p.x - p.rx ||
                Math.min(seg.x1, seg.x2) - hw - effReq > p.x + p.rx ||
                Math.max(seg.y1, seg.y2) + hw + effReq < p.y - p.ry ||
                Math.min(seg.y1, seg.y2) - hw - effReq > p.y + p.ry
              ) {
                continue;
              }
              const distFromPad = obstacleSegmentDistance(p, seg.x1, seg.y1, seg.x2, seg.y2);
              const edgeClr = distFromPad - hw;
              const deficit = effReq - (edgeClr + DRC_TOL);
              if (deficit > maxDeficit) maxDeficit = deficit;
            }
          }
          const vBucket = viaHash.get(shKey(bx, by));
          if (vBucket) {
            for (let i = 0; i < vBucket.length; i++) {
              const fv = vBucket[i];
              const otherName = workingSignals[fv.sigId - 1]?.name || '';
              if (!otherName || otherName === sigName) continue;
              const v = fv.v;
              const reqVia = getPairReqMm(drcClr.wireViaMm, sigName, otherName);
              const vr = Math.max(v.diameter || 0.6, v.drill || 0.3) / 2;
              if (
                Math.max(seg.x1, seg.x2) + hw + reqVia < v.x - vr ||
                Math.min(seg.x1, seg.x2) - hw - reqVia > v.x + vr ||
                Math.max(seg.y1, seg.y2) + hw + effViaLimit(reqVia) < v.y - vr ||
                Math.min(seg.y1, seg.y2) - hw - effViaLimit(reqVia) > v.y + vr
              ) {
                continue;
              }
              const d = pointToSegmentDist(v.x, v.y, seg.x1, seg.y1, seg.x2, seg.y2);
              const edgeClr = d - hw - vr;
              const deficit = reqVia - (edgeClr + DRC_TOL);
              if (deficit > maxDeficit) maxDeficit = deficit;
            }
          }
          const wBucket = wireHashByLayer.get(w.layer)?.get(shKey(bx, by));
          if (wBucket) {
            for (let i = 0; i < wBucket.length; i++) {
              const fw = wBucket[i];
              const otherName = workingSignals[fw.sigId - 1]?.name || '';
              if (!otherName || otherName === sigName) continue;
              const ow = fw.w;
              if (ow.id === w.id || ow.id.startsWith('ar_grd_')) continue;
              const reqWW = getPairReqMm(drcClr.wireWireMm, sigName, otherName);
              const ohw = (ow.width || signalTraceWidth) / 2;
              if (
                Math.max(seg.x1, seg.x2) + hw + reqWW < Math.min(ow.x1, ow.x2) - ohw ||
                Math.min(seg.x1, seg.x2) - hw - reqWW > Math.max(ow.x1, ow.x2) + ohw ||
                Math.max(seg.y1, seg.y2) + hw + reqWW < Math.min(ow.y1, ow.y2) - ohw ||
                Math.min(seg.y1, seg.y2) - hw - reqWW > Math.max(ow.y1, ow.y2) + ohw
              ) {
                continue;
              }
              const d = segmentToSegmentDist(seg.x1, seg.y1, seg.x2, seg.y2, ow.x1, ow.y1, ow.x2, ow.y2);
              const edgeClr = d - hw - ohw;
              const deficit = reqWW - (edgeClr + DRC_TOL);
              if (deficit > maxDeficit) maxDeficit = deficit;
            }
          }
        }
      }
    }
    return maxDeficit;
  };

  function effViaLimit(v: number): number {
    return v;
  }

  // Helper: check if a point is fixed at a pad center or pre-existing via/wire anchor
  const isFixedPadOrViaAnchor = (x: number, y: number, sigName: string): boolean => {
    const sId = sigNameToId.get(sigName) || -1;
    for (let i = 0; i < padObstacles.length; i++) {
      const p = padObstacles[i];
      if (p.sigId === sId && Math.hypot(p.x - x, p.y - y) < 0.03) return true;
    }
    return false;
  };

  // Helper: try micro-nudging non-pad endpoints of wire `w` (and connected neighbor wires) to eliminate DRC deficit in place
  const tryNudgeWireVertices = (sig: EagleSignal, w: EagleWire): boolean => {
    const curDef = computeWireDrcDeficit(w, sig.name, w.width, w.curve);
    if (curDef <= 0) return false;
    const nudgeSteps = [-0.16, -0.1, -0.05, 0, 0.05, 0.1, 0.16];

    for (const endIdx of [1, 2] as const) {
      const ox = endIdx === 1 ? w.x1 : w.x2;
      const oy = endIdx === 1 ? w.y1 : w.y2;
      if (isFixedPadOrViaAnchor(ox, oy, sig.name)) continue;

      // Find all wires & vias in `sig` sharing vertex (ox, oy)
      const attachedWires: Array<{ wire: EagleWire; which: 1 | 2 }> = [];
      for (const sw of sig.wires) {
        if (preExistingWireIds.has(sw.id)) continue;
        if (Math.hypot(sw.x1 - ox, sw.y1 - oy) < 0.015) attachedWires.push({ wire: sw, which: 1 });
        if (Math.hypot(sw.x2 - ox, sw.y2 - oy) < 0.015) attachedWires.push({ wire: sw, which: 2 });
      }
      const attachedVias = sig.vias.filter(
        (sv) => !preExistingViaIds.has(sv.id) && Math.hypot(sv.x - ox, sv.y - oy) < 0.015
      );
      if (attachedVias.length > 0) continue; // Vias are nudged in 6D

      let bestOffset: { dx: number; dy: number; maxDef: number } | null = null;
      for (const dx of nudgeSteps) {
        for (const dy of nudgeSteps) {
          if (dx === 0 && dy === 0) continue;
          const nx = Number((ox + dx).toFixed(4));
          const ny = Number((oy + dy).toFixed(4));
          for (const item of attachedWires) {
            if (item.which === 1) {
              item.wire.x1 = nx;
              item.wire.y1 = ny;
            } else {
              item.wire.x2 = nx;
              item.wire.y2 = ny;
            }
          }
          let worstDef = 0;
          for (const item of attachedWires) {
            const d = computeWireDrcDeficit(item.wire, sig.name, item.wire.width, item.wire.curve);
            if (d > worstDef) worstDef = d;
          }
          if (worstDef < curDef && (!bestOffset || worstDef < bestOffset.maxDef)) {
            bestOffset = { dx, dy, maxDef: worstDef };
            if (worstDef <= 0) break;
          }
        }
        if (bestOffset && bestOffset.maxDef <= 0) break;
      }

      if (bestOffset) {
        const nx = Number((ox + bestOffset.dx).toFixed(4));
        const ny = Number((oy + bestOffset.dy).toFixed(4));
        for (const item of attachedWires) {
          if (item.which === 1) {
            item.wire.x1 = nx;
            item.wire.y1 = ny;
          } else {
            item.wire.x2 = nx;
            item.wire.y2 = ny;
          }
        }
        if (bestOffset.maxDef <= 0) return true;
      } else {
        for (const item of attachedWires) {
          if (item.which === 1) {
            item.wire.x1 = ox;
            item.wire.y1 = oy;
          } else {
            item.wire.x2 = ox;
            item.wire.y2 = oy;
          }
        }
      }
    }
    return computeWireDrcDeficit(w, sig.name, w.width, w.curve) <= 0;
  };

  // 6B. Sanitize curved arcs, neck down widths, and micro-nudge vertices on tight segments against pads/vias/restricts
  for (const sig of finalProject.board.signals) {
    for (const w of sig.wires) {
      if (preExistingWireIds.has(w.id)) continue;
      let deficit = computeWireDrcDeficit(w, sig.name, w.width, w.curve);
      if (deficit <= 0) continue;

      // Step 1: If curved, try reverting to straight chord
      if (w.curve && Math.abs(w.curve) > 0.2) {
        const straightDeficit = computeWireDrcDeficit(w, sig.name, w.width, undefined);
        if (straightDeficit < deficit) {
          w.curve = undefined;
          deficit = straightDeficit;
          drcSanitizedCount++;
        }
      }

      // Step 2: If still has deficit and width > sigMinWidth, neck down width legally to satisfy DRC + NetClass
      const sigMinW = w.id.startsWith('ar_grd_') ? minDrcWidth : getMinLegalWidth(sig.name);
      if (deficit > 0 && w.width > sigMinW + 0.002) {
        const neededWidth = Math.max(sigMinW, Number((w.width - deficit * 2 - 0.008).toFixed(3)));
        const neckedDeficit = computeWireDrcDeficit(w, sig.name, neededWidth, w.curve);
        if (neckedDeficit <= 0 || neckedDeficit < deficit) {
          w.width = neededWidth;
          deficit = neckedDeficit;
          drcNeckdownCount++;
        }
      }

      // Step 3: If still has deficit (e.g. off-axis pad entry next to fine-pitch SMD pad), micro-nudge shared vertex in place
      if (deficit > 0) {
        if (tryNudgeWireVertices(sig, w)) {
          drcSanitizedCount++;
        }
      }
    }
  }

  // 6C. Check Wire-to-Wire clearance on each layer (X-sorted sweep for O(W log W) speed) and neck down if needed
  for (let pass = 0; pass < 2; pass++) {
    const wiresByLayer6C = new Map<number, Array<{ sigName: string; w: EagleWire; minX: number; maxX: number }>>();
    for (const sig of finalProject.board.signals) {
      for (const w of sig.wires) {
        if (w.layer < 1 || w.layer > 16 || w.id.startsWith('ar_grd_')) continue;
        let list = wiresByLayer6C.get(w.layer);
        if (!list) {
          list = [];
          wiresByLayer6C.set(w.layer, list);
        }
        list.push({
          sigName: sig.name,
          w,
          minX: Math.min(w.x1, w.x2) - w.width / 2,
          maxX: Math.max(w.x1, w.x2) + w.width / 2,
        });
      }
    }
    for (const list of wiresByLayer6C.values()) {
      list.sort((a, b) => a.minX - b.minX);
      for (let i = 0; i < list.length; i++) {
        const a = list[i];
        const sweepLimitX = a.maxX + Math.max(drcClr.wireWireMm, 0.8) + 0.5;
        for (let j = i + 1; j < list.length; j++) {
          const b = list[j];
          if (b.minX > sweepLimitX) break;
          if (a.sigName === b.sigName) continue;
          const wA = a.w;
          const wB = b.w;
          if (preExistingWireIds.has(wA.id) && preExistingWireIds.has(wB.id)) continue;
          const reqWW = getPairReqMm(drcClr.wireWireMm, a.sigName, b.sigName);
          const limit = (wA.width + wB.width) / 2 + reqWW + 0.5;
          if (
            Math.max(wA.x1, wA.x2) + limit < Math.min(wB.x1, wB.x2) ||
            Math.max(wB.x1, wB.x2) + limit < Math.min(wA.x1, wA.x2) ||
            Math.max(wA.y1, wA.y2) + limit < Math.min(wB.y1, wB.y2) ||
            Math.max(wB.y1, wB.y2) + limit < Math.min(wA.y1, wA.y2)
          ) {
            continue;
          }
          const centerDist = segmentToSegmentDist(wA.x1, wA.y1, wA.x2, wA.y2, wB.x1, wB.y1, wB.x2, wB.y2);
          const edgeClr = centerDist - wA.width / 2 - wB.width / 2;
          if (edgeClr + DRC_TOL < reqWW) {
            if (!preExistingWireIds.has(wA.id) && wA.curve) {
              wA.curve = undefined;
              drcSanitizedCount++;
            }
            if (!preExistingWireIds.has(wB.id) && wB.curve) {
              wB.curve = undefined;
              drcSanitizedCount++;
            }
            const minWA = getMinLegalWidth(a.sigName);
            const minWB = getMinLegalWidth(b.sigName);
            if (!preExistingWireIds.has(wA.id) && wA.width > minWA + 0.002) {
              wA.width = minWA;
              drcNeckdownCount++;
            }
            if (!preExistingWireIds.has(wB.id) && wB.width > minWB + 0.002) {
              wB.width = minWB;
              drcNeckdownCount++;
            }
          }
        }
      }
    }
  }

  // 6D. Sanitize AutoRouter Vias against Via-Pad, Via-Wire, Via-Via (including same-signal mdViaViaSameLayer), and Restricts
  for (const sig of finalProject.board.signals) {
    for (let vi = sig.vias.length - 1; vi >= 0; vi--) {
      const v = sig.vias[vi];
      if (preExistingViaIds.has(v.id)) continue;

      const isFenceVia = v.id.startsWith('ar_rfv_') || v.id.startsWith('ar_grv_');
      const checkViaDeficit = (vx: number, vy: number, vDia: number): number => {
        const vr = vDia / 2;
        if (restrictZones.length > 0) {
          for (const z of restrictZones) {
            if (z.layer === 46 && z.platedSlotSignal && z.platedSlotSignal === sig.name) continue;
            if ((z.blocksVias || z.blocksTop || z.blocksBottom) && pointTouchesRestrictZone(vx, vy, vr, z)) {
              return 10;
            }
          }
        }
        let maxDef = 0;
        const qRad = vr + Math.max(drcClr.padViaMm, drcClr.viaViaMm, drcClr.wireViaMm, drcClr.drillClearanceMm, 1.0);
        const bx0 = Math.floor((vx - qRad) / SH_CELL);
        const bx1 = Math.floor((vx + qRad) / SH_CELL);
        const by0 = Math.floor((vy - qRad) / SH_CELL);
        const by1 = Math.floor((vy + qRad) / SH_CELL);

        for (let by = by0; by <= by1; by++) {
          for (let bx = bx0; bx <= bx1; bx++) {
            const k = shKey(bx, by);
            const pBucket = padHash.get(k);
            if (pBucket) {
              for (let pi = 0; pi < pBucket.length; pi++) {
                const p = pBucket[pi];
                const pSigName = p.sigId > 0 ? workingSignals[p.sigId - 1]?.name || '' : '';
                if (pSigName && pSigName === sig.name) continue;
                const baseObjClr =
                  p.kind === 'hole'
                    ? drcClr.drillClearanceMm
                    : p.kind === 'smd'
                      ? drcClr.smdViaMm
                      : drcClr.padViaMm;
                const req = p.kind === 'hole' ? baseObjClr : getPairReqMm(baseObjClr, sig.name, pSigName);
                if (Math.abs(vx - p.x) > vr + p.rx + req || Math.abs(vy - p.y) > vr + p.ry + req) continue;
                const distFromPad = obstaclePointDistance(p, vx, vy);
                const def = req - (distFromPad - vr + DRC_TOL);
                if (def > maxDef) maxDef = def;
              }
            }
            const vBucket = viaHash.get(k);
            if (vBucket) {
              for (let ovi = 0; ovi < vBucket.length; ovi++) {
                const ov = vBucket[ovi].v;
                if (ov.id === v.id) continue;
                const otherName = workingSignals[vBucket[ovi].sigId - 1]?.name || '';
                const sameSig = otherName === sig.name;
                const ovr = Math.max(ov.diameter || 0.6, ov.drill || 0.3) / 2;
                const req = sameSig
                  ? drcClr.sameSignalViaViaMm
                  : getPairReqMm(drcClr.viaViaMm, sig.name, otherName);
                const d = Math.hypot(vx - ov.x, vy - ov.y) - vr - ovr;
                const def = req - (d + DRC_TOL);
                if (def > maxDef) maxDef = def;
              }
            }
            for (const lIdx of activeLayers) {
              const wBucket = wireHashByLayer.get(lIdx)?.get(k);
              if (!wBucket) continue;
              for (let wi = 0; wi < wBucket.length; wi++) {
                const fw = wBucket[wi];
                const otherName = workingSignals[fw.sigId - 1]?.name || '';
                if (!otherName || otherName === sig.name) continue;
                const ow = fw.w;
                if (ow.id.startsWith('ar_grd_')) continue;
                const reqWV = getPairReqMm(drcClr.wireViaMm, sig.name, otherName);
                const d = pointToSegmentDist(vx, vy, ow.x1, ow.y1, ow.x2, ow.y2) - vr - ow.width / 2;
                const def = reqWV - (d + DRC_TOL);
                if (def > maxDef) maxDef = def;
              }
            }
          }
        }
        return maxDef;
      };

      let vDef = checkViaDeficit(v.x, v.y, v.diameter);
      if (vDef <= 0) continue;

      if (isFenceVia) {
        sig.vias.splice(vi, 1);
        drcSanitizedCount++;
        continue;
      }

      // Try shrinking via diameter to sigMinViaDia (strictly respecting NetClass via drill!)
      const sigMinDrill = getMinLegalDrill(sig.name);
      const sigMinViaDia = getMinLegalViaDia(sig.name);
      if (v.diameter > sigMinViaDia + 0.002) {
        const shrunkDef = checkViaDeficit(v.x, v.y, sigMinViaDia);
        if (shrunkDef <= 0 || shrunkDef < vDef) {
          v.drill = sigMinDrill;
          v.diameter = sigMinViaDia;
          vDef = shrunkDef;
          drcNeckdownCount++;
        }
      }

      // Try micro-nudging via position (+ attached wire endpoints) by up to ±0.14 mm
      if (vDef > 0) {
        const oldX = v.x;
        const oldY = v.y;
        const offsets = [-0.14, -0.07, 0, 0.07, 0.14];
        let bestNudge: { nx: number; ny: number } | null = null;
        for (const dx of offsets) {
          for (const dy of offsets) {
            if (dx === 0 && dy === 0) continue;
            const nx = Number((oldX + dx).toFixed(4));
            const ny = Number((oldY + dy).toFixed(4));
            if (checkViaDeficit(nx, ny, v.diameter) <= 0) {
              bestNudge = { nx, ny };
              break;
            }
          }
          if (bestNudge) break;
        }
        if (bestNudge) {
          for (const w of sig.wires) {
            if (Math.hypot(w.x1 - oldX, w.y1 - oldY) < 0.04) {
              w.x1 = bestNudge.nx;
              w.y1 = bestNudge.ny;
            }
            if (Math.hypot(w.x2 - oldX, w.y2 - oldY) < 0.04) {
              w.x2 = bestNudge.nx;
              w.y2 = bestNudge.ny;
            }
          }
          v.x = bestNudge.nx;
          v.y = bestNudge.ny;
          drcSanitizedCount++;
        }
      }
    }
  }

  // 6E. Final Exact runDrc Verification Loop: strip any remaining newly-routed wire or via that still triggers a DRC error
  let strippedBranchIn6E = false;
  for (let sanitizePass = 0; sanitizePass < 6; sanitizePass++) {
    const currentDrc = newRoutingViolations(preFlightViolations, runRoutingDrc(finalProject));
    if (currentDrc.length === 0) break;

    let removedAny = false;
    for (const viol of currentDrc) {
      const vx = viol.x ?? 0;
      const vy = viol.y ?? 0;
      const targetSigName = viol.targetName;

      // Locate the closest newly-added wire or via near (vx, vy) on targetSigName (or any signal if not matched)
      let bestWire: { sig: EagleSignal; idx: number; dist: number } | null = null;
      let bestVia: { sig: EagleSignal; idx: number; dist: number } | null = null;

      const participants = viol.copperObjects;
      const candidateSignals = participants
        ? finalProject.board.signals.filter(s => participants.some(p=>p.signal===s.name))
        : targetSigName
          ? finalProject.board.signals.filter((s) => s.name === targetSigName)
          : finalProject.board.signals;
      const searchSignals = candidateSignals.length > 0 ? candidateSignals : finalProject.board.signals;

      for (const sig of searchSignals) {
        for (let wi = 0; wi < sig.wires.length; wi++) {
          const w = sig.wires[wi];
          if (preExistingWireIds.has(w.id) || (participants && !participants.some(p => p.signal === sig.name && p.kind === 'wire' && p.id === w.id))) continue;
          const d = pointToSegmentDist(vx, vy, w.x1, w.y1, w.x2, w.y2);
          if ((participants || d <= 2.5) && (!bestWire || d < bestWire.dist)) {
            bestWire = { sig, idx: wi, dist: d };
          }
        }
        for (let vi = 0; vi < sig.vias.length; vi++) {
          const v = sig.vias[vi];
          if (preExistingViaIds.has(v.id) || (participants && !participants.some(p => p.signal === sig.name && p.kind === 'via' && p.id === v.id))) continue;
          const d = Math.hypot(vx - v.x, vy - v.y);
          if ((participants || d <= 2.5) && (!bestVia || d < bestVia.dist)) {
            bestVia = { sig, idx: vi, dist: d };
          }
        }
      }

      if (
        (viol.code === 'DRC-CLR-VV' || viol.code === 'DRC-CLR-VV-SAME' || viol.code === 'DRC-CLR-VP') &&
        bestVia
      ) {
        bestVia.sig.vias.splice(bestVia.idx, 1);
        drcSanitizedCount++;
        removedAny = true;
      } else if (bestWire && (!bestVia || bestWire.dist <= bestVia.dist + 0.15)) {
        const w = bestWire.sig.wires[bestWire.idx];
        const sigMinW = w.id.startsWith('ar_grd_') ? minDrcWidth : getMinLegalWidth(bestWire.sig.name);
        // One last try: remove curve, neck down legally, or micro-nudge vertex in place before ripping up the branch
        if (w.curve) {
          w.curve = undefined;
          drcSanitizedCount++;
          removedAny = true;
        } else if (viol.code === 'DRC-WIDTH' && w.width < sigMinW) {
          w.width = sigMinW;
          drcSanitizedCount++;
          removedAny = true;
        } else if (viol.code !== 'DRC-WIDTH' && w.width > sigMinW + 0.002) {
          w.width = sigMinW;
          drcNeckdownCount++;
          removedAny = true;
        } else if (tryNudgeWireVertices(bestWire.sig, w)) {
          drcSanitizedCount++;
          removedAny = true;
        } else {
          // Never chop off a single segment leaving a dangling antenna trace, AND never over-match
          // `ar_opt_<stamp>_task_` across all branches of a signal! Strip only the final segment index `_\d+$`.
          const isBranchWire = /^ar_(?:opt|rc|\d+)_/.test(w.id) && /_\d+$/.test(w.id);
          if (isBranchWire) {
            const branchPrefix = w.id.replace(/_\d+$/, '_');
            const viaPrefix = branchPrefix.startsWith('ar_opt_')
              ? branchPrefix.replace(/^ar_opt_/, 'ar_vopt_')
              : branchPrefix.startsWith('ar_rc_')
                ? ''
                : branchPrefix.replace(/^ar_/, 'ar_via_');
            bestWire.sig.wires = bestWire.sig.wires.filter(
              (sw) => preExistingWireIds.has(sw.id) || !sw.id.startsWith(branchPrefix)
            );
            if (viaPrefix) {
              bestWire.sig.vias = bestWire.sig.vias.filter(
                (sv) => preExistingViaIds.has(sv.id) || !sv.id.startsWith(viaPrefix)
              );
            }
          } else {
            bestWire.sig.wires.splice(bestWire.idx, 1);
          }
          drcSanitizedCount++;
          removedAny = true;
          strippedBranchIn6E = true;
        }
      } else if (bestVia) {
        bestVia.sig.vias.splice(bestVia.idx, 1);
        drcSanitizedCount++;
        removedAny = true;
        strippedBranchIn6E = true;
      }
    }

    if (!removedAny) break;
  }

  // 6F. Fast Post-Sanitize Recovery: if 6E stripped any branches, try strict DRC-verified re-routing of the opened airwires!
  if (strippedBranchIn6E) {
    const post6eAirwires = computeAirwires(finalProject.board, libraries, [], finalProject).filter(
      (aw) => !skippedPolygonSignals.has(aw.signal)
    );
    if (post6eAirwires.length > 0 && post6eAirwires.length <= 64) {
      // Rebuild spatial hashes & occupancy cleanly from finalProject.board
      for (let l = 1; l <= 16; l++) wireHashByLayer.get(l)?.clear();
      viaHash.clear();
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
      recordsBySigId.clear();

      for (const sig of finalProject.board.signals) {
        const sId = sigNameToId.get(sig.name) || -1;
        if (sId <= 0) continue;
        const rSig = rulesBySigId.get(sId);
        const maxClr = rSig ? getRasterClearanceForClass(rSig.netClassId) : wireWireClr;
        for (const w of sig.wires) {
          if (w.layer < 1 || w.layer > 16) continue;
          insertWireHash({ sigId: sId, w });
        }
        for (const v of sig.vias) {
          insertViaHash({ sigId: sId, v });
        }
        if (sig.wires.length > 0 || sig.vias.length > 0) {
          const maxW = sig.wires.reduce((m, w) => Math.max(m, w.width || signalTraceWidth), signalTraceWidth);
          const { cellsCore, cellsHalo } = rasterizeTrackCells(
            sig.wires,
            sig.vias,
            maxW,
            Math.max(rSig?.effectiveClearanceMm || wireWireClr, maxClr)
          );
          const firstW = sig.wires[0];
          const lastW = sig.wires[sig.wires.length - 1];
          const firstV = sig.vias[0];
          const sRec: RoutedTrackRecord = {
            id: `p6e_${sId}`,
            sigId: sId,
            sigName: sig.name,
            width: maxW,
            cellsCore,
            cellsHalo,
            wires: sig.wires,
            vias: sig.vias,
            startPt: firstW ? { x: firstW.x1, y: firstW.y1 } : firstV ? { x: firstV.x, y: firstV.y } : { x: 0, y: 0 },
            endPt: lastW ? { x: lastW.x2, y: lastW.y2 } : firstV ? { x: firstV.x, y: firstV.y } : { x: 0, y: 0 },
            startMask: allLayersMask,
            endMask: allLayersMask,
            isPower: isPowerSignalName(sig.name),
          };
          activeRecords.set(sRec.id, sRec);
          stampTrackDynamic(sRec);
        }
      }

      post6eAirwires.sort(
        (a, b) => Math.hypot(a.x2 - a.x1, a.y2 - a.y1) - Math.hypot(b.x2 - b.x1, b.y2 - b.y1)
      );
      for (let ri = 0; ri < post6eAirwires.length; ri++) {
        const aw = post6eAirwires[ri];
        const sigId = sigNameToId.get(aw.signal) || -1;
        const sig = finalProject.board.signals.find((s) => s.name === aw.signal);
        if (!sig || sigId <= 0) continue;
        const sigRules = rulesBySigName.get(aw.signal) || resolveSignalRules(baseProject, aw.signal, cfg);
        const rTask: ConnectionTask = {
          id: `p6rec_${ri}`,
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
        const desiredW = getDesiredTraceWidth(aw.signal, rTask.isPower);
        const hasExplicitW = Boolean(sigRules.hasOverride || sigRules.hasExplicitClass || sigRules.diffPair);
        const rec =
          routeTaskAStar(rTask, false, 1, desiredW, `p6r${ri}`) ||
          (!hasExplicitW && desiredW > signalTraceWidth
            ? routeTaskAStar(rTask, false, 1, signalTraceWidth, `p6r${ri}f`)
            : null);
        if (!rec) continue;
        const sigClr = Math.max(clearance, sigRules.clearanceMm || 0, getRasterClearanceForClass(sigRules.netClassId));
        let clean = true;
        for (const w of rec.wires) {
          if (!isSegmentClean(w.x1, w.y1, w.x2, w.y2, w.layer, rec.width, sigId, sigClr)) {
            clean = false;
            break;
          }
          if (computeWireDrcDeficit(w, sig.name, rec.width, undefined) > 0) {
            clean = false;
            break;
          }
        }
        if (clean && rec.vias.length > 0) {
          for (const v of rec.vias) {
            const vr = (v.diameter || cfg.viaDiameterMm) / 2;
            if (mainOutline && (!pointInPolygon(v.x, v.y, mainOutline) ||
                distToPolygonEdges(v.x, v.y, mainOutline) < vr + edgeClearance)) {
              clean = false;
              break;
            }
            const qRad = vr + Math.max(drcClr.padViaMm, drcClr.viaViaMm, drcClr.wireViaMm, sigClr, 1.0);
            const bx0 = Math.floor((v.x - qRad) / SH_CELL);
            const bx1 = Math.floor((v.x + qRad) / SH_CELL);
            const by0 = Math.floor((v.y - qRad) / SH_CELL);
            const by1 = Math.floor((v.y + qRad) / SH_CELL);
            for (let by = by0; by <= by1 && clean; by++) {
              for (let bx = bx0; bx <= bx1 && clean; bx++) {
                const k = shKey(bx, by);
                const pB = padHash.get(k);
                if (pB) {
                  for (const p of pB) {
                    if (p.sigId === sigId) continue;
                    const pName = p.sigId > 0 ? workingSignals[p.sigId - 1]?.name || '' : '';
                    const baseClr = p.kind === 'hole' ? drcClr.drillClearanceMm : p.kind === 'smd' ? drcClr.smdViaMm : drcClr.padViaMm;
                    const req = p.kind === 'hole' ? baseClr : getPairReqMm(baseClr, sig.name, pName);
                    const d = obstaclePointDistance(p, v.x, v.y);
                    if (d - vr < req + 0.004) {
                      clean = false;
                      break;
                    }
                  }
                }
                const vB = viaHash.get(k);
                if (vB && clean) {
                  for (const ov of vB) {
                    const otherName = workingSignals[ov.sigId - 1]?.name || '';
                    const ovr = Math.max(ov.v.diameter || 0.6, ov.v.drill || 0.3) / 2;
                    const req = otherName === sig.name ? drcClr.sameSignalViaViaMm : getPairReqMm(drcClr.viaViaMm, sig.name, otherName);
                    if (Math.hypot(v.x - ov.v.x, v.y - ov.v.y) - vr - ovr < req + 0.004) {
                      clean = false;
                      break;
                    }
                  }
                }
                if (clean) {
                  for (const lIdx of activeLayers) {
                    const wB = wireHashByLayer.get(lIdx)?.get(k);
                    if (!wB) continue;
                    for (const fw of wB) {
                      if (fw.sigId === sigId || fw.w.id.startsWith('ar_grd_')) continue;
                      const otherName = workingSignals[fw.sigId - 1]?.name || '';
                      const reqWV = getPairReqMm(drcClr.wireViaMm, sig.name, otherName);
                      if (pointToSegmentDist(v.x, v.y, fw.w.x1, fw.w.y1, fw.w.x2, fw.w.y2) - vr - fw.w.width / 2 < reqWV + 0.004) {
                        clean = false;
                        break;
                      }
                    }
                  }
                }
              }
            }
          }
        }
        if (!clean) continue;
        for (const w of rec.wires) {
          sig.wires.push(w);
          insertWireHash({ sigId, w });
        }
        for (const v of rec.vias) {
          sig.vias.push(v);
          insertViaHash({ sigId, v });
        }
        activeRecords.set(rec.id, rec);
        stampTrackDynamic(rec);
      }
    }
  }

  // The channel strategy produces rule-sized, straight grid segments.
  // Feed them into the same island recovery, optimisation and final DRC.
  if (fine) {
    const { grid, profiles, gap } = fine;
    const routed = routeChannels(grid, tasks, workingSignals, padObstacles, profiles, restrictZones,
      gap, edgeClearance, [topDir, botDir], cfg.viaCost * 0.9, cfg.viaShape, runStamp,
      cfg.optimizeTraces !== false, (label, done, round, preview) => {
        const now = performance.now();
        if (!onProgress || (done < totalAirwires && now - lastProgressEmitMs < 1500)) return;
        lastProgressEmitMs = now;
        const signals = preview();
        onProgress({
          phaseLabel: `${label} · ${grid.step} mm (${done}/${tasks.length})`,
          routedCount: done, unroutedCount: totalAirwires - done, totalAirwires, ripupIterations: round,
          elapsedMs: Math.round(now - variantStartMs),
          viaCount: signals.reduce((n, signal) => n + signal.vias.length, 0),
          totalLengthMm: signals.reduce((n, signal) => n + computeSignalCopperLengthMm(signal), 0),
          project: { ...finalProject, board: { ...finalProject.board, signals } },
        });
      });
    routedCount = routed.routed;
    ripupIterations = routed.iterations;
    finalProject = { ...finalProject, board: { ...finalProject.board, signals: routed.signals } };
  }

  // 6G. Local High-Resolution Sub-Grid Corridor Patch Router (0.09–0.18 mm):
  // Routes the final stubborn airwires (fine-pitch 0.5mm USB-C/SOIC pads like J4/U$1, tight DIP pin gaps,
  // or branches stripped in 6E) on a dedicated local fine grid aligned directly to the pad center,
  // with full Steiner island tapping and 100% exact DRC verification!
  {
    const verifyLocalViaClean = (
      vx: number,
      vy: number,
      vDia: number,
      sigId: number,
      sigName: string
    ): boolean => {
      const vr = vDia / 2;
      if (restrictZones.length > 0) {
        for (const z of restrictZones) {
          if (z.layer === 46 && z.platedSlotSignal && z.platedSlotSignal === sigName) continue;
          if ((z.blocksVias || z.blocksTop || z.blocksBottom) && pointTouchesRestrictZone(vx, vy, vr, z)) {
            return false;
          }
        }
      }
      if (mainOutline && (!pointInPolygon(vx, vy, mainOutline) ||
          distToPolygonEdges(vx, vy, mainOutline) < vr + edgeClearance)) return false;
      const qRad = vr + Math.max(drcClr.padViaMm, drcClr.viaViaMm, drcClr.wireViaMm, drcClr.drillClearanceMm, 1.0);
      const bx0 = Math.floor((vx - qRad) / SH_CELL);
      const bx1 = Math.floor((vx + qRad) / SH_CELL);
      const by0 = Math.floor((vy - qRad) / SH_CELL);
      const by1 = Math.floor((vy + qRad) / SH_CELL);
      for (let by = by0; by <= by1; by++) {
        for (let bx = bx0; bx <= bx1; bx++) {
          const k = shKey(bx, by);
          const pB = padHash.get(k);
          if (pB) {
            for (const p of pB) {
              if (p.sigId === sigId) continue;
              const pName = p.sigId > 0 ? workingSignals[p.sigId - 1]?.name || '' : '';
              const baseClr =
                p.kind === 'hole' ? drcClr.drillClearanceMm : p.kind === 'smd' ? drcClr.smdViaMm : drcClr.padViaMm;
              const req = p.kind === 'hole' ? baseClr : getPairReqMm(baseClr, sigName, pName);
              const d = obstaclePointDistance(p, vx, vy) - octagonAllowance(p);
              if (d - vr < req + 0.004) return false;
            }
          }
          const vB = viaHash.get(k);
          if (vB) {
            for (const ov of vB) {
              const otherName = workingSignals[ov.sigId - 1]?.name || '';
              const ovr = Math.max(ov.v.diameter || 0.6, ov.v.drill || 0.3) / 2;
              const req =
                otherName === sigName
                  ? drcClr.sameSignalViaViaMm
                  : getPairReqMm(drcClr.viaViaMm, sigName, otherName);
              if (Math.hypot(vx - ov.v.x, vy - ov.v.y) - vr - ovr < req + 0.004) return false;
            }
          }
          for (const lNum of activeLayers) {
            const wB = wireHashByLayer.get(lNum)?.get(k);
            if (!wB) continue;
            for (const fw of wB) {
              if (fw.sigId === sigId || fw.w.id.startsWith('ar_grd_')) continue;
              const otherName = workingSignals[fw.sigId - 1]?.name || '';
              const reqWV = getPairReqMm(drcClr.wireViaMm, sigName, otherName);
              if (pointToSegmentDist(vx, vy, fw.w.x1, fw.w.y1, fw.w.x2, fw.w.y2) - vr - fw.w.width / 2 < reqWV + 0.004) {
                return false;
              }
            }
          }
        }
      }
      return true;
    };

    let patchAirwires = computeAirwires(finalProject.board, libraries, [], finalProject, true).filter(
      (aw) => !skippedPolygonSignals.has(aw.signal)
    );

    if (patchAirwires.length > 0 && patchAirwires.length <= 36) {
      // Ensure spatial hashes reflect exact finalProject.board state
      for (let l = 1; l <= 16; l++) wireHashByLayer.get(l)?.clear();
      viaHash.clear();
      for (const sig of finalProject.board.signals) {
        const sId = sigNameToId.get(sig.name) || -1;
        if (sId <= 0) continue;
        for (const w of sig.wires) {
          if (w.layer >= 1 && w.layer <= 16) insertWireHash({ sigId: sId, w });
        }
        for (const v of sig.vias) insertViaHash({ sigId: sId, v });
      }

      let patchIdCounter = 0;
      let patchDrc = runRoutingDrc(finalProject);

      // A hard connection can require an escape far beyond either local box.
      // Single-variant callers can explicitly trade more memory and time for
      // one extra pass. Keep the two existing fast passes and all acceptance checks.
      const extended = cfg.wholeBoardRecovery && numLayers === 2 && mainOutline?.length &&
        activeLayers.includes(1) && activeLayers.includes(16) && topDir !== 'off' && botDir !== 'off';
      // Use physical bounds, not the padded main grid or off-board labels.
      const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
      if (extended) for (const ring of mainOutline) for (const p of ring) {
        bounds.minX = Math.min(bounds.minX, p.x);
        bounds.minY = Math.min(bounds.minY, p.y);
        bounds.maxX = Math.max(bounds.maxX, p.x);
        bounds.maxY = Math.max(bounds.maxY, p.y);
      }
      for (let pRound = 0; pRound < (extended ? 3 : 2) && patchAirwires.length > 0; pRound++) {
        const wholeBoard = pRound === 2;
        if (wholeBoard && patchAirwires.length > 12) break;
        let pending = wholeBoard && onProgress && skippedPolygonSignals.size
          ? computeAirwires(finalProject.board, libraries, [], finalProject).length
          : patchAirwires.length;
        // Reserve scarce cross-board corridors for the longest gaps first.
        const order = wholeBoard ? -1 : 1;
        patchAirwires.sort(
          (a, b) => order * (Math.hypot(a.x2 - a.x1, a.y2 - a.y1) - Math.hypot(b.x2 - b.x1, b.y2 - b.y1))
        );

        for (let ai = 0; ai < patchAirwires.length; ai++) {
          const aw = patchAirwires[ai];
          const sigId = sigNameToId.get(aw.signal) || -1;
          const sig = finalProject.board.signals.find((s) => s.name === aw.signal);
          if (!sig || sigId <= 0) continue;
          if (mainOutline && (!pointInPolygon(aw.x1, aw.y1, mainOutline) || !pointInPolygon(aw.x2, aw.y2, mainOutline))) continue;

          const sigRules = rulesBySigName.get(aw.signal) || resolveSignalRules(baseProject, aw.signal, cfg);
          const isPower = isPowerSignalName(aw.signal);
          const desiredW = getDesiredTraceWidth(aw.signal, isPower);
          const minLegalW = getMinLegalWidth(aw.signal);
          const widthCandidates =
            desiredW > minLegalW + 0.005 ? [desiredW, minLegalW] : [Math.max(desiredW, minLegalW)];
          const sigViaDrill = Math.max(getMinLegalDrill(aw.signal), sigRules.viaDrillMm ?? cfg.viaDrillMm);
          const sigViaDia = Math.max(getMinLegalViaDia(aw.signal), sigRules.viaDiameterMm ?? cfg.viaDiameterMm);
          const vr = sigViaDia / 2;

          let allowedMask = allLayersMask;
          if (sigRules.routingLayers && sigRules.routingLayers.length > 0) {
            let m = 0;
            for (const lNum of sigRules.routingLayers) {
              const li = layerNumToIdx.get(lNum);
              if (li !== undefined) m |= 1 << li;
            }
            if (m !== 0) allowedMask = m;
          }

          const awLen = Math.hypot(aw.x2 - aw.x1, aw.y2 - aw.y1);
          const margin =
            pRound === 0
              ? awLen <= 16
                ? 6.5
                : awLen <= 55
                ? 10
                : 12
              : awLen <= 20
              ? 12
              : 28;
          const rawMinX = wholeBoard ? bounds.minX : Math.max(minX, Math.min(aw.x1, aw.x2) - margin);
          const rawMaxX = wholeBoard ? bounds.maxX : Math.min(maxX, Math.max(aw.x1, aw.x2) + margin);
          const rawMinY = wholeBoard ? bounds.minY : Math.max(minY, Math.min(aw.y1, aw.y2) - margin);
          const rawMaxY = wholeBoard ? bounds.maxY : Math.min(maxY, Math.max(aw.y1, aw.y2) + margin);
          const boxW = Math.max(4, rawMaxX - rawMinX);
          const boxH = Math.max(4, rawMaxY - rawMinY);
          const maxLocCells =
            pRound === 0
              ? numLayers <= 2
                ? 105000
                : 72000
              : numLayers <= 2
              ? 135000
              : 88000;
          const baseLocStep =
            adaptivePlan.fanoutMode === 'fine-pitch'
              ? Math.min(0.127, adaptivePlan.fineStepMm)
              : awLen <= 16
                ? 0.095
                : awLen <= 55
                  ? 0.127
                  : 0.165;
          const locStep = wholeBoard ? 0.05 : Math.min(0.28, Math.max(baseLocStep, Math.sqrt((boxW * boxH) / maxLocCells)));

          // Phase-align local grid directly to aw.x1, aw.y1 so fine-pitch SMD pads have 0.000mm snap error!
          const bMinX = aw.x1 - Math.ceil((aw.x1 - rawMinX) / locStep) * locStep;
          const bMinY = aw.y1 - Math.ceil((aw.y1 - rawMinY) / locStep) * locStep;
          const locCols = Math.ceil((rawMaxX - bMinX) / locStep) + 1;
          const locRows = Math.ceil((rawMaxY - bMinY) / locStep) + 1;
          const locLayerSize = locCols * locRows;
          const locTotalCells = locLayerSize * numLayers;
          // 11 bytes/cell plus one via byte per XY and a capped heap.
          // Never silently coarsen the last pass on a larger board.
          const cellLimit = wholeBoard ? 24_000_000 : 420_000;
          if (!Number.isSafeInteger(locTotalCells) || locTotalCells > cellLimit || locCols < 4 || locRows < 4) continue;

          const lToGx = (x: number) => Math.max(0, Math.min(locCols - 1, Math.round((x - bMinX) / locStep)));
          const lToGy = (y: number) => Math.max(0, Math.min(locRows - 1, Math.round((y - bMinY) / locStep)));
          const lToWx = (gx: number) => bMinX + gx * locStep;
          const lToWy = (gy: number) => bMinY + gy * locStep;

          if (wholeBoard && onProgress) {
            const signals = finalProject.board.signals;
            onProgress({
              phaseLabel: `Jemné doroutování · ${aw.signal} (${ai + 1}/${patchAirwires.length}) · ${locStep} mm`,
              project: finalProject, totalAirwires, ripupIterations,
              elapsedMs: Math.max(1, Math.round(performance.now() - variantStartMs)),
              routedCount: Math.max(0, totalAirwires - pending), unroutedCount: pending,
              viaCount: signals.reduce((n, s) => n + s.vias.length, 0),
              totalLengthMm: signals.reduce((n, s) => n + s.wires.reduce(
                (length, w) => length + Math.hypot(w.x2 - w.x1, w.y2 - w.y1), 0), 0),
            });
          }

          // Collect local obstacles once from spatial hashes
          const qPadMargin = Math.max(desiredW / 2, vr) + Math.max(drcClr.wireWireMm, drcClr.padViaMm, drcClr.wirePadMm, 0.5) + 0.8;
          const sBx0 = Math.floor((bMinX - qPadMargin) / SH_CELL);
          const sBx1 = Math.floor((bMinX + locCols * locStep + qPadMargin) / SH_CELL);
          const sBy0 = Math.floor((bMinY - qPadMargin) / SH_CELL);
          const sBy1 = Math.floor((bMinY + locRows * locStep + qPadMargin) / SH_CELL);

          const localPads = new Set<PadObstacle>();
          const localVias = new Set<{ sigId: number; v: EagleVia }>();
          const localWiresByLIdx: Array<Set<{ sigId: number; w: EagleWire }>> = Array.from(
            { length: numLayers },
            () => new Set()
          );
          for (let by = sBy0; by <= sBy1; by++) {
            for (let bx = sBx0; bx <= sBx1; bx++) {
              const k = shKey(bx, by);
              const pB = padHash.get(k);
              if (pB) for (let i = 0; i < pB.length; i++) localPads.add(pB[i]);
              const vB = viaHash.get(k);
              if (vB) for (let i = 0; i < vB.length; i++) localVias.add(vB[i]);
              for (let lIdx = 0; lIdx < numLayers; lIdx++) {
                const wB = wireHashByLayer.get(activeLayers[lIdx])?.get(k);
                if (wB) for (let i = 0; i < wB.length; i++) localWiresByLIdx[lIdx].add(wB[i]);
              }
            }
          }

          // Identify start & end pad objects (for clean centerline pad escape)
          const ownEndPads: PadObstacle[] = [];
          for (const p of localPads) {
            if (p.sigId !== sigId) continue;
            if (
              Math.hypot(p.x - aw.x1, p.y - aw.y1) <= Math.max(p.rx, p.ry, 0.35) + 0.15 ||
              Math.hypot(p.x - aw.x2, p.y - aw.y2) <= Math.max(p.rx, p.ry, 0.35) + 0.15
            ) {
              ownEndPads.push(p);
            }
          }

          // Use the same electrical components as the airwire engine. Walking
          // wires by XY distance alone incorrectly merges crossing top/bottom
          // traces even when there is no via connecting them.
          const bMaxX = bMinX + (locCols - 1) * locStep;
          const bMaxY = bMinY + (locRows - 1) * locStep;
          const localAnchors = (x: number, y: number, anchors: EagleRoutingAnchor[] = []) => {
            const candidates = anchors
              .filter(a => a.x >= bMinX && a.x <= bMaxX && a.y >= bMinY && a.y <= bMaxY)
              .map(a => ({ x: a.x, y: a.y, mask: a.layers.reduce((mask, layer) => {
                const index = layerNumToIdx.get(layer);
                return index === undefined ? mask : mask | (1 << index);
              }, 0) }))
              .filter(a => a.mask !== 0);
            if (wholeBoard || candidates.length <= 240) return candidates;
            return candidates.sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y)).slice(0, 240);
          };
          const startAnchors = localAnchors(aw.x1, aw.y1, aw.routingAnchors?.start);
          const endAnchors = localAnchors(aw.x2, aw.y2, aw.routingAnchors?.end);
          if (!startAnchors.length || !endAnchors.length) continue;

          let routedPatch = false;
          for (const tryW of widthCandidates) {
            if (routedPatch) break;
            const hw = tryW / 2;
            const locObs = new Uint8Array(locTotalCells);
            const locViaBlk = new Uint8Array(locLayerSize);

            // Board outline mask inside local box
            if (mainOutline) {
              const insideBoth =
                pointInPolygon(aw.x1, aw.y1, mainOutline) && pointInPolygon(aw.x2, aw.y2, mainOutline);
              if (insideBoth) {
                for (let gy = 0; gy < locRows; gy++) {
                  const wy = lToWy(gy);
                  const rowOff = gy * locCols;
                  for (let gx = 0; gx < locCols; gx++) {
                    const wx = lToWx(gx);
                    if (!fine && !pointInPolygon(wx, wy, mainOutline)) {
                      locViaBlk[rowOff + gx] = 1;
                      for (let lIdx = 0; lIdx < numLayers; lIdx++) locObs[lIdx * locLayerSize + rowOff + gx] = 1;
                    } else {
                      const distance = fine ? Math.min(wx - bounds.minX, bounds.maxX - wx, wy - bounds.minY, bounds.maxY - wy) :
                        distToPolygonEdges(wx, wy, mainOutline);
                      if (distance < edgeClearance + vr) locViaBlk[rowOff + gx] = 1;
                      if (distance < edgeClearance + hw) {
                        for (let lIdx = 0; lIdx < numLayers; lIdx++) locObs[lIdx * locLayerSize + rowOff + gx] = 1;
                      }
                    }
                  }
                }
              }
            }

            // Stamp foreign pads & holes
            for (const p of localPads) {
              if (p.sigId === sigId) {
                // A wire can tap its own pad, but don't drill through it.
                if (extended) {
                  const gap = vr + 0.05 + octagonAllowance(p);
                  const gx1 = lToGx(p.x + p.rx + gap), gy1 = lToGy(p.y + p.ry + gap);
                  for (let gy = lToGy(p.y - p.ry - gap); gy <= gy1; gy++) {
                    for (let gx = lToGx(p.x - p.rx - gap); gx <= gx1; gx++) {
                      if (obstaclePointDistance(p, lToWx(gx), lToWy(gy)) < gap) locViaBlk[gy * locCols + gx] = 1;
                    }
                  }
                }
                continue;
              }
              const pName = p.sigId > 0 ? workingSignals[p.sigId - 1]?.name || '' : '';
              const baseClr =
                p.kind === 'hole' ? drcClr.drillClearanceMm : p.kind === 'smd' ? drcClr.smdWireMm : drcClr.wirePadMm;
              const reqWClr = (p.kind === 'hole' ? baseClr : getPairReqMm(baseClr, sig.name, pName)) + hw + 0.008 + octagonAllowance(p);
              const gx0 = lToGx(p.x - p.rx - reqWClr);
              const gx1 = lToGx(p.x + p.rx + reqWClr);
              const gy0 = lToGy(p.y - p.ry - reqWClr);
              const gy1 = lToGy(p.y + p.ry + reqWClr);
              for (let gy = gy0; gy <= gy1; gy++) {
                const wy = lToWy(gy);
                const dyA = Math.abs(wy - p.y);
                const rowOff = gy * locCols;
                for (let gx = gx0; gx <= gx1; gx++) {
                  const wx = lToWx(gx);
                  const dxA = Math.abs(wx - p.x);
                  const dist = obstaclePointDistance(p, wx, wy);
                  if (dist < reqWClr) {
                    for (let lIdx = 0; lIdx < numLayers; lIdx++) {
                      if (p.layerMask & (1 << lIdx)) locObs[lIdx * locLayerSize + rowOff + gx] = 1;
                    }
                  }
                }
              }
              const baseVClr =
                p.kind === 'hole' ? drcClr.drillClearanceMm : p.kind === 'smd' ? drcClr.smdViaMm : drcClr.padViaMm;
              const reqVClr = (p.kind === 'hole' ? baseVClr : getPairReqMm(baseVClr, sig.name, pName)) + vr + 0.01 + octagonAllowance(p);
              const vgx0 = lToGx(p.x - p.rx - reqVClr);
              const vgx1 = lToGx(p.x + p.rx + reqVClr);
              const vgy0 = lToGy(p.y - p.ry - reqVClr);
              const vgy1 = lToGy(p.y + p.ry + reqVClr);
              for (let gy = vgy0; gy <= vgy1; gy++) {
                const wy = lToWy(gy);
                const dyA = Math.abs(wy - p.y);
                const rowOff = gy * locCols;
                for (let gx = vgx0; gx <= vgx1; gx++) {
                  const wx = lToWx(gx);
                  const dxA = Math.abs(wx - p.x);
                  const dist = obstaclePointDistance(p, wx, wy);
                  if (dist < reqVClr) locViaBlk[rowOff + gx] = 1;
                }
              }
            }

            // Stamp vias (foreign + same-signal via-via)
            for (const fv of localVias) {
              const otherName = workingSignals[fv.sigId - 1]?.name || '';
              const ovr = Math.max(fv.v.diameter || 0.6, fv.v.drill || 0.3) / 2;
              const reqVV =
                (fv.sigId === sigId
                  ? drcClr.sameSignalViaViaMm
                  : getPairReqMm(drcClr.viaViaMm, sig.name, otherName)) +
                vr +
                ovr +
                0.01;
              const vgx0 = lToGx(fv.v.x - reqVV);
              const vgx1 = lToGx(fv.v.x + reqVV);
              const vgy0 = lToGy(fv.v.y - reqVV);
              const vgy1 = lToGy(fv.v.y + reqVV);
              for (let gy = vgy0; gy <= vgy1; gy++) {
                const wy = lToWy(gy);
                const rowOff = gy * locCols;
                for (let gx = vgx0; gx <= vgx1; gx++) {
                  if (Math.hypot(lToWx(gx) - fv.v.x, wy - fv.v.y) < reqVV) locViaBlk[rowOff + gx] = 1;
                }
              }
              if (fv.sigId !== sigId) {
                const reqWV = getPairReqMm(drcClr.wireViaMm, sig.name, otherName) + hw + ovr + 0.008;
                const gx0 = lToGx(fv.v.x - reqWV);
                const gx1 = lToGx(fv.v.x + reqWV);
                const gy0 = lToGy(fv.v.y - reqWV);
                const gy1 = lToGy(fv.v.y + reqWV);
                for (let gy = gy0; gy <= gy1; gy++) {
                  const wy = lToWy(gy);
                  const rowOff = gy * locCols;
                  for (let gx = gx0; gx <= gx1; gx++) {
                    if (Math.hypot(lToWx(gx) - fv.v.x, wy - fv.v.y) < reqWV) {
                      for (let lIdx = 0; lIdx < numLayers; lIdx++) locObs[lIdx * locLayerSize + rowOff + gx] = 1;
                    }
                  }
                }
              }
            }

            // Stamp foreign wires on each layer + into locViaBlk
            for (let lIdx = 0; lIdx < numLayers; lIdx++) {
              const lOff = lIdx * locLayerSize;
              for (const fw of localWiresByLIdx[lIdx]) {
                if (fw.sigId === sigId || fw.w.id.startsWith('ar_grd_')) continue;
                const otherName = workingSignals[fw.sigId - 1]?.name || '';
                const ohw = (fw.w.width || signalTraceWidth) / 2;
                const reqWW = getPairReqMm(drcClr.wireWireMm, sig.name, otherName) + hw + ohw + 0.008;
                const gx0 = lToGx(Math.min(fw.w.x1, fw.w.x2) - reqWW);
                const gx1 = lToGx(Math.max(fw.w.x1, fw.w.x2) + reqWW);
                const gy0 = lToGy(Math.min(fw.w.y1, fw.w.y2) - reqWW);
                const gy1 = lToGy(Math.max(fw.w.y1, fw.w.y2) + reqWW);
                for (let gy = gy0; gy <= gy1; gy++) {
                  const wy = lToWy(gy);
                  const rowOff = gy * locCols;
                  for (let gx = gx0; gx <= gx1; gx++) {
                    if (pointToSegmentDist(lToWx(gx), wy, fw.w.x1, fw.w.y1, fw.w.x2, fw.w.y2) < reqWW) {
                      locObs[lOff + rowOff + gx] = 1;
                    }
                  }
                }
                const reqWV = getPairReqMm(drcClr.wireViaMm, sig.name, otherName) + vr + ohw + 0.01;
                const vgx0 = lToGx(Math.min(fw.w.x1, fw.w.x2) - reqWV);
                const vgx1 = lToGx(Math.max(fw.w.x1, fw.w.x2) + reqWV);
                const vgy0 = lToGy(Math.min(fw.w.y1, fw.w.y2) - reqWV);
                const vgy1 = lToGy(Math.max(fw.w.y1, fw.w.y2) + reqWV);
                for (let gy = vgy0; gy <= vgy1; gy++) {
                  const wy = lToWy(gy);
                  const rowOff = gy * locCols;
                  for (let gx = vgx0; gx <= vgx1; gx++) {
                    if (pointToSegmentDist(lToWx(gx), wy, fw.w.x1, fw.w.y1, fw.w.x2, fw.w.y2) < reqWV) {
                      locViaBlk[rowOff + gx] = 1;
                    }
                  }
                }
              }
            }

            // Match isSegmentClean's extra margin during the long search so
            // that a shortcut beside a restrict edge survives exact validation.
            const restrictRadius = wholeBoard ? hw + 0.25 * Math.max(clearance, sigRules.clearanceMm) : hw;
            // Stamp restrict zones inside local box
            if (restrictZones.length > 0) {
              for (const z of restrictZones) {
                if (z.layer === 46 && z.platedSlotSignal && z.platedSlotSignal === sig.name) continue;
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
                  const cr = z.radius ?? 0;
                  zMinX = (z.cx ?? 0) - cr;
                  zMaxX = (z.cx ?? 0) + cr;
                  zMinY = (z.cy ?? 0) - cr;
                  zMaxY = (z.cy ?? 0) + cr;
                } else if (z.kind === 'wire') {
                  const wh = (z.width ?? 0.2) / 2;
                  zMinX = Math.min(z.x1 ?? 0, z.x2 ?? 0) - wh;
                  zMaxX = Math.max(z.x1 ?? 0, z.x2 ?? 0) + wh;
                  zMinY = Math.min(z.y1 ?? 0, z.y2 ?? 0) - wh;
                  zMaxY = Math.max(z.y1 ?? 0, z.y2 ?? 0) + wh;
                } else if (z.kind === 'polygon' && z.vertices && z.vertices.length >= 3) {
                  for (const v of z.vertices) {
                    if (v.x < zMinX) zMinX = v.x;
                    if (v.x > zMaxX) zMaxX = v.x;
                    if (v.y < zMinY) zMinY = v.y;
                    if (v.y > zMaxY) zMaxY = v.y;
                  }
                } else {
                  continue;
                }
                const zRad = Math.max(restrictRadius, vr) + 0.05;
                if (
                  zMaxX + zRad < bMinX ||
                  zMinX - zRad > bMaxX ||
                  zMaxY + zRad < bMinY ||
                  zMinY - zRad > bMaxY
                ) {
                  continue;
                }
                const gx0 = lToGx(zMinX - zRad);
                const gx1 = lToGx(zMaxX + zRad);
                const gy0 = lToGy(zMinY - zRad);
                const gy1 = lToGy(zMaxY + zRad);
                for (let gy = gy0; gy <= gy1; gy++) {
                  const wy = lToWy(gy);
                  const rowOff = gy * locCols;
                  for (let gx = gx0; gx <= gx1; gx++) {
                    const wx = lToWx(gx);
                    if ((z.blocksVias || z.blocksTop || z.blocksBottom || z.layer === 46) && pointTouchesRestrictZone(wx, wy, vr, z)) {
                      locViaBlk[rowOff + gx] = 1;
                    }
                    if (pointTouchesRestrictZone(wx, wy, restrictRadius, z)) {
                      for (let lIdx = 0; lIdx < numLayers; lIdx++) {
                        const lNum = activeLayers[lIdx];
                        if (z.layer === 46 || (lNum === 1 && z.blocksTop) || (lNum === 16 && z.blocksBottom)) {
                          locObs[lIdx * locLayerSize + rowOff + gx] = 1;
                        }
                      }
                    }
                  }
                }
              }
            }

            // Clean pad-centerline escape carve-out for start/end own pads (enables 0.5mm USB-C & VBUS straight exit!)
            for (const p of extended ? [] : ownEndPads) {
              const gx0 = lToGx(p.x - p.rx * 0.5);
              const gx1 = lToGx(p.x + p.rx * 0.5);
              const gy0 = lToGy(p.y - p.ry * 0.5);
              const gy1 = lToGy(p.y + p.ry * 0.5);
              for (let gy = gy0; gy <= gy1; gy++) {
                const rowOff = gy * locCols;
                for (let gx = gx0; gx <= gx1; gx++) {
                  for (let lIdx = 0; lIdx < numLayers; lIdx++) {
                    if (p.layerMask & (1 << lIdx)) locObs[lIdx * locLayerSize + rowOff + gx] = 0;
                  }
                }
              }
            }

            // Seed A* start & goal sets from Steiner anchors
            const locGoal = new Uint8Array(locTotalCells);
            const locG = new Float32Array(locTotalCells);
            locG.fill(Infinity);
            const locParent = new Int32Array(locTotalCells);
            locParent.fill(-1);
            const locClosed = new Uint8Array(locTotalCells);

            const heapNodes = new Int32Array(Math.min(locTotalCells * 2 + 64, 520000));
            const heapF = new Float32Array(heapNodes.length);
            let hSize = 0;
            const lPush = (node: number, fVal: number) => {
              if (hSize >= heapNodes.length) return;
              let idx = hSize++;
              heapNodes[idx] = node;
              heapF[idx] = fVal;
              while (idx > 0) {
                const par = (idx - 1) >> 1;
                if (heapF[par] <= heapF[idx]) break;
                const tn = heapNodes[par];
                const tf = heapF[par];
                heapNodes[par] = heapNodes[idx];
                heapF[par] = heapF[idx];
                heapNodes[idx] = tn;
                heapF[idx] = tf;
                idx = par;
              }
            };
            const lPop = (): number => {
              const top = heapNodes[0];
              hSize--;
              if (hSize > 0) {
                heapNodes[0] = heapNodes[hSize];
                heapF[0] = heapF[hSize];
                let idx = 0;
                while (true) {
                  const l = (idx << 1) + 1;
                  const r = l + 1;
                  let sm = idx;
                  if (l < hSize && heapF[l] < heapF[sm]) sm = l;
                  if (r < hSize && heapF[r] < heapF[sm]) sm = r;
                  if (sm === idx) break;
                  const tn = heapNodes[sm];
                  const tf = heapF[sm];
                  heapNodes[sm] = heapNodes[idx];
                  heapF[sm] = heapF[idx];
                  heapNodes[idx] = tn;
                  heapF[idx] = tf;
                  idx = sm;
                }
              }
              return top;
            };

            const endGx0 = lToGx(aw.x2);
            const endGy0 = lToGy(aw.y2);
            const endGridPts: Array<{ gx: number; gy: number }> = [];
            const startAnchorByCell = new Map<number, { x: number; y: number }>();
            const endAnchorByCell = new Map<number, { x: number; y: number }>();
            for (const ea of endAnchors) {
              const egx = lToGx(ea.x);
              const egy = lToGy(ea.y);
              endGridPts.push({ gx: egx, gy: egy });
              for (let lIdx = 0; lIdx < numLayers; lIdx++) {
                if (!(ea.mask & (1 << lIdx))) continue;
                const idx = lIdx * locLayerSize + egy * locCols + egx;
                if (extended && (locObs[idx] || !(allowedMask & (1 << lIdx)))) continue;
                locObs[idx] = 0;
                locGoal[idx] = 1;
                endAnchorByCell.set(idx, ea);
              }
            }

            const lHeur = (gx: number, gy: number): number => {
              const dx = Math.abs(gx - endGx0);
              const dy = Math.abs(gy - endGy0);
              let best = Math.max(dx, dy) + 0.4142 * Math.min(dx, dy);
              if (endGridPts.length > 1 && endGridPts.length <= 24) {
                for (let i = 1; i < endGridPts.length; i++) {
                  const ddx = Math.abs(gx - endGridPts[i].gx);
                  const ddy = Math.abs(gy - endGridPts[i].gy);
                  const d = Math.max(ddx, ddy) + 0.4142 * Math.min(ddx, ddy);
                  if (d < best) best = d;
                }
              }
              return best;
            };

            for (const sa of startAnchors) {
              const sgx = lToGx(sa.x);
              const sgy = lToGy(sa.y);
              for (let lIdx = 0; lIdx < numLayers; lIdx++) {
                if (!(sa.mask & (1 << lIdx))) continue;
                const idx = lIdx * locLayerSize + sgy * locCols + sgx;
                if (extended && (locObs[idx] || !(allowedMask & (1 << lIdx)))) continue;
                locObs[idx] = 0;
                startAnchorByCell.set(idx, sa);
                if (locG[idx] > 0) {
                  locG[idx] = 0;
                  lPush(idx, lHeur(sgx, sgy) * 1.28);
                }
              }
            }

            const locViaCost = Math.max(6, Math.round((wholeBoard ? 5 : 1.6) / locStep));
            const maxLocExp = wholeBoard ? locTotalCells : Math.min(locTotalCells, 110000);
            let locExp = 0;
            let foundGoal = -1;

            // Keep the search loop small enough for JIT compilation. Compare
            // costs at stored precision on large grids to avoid queueing ties.
            const searchRecoveryGrid = () => {
              while (hSize > 0 && locExp < maxLocExp) {
                const curr = lPop();
                if (locClosed[curr]) continue;
                locClosed[curr] = 1;
                locExp++;
                if (locGoal[curr]) {
                  foundGoal = curr;
                  break;
                }
                const cL = (curr / locLayerSize) | 0;
                const rem = curr - cL * locLayerSize;
                const cy = (rem / locCols) | 0;
                const cx = rem - cy * locCols;
                const cG = locG[curr];
                const lOff = cL * locLayerSize;
                let prevDx = 0;
                let prevDy = 0;
                const prev = locParent[curr];
                if (prev >= 0 && ((prev / locLayerSize) | 0) === cL) {
                  const prevRem = prev - cL * locLayerSize;
                  const prevY = (prevRem / locCols) | 0;
                  const prevX = prevRem - prevY * locCols;
                  prevDx = cx - prevX;
                  prevDy = cy - prevY;
                }

                for (let d = 0; d < 8; d++) {
                  const nx = cx + DIRS[d].dx;
                  const ny = cy + DIRS[d].dy;
                  if (nx < 0 || nx >= locCols || ny < 0 || ny >= locRows) continue;
                  if (directionalRoutingRegions.length && !isRegionalTraceDirectionAllowed(
                    directionalRoutingRegions, lToWx(cx), lToWy(cy), lToWx(nx), lToWy(ny)
                  )) continue;
                  const nIdx = lOff + ny * locCols + nx;
                  if (locClosed[nIdx] || locObs[nIdx] === 1) continue;
                  if (d >= 4) {
                    // Prevent diagonal corner cutting through blocked orthogonal neighbors
                    if (
                      locObs[lOff + cy * locCols + nx] === 1 ||
                      locObs[lOff + ny * locCols + cx] === 1
                    ) {
                      continue;
                    }
                  }
                  let nG = cG + DIRS[d].baseCost;
                  if ((prevDx !== 0 || prevDy !== 0) &&
                    (prevDx !== DIRS[d].dx || prevDy !== DIRS[d].dy)) {
                    const previousLength = Math.hypot(prevDx, prevDy);
                    const nextLength = Math.hypot(DIRS[d].dx, DIRS[d].dy);
                    const cosine = (prevDx * DIRS[d].dx + prevDy * DIRS[d].dy) / (previousLength * nextLength);
                    nG += 0.95 * (1 - cosine);
                  }
                  if ((wholeBoard ? Math.fround(nG) : nG) < locG[nIdx]) {
                    locG[nIdx] = nG;
                    locParent[nIdx] = curr;
                    lPush(nIdx, nG + lHeur(nx, ny) * 1.28);
                  }
                }

                if (numLayers >= 2 && locViaBlk[cy * locCols + cx] === 0) {
                  for (let oL = 0; oL < numLayers; oL++) {
                    if (oL === cL) continue;
                    if (!(allowedMask & (1 << oL))) continue;
                    const vIdx = oL * locLayerSize + cy * locCols + cx;
                    if (locClosed[vIdx] || locObs[vIdx] === 1) continue;
                    const nG = cG + locViaCost;
                    if ((wholeBoard ? Math.fround(nG) : nG) < locG[vIdx]) {
                      locG[vIdx] = nG;
                      locParent[vIdx] = curr;
                      lPush(vIdx, nG + lHeur(cx, cy) * 1.28);
                    }
                  }
                }
              }
            };
            searchRecoveryGrid();

            if (foundGoal < 0) continue;

            // Reconstruct path & snap start/end cleanly to exact anchor points
            const rawNodes: Array<{ lIdx: number; x: number; y: number }> = [];
            let tn = foundGoal;
            while (tn >= 0) {
              const lIdx = (tn / locLayerSize) | 0;
              const rem = tn - lIdx * locLayerSize;
              const gy = (rem / locCols) | 0;
              const gx = rem - gy * locCols;
              rawNodes.push({ lIdx, x: lToWx(gx), y: lToWy(gy) });
              tn = locParent[tn];
            }
            const rootCell = rawNodes[rawNodes.length - 1];
            const startCell = rootCell.lIdx * locLayerSize + lToGy(rootCell.y) * locCols + lToGx(rootCell.x);
            rawNodes.reverse();

            // Keep grid via transitions fixed; append short copper stubs to
            // the exact selected anchors rather than shifting via coordinates.
            const exactStart = startAnchorByCell.get(startCell);
            const exactEnd = endAnchorByCell.get(foundGoal);
            if (!exactStart || !exactEnd) continue;
            rawNodes.unshift({ lIdx: rawNodes[0].lIdx, ...exactStart });
            rawNodes.push({ lIdx: rawNodes[rawNodes.length - 1].lIdx, ...exactEnd });

            const routingNodes = simplifyOctilinearPath(rawNodes, (start, end) => {
              const layer = activeLayers[start.lIdx];
              return isRegionalTraceDirectionAllowed(directionalRoutingRegions, start.x, start.y, end.x, end.y) &&
                isSegmentClean(start.x, start.y, end.x, end.y, layer, tryW, sigId, Math.max(clearance, sigRules.clearanceMm)) &&
                computeWireDrcDeficit({
                  id: 'ar_p6g_simplify',
                  x1: start.x,
                  y1: start.y,
                  x2: end.x,
                  y2: end.y,
                  width: tryW,
                  layer,
                }, sig.name, tryW, undefined) <= 0;
            });

            // Merge collinear segments on same layer and emit vias
            const pTag = ++patchIdCounter;
            const newWires: EagleWire[] = [];
            const newVias: EagleVia[] = [];
            let segStart = routingNodes[0];
            let prevNd = routingNodes[0];
            let wCnt = 0;
            let vCnt = 0;
            const emitWire = (a: { lIdx: number; x: number; y: number }, b: { lIdx: number; x: number; y: number }) => {
              if (Math.hypot(b.x - a.x, b.y - a.y) < 0.005) return;
              newWires.push({
                id: `ar_p6g_${runStamp}_${pTag}_${wCnt++}`,
                x1: Number(a.x.toFixed(4)),
                y1: Number(a.y.toFixed(4)),
                x2: Number(b.x.toFixed(4)),
                y2: Number(b.y.toFixed(4)),
                width: tryW,
                layer: activeLayers[a.lIdx],
              });
            };
            for (let k = 1; k < routingNodes.length; k++) {
              const cur = routingNodes[k];
              if (cur.lIdx !== prevNd.lIdx) {
                emitWire(segStart, prevNd);
                newVias.push({
                  id: `ar_vp6g_${runStamp}_${pTag}_${vCnt++}`,
                  x: Number(prevNd.x.toFixed(4)),
                  y: Number(prevNd.y.toFixed(4)),
                  drill: sigViaDrill,
                  diameter: sigViaDia,
                  extent: '1-16',
                  shape: cfg.viaShape,
                });
                segStart = cur;
                prevNd = cur;
                continue;
              }
              const dx1 = prevNd.x - segStart.x;
              const dy1 = prevNd.y - segStart.y;
              const dx2 = cur.x - prevNd.x;
              const dy2 = cur.y - prevNd.y;
              const cross = Math.abs(dx1 * dy2 - dy1 * dx2);
              const dot = dx1 * dx2 + dy1 * dy2;
              if (cross > 1e-4 || dot < 0) {
                emitWire(segStart, prevNd);
                segStart = prevNd;
              }
              prevNd = cur;
            }
            if (prevNd.lIdx === segStart.lIdx) emitWire(segStart, prevNd);

            if (newWires.length === 0 && newVias.length === 0) continue;

            // Exact DRC verification of every wire and via before committing!
            let allClean = true;
            for (const w of newWires) {
              if (!isRegionalTraceDirectionAllowed(directionalRoutingRegions, w.x1, w.y1, w.x2, w.y2) ||
                !isSegmentClean(w.x1, w.y1, w.x2, w.y2, w.layer, w.width, sigId, Math.max(clearance, sigRules.clearanceMm)) ||
                computeWireDrcDeficit(w, sig.name, w.width, undefined) > 0) {
                allClean = false;
                break;
              }
            }
            if (allClean) {
              for (const v of newVias) {
                if (findViaRoutingRegion(finalProject.board, v) || !verifyLocalViaClean(v.x, v.y, v.diameter, sigId, sig.name)) {
                  allClean = false;
                  break;
                }
              }
            }
            if (!allClean) continue;

            // A stale or coarsely snapped candidate must really join two pad
            // components; never keep copper from a no-op repair.
            const signalBoard = { ...finalProject.board, signals: [sig] };
            const openBefore = computeAirwires(signalBoard, libraries, [], finalProject).length;
            sig.wires.push(...newWires);
            sig.vias.push(...newVias);
            if (computeAirwires(signalBoard, libraries, [], finalProject).length >= openBefore) {
              sig.wires.length -= newWires.length;
              sig.vias.length -= newVias.length;
              continue;
            }
            const nextDrc = runRoutingDrc(finalProject);
            if (newRoutingViolations(patchDrc, nextDrc).length > 0) {
              sig.wires.length -= newWires.length;
              sig.vias.length -= newVias.length;
              continue;
            }
            patchDrc = nextDrc;
            pending--;
            for (const w of newWires) {
              insertWireHash({ sigId, w });
            }
            for (const v of newVias) {
              insertViaHash({ sigId, v });
            }
            routedPatch = true;
          }
        }

        // The second round has a wider window and may succeed even after a
        // first round with no progress.
        patchAirwires = computeAirwires(finalProject.board, libraries, [], finalProject, true).filter(
          (aw) => !skippedPolygonSignals.has(aw.signal)
        );
      }

      // Each accepted patch has already passed exact DRC. Do not remove
      // unrelated nearby repairs as a proxy for resolving a violation.
    }
  }

  if (getRoutingRegions(finalProject.board).length) {
    const existingWires = new Set(preExistingProject.board.signals.flatMap(signal => signal.wires.map(wire => wire.id)));
    const existingVias = new Set(preExistingProject.board.signals.flatMap(signal => signal.vias.map(via => via.id)));
    finalProject = { ...finalProject, board: { ...finalProject.board, signals: finalProject.board.signals.map(signal => ({
      ...signal,
      wires: signal.wires.flatMap(wire => existingWires.has(wire.id) ? [wire] : applyRegionalWidths(finalProject.board, wire)),
      vias: signal.vias.filter(via => existingVias.has(via.id) || !findViaRoutingRegion(finalProject.board, via)),
    })) } };
    for (const style of ['rounded', 'hand_drawn'] as const) {
      if (getRoutingRegions(finalProject.board).some(region => region.rules.traceStyle === style)) {
        const styled = applyHandDrawnStyleToBoard(finalProject, libraries, cfg, style, cfg.handDrawnCurvature,
          wire => !existingWires.has(wire.id) && regionalTraceStyle(finalProject.board, wire, cfg.traceStyle) === style);
        finalProject = { ...finalProject, board: styled.board };
      }
    }
    // Late patch routes also pass through this gate: never keep a widened/curved route that shorts foreign copper.
    const contacts = collectCopperContacts(finalProject.board, libraries);
    const zones = collectBoardRestrictZones(finalProject.board, libraries);
    finalProject = { ...finalProject, board: { ...finalProject.board, signals: finalProject.board.signals.map(signal => ({
      ...signal,
      wires: signal.wires.filter(wire => {
        if (existingWires.has(wire.id) || wire.layer < 1 || wire.layer > 16) return true;
        if (findTraceRestrictZone(zones, wire, signal.name)) return false;
        const copper = offsetCopper(wireCopper(wire), resolveSignalRules(finalProject, signal.name, cfg).effectiveClearanceMm);
        return !contacts.some(contact => contact.signal !== signal.name && contact.layers.includes(wire.layer) && intersectCopper(copper, contact.paths).length > 0);
      }),
    })) } };
  }

  // Optimize only ordinary two-layer routes after all recovery passes.
  // The spatial index is a cheap conservative prefilter; final DRC sees
  // the actual candidate board, including routes accepted by this pass.
  if (!fine && numLayers === 2 && topDir !== 'off' && botDir !== 'off' &&
      activeLayers.includes(1) && activeLayers.includes(16)) {
    let indexedProject: EagleProject | undefined;
    finalProject = optimizeFinalViaTransitions(finalProject, libraries, cfg, preExistingWireIds, preExistingViaIds,
      (wire, name, candidateBase) => {
        if (indexedProject !== candidateBase) {
          for (const layer of activeLayers) wireHashByLayer.get(layer)?.clear();
          viaHash.clear();
          for (const signal of candidateBase.board.signals) {
            const sigId = sigNameToId.get(signal.name);
            if (!sigId) continue;
            for (const w of signal.wires) insertWireHash({ sigId, w });
            for (const v of signal.vias) insertViaHash({ sigId, v });
          }
          indexedProject = candidateBase;
        }
        const rule = rulesBySigName.get(name)!;
        return isSegmentClean(wire.x1, wire.y1, wire.x2, wire.y2, wire.layer, wire.width,
          sigNameToId.get(name)!, rule.effectiveClearanceMm);
      });
  }

  // Recompute exact final stats after DRC sanitization
  viaCount = 0;
  totalLengthMm = 0;
  for (const sig of finalProject.board.signals) {
    viaCount += sig.vias.length;
    for (const w of sig.wires) {
      if (w.layer >= 1 && w.layer <= 16) {
        totalLengthMm += Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
      }
    }
  }

  if (onProgress && cfg.wholeBoardRecovery) {
    routedCount = Math.max(0, totalAirwires - computeAirwires(finalProject.board, libraries, [], finalProject).length);
  }
  onProgress?.({
    phaseLabel: 'Rozlití mědi a závěrečná DRC',
    routedCount,
    unroutedCount: Math.max(0, totalAirwires - routedCount),
    totalAirwires,
    viaCount,
    totalLengthMm: Number(totalLengthMm.toFixed(1)),
    ripupIterations,
    elapsedMs: Math.max(1, Math.round(performance.now() - variantStartMs)),
    project: finalProject,
  });
  const finalAnalysis = analyzeDrc(finalProject, libraries);
  const remainingAirwires = finalAnalysis.airwires;
  routedCount = Math.max(0, totalAirwires - remainingAirwires.length);

  // ============================================================================
  // PHASE 7: AutoRouter Diagnostics & Actionable Recommendations Report
  // ============================================================================
  const postRouteCopperViolations = finalAnalysis.violations.filter(
    (v) => v.code !== 'DRC-AIRWIRE'
  );

  // Compare like with like only at the end. Intermediate passes skip pours.
  const baselineConflicts = preExistingProject.board.signals.some(signal => signal.polygons.length > 0)
    ? analyzeDrc(preExistingProject, libraries).violations.filter(v => v.code !== 'DRC-AIRWIRE')
    : preFlightViolations;
  const newConflictCount = newRoutingViolations(baselineConflicts, postRouteCopperViolations).length;

  const findNearestPinLabel = (x: number, y: number, sigName: string): string => {
    let bestLabel = `(${x.toFixed(1)}, ${y.toFixed(1)})`;
    let bestD = 1.8;
    for (const p of padObstacles) {
      if (!p.element || !p.padName) continue;
      const pSig = p.sigId > 0 ? workingSignals[p.sigId - 1]?.name || '' : '';
      const d = Math.hypot(p.x - x, p.y - y);
      const bonus = pSig === sigName ? -0.35 : 0;
      if (d + bonus < bestD) {
        bestD = d + bonus;
        bestLabel = `${p.element}.${p.padName}`;
      }
    }
    return bestLabel;
  };

  const unroutedDiagnostics: AutorouterUnroutedDiagnostic[] = remainingAirwires.map((aw) => {
    const sigRules = rulesBySigName.get(aw.signal) || resolveSignalRules(finalProject, aw.signal, cfg);
    const fromPin = findNearestPinLabel(aw.x1, aw.y1, aw.signal);
    const toPin = findNearestPinLabel(aw.x2, aw.y2, aw.signal);
    const lenMm = Number(Math.hypot(aw.x2 - aw.x1, aw.y2 - aw.y1).toFixed(2));

    // Find nearby foreign routed signals within 1.9mm of either endpoint
    const blockerSet = new Set<string>();
    for (const oSig of finalProject.board.signals) {
      if (oSig.name === aw.signal) continue;
      for (const ow of oSig.wires) {
        if (
          pointToSegmentDist(aw.x1, aw.y1, ow.x1, ow.y1, ow.x2, ow.y2) < 1.85 ||
          pointToSegmentDist(aw.x2, aw.y2, ow.x1, ow.y1, ow.x2, ow.y2) < 1.85
        ) {
          blockerSet.add(oSig.name);
          if (blockerSet.size >= 5) break;
        }
      }
      if (blockerSet.size >= 5) break;
    }
    const blockerSignals = Array.from(blockerSet);

    // Measure tightest local pad-to-pad gap near endpoints
    let minLocalPadGap = Infinity;
    for (const pA of padObstacles) {
      if (Math.hypot(pA.x - aw.x1, pA.y - aw.y1) < 0.45 || Math.hypot(pA.x - aw.x2, pA.y - aw.y2) < 0.45) {
        for (const pB of padObstacles) {
          if (pB === pA || pB.sigId === pA.sigId) continue;
          const d = Math.hypot(pA.x - pB.x, pA.y - pB.y) - Math.max(pA.rx, pA.ry) - Math.max(pB.rx, pB.ry);
          if (d > 0.02 && d < minLocalPadGap) minLocalPadGap = d;
        }
      }
    }

    const effClr = Math.max(clearance, sigRules.clearanceMm || clearance);
    const requiredCorridor = sigRules.widthMm + 2 * effClr;

    const isOob =
      mainOutline !== null &&
      (!pointInPolygon(aw.x1, aw.y1, mainOutline) || !pointInPolygon(aw.x2, aw.y2, mainOutline));
    const hitsRestrict =
      restrictZones.length > 0 &&
      restrictZones.some(
        (z) =>
          !(z.layer === 46 && z.platedSlotSignal && z.platedSlotSignal === aw.signal) &&
          (z.blocksTop || z.blocksBottom || z.layer === 46) &&
          (pointTouchesRestrictZone(aw.x1, aw.y1, 0.35, z) || pointTouchesRestrictZone(aw.x2, aw.y2, 0.35, z))
      );

    let causeCode: UnroutedRootCause = 'congested_channel';
    let causeTitle = 'Zahlcený routovací kanál / obklíčený vývod';
    let causeDetail = `Vývod ${fromPin} nebo ${toPin} je obklopen již položenými spoji (${
      blockerSignals.length > 0 ? blockerSignals.join(', ') : 'okolní sběrnice'
    }) a při 100% dodržení DRC rozestupů (${effClr.toFixed(2)} mm) na ${activeLayers.length} vrstvách nezbývá volný průchod.`;
    let suggestedFix =
      activeLayers.length <= 2
        ? 'Snižte Clearance na 0.15 mm (6 mil), zjemněte mřížku na 0.20 mm, přepněte Effort na Ultra, nebo povolte 4 vrstvy mědi.'
        : 'Zjemněte mřížku na 0.20 mm, snižte Clearance na 0.15 mm a spusťte Effort Ultra.';

    if (isOob) {
      causeCode = 'board_outline_oob';
      causeTitle = 'Vývod součástky leží mimo obrys desky (Layer 20)';
      causeDetail = `Alespoň jeden z vývodů (${fromPin} → ${toPin}) se nachází mimo uzavřený obrys Layer 20 Dimension.`;
      suggestedFix =
        'Přesuňte součástku dovnitř obrysu DPS nebo vypněte volbu „Respektovat obrys desky (Layer 20)“.';
    } else if (hitsRestrict) {
      causeCode = 'restrict_keepout';
      causeTitle = 'Pin blokován zakázanou zónou (tRestrict / bRestrict / Milling)';
      causeDetail = `Vývod ${fromPin} nebo ${toPin} zasahuje do zakázané vrstvy 41/42/46, kde DRC zakazuje pokládku mědi.`;
      suggestedFix = 'Upravte nebo zmenšete zakázanou zónu (Restrict / Milling) v okolí vývodu součástky.';
    } else if (sigRules.maxVias === 0) {
      causeCode = 'max_vias_zero';
      causeTitle = 'Zákaz prokovů (Max Vias = 0) ve třídě / pravidlech signálu';
      causeDetail = `Signál '${aw.signal}' (třída ${sigRules.netClassName}) má nastaveno Max Vias = 0 a nemůže překonat křížící trasy přechodem do druhé vrstvy.`;
      suggestedFix = 'V Net Classes / pravidlech signálu nastavte Max Vias na ∞ (neomezeno).';
    } else if (
      sigRules.allowedLayers !== 'both' ||
      (sigRules.routingLayers && sigRules.routingLayers.length === 1) ||
      activeLayers.length === 1
    ) {
      causeCode = 'layer_locked';
      causeTitle = 'Omezení signálu na jedinou vrstvu mědi';
      causeDetail = `Signál '${aw.signal}' smí využít pouze 1 vrstvu mědi, kde mu v cestě brání cizí spoje (${
        blockerSignals.join(', ') || 'křížící sběrnice'
      }).`;
      suggestedFix = 'Povolte routování signálu v obou vrstvách (1 Top + 16 Bottom) nebo přidejte vnitřní vrstvy.';
    } else if (Number.isFinite(minLocalPadGap) && minLocalPadGap < requiredCorridor + 0.04) {
      causeCode = 'pin_pitch_clearance';
      causeTitle = 'Šířka trasy + 2× DRC Clearance se nevejde mezi sousední piny';
      causeDetail = `Volná mezera mezi ploškami u ${fromPin} / ${toPin} je ${minLocalPadGap.toFixed(
        2
      )} mm, zatímco třída '${sigRules.netClassName}' vyžaduje šířku ${sigRules.widthMm.toFixed(
        2
      )} mm + 2× clearance ${effClr.toFixed(2)} mm = ${requiredCorridor.toFixed(2)} mm.`;
      suggestedFix =
        'Změňte umístění součástek nebo použijte jiný povolený kanál; pravidla DRU a třídy signálu zůstávají závazná.';
    } else if (step > 0.24) {
      causeCode = 'routing_grid_coarse';
      causeTitle = 'Hrubá routovací mřížka v hustém poli vývodů';
      causeDetail = `Krok mřížky (${step.toFixed(
        2
      )} mm) omezuje počet paralelních tras mezi piny konektorů/IC (${fromPin} → ${toPin}).`;
      suggestedFix = 'Zkuste jemnější routovací mřížku bez snižování pravidel DRU nebo třídy signálu.';
    } else if (blockerSignals.length >= 3) {
      causeCode = 'dense_pin_escape';
      causeTitle = 'Zablokovaný fanout (únik z pinu) v hustém pouzdře';
      causeDetail = `Okolí pinu ${fromPin} / ${toPin} je plně obsazeno trasami (${blockerSignals.join(
        ', '
      )}) a prokovy bez volného DRC-legálního únikového kanálu.`;
      suggestedFix =
        'Zkuste vyšší Effort nebo přeroutování blokujících signálů; využijte další vrstvy pouze pokud je deska skutečně má.';
    }

    return {
      signal: aw.signal,
      netClassId: sigRules.netClassId,
      netClassName: sigRules.netClassName,
      fromPin,
      toPin,
      x1: aw.x1,
      y1: aw.y1,
      x2: aw.x2,
      y2: aw.y2,
      lengthMm: lenMm,
      causeCode,
      causeTitle,
      causeDetail,
      suggestedFix,
      blockerSignals,
    };
  });

  // Build prioritized actionable recommendations
  const recommendations: AutorouterRecommendation[] = [];

  if (baselineConflicts.length > 0) {
    recommendations.push({
      id: 'rec_preflight_drc',
      priority: 'high',
      title: `Opravit ${baselineConflicts.length} pre-existujících DRC konfliktů na desce`,
      description:
        'Deska obsahovala konflikty (překryv plošek součástek, součástky mimo obrys Layer 20 nebo ruční trasy porušující DRC) ještě před spuštěním AutoRouteru.',
      impactLabel: 'Otevřete DRC panel na desce a upravte rozmístění kolidujících součástek',
    });
  }

  if (remainingAirwires.length > 0) {
    if (
      minPadPitch <= 0.68 &&
      ((cfg.routingGridMm || 0.254) > 0.11 || (cfg.clearanceMm || 0.2) > 0.11 || (cfg.traceWidthMm || 0.254) > 0.13)
    ) {
      recommendations.push({
        id: 'rec_usbc_fine_pitch',
        priority: 'high',
        title: 'Zkusit jemnější mřížku 0.10 mm (4 mil)',
        description:
          `Detekovány jemné SMD plošky s roztečí ${minPadPitch.toFixed(2)} mm (např. USB-C / QFN / TQFP). Jemnější mřížka může umožnit vyvedení vnitřních vývodů, pouze pokud to dovolí stávající pravidla.`,
        impactLabel: 'Přesnější hledání průchodu mezi piny',
        action: 'reduce_clearance',
        actionPayload: {
          routingGridMm: 0.1,

        },
      });
    } else if ((cfg.routingGridMm || 0.254) > 0.21 || (cfg.clearanceMm || 0.2) > 0.16) {
      recommendations.push({
        id: 'rec_fine_grid_clearance',
        priority: 'high',
        title: 'Zkusit mřížku 0.127 mm (5 mil)',
        description:
          'Jemnější mřížka může najít průchod mezi hustými vývody bez změny výrobních pravidel.',
        impactLabel: 'Možné zpřesnění průchodů; výsledek závisí na desce',
        action: 'reduce_clearance',
        actionPayload: {
          routingGridMm: 0.127,

        },
      });
    }

    if ((cfg.effort || 'medium') !== 'ultra') {
      recommendations.push({
        id: 'rec_ultra_effort',
        priority: 'high',
        title: 'Přepnout Effort na Ultra (12 paralelních variant · 26 Rip-Up iterací)',
        description:
          'Vyzkouší 12 odlišných topologických strategií (včetně Escape-First pro husté IC a 45° Bus-Grouped) s hlubokým vyjednáváním zahlcení PathFinder.',
        impactLabel: 'Maximální šance na rozpletení zablokovaných sběrnic',
        action: 'enable_ultra_effort',
        actionPayload: {
          effort: 'ultra',
        },
      });
    }

    if (!cfg.ripupExisting && preExistingWireIds.size > 0) {
      recommendations.push({
        id: 'rec_ripup_all',
        priority: 'medium',
        title: 'Povolit přeroutování všech tras od nuly (Ripup ;)',
        description: `Na desce bylo ${preExistingWireIds.size} předchozích zamčených segmentů, které AutoRouter nesměl přesunout. Povolení Ripup umožní přeskupit blokující trasy.`,
        impactLabel: 'Odblokuje piny obklíčené starými trasami',
        action: 'enable_ripup_all',
        actionPayload: {
          ripupExisting: true,
        },
      });
    }

    if (
      unroutedDiagnostics.some(
        (d) => d.causeCode === 'layer_locked' || d.causeCode === 'max_vias_zero'
      )
    ) {
      recommendations.push({
        id: 'rec_unlock_layers',
        priority: 'high',
        title: 'Odemknout omezení vrstev a povolit prokovy u zablokovaných signálů',
        description:
          'Některé nenaroutované signály mají zakázané prokovy (Max Vias = 0) nebo jsou uzamčené do jedné vrstvy.',
        impactLabel: 'Umožní překonat křížící sběrnice prokovem',
        action: 'unlock_signal_layers',
      });
    }

    const layerSetup = workingBoard.drc?.layerSetup || '';
    const availableInnerLayers = [2, 3, 4, 12, 13, 14, 15].filter(
      (layer) => layerSetup.includes(String(layer))
    );
    if (activeLayers.length <= 2 && availableInnerLayers.length >= 2) {
      const physicalInnerRoutingLayers = availableInnerLayers.slice(0, 2);
      recommendations.push({
        id: 'rec_4layer_stackup',
        priority: 'medium',
        title: `Aktivovat dostupné vnitřní routingové vrstvy (${[1, ...physicalInnerRoutingLayers, 16].join(' · ')})`,
        description:
          'U velmi hustých 8bit/16bit sběrnic s konektory a paměťmi přidání 2 vnitřních vrstev okamžitě uvolní horizontální a vertikální koridory.',
        impactLabel: 'Typicky 98–100 % vyroutování na první průchod',
        action: 'add_inner_layers',
        actionPayload: {
          activeCopperLayers: [1, ...physicalInnerRoutingLayers, 16],
        },
      });
    }
  }

  const report: AutorouterDiagnosticReport = {
    generatedAt: new Date().toISOString(),
    routingGrid: { requestedMm: userGridMm, actualMm: fine?.grid.step ?? step,
      cellsPerLayer: fine ? fine.grid.cols * fine.grid.rows : layerSize, layers: numLayers },
    preFlightConflicts: baselineConflicts,
    postRouteCopperViolations,
    remainingAirwires,
    drcSanitizedCount,
    drcNeckdownCount,
    unroutedDiagnostics,
    recommendations,
    summaryText: `Naroutováno ${routedCount}/${totalAirwires} spojů. Zbývá ${remainingAirwires.length} airwires; nových DRC nálezů: ${newConflictCount}. Mřížka: ${(fine?.grid.step ?? step).toFixed(4)} mm (požadováno ${userGridMm} mm). Výsledek se vyhodnocoval proti dostupným pravidlům EAGLE.`,
  };

  return {
    project: finalProject,
    routedCount,
    unroutedCount: remainingAirwires.length,
    totalAirwires,
    viaCount,
    totalLengthMm: Number(totalLengthMm.toFixed(2)),
    ripupIterations,
    drcCopperViolations: newConflictCount,
    report,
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
  if (config.respectBoardOutline !== false) {
    const outline = routingOutline(project.board, libraries);
    if (config.wholeBoardRecovery && !outline) {
      throw new Error('Jemné doroutování vyžaduje uzavřený obrys desky na vrstvě Dimension.');
    }
  }
  // A full-board pass can allocate hundreds of MiB. Run only the chosen
  // layer directions, never the entire pool of competing variants.
  const variants = buildAutorouterVariants(config);
  const specs = config.wholeBoardRecovery ? variants.slice(0, 1) : variants;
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
    passLabels: [],
  }));

  callbacks?.onVariantsInit?.(initialResults);
  const completed: AutorouterVariantResult[] = [...initialResults];
  const passLabelsByVariant: string[][] = specs.map(() => []);

  const sortCompleted = () =>
    [...completed].sort((a, b) => {
      if (a.status === 'done' && b.status !== 'done') return -1;
      if (b.status === 'done' && a.status !== 'done') return 1;
      return compareAutorouterQuality(a, b);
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
      passLabels: passLabelsByVariant[idx],
      project: res.project,
      drcCopperViolations: res.drcCopperViolations,
      report: res.report,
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
              type?: 'progress' | 'done' | 'error';
              index: number;
              elapsedMs: number;
              progress?: VariantProgressSnapshot;
              result?: ReturnType<typeof solveSingleVariant>;
              error?: string;
            }>
          ) => {
            if (settled) return;
            const { type, index, elapsedMs, progress, result, error } = ev.data;

            if (type === 'progress' && progress) {
              const pct =
                progress.totalAirwires === 0
                  ? 100
                  : Math.max(
                      0,
                      Math.min(
                        100,
                        Math.round(((progress.totalAirwires - progress.unroutedCount) / progress.totalAirwires) * 1000) /
                          10
                      )
                    );
              if (!passLabelsByVariant[index].includes(progress.phaseLabel)) {
                passLabelsByVariant[index].push(progress.phaseLabel);
              }
              completed[index] = {
                ...completed[index],
                status: 'running',
                phaseLabel: progress.phaseLabel,
                passLabels: passLabelsByVariant[index],
                routedCount: progress.routedCount,
                unroutedCount: progress.unroutedCount,
                totalAirwires: progress.totalAirwires,
                completionPct: pct,
                viaCount: progress.viaCount,
                totalLengthMm: progress.totalLengthMm,
                ripupIterations: progress.ripupIterations,
                elapsedMs: progress.elapsedMs,
                project: progress.project,
              };
              callbacks?.onVariantUpdate?.(completed[index]);
              const doneNow = completed.filter((v) => v.status === 'done').length;
              callbacks?.onStatusText?.(
                `Živě routuji na ${runningWorkers} jádrech CPU (${doneNow}/${specs.length} hotovo) — ${completed[index].label}: ${progress.phaseLabel} (${pct}%)`
              );
              return;
            }

            finishedCount++;
            if (result && !error) {
              applyVariantResult(index, result, elapsedMs);
            } else {
              completed[index] = {
                ...completed[index],
                status: 'stopped',
                elapsedMs,
                error: error || 'Worker nevrátil výsledek routování.',
              };
              callbacks?.onVariantUpdate?.(completed[index]);
            }
            if (finishedCount >= specs.length) {
              finish(true);
            } else {
              dispatchNext(worker);
            }
          };

          worker.onerror = (event) => {
            // If worker fails to spawn/load before any variant finishes, cleanly fall back to main thread
            if (finishedCount === 0 && activeTaskByWorker.size <= workerCount) {
              console.warn('Autorouter worker failed, falling back to the main thread:', event.message);
              finish(false);
              return;
            }
            const failedIdx = activeTaskByWorker.get(worker);
            if (failedIdx !== undefined && completed[failedIdx]?.status === 'running') {
              finishedCount++;
              completed[failedIdx] = {
                ...completed[failedIdx],
                status: 'stopped',
                error: event.message || 'Worker autorouteru selhal.',
              };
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
    } catch (error) {
      console.warn('Autorouter worker setup failed, falling back to the main thread:', error);
    }
  }

  if (config.wholeBoardRecovery && typeof window !== 'undefined') {
    throw new Error('Jemné doroutování vyžaduje funkční Web Worker. Stávající trasy zůstaly beze změny.');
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
  const baseCfg: EagleRouteConfig =
    typeof configOrWidth === 'number'
      ? {
          traceWidthMm: configOrWidth,
          powerTraceWidthMm: Math.max(configOrWidth, 0.4),
          clearanceMm: project.board.drc?.minClearanceMm || 0.2,
          viaDrillMm: 0.35,
          viaDiameterMm: 0.7,
          viaShape: 'round',
          routingGridMm: 0.254,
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
          routingGridMm: configOrWidth.routingGridMm ?? 0.254,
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
  const cfg = resolveLegalAutorouterConfig(project, baseCfg);

  // Run top 2-3 variants synchronously and pick the mathematically best winner
  const specs = buildAutorouterVariants({ ...cfg, effort: cfg.effort === 'high' ? 'medium' : cfg.effort });
  let bestRes: ReturnType<typeof solveSingleVariant> | null = null;
  let bestLabel = specs[0]?.label || 'TopRouter';

  for (const spec of specs) {
    const res = solveSingleVariant(project, libraries, cfg, spec);
    if (
      !bestRes ||
      compareAutorouterQuality(res, bestRes) < 0
    ) {
      bestRes = res;
      bestLabel = spec.label;
    }
    // Early exit if 100% routed with very few vias
    if (
      res.unroutedCount === 0 &&
      (res.drcCopperViolations ?? 0) === 0 &&
      res.viaCount <= Math.ceil(res.totalAirwires * 0.4)
    ) {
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
