import type {
  EagleAirwire,
  EagleBoard,
  EagleDeviceSet,
  EagleElement,
  EagleElementAttribute,
  EagleLibrary,
  EaglePackage,
  EagleProject,
  EagleRouteConfig,
  EagleSymbol,
  EagleWire,
  RuleViolation,
  SelectedBoardText,
} from '../types/eagle';
import { runSmartAutorouterSync } from './smartAutorouter';
import {
  computeSignalCopperLengthMm,
  detectSharpCorners,
  getProjectDiffPairs,
  resolveSignalRules,
} from './netRules';

export function snapToGrid(value: number, gridSize: number): number {
  if (gridSize <= 0) return value;
  return Math.round(value / gridSize) * gridSize;
}

export function transformPoint(
  lx: number,
  ly: number,
  originX: number,
  originY: number,
  rotDeg: number,
  mirrored = false
): { x: number; y: number } {
  const mx = mirrored ? -lx : lx;
  const rad = (rotDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: originX + mx * cos - ly * sin,
    y: originY + mx * sin + ly * cos,
  };
}

export function computeEagleArcPoints(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  curveDeg?: number,
  segments = 18
): { x: number; y: number }[] {
  if (!curveDeg || Math.abs(curveDeg) < 0.05) {
    return [
      { x: x1, y: y1 },
      { x: x2, y: y2 },
    ];
  }
  const dx = x2 - x1;
  const dy = y2 - y1;
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-6) {
    return [{ x: x1, y: y1 }];
  }
  const clampedDeg = Math.max(-359.5, Math.min(359.5, curveDeg));
  const theta = (clampedDeg * Math.PI) / 180;
  const halfTheta = theta / 2;
  const tanHalf = Math.tan(halfTheta);
  if (Math.abs(tanHalf) < 1e-6) {
    return [
      { x: x1, y: y1 },
      { x: x2, y: y2 },
    ];
  }
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const h = chord / (2 * tanHalf);
  // Left normal of (dx, dy) in Y-up space is (-dy / chord, dx / chord)
  const cx = mx + (-dy / chord) * h;
  const cy = my + (dx / chord) * h;
  const r = Math.hypot(x1 - cx, y1 - cy);
  const startAngle = Math.atan2(y1 - cy, x1 - cx);
  const steps = Math.max(6, Math.min(48, Math.ceil((Math.abs(clampedDeg) / 90) * segments)));
  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i <= steps; i++) {
    const ang = startAngle + (theta * i) / steps;
    pts.push({ x: cx + r * Math.cos(ang), y: cy + r * Math.sin(ang) });
  }
  return pts;
}

function sortLibrariesByPriority(libraries: EagleLibrary[]): EagleLibrary[] {
  const custom: EagleLibrary[] = [];
  const builtIn: EagleLibrary[] = [];
  for (const l of libraries) {
    if (l.builtIn) builtIn.push(l);
    else custom.push(l);
  }
  return [...custom, ...builtIn];
}

function getCaseInsensitiveEntry<T>(record: Record<string, T>, key: string): T | undefined {
  if (!key) return undefined;
  if (record[key]) return record[key];
  const lower = key.toLowerCase();
  for (const k of Object.keys(record)) {
    if (k.toLowerCase() === lower) return record[k];
  }
  return undefined;
}

export function findLibrary(libraries: EagleLibrary[], libName: string): EagleLibrary | undefined {
  const clean = libName.replace(/\.lbr$/i, '').toLowerCase();
  const ordered = sortLibrariesByPriority(libraries);
  return ordered.find((l) => l.name.replace(/\.lbr$/i, '').toLowerCase() === clean);
}

export function findDeviceSet(
  libraries: EagleLibrary[],
  libName: string,
  devicesetName: string,
  gateName?: string,
  deviceName?: string
): { library: EagleLibrary; deviceset: EagleDeviceSet; symbol?: EagleSymbol; pkg?: EaglePackage } | null {
  const clean = libName.replace(/\.lbr$/i, '').toLowerCase();
  const ordered = sortLibrariesByPriority(libraries);

  // 1. Prefer a library whose name matches libName AND actually contains devicesetName
  let matchedLib: EagleLibrary | undefined;
  let matchedDs: EagleDeviceSet | undefined;

  for (const lib of ordered) {
    if (lib.name.replace(/\.lbr$/i, '').toLowerCase() === clean) {
      const ds = getCaseInsensitiveEntry(lib.devicesets, devicesetName);
      if (ds) {
        matchedLib = lib;
        matchedDs = ds;
        break;
      }
    }
  }

  // 2. Fallback: scan all libraries (custom/embedded before built-in) for devicesetName
  if (!matchedLib || !matchedDs) {
    for (const lib of ordered) {
      const ds = getCaseInsensitiveEntry(lib.devicesets, devicesetName);
      if (ds) {
        matchedLib = lib;
        matchedDs = ds;
        break;
      }
    }
  }

  if (!matchedLib || !matchedDs) return null;

  const gateSymbolName =
    gateName && matchedDs.gates
      ? matchedDs.gates.find((g) => g.name === gateName)?.symbol || matchedDs.symbolName
      : matchedDs.symbolName;

  const variant =
    deviceName !== undefined && matchedDs.variants
      ? matchedDs.variants.find((v) => v.name === deviceName)
      : undefined;
  const resolvedPkgName = variant?.packageName || matchedDs.packageName;

  return {
    library: matchedLib,
    deviceset: matchedDs,
    symbol:
      getCaseInsensitiveEntry(matchedLib.symbols, gateSymbolName) ||
      getCaseInsensitiveEntry(matchedLib.symbols, matchedDs.symbolName),
    pkg: getCaseInsensitiveEntry(matchedLib.packages, resolvedPkgName),
  };
}

export function findPackage(libraries: EagleLibrary[], libName: string, pkgName: string): EaglePackage | undefined {
  const clean = libName.replace(/\.lbr$/i, '').toLowerCase();
  const ordered = sortLibrariesByPriority(libraries);

  // 1. Prefer a library matching libName that actually contains pkgName
  for (const lib of ordered) {
    if (lib.name.replace(/\.lbr$/i, '').toLowerCase() === clean) {
      const pkg = getCaseInsensitiveEntry(lib.packages, pkgName);
      if (pkg) return pkg;
    }
  }

  // 2. Fallback: any library containing pkgName
  for (const lib of ordered) {
    const pkg = getCaseInsensitiveEntry(lib.packages, pkgName);
    if (pkg) return pkg;
  }
  return undefined;
}

export function getElementPadWorldCoords(
  el: EagleElement,
  padName: string,
  libraries: EagleLibrary[]
): { x: number; y: number } | null {
  const pkg = findPackage(libraries, el.library, el.packageName);
  if (!pkg) return { x: el.x, y: el.y };
  const smd = pkg.smds.find((s) => s.name === padName);
  if (smd) {
    return transformPoint(smd.x, smd.y, el.x, el.y, el.rot, el.mirrored);
  }
  const pad = pkg.pads.find((p) => p.name === padName);
  if (pad) {
    return transformPoint(pad.x, pad.y, el.x, el.y, el.rot, el.mirrored);
  }
  return { x: el.x, y: el.y };
}

export function getSchematicPinWorldCoords(
  project: EagleProject,
  libraries: EagleLibrary[],
  partName: string,
  pinName: string,
  gateName?: string
): { x: number; y: number } | null {
  const part = project.schematic.parts.find((p) => p.name === partName);
  const inst = gateName
    ? project.schematic.instances.find((i) => i.part === partName && i.gate === gateName) ||
      project.schematic.instances.find((i) => i.part === partName)
    : project.schematic.instances.find((i) => i.part === partName);
  if (!part || !inst) return null;
  const found = findDeviceSet(libraries, part.library, part.deviceset, inst.gate, part.device);
  const pin = found?.symbol?.pins.find((p) => p.name === pinName);
  if (!pin) return { x: inst.x, y: inst.y };
  return transformPoint(pin.x, pin.y, inst.x, inst.y, inst.rot, inst.mirrored);
}

/**
 * Forward & Back Annotation (F/B Sync):
 * Synchronizes parts & nets from Schematic to Board elements & signals
 * while preserving already-placed PCB coordinates and routed copper traces.
 */
export function syncSchematicToBoard(project: EagleProject, libraries: EagleLibrary[]): EagleProject {
  const existingElements = new Map(project.board.elements.map((e) => [e.name, e]));
  const nextElements: EagleElement[] = [];

  let stagingOffset = 0;
  for (const part of project.schematic.parts) {
    const existing = existingElements.get(part.name);
    const resolved = findDeviceSet(libraries, part.library, part.deviceset, undefined, part.device);
    const variant = resolved?.deviceset.variants?.find((v) => v.name === part.device);
    const pkgName = variant?.packageName || resolved?.deviceset.packageName || '';
    // Skip schematic-only symbols (supply rails, drawing frames without footprint)
    if (pkgName === 'SUPPLY_NONE' || (!pkgName && !existing)) continue;
    const finalPkgName = pkgName || existing?.packageName || part.device || 'R0603';
    if (existing) {
      nextElements.push({
        ...existing,
        value: part.value,
        library: part.library,
        packageName: finalPkgName,
      });
    } else {
      nextElements.push({
        id: `el_${part.name}_${Date.now().toString(36)}`,
        name: part.name,
        library: part.library,
        packageName: finalPkgName,
        value: part.value,
        x: -10 - (stagingOffset % 3) * 8,
        y: 5 + Math.floor(stagingOffset / 3) * 8,
        rot: 0,
        mirrored: false,
      });
      stagingOffset += 1;
    }
  }

  const existingSignals = new Map(project.board.signals.map((s) => [s.name, s]));
  const nextSignals = project.schematic.nets.map((net) => {
    const contactrefs: { element: string; pad: string }[] = [];
    const seen = new Set<string>();
    for (const seg of net.segments) {
      for (const pr of seg.pinrefs) {
        const part = project.schematic.parts.find((p) => p.name === pr.part);
        if (!part) continue;
        const resolved = findDeviceSet(libraries, part.library, part.deviceset, pr.gate, part.device);
        const variant = resolved?.deviceset.variants?.find((v) => v.name === part.device);
        const connects = variant?.connects?.length ? variant.connects : resolved?.deviceset.connects || [];
        const conn =
          connects.find((c) => c.gate === pr.gate && c.pin === pr.pin) ||
          connects.find((c) => c.pin === pr.pin);
        const padName = conn?.pad || pr.pin;
        const key = `${pr.part}:${padName}`;
        if (!seen.has(key)) {
          seen.add(key);
          contactrefs.push({ element: pr.part, pad: padName });
        }
      }
    }

    const prev = existingSignals.get(net.name);
    return {
      name: net.name,
      contactrefs,
      wires: prev?.wires || [],
      vias: prev?.vias || [],
      polygons: prev?.polygons || [],
    };
  });

  return {
    ...project,
    board: {
      ...project.board,
      elements: nextElements,
      signals: nextSignals,
    },
  };
}

/**
 * Computes shortest-path Ratsnest airwires using connected components + Prim's MST.
 * Pads already joined by copper traces & vias on the same signal are grouped into one copper island;
 * airwires are drawn only between disconnected islands.
 */
export function computeAirwires(board: EagleBoard, libraries: EagleLibrary[]): EagleAirwire[] {
  const airwires: EagleAirwire[] = [];
  const EPS = 0.45; // copper touch tolerance in mm

  for (const sig of board.signals) {
    const padNodes: { x: number; y: number }[] = [];
    for (const ref of sig.contactrefs) {
      const el = board.elements.find((e) => e.name === ref.element);
      if (!el) continue;
      const pt = getElementPadWorldCoords(el, ref.pad, libraries);
      if (pt) padNodes.push(pt);
    }
    if (padNodes.length < 2) continue;

    // Collect all graph vertices: pads + wire endpoints + vias
    const vertices: { x: number; y: number }[] = [...padNodes];
    const adj: number[][] = padNodes.map(() => []);

    const addVertex = (x: number, y: number): number => {
      for (let i = 0; i < vertices.length; i++) {
        if (Math.hypot(vertices[i].x - x, vertices[i].y - y) <= EPS) {
          return i;
        }
      }
      vertices.push({ x, y });
      adj.push([]);
      return vertices.length - 1;
    };

    const copperWireVerts: Array<{ w: EagleWire; a: number; b: number }> = [];
    for (const w of sig.wires) {
      // Layer 19 (Unrouted) airwire stubs from EAGLE XML are NOT routed copper traces
      if (w.layer === 19) continue;
      const a = addVertex(w.x1, w.y1);
      const b = addVertex(w.x2, w.y2);
      if (a !== b) {
        adj[a].push(b);
        adj[b].push(a);
      }
      copperWireVerts.push({ w, a, b });
    }
    for (const v of sig.vias) {
      addVertex(v.x, v.y);
    }

    // T-junction & mid-segment copper connectivity: any pad, via, or trace endpoint
    // touching the interior of a same-signal copper segment is electrically connected
    for (let vi = 0; vi < vertices.length; vi++) {
      const vx = vertices[vi].x;
      const vy = vertices[vi].y;
      for (let wi = 0; wi < copperWireVerts.length; wi++) {
        const { w, a, b } = copperWireVerts[wi];
        if (vi === a || vi === b) continue;
        const dx = w.x2 - w.x1;
        const dy = w.y2 - w.y1;
        const lenSq = dx * dx + dy * dy;
        if (lenSq < 1e-8) continue;
        const t = Math.max(0, Math.min(1, ((vx - w.x1) * dx + (vy - w.y1) * dy) / lenSq));
        const px = w.x1 + t * dx;
        const py = w.y1 + t * dy;
        if (Math.hypot(vx - px, vy - py) <= EPS) {
          adj[vi].push(a);
          adj[a].push(vi);
        }
      }
    }

    // Find connected components (copper islands)
    const comp = new Array<number>(vertices.length).fill(-1);
    let compCount = 0;
    for (let i = 0; i < vertices.length; i++) {
      if (comp[i] !== -1) continue;
      const queue = [i];
      comp[i] = compCount;
      while (queue.length > 0) {
        const cur = queue.shift()!;
        for (const nxt of adj[cur]) {
          if (comp[nxt] === -1) {
            comp[nxt] = compCount;
            queue.push(nxt);
          }
        }
      }
      compCount += 1;
    }

    // Filter only components that contain at least one pad
    const padComps = Array.from(new Set(padNodes.map((_, idx) => comp[idx])));
    if (padComps.length <= 1) continue;

    // Prim's MST between disconnected copper islands
    const visited = new Set<number>([padComps[0]]);
    while (visited.size < padComps.length) {
      let bestDist = Infinity;
      let bestA: { x: number; y: number } | null = null;
      let bestB: { x: number; y: number } | null = null;
      let bestComp = -1;

      for (let i = 0; i < vertices.length; i++) {
        if (!visited.has(comp[i])) continue;
        for (let j = 0; j < vertices.length; j++) {
          if (visited.has(comp[j]) || !padComps.includes(comp[j])) continue;
          const d = Math.hypot(vertices[i].x - vertices[j].x, vertices[i].y - vertices[j].y);
          if (d < bestDist) {
            bestDist = d;
            bestA = vertices[i];
            bestB = vertices[j];
            bestComp = comp[j];
          }
        }
      }

      if (bestA && bestB && bestComp !== -1) {
        visited.add(bestComp);
        airwires.push({
          signal: sig.name,
          x1: bestA.x,
          y1: bestA.y,
          x2: bestB.x,
          y2: bestB.y,
        });
      } else {
        break;
      }
    }
  }

  return airwires;
}

export function getNextPartName(project: EagleProject, prefix: string): string {
  const existing = new Set(project.schematic.parts.map((p) => p.name.toUpperCase()));
  let idx = 1;
  while (existing.has(`${prefix.toUpperCase()}${idx}`)) {
    idx += 1;
  }
  return `${prefix}${idx}`;
}

export function runErc(project: EagleProject, libraries: EagleLibrary[]): RuleViolation[] {
  const violations: RuleViolation[] = [];
  const connectedPins = new Set<string>();

  for (const net of project.schematic.nets) {
    const allRefs = net.segments.flatMap((s) => s.pinrefs);
    for (const r of allRefs) {
      connectedPins.add(`${r.part}:${r.pin}`);
    }
    if (allRefs.length === 1) {
      const pt = getSchematicPinWorldCoords(project, libraries, allRefs[0].part, allRefs[0].pin);
      violations.push({
        id: `erc_single_${net.name}`,
        severity: 'warning',
        code: 'ERC-W01',
        message: `Net '${net.name}' má připojen pouze jeden pin (${allRefs[0].part}.${allRefs[0].pin}).`,
        x: pt?.x,
        y: pt?.y,
        targetName: net.name,
      });
    }
  }

  const seenNames = new Set<string>();
  for (const part of project.schematic.parts) {
    if (seenNames.has(part.name)) {
      violations.push({
        id: `erc_dup_${part.name}`,
        severity: 'error',
        code: 'ERC-E01',
        message: `Duplicitní označení součástky '${part.name}'.`,
        targetName: part.name,
      });
    }
    seenNames.add(part.name);

    const inst = project.schematic.instances.find((i) => i.part === part.name);
    if (!part.value.trim()) {
      violations.push({
        id: `erc_val_${part.name}`,
        severity: 'warning',
        code: 'ERC-W02',
        message: `Součástka '${part.name}' nemá vyplněnou hodnotu (VALUE).`,
        x: inst?.x,
        y: inst?.y,
        targetName: part.name,
      });
    }

    const found = findDeviceSet(libraries, part.library, part.deviceset);
    if (found?.symbol) {
      for (const pin of found.symbol.pins) {
        if (pin.direction === 'pwr' && !connectedPins.has(`${part.name}:${pin.name}`)) {
          const pt = getSchematicPinWorldCoords(project, libraries, part.name, pin.name);
          violations.push({
            id: `erc_pwr_${part.name}_${pin.name}`,
            severity: 'error',
            code: 'ERC-E02',
            message: `Napájecí pin ${part.name}.${pin.name} není připojen k žádné síti.`,
            x: pt?.x,
            y: pt?.y,
            targetName: part.name,
          });
        }
      }
    }
  }

  return violations;
}

export function runDrc(project: EagleProject, libraries: EagleLibrary[]): RuleViolation[] {
  const violations: RuleViolation[] = [];
  const { board } = project;
  const airwires = computeAirwires(board, libraries);

  for (let i = 0; i < airwires.length; i++) {
    const aw = airwires[i];
    violations.push({
      id: `drc_airwire_${i}`,
      severity: 'error',
      code: 'DRC-AIRWIRE',
      message: `Nepropojený spoj (airwire) na signálu '${aw.signal}'.`,
      x: (aw.x1 + aw.x2) / 2,
      y: (aw.y1 + aw.y2) / 2,
      targetName: aw.signal,
    });
  }

  for (const el of board.elements) {
    if (el.x < 0 || el.y < 0 || el.x > board.widthMm || el.y > board.heightMm) {
      violations.push({
        id: `drc_oob_${el.name}`,
        severity: 'error',
        code: 'DRC-DIMENSION',
        message: `Součástka '${el.name}' leží mimo obrys desky (Layer 20 Dimension).`,
        x: el.x,
        y: el.y,
        targetName: el.name,
      });
    }
  }

  for (const sig of board.signals) {
    const rules = resolveSignalRules(project, sig.name);
    const minSignalWidth = Math.max(board.drc.minTraceWidthMm, rules.widthMm);
    const minSignalDrill = Math.max(board.drc.minDrillMm, rules.viaDrillMm);

    for (const w of sig.wires) {
      if (w.layer === 19) continue;
      if (w.width + 0.005 < minSignalWidth) {
        violations.push({
          id: `drc_width_${w.id}`,
          severity: 'error',
          code: 'DRC-WIDTH',
          message: `Cesta na signálu '${sig.name}' má šířku ${w.width.toFixed(2)} mm (pravidlo vyžaduje ≥ ${minSignalWidth.toFixed(2)} mm).`,
          x: (w.x1 + w.x2) / 2,
          y: (w.y1 + w.y2) / 2,
          targetName: sig.name,
        });
      }
      if (rules.allowedLayers === 'top' && w.layer !== 1) {
        violations.push({
          id: `drc_layer_${w.id}`,
          severity: 'error',
          code: 'DRC-LAYER',
          message: `Signál '${sig.name}' má zamčenou vrstvu 1 Top, ale obsahuje segment ve vrstvě ${w.layer}.`,
          x: (w.x1 + w.x2) / 2,
          y: (w.y1 + w.y2) / 2,
          targetName: sig.name,
        });
      } else if (rules.allowedLayers === 'bottom' && w.layer !== 16) {
        violations.push({
          id: `drc_layer_${w.id}`,
          severity: 'error',
          code: 'DRC-LAYER',
          message: `Signál '${sig.name}' má zamčenou vrstvu 16 Bottom, ale obsahuje segment ve vrstvě ${w.layer}.`,
          x: (w.x1 + w.x2) / 2,
          y: (w.y1 + w.y2) / 2,
          targetName: sig.name,
        });
      }
    }

    for (const v of sig.vias) {
      if (v.drill + 0.005 < minSignalDrill) {
        violations.push({
          id: `drc_drill_${v.id}`,
          severity: 'warning',
          code: 'DRC-DRILL',
          message: `Prokov (via) na '${sig.name}' má vrtání ${v.drill.toFixed(2)} mm (pravidlo ≥ ${minSignalDrill.toFixed(2)} mm).`,
          x: v.x,
          y: v.y,
          targetName: sig.name,
        });
      }
      if (rules.allowedLayers !== 'both') {
        violations.push({
          id: `drc_via_lock_${v.id}`,
          severity: 'warning',
          code: 'DRC-LAYER',
          message: `Signál '${sig.name}' má zamčenou vrstvu (${rules.allowedLayers === 'top' ? '1 Top' : '16 Bot'}), ale obsahuje prokov.`,
          x: v.x,
          y: v.y,
          targetName: sig.name,
        });
      }
    }

    if (rules.noRightAngles) {
      const sigPadCoords: Array<{ x: number; y: number }> = [];
      for (const cr of sig.contactrefs) {
        const el = board.elements.find((e) => e.name === cr.element);
        if (!el) continue;
        const pkg = findPackage(libraries, el.library, el.packageName);
        if (!pkg) continue;
        const smd = pkg.smds.find((p) => p.name === cr.pad);
        const pad = pkg.pads.find((p) => p.name === cr.pad);
        const local = smd || pad;
        if (local) {
          sigPadCoords.push(transformPoint(local.x, local.y, el.x, el.y, el.rot, el.mirrored));
        }
      }
      const sharp = detectSharpCorners(sig, sigPadCoords);
      for (let ci = 0; ci < sharp.length; ci++) {
        const c = sharp[ci];
        violations.push({
          id: `drc_angle_${sig.name}_${ci}`,
          severity: 'warning',
          code: 'DRC-ANGLE',
          message: `Signál '${sig.name}' zakazuje pravé úhly (Bez 90°), nalezen ostrý ohyb ${c.angleDeg}°.`,
          x: c.x,
          y: c.y,
          targetName: sig.name,
        });
      }
    }
  }

  // Differential Pair Length Skew Checks
  for (const dp of getProjectDiffPairs(project)) {
    const posSig = board.signals.find((s) => s.name === dp.posSignal);
    const negSig = board.signals.find((s) => s.name === dp.negSignal);
    if (!posSig || !negSig) continue;
    const posLen = computeSignalCopperLengthMm(posSig);
    const negLen = computeSignalCopperLengthMm(negSig);
    if (posLen > 0 && negLen > 0) {
      const skew = Math.abs(posLen - negLen);
      if (skew > dp.maxSkewMm + 0.05) {
        const refWire = posSig.wires[0] || negSig.wires[0];
        violations.push({
          id: `drc_diff_skew_${dp.id}`,
          severity: 'warning',
          code: 'DRC-DIFF-SKEW',
          message: `Diferenciální pár '${dp.name}' (${dp.posSignal}/${dp.negSignal}) má rozdíl délek ${skew.toFixed(2)} mm (limit ${dp.maxSkewMm.toFixed(2)} mm).`,
          x: refWire ? (refWire.x1 + refWire.x2) / 2 : undefined,
          y: refWire ? (refWire.y1 + refWire.y2) / 2 : undefined,
          targetName: dp.posSignal,
        });
      }
    }
  }

  // High-Speed Length Match Group Checks
  const hsGroups = new Map<string, Array<{ name: string; len: number; tol: number; x?: number; y?: number }>>();
  for (const sig of board.signals) {
    const rules = resolveSignalRules(project, sig.name);
    if (!rules.lengthGroup) continue;
    const len = computeSignalCopperLengthMm(sig);
    if (len <= 0) continue;
    const key = rules.lengthGroup.trim();
    if (!hsGroups.has(key)) hsGroups.set(key, []);
    const w0 = sig.wires[0];
    hsGroups.get(key)!.push({
      name: sig.name,
      len,
      tol: rules.lengthToleranceMm,
      x: w0 ? (w0.x1 + w0.x2) / 2 : undefined,
      y: w0 ? (w0.y1 + w0.y2) / 2 : undefined,
    });
  }
  for (const [groupName, members] of hsGroups.entries()) {
    if (members.length < 2) continue;
    const maxLen = Math.max(...members.map((m) => m.len));
    const minLen = Math.min(...members.map((m) => m.len));
    const tol = Math.min(...members.map((m) => m.tol));
    const spread = maxLen - minLen;
    if (spread > tol + 0.05) {
      const shortest = members.find((m) => m.len === minLen)!;
      violations.push({
        id: `drc_hs_group_${groupName}`,
        severity: 'warning',
        code: 'DRC-LENGTH',
        message: `HS skupina '${groupName}' má rozptyl délek ${spread.toFixed(2)} mm (tolerance ±${tol.toFixed(2)} mm, nejkratší '${shortest.name}').`,
        x: shortest.x,
        y: shortest.y,
        targetName: shortest.name,
      });
    }
  }

  // Restrict & Keepout Zone DRC Checks (Layers 41 tRestrict, 42 bRestrict, 43 vRestrict, 46 Milling, 39/40 Keepout)
  const restrictZones = collectBoardRestrictZones(board, libraries);
  if (restrictZones.length > 0) {
    for (const sig of board.signals) {
      for (const w of sig.wires) {
        if (w.layer !== 1 && w.layer !== 16) continue;
        const margin = (w.width || 0.254) / 2;
        const hitZone = restrictZones.find((z) => {
          const blocks = w.layer === 1 ? z.blocksTop : z.blocksBottom;
          if (!blocks) return false;
          return segmentTouchesRestrictZone(w.x1, w.y1, w.x2, w.y2, margin, z);
        });
        if (hitZone) {
          violations.push({
            id: `drc_restrict_wire_${w.id}`,
            severity: 'error',
            code: 'DRC-RESTRICT',
            message: `Trasa '${sig.name}' (${w.layer === 1 ? '1 Top' : '16 Bot'}) zasahuje do zakázané zóny (Layer ${hitZone.layer} ${hitZone.layerName}).`,
            x: (w.x1 + w.x2) / 2,
            y: (w.y1 + w.y2) / 2,
            targetName: sig.name,
          });
        }
      }
      for (const v of sig.vias) {
        const margin = (v.diameter || 0.7) / 2;
        const hitZone = restrictZones.find((z) => {
          if (!z.blocksVias && !z.blocksTop && !z.blocksBottom) return false;
          return pointTouchesRestrictZone(v.x, v.y, margin, z);
        });
        if (hitZone) {
          violations.push({
            id: `drc_restrict_via_${v.id}`,
            severity: 'error',
            code: 'DRC-RESTRICT',
            message: `Prokov (via) na '${sig.name}' leží v zakázané zóně (Layer ${hitZone.layer} ${hitZone.layerName}).`,
            x: v.x,
            y: v.y,
            targetName: sig.name,
          });
        }
      }
    }

    // Component Keepout checks (39 tKeepout / 40 bKeepout drawn on board plain)
    const boardKeepouts = restrictZones.filter((z) => !z.fromPackage && (z.layer === 39 || z.layer === 40));
    if (boardKeepouts.length > 0) {
      for (const el of board.elements) {
        const reqLayer = el.mirrored ? 40 : 39;
        const hitKo = boardKeepouts.find((z) => z.layer === reqLayer && pointTouchesRestrictZone(el.x, el.y, 0.1, z));
        if (hitKo) {
          violations.push({
            id: `drc_keepout_${el.name}`,
            severity: 'warning',
            code: 'DRC-KEEPOUT',
            message: `Součástka '${el.name}' zasahuje do keepout zóny (Layer ${hitKo.layer} ${hitKo.layerName}).`,
            x: el.x,
            y: el.y,
            targetName: el.name,
          });
        }
      }
    }
  }

  return violations;
}

export interface BoardRestrictZone {
  kind: 'rect' | 'circle' | 'polygon' | 'wire';
  layer: number;
  layerName: string;
  blocksTop: boolean;
  blocksBottom: boolean;
  blocksVias: boolean;
  fromPackage?: boolean;
  // Rect
  minX?: number;
  maxX?: number;
  minY?: number;
  maxY?: number;
  // Circle
  cx?: number;
  cy?: number;
  radius?: number;
  // Polygon
  vertices?: { x: number; y: number }[];
  // Wire
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  width?: number;
}

function restrictLayerLabel(layer: number): string {
  if (layer === 41) return 'tRestrict';
  if (layer === 42) return 'bRestrict';
  if (layer === 43) return 'vRestrict';
  if (layer === 39) return 'tKeepout';
  if (layer === 40) return 'bKeepout';
  if (layer === 46) return 'Milling';
  return `Layer ${layer}`;
}

function pointInPolyLocal(x: number, y: number, poly: { x: number; y: number }[]): boolean {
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

function distPtToSegLocal(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-10) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function extractClosedLoopsFromWires(wires: EagleWire[]): Array<Array<{ x: number; y: number }>> {
  if (wires.length < 3) return [];
  const segs = wires.map((w) => ({
    pts: computeEagleArcPoints(w.x1, w.y1, w.x2, w.y2, w.curve, 8),
    used: false,
  }));
  const loops: Array<Array<{ x: number; y: number }>> = [];
  const eps = 0.25;

  for (let i = 0; i < segs.length; i++) {
    if (segs[i].used) continue;
    segs[i].used = true;
    const poly = [...segs[i].pts];
    let extended = true;
    while (extended) {
      extended = false;
      const tail = poly[poly.length - 1];
      for (let j = 0; j < segs.length; j++) {
        if (segs[j].used) continue;
        const pts = segs[j].pts;
        if (Math.hypot(tail.x - pts[0].x, tail.y - pts[0].y) <= eps) {
          segs[j].used = true;
          for (let k = 1; k < pts.length; k++) poly.push(pts[k]);
          extended = true;
          break;
        } else if (Math.hypot(tail.x - pts[pts.length - 1].x, tail.y - pts[pts.length - 1].y) <= eps) {
          segs[j].used = true;
          for (let k = pts.length - 2; k >= 0; k--) poly.push(pts[k]);
          extended = true;
          break;
        }
      }
    }
    if (poly.length >= 3 && Math.hypot(poly[0].x - poly[poly.length - 1].x, poly[0].y - poly[poly.length - 1].y) <= eps * 2) {
      loops.push(poly);
    }
  }
  return loops;
}

export function collectBoardRestrictZones(board: EagleBoard, libraries: EagleLibrary[]): BoardRestrictZone[] {
  const zones: BoardRestrictZone[] = [];
  const RESTRICT_LAYERS = new Set([39, 40, 41, 42, 43, 46]);

  const pushMeta = (layer: number, fromPackage = false) => ({
    layer,
    layerName: restrictLayerLabel(layer),
    blocksTop: layer === 41 || layer === 46,
    blocksBottom: layer === 42 || layer === 46,
    blocksVias: layer === 43 || layer === 46,
    fromPackage,
  });

  // 1. Plain board rectangles
  for (const r of board.plainRects || []) {
    if (!RESTRICT_LAYERS.has(r.layer)) continue;
    zones.push({
      kind: 'rect',
      ...pushMeta(r.layer),
      minX: Math.min(r.x1, r.x2),
      maxX: Math.max(r.x1, r.x2),
      minY: Math.min(r.y1, r.y2),
      maxY: Math.max(r.y1, r.y2),
    });
  }

  // 2. Plain board circles
  for (const c of board.plainCircles || []) {
    if (!RESTRICT_LAYERS.has(c.layer)) continue;
    zones.push({
      kind: 'circle',
      ...pushMeta(c.layer),
      cx: c.x,
      cy: c.y,
      radius: Math.max(0.1, c.radius + (c.width || 0) / 2),
    });
  }

  // 3. Plain board polygons
  for (const p of board.plainPolygons || []) {
    if (!RESTRICT_LAYERS.has(p.layer) || p.vertices.length < 3) continue;
    zones.push({
      kind: 'polygon',
      ...pushMeta(p.layer),
      vertices: p.vertices,
    });
  }

  // 4. Plain board wires on restrict/milling/keepout layers (both individual barrier lines AND closed loops as filled polygons!)
  for (const layerNum of [39, 40, 41, 42, 43, 46]) {
    const layerWires = board.plainWires.filter((w) => w.layer === layerNum);
    if (layerWires.length === 0) continue;
    for (const w of layerWires) {
      zones.push({
        kind: 'wire',
        ...pushMeta(layerNum),
        x1: w.x1,
        y1: w.y1,
        x2: w.x2,
        y2: w.y2,
        width: Math.max(0.2, w.width || 0.2),
      });
    }
    const loops = extractClosedLoopsFromWires(layerWires);
    for (const verts of loops) {
      zones.push({
        kind: 'polygon',
        ...pushMeta(layerNum),
        vertices: verts,
      });
    }
  }

  // 5. Footprint-embedded Restrict / Milling shapes (e.g. ESP32 Wi-Fi antenna tRestrict, connector vRestrict)
  const flipPkgLayer = (l: number, mirrored: boolean) => {
    if (!mirrored) return l;
    if (l === 39) return 40;
    if (l === 40) return 39;
    if (l === 41) return 42;
    if (l === 42) return 41;
    return l;
  };
  for (const el of board.elements) {
    const pkg = findPackage(libraries, el.library, el.packageName);
    if (!pkg) continue;
    for (const r of pkg.rects || []) {
      const effLayer = flipPkgLayer(r.layer, el.mirrored);
      if (!RESTRICT_LAYERS.has(effLayer)) continue;
      const c1 = transformPoint(r.x1, r.y1, el.x, el.y, el.rot, el.mirrored);
      const c2 = transformPoint(r.x2, r.y1, el.x, el.y, el.rot, el.mirrored);
      const c3 = transformPoint(r.x2, r.y2, el.x, el.y, el.rot, el.mirrored);
      const c4 = transformPoint(r.x1, r.y2, el.x, el.y, el.rot, el.mirrored);
      zones.push({
        kind: 'polygon',
        ...pushMeta(effLayer, true),
        vertices: [c1, c2, c3, c4],
      });
    }
    for (const c of pkg.circles || []) {
      const effLayer = flipPkgLayer(c.layer, el.mirrored);
      if (!RESTRICT_LAYERS.has(effLayer)) continue;
      const pt = transformPoint(c.x, c.y, el.x, el.y, el.rot, el.mirrored);
      zones.push({
        kind: 'circle',
        ...pushMeta(effLayer, true),
        cx: pt.x,
        cy: pt.y,
        radius: Math.max(0.1, c.radius + (c.width || 0) / 2),
      });
    }
    for (const w of pkg.wires || []) {
      const effLayer = flipPkgLayer(w.layer, el.mirrored);
      if (!RESTRICT_LAYERS.has(effLayer)) continue;
      const p1 = transformPoint(w.x1, w.y1, el.x, el.y, el.rot, el.mirrored);
      const p2 = transformPoint(w.x2, w.y2, el.x, el.y, el.rot, el.mirrored);
      zones.push({
        kind: 'wire',
        ...pushMeta(effLayer, true),
        x1: p1.x,
        y1: p1.y,
        x2: p2.x,
        y2: p2.y,
        width: Math.max(0.2, w.width || 0.2),
      });
    }
  }

  return zones;
}

export function pointTouchesRestrictZone(x: number, y: number, margin: number, z: BoardRestrictZone): boolean {
  if (z.kind === 'rect') {
    return x >= (z.minX ?? 0) - margin && x <= (z.maxX ?? 0) + margin && y >= (z.minY ?? 0) - margin && y <= (z.maxY ?? 0) + margin;
  }
  if (z.kind === 'circle') {
    return Math.hypot(x - (z.cx ?? 0), y - (z.cy ?? 0)) <= (z.radius ?? 0) + margin;
  }
  if (z.kind === 'wire') {
    return distPtToSegLocal(x, y, z.x1 ?? 0, z.y1 ?? 0, z.x2 ?? 0, z.y2 ?? 0) <= (z.width ?? 0.2) / 2 + margin;
  }
  if (z.kind === 'polygon' && z.vertices && z.vertices.length >= 3) {
    if (pointInPolyLocal(x, y, z.vertices)) return true;
    if (margin > 0) {
      for (let i = 0, j = z.vertices.length - 1; i < z.vertices.length; j = i++) {
        if (distPtToSegLocal(x, y, z.vertices[j].x, z.vertices[j].y, z.vertices[i].x, z.vertices[i].y) <= margin) {
          return true;
        }
      }
    }
  }
  return false;
}

export function segmentTouchesRestrictZone(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  margin: number,
  z: BoardRestrictZone
): boolean {
  const len = Math.hypot(x2 - x1, y2 - y1);
  const steps = Math.max(2, Math.min(24, Math.ceil(len / 0.35)));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    if (pointTouchesRestrictZone(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, margin, z)) {
      return true;
    }
  }
  return false;
}

export function generateGerberLayer(project: EagleProject, libraries: EagleLibrary[], layerNum: number): string {
  const { board } = project;
  const toGerberCoord = (mm: number) => Math.round(mm * 10000);

  // Dynamic RS-274X aperture table (D10, D11, ...)
  const apertureDefs: string[] = [];
  const apertureMap = new Map<string, number>();
  let nextApertureCode = 10;

  const getCircleAperture = (diaMm: number): number => {
    const d = Math.max(0.05, Number(diaMm.toFixed(4)));
    const key = `C,${d.toFixed(4)}`;
    let code = apertureMap.get(key);
    if (!code) {
      code = nextApertureCode++;
      apertureMap.set(key, code);
      apertureDefs.push(`%ADD${code}${key}*%`);
    }
    return code;
  };

  const getRectAperture = (wMm: number, hMm: number): number => {
    const w = Math.max(0.05, Number(wMm.toFixed(4)));
    const h = Math.max(0.05, Number(hMm.toFixed(4)));
    const key = `R,${w.toFixed(4)}X${h.toFixed(4)}`;
    let code = apertureMap.get(key);
    if (!code) {
      code = nextApertureCode++;
      apertureMap.set(key, code);
      apertureDefs.push(`%ADD${code}${key}*%`);
    }
    return code;
  };

  const body: string[] = ['G01*'];
  let activeAperture = -1;
  const selectAperture = (code: number) => {
    if (activeAperture !== code) {
      activeAperture = code;
      body.push(`D${code}*`);
    }
  };

  const drawSegment = (x1: number, y1: number, x2: number, y2: number, widthMm: number) => {
    selectAperture(getCircleAperture(widthMm || 0.2));
    body.push(`X${toGerberCoord(x1)}Y${toGerberCoord(y1)}D02*`);
    body.push(`X${toGerberCoord(x2)}Y${toGerberCoord(y2)}D01*`);
  };

  const drawWireWithArc = (w: EagleWire, defaultWidth = 0.2) => {
    const width = w.width || defaultWidth;
    if (w.curve && Math.abs(w.curve) > 0.1) {
      const pts = computeEagleArcPoints(w.x1, w.y1, w.x2, w.y2, w.curve, 20);
      for (let i = 0; i < pts.length - 1; i++) {
        drawSegment(pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y, width);
      }
    } else {
      drawSegment(w.x1, w.y1, w.x2, w.y2, width);
    }
  };

  const flashSmd = (
    el: EagleElement,
    smd: { x: number; y: number; dx: number; dy: number; rot?: number },
    expandMm = 0
  ) => {
    const pt = transformPoint(smd.x, smd.y, el.x, el.y, el.rot, el.mirrored);
    const totalRot = (((el.rot || 0) + (smd.rot || 0)) % 360 + 360) % 360;
    const swapped = totalRot === 90 || totalRot === 270;
    const dx = (swapped ? smd.dy : smd.dx) + expandMm * 2;
    const dy = (swapped ? smd.dx : smd.dy) + expandMm * 2;
    selectAperture(getRectAperture(dx, dy));
    body.push(`X${toGerberCoord(pt.x)}Y${toGerberCoord(pt.y)}D03*`);
  };

  const flashPad = (
    el: EagleElement,
    pad: { x: number; y: number; diameter: number; shape?: string },
    expandMm = 0
  ) => {
    const pt = transformPoint(pad.x, pad.y, el.x, el.y, el.rot, el.mirrored);
    const dia = (pad.diameter || 1.4) + expandMm * 2;
    if (pad.shape === 'square') {
      selectAperture(getRectAperture(dia, dia));
    } else {
      selectAperture(getCircleAperture(dia));
    }
    body.push(`X${toGerberCoord(pt.x)}Y${toGerberCoord(pt.y)}D03*`);
  };

  // Board Outline (20 Dimension + 46 Milling)
  if (layerNum === 20) {
    for (const w of board.plainWires) {
      if (w.layer === 20 || w.layer === 46) drawWireWithArc(w, 0.15);
    }
    for (const c of board.plainCircles || []) {
      if (c.layer !== 20 && c.layer !== 46) continue;
      const segs = 32;
      for (let i = 0; i < segs; i++) {
        const a1 = (i / segs) * Math.PI * 2;
        const a2 = ((i + 1) / segs) * Math.PI * 2;
        drawSegment(
          c.x + Math.cos(a1) * c.radius,
          c.y + Math.sin(a1) * c.radius,
          c.x + Math.cos(a2) * c.radius,
          c.y + Math.sin(a2) * c.radius,
          c.width || 0.15
        );
      }
    }
  }

  // Silkscreen (21 tPlace / 22 bPlace)
  if (layerNum === 21 || layerNum === 22) {
    for (const w of board.plainWires) {
      if (w.layer === layerNum) drawWireWithArc(w, 0.15);
    }
    for (const el of board.elements) {
      const pkg = findPackage(libraries, el.library, el.packageName);
      if (!pkg) continue;
      for (const pw of pkg.wires) {
        const effLayer = el.mirrored
          ? pw.layer === 21
            ? 22
            : pw.layer === 22
              ? 21
              : pw.layer
          : pw.layer;
        if (effLayer !== layerNum) continue;
        if (pw.curve && Math.abs(pw.curve) > 0.1) {
          const pts = computeEagleArcPoints(pw.x1, pw.y1, pw.x2, pw.y2, pw.curve, 14);
          for (let i = 0; i < pts.length - 1; i++) {
            const p1 = transformPoint(pts[i].x, pts[i].y, el.x, el.y, el.rot, el.mirrored);
            const p2 = transformPoint(pts[i + 1].x, pts[i + 1].y, el.x, el.y, el.rot, el.mirrored);
            drawSegment(p1.x, p1.y, p2.x, p2.y, pw.width || 0.12);
          }
        } else {
          const p1 = transformPoint(pw.x1, pw.y1, el.x, el.y, el.rot, el.mirrored);
          const p2 = transformPoint(pw.x2, pw.y2, el.x, el.y, el.rot, el.mirrored);
          drawSegment(p1.x, p1.y, p2.x, p2.y, pw.width || 0.12);
        }
      }
    }
  }

  // Copper layers 1..16 (Top, Inner Route2..Route15, Bottom)
  if (layerNum >= 1 && layerNum <= 16) {
    // Copper polygons (regions G36*..G37*)
    for (const sig of board.signals) {
      for (const poly of sig.polygons) {
        if (poly.layer !== layerNum || poly.vertices.length < 3) continue;
        body.push('G36*');
        body.push(`X${toGerberCoord(poly.vertices[0].x)}Y${toGerberCoord(poly.vertices[0].y)}D02*`);
        for (let i = 1; i < poly.vertices.length; i++) {
          body.push(`X${toGerberCoord(poly.vertices[i].x)}Y${toGerberCoord(poly.vertices[i].y)}D01*`);
        }
        body.push(`X${toGerberCoord(poly.vertices[0].x)}Y${toGerberCoord(poly.vertices[0].y)}D01*`);
        body.push('G37*');
      }
    }

    // Routed traces on this layer
    for (const sig of board.signals) {
      for (const w of sig.wires) {
        if (w.layer === layerNum) drawWireWithArc(w, 0.254);
      }
    }

    // Through-hole vias appear on every copper layer 1..16
    for (const sig of board.signals) {
      for (const v of sig.vias) {
        selectAperture(getCircleAperture(v.diameter || 0.7));
        body.push(`X${toGerberCoord(v.x)}Y${toGerberCoord(v.y)}D03*`);
      }
    }

    // Pads: SMD pads on outer layers 1/16, THT pads on all copper layers 1..16
    for (const el of board.elements) {
      const pkg = findPackage(libraries, el.library, el.packageName);
      if (!pkg) continue;
      if (layerNum === 1 || layerNum === 16) {
        for (const smd of pkg.smds) {
          const effLayer = el.mirrored ? (smd.layer === 1 ? 16 : 1) : smd.layer;
          if (effLayer !== layerNum) continue;
          flashSmd(el, smd, 0);
        }
      }
      for (const pad of pkg.pads) {
        flashPad(el, pad, 0);
      }
    }
  }

  // Solder Mask (29 tStop / 30 bStop) — +0.08 mm expansion over exposed pads
  if (layerNum === 29 || layerNum === 30) {
    const targetCopper = layerNum === 29 ? 1 : 16;
    for (const el of board.elements) {
      const pkg = findPackage(libraries, el.library, el.packageName);
      if (!pkg) continue;
      for (const smd of pkg.smds) {
        const effLayer = el.mirrored ? (smd.layer === 1 ? 16 : 1) : smd.layer;
        if (effLayer !== targetCopper) continue;
        flashSmd(el, smd, 0.08);
      }
      for (const pad of pkg.pads) {
        flashPad(el, pad, 0.08);
      }
    }
  }

  // Solder Paste (31 tCream / 32 bCream) — SMD pads only
  if (layerNum === 31 || layerNum === 32) {
    const targetCopper = layerNum === 31 ? 1 : 16;
    for (const el of board.elements) {
      const pkg = findPackage(libraries, el.library, el.packageName);
      if (!pkg) continue;
      for (const smd of pkg.smds) {
        const effLayer = el.mirrored ? (smd.layer === 1 ? 16 : 1) : smd.layer;
        if (effLayer !== targetCopper) continue;
        flashSmd(el, smd, 0);
      }
    }
  }

  // Ensure at least one default aperture exists so Gerber parsers never complain on empty layers
  if (apertureDefs.length === 0) {
    apertureDefs.push('%ADD10C,0.2000*%');
  }

  const header: string[] = [
    `G04 EAGLE Cloud EDA RS-274X Gerber Output - Layer ${layerNum}*`,
    `G04 Project: ${project.name}*`,
    '%FSLAX44Y44*%',
    '%MOMM*%',
    ...apertureDefs,
  ];

  body.push('M02*');
  return [...header, ...body].join('\n') + '\n';
}

export function generateExcellonDrill(project: EagleProject, libraries: EagleLibrary[]): string {
  const { board } = project;
  const byDrill = new Map<string, Array<{ x: number; y: number }>>();
  const pushHole = (drillMm: number, x: number, y: number) => {
    const key = Math.max(0.15, drillMm).toFixed(3);
    if (!byDrill.has(key)) byDrill.set(key, []);
    byDrill.get(key)!.push({ x, y });
  };

  for (const sig of board.signals) {
    for (const v of sig.vias) {
      pushHole(v.drill || 0.35, v.x, v.y);
    }
  }
  for (const el of board.elements) {
    const pkg = findPackage(libraries, el.library, el.packageName);
    if (!pkg) continue;
    for (const pad of pkg.pads) {
      const pt = transformPoint(pad.x, pad.y, el.x, el.y, el.rot, el.mirrored);
      pushHole(pad.drill || 0.9, pt.x, pt.y);
    }
    for (const hole of pkg.holes) {
      const pt = transformPoint(hole.x, hole.y, el.x, el.y, el.rot, el.mirrored);
      pushHole(hole.drill || 2.0, pt.x, pt.y);
    }
  }
  for (const h of board.holes) {
    pushHole(h.drill || 3.2, h.x, h.y);
  }

  const drills = Array.from(byDrill.keys()).sort((a, b) => parseFloat(a) - parseFloat(b));
  const lines: string[] = [
    'M48',
    '; EAGLE Cloud EDA Excellon Drill File (JLCPCB / PCBWay Compatible)',
    'METRIC,TZ',
  ];

  if (drills.length === 0) {
    lines.push('T01C0.350', '%', 'T01', 'M30');
    return lines.join('\n') + '\n';
  }

  drills.forEach((dia, idx) => {
    lines.push(`T${String(idx + 1).padStart(2, '0')}C${dia}`);
  });
  lines.push('%');

  drills.forEach((dia, idx) => {
    lines.push(`T${String(idx + 1).padStart(2, '0')}`);
    for (const pt of byDrill.get(dia) || []) {
      lines.push(`X${pt.x.toFixed(3)}Y${pt.y.toFixed(3)}`);
    }
  });

  lines.push('M30');
  return lines.join('\n') + '\n';
}

function csvEscape(v: string): string {
  return `"${String(v ?? '').replace(/"/g, '""')}"`;
}

export function generateBomCsv(project: EagleProject): string {
  const header = 'Designator,Value,Device,Package,Library';
  const rows = project.schematic.parts.map(
    (p) =>
      `${csvEscape(p.name)},${csvEscape(p.value)},${csvEscape(p.deviceset)},${csvEscape(p.device)},${csvEscape(p.library)}`
  );
  return [header, ...rows].join('\n') + '\n';
}

// JLCPCB SMT Assembly BOM format: Comment,Designator,Footprint,LCSC Part #
export function generateJlcpcbBomCsv(project: EagleProject): string {
  const groups = new Map<string, { value: string; footprint: string; designators: string[] }>();
  for (const el of project.board.elements) {
    const value = (el.value || el.packageName || 'Part').trim();
    const footprint = el.packageName.trim();
    const key = `${value}||${footprint}`;
    if (!groups.has(key)) {
      groups.set(key, { value, footprint, designators: [] });
    }
    groups.get(key)!.designators.push(el.name);
  }
  const lines = ['Comment,Designator,Footprint,LCSC Part #'];
  for (const g of groups.values()) {
    lines.push(`${csvEscape(g.value)},${csvEscape(g.designators.join(','))},${csvEscape(g.footprint)},""`);
  }
  return lines.join('\n') + '\n';
}

// JLCPCB Pick & Place CPL format: Designator,Mid X,Mid Y,Layer,Rotation
export function generateJlcpcbCplCsv(project: EagleProject): string {
  const lines = ['Designator,Mid X,Mid Y,Layer,Rotation'];
  for (const el of project.board.elements) {
    const layer = el.mirrored ? 'Bottom' : 'Top';
    const rot = (((el.rot || 0) % 360) + 360) % 360;
    lines.push(
      `${csvEscape(el.name)},${el.x.toFixed(4)}mm,${el.y.toFixed(4)}mm,${layer},${rot}`
    );
  }
  return lines.join('\n') + '\n';
}

// PCBWay Assembly BOM format: Item #,Designator,Qty,Manufacturer,Mfg Part #,Description / Value,Package/Footprint,Type
export function generatePcbwayBomCsv(project: EagleProject, libraries: EagleLibrary[]): string {
  const groups = new Map<
    string,
    { value: string; footprint: string; type: string; designators: string[] }
  >();
  for (const el of project.board.elements) {
    const pkg = findPackage(libraries, el.library, el.packageName);
    const isTht = Boolean(pkg && pkg.pads.length > 0 && pkg.smds.length === 0);
    const value = (el.value || el.packageName || 'Part').trim();
    const footprint = el.packageName.trim();
    const key = `${value}||${footprint}`;
    if (!groups.has(key)) {
      groups.set(key, {
        value,
        footprint,
        type: isTht ? 'Through-Hole' : 'SMD',
        designators: [],
      });
    }
    groups.get(key)!.designators.push(el.name);
  }
  const lines = ['Item #,Designator,Qty,Manufacturer,Mfg Part #,Description / Value,Package/Footprint,Type'];
  let idx = 1;
  for (const g of groups.values()) {
    lines.push(
      `${idx++},${csvEscape(g.designators.join(','))},${g.designators.length},"","",${csvEscape(g.value)},${csvEscape(g.footprint)},${g.type}`
    );
  }
  return lines.join('\n') + '\n';
}

// PCBWay Centroid / Pick-and-Place format: Designator,Footprint,Mid X(mm),Mid Y(mm),Ref X(mm),Ref Y(mm),Layer,Rotation
export function generatePcbwayCentroidCsv(project: EagleProject): string {
  const lines = ['Designator,Footprint,Mid X(mm),Mid Y(mm),Ref X(mm),Ref Y(mm),Layer,Rotation'];
  for (const el of project.board.elements) {
    const layer = el.mirrored ? 'Bottom' : 'Top';
    const rot = (((el.rot || 0) % 360) + 360) % 360;
    lines.push(
      `${csvEscape(el.name)},${csvEscape(el.packageName)},${el.x.toFixed(4)},${el.y.toFixed(4)},${el.x.toFixed(4)},${el.y.toFixed(4)},${layer},${rot}`
    );
  }
  return lines.join('\n') + '\n';
}

export type FabCamVendor = 'jlcpcb' | 'pcbway';

export function buildFabCamArchiveFiles(
  project: EagleProject,
  libraries: EagleLibrary[],
  vendor: FabCamVendor,
  copperLayers: number[]
): Array<{ name: string; label: string; layer?: number; content: string }> {
  const slug = project.name.replace(/[^a-zA-Z0-9._\-]/g, '_') || 'eagle_project';
  const sortedCopper = Array.from(
    new Set([1, 16, ...copperLayers.filter((l) => l >= 1 && l <= 16)])
  ).sort((a, b) => a - b);

  const files: Array<{ name: string; label: string; layer?: number; content: string }> = [];

  // Copper layers 1..16 using exact JLCPCB / PCBWay naming conventions
  for (const lNum of sortedCopper) {
    if (lNum === 1) {
      files.push({
        name: `${slug}.GTL`,
        label: '1 Top Copper',
        layer: 1,
        content: generateGerberLayer(project, libraries, 1),
      });
    } else if (lNum === 16) {
      files.push({
        name: `${slug}.GBL`,
        label: '16 Bottom Copper',
        layer: 16,
        content: generateGerberLayer(project, libraries, 16),
      });
    } else {
      // Inner copper layer extension: JLCPCB uses .G2L/.G3L..., PCBWay accepts .G2L/.G3L... (or .GL2)
      files.push({
        name: `${slug}.G${lNum}L`,
        label: `${lNum} Inner Copper (Route${lNum})`,
        layer: lNum,
        content: generateGerberLayer(project, libraries, lNum),
      });
    }
  }

  // Solder Mask, Silkscreen, Solder Paste
  files.push(
    {
      name: `${slug}.GTS`,
      label: 'Top Solder Mask (29 tStop)',
      layer: 29,
      content: generateGerberLayer(project, libraries, 29),
    },
    {
      name: `${slug}.GBS`,
      label: 'Bottom Solder Mask (30 bStop)',
      layer: 30,
      content: generateGerberLayer(project, libraries, 30),
    },
    {
      name: `${slug}.GTO`,
      label: 'Top Silkscreen (21 tPlace)',
      layer: 21,
      content: generateGerberLayer(project, libraries, 21),
    },
    {
      name: `${slug}.GBO`,
      label: 'Bottom Silkscreen (22 bPlace)',
      layer: 22,
      content: generateGerberLayer(project, libraries, 22),
    },
    {
      name: `${slug}.GTP`,
      label: 'Top Solder Paste (31 tCream)',
      layer: 31,
      content: generateGerberLayer(project, libraries, 31),
    },
    {
      name: `${slug}.GBP`,
      label: 'Bottom Solder Paste (32 bCream)',
      layer: 32,
      content: generateGerberLayer(project, libraries, 32),
    }
  );

  // Outline & Drill extensions per fab house preference
  if (vendor === 'jlcpcb') {
    files.push(
      {
        name: `${slug}.GKO`,
        label: 'Board Outline / Milling (20/46)',
        layer: 20,
        content: generateGerberLayer(project, libraries, 20),
      },
      {
        name: `${slug}.XLN`,
        label: 'Excellon NC Drill (JLCPCB)',
        content: generateExcellonDrill(project, libraries),
      }
    );
  } else {
    files.push(
      {
        name: `${slug}.GML`,
        label: 'Board Outline / Milling (PCBWay)',
        layer: 20,
        content: generateGerberLayer(project, libraries, 20),
      },
      {
        name: `${slug}.TXT`,
        label: 'Excellon NC Drill (PCBWay)',
        content: generateExcellonDrill(project, libraries),
      }
    );
  }

  return files;
}

/**
 * Computes intermediate polyline points for classic Autodesk EAGLE Wire Bend styles (0..4):
 * 0: 90° H->V, 1: 45° Diag->Ortho, 2: Straight, 3: 45° Ortho->Diag, 4: 90° V->H
 */
export function computeBendPoints(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  bendStyle: 0 | 1 | 2 | 3 | 4
): { x: number; y: number }[] {
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (Math.hypot(dx, dy) < 0.01 || bendStyle === 2) {
    return [
      { x: x1, y: y1 },
      { x: x2, y: y2 },
    ];
  }
  if (bendStyle === 0) {
    if (Math.abs(dx) < 0.01 || Math.abs(dy) < 0.01) return [{ x: x1, y: y1 }, { x: x2, y: y2 }];
    return [{ x: x1, y: y1 }, { x: x2, y: y1 }, { x: x2, y: y2 }];
  }
  if (bendStyle === 4) {
    if (Math.abs(dx) < 0.01 || Math.abs(dy) < 0.01) return [{ x: x1, y: y1 }, { x: x2, y: y2 }];
    return [{ x: x1, y: y1 }, { x: x1, y: y2 }, { x: x2, y: y2 }];
  }
  const diag = Math.min(Math.abs(dx), Math.abs(dy));
  if (diag < 0.01) return [{ x: x1, y: y1 }, { x: x2, y: y2 }];
  if (bendStyle === 1) {
    // Diagonal first, then orthogonal
    const midX = x1 + Math.sign(dx) * diag;
    const midY = y1 + Math.sign(dy) * diag;
    return [{ x: x1, y: y1 }, { x: midX, y: midY }, { x: x2, y: y2 }];
  }
  // Bend 3: Orthogonal first, then 45° diagonal
  const midX = x2 - Math.sign(dx) * diag;
  const midY = y2 - Math.sign(dy) * diag;
  return [{ x: x1, y: y1 }, { x: midX, y: midY }, { x: x2, y: y2 }];
}

/**
 * Authentic EAGLE Schematic ergonomics:
 * Moving a component stretches any attached net wire endpoints that coincided with its pins!
 */
export function moveInstancesWithRubberband(
  project: EagleProject,
  libraries: EagleLibrary[],
  moves: { partName: string; dx: number; dy: number }[]
): EagleProject {
  const pinMoves: { oldX: number; oldY: number; newX: number; newY: number }[] = [];
  for (const mv of moves) {
    const part = project.schematic.parts.find((p) => p.name === mv.partName);
    const inst = project.schematic.instances.find((i) => i.part === mv.partName);
    if (!part || !inst) continue;
    const found = findDeviceSet(libraries, part.library, part.deviceset);
    if (!found?.symbol) continue;
    for (const pin of found.symbol.pins) {
      const oldPt = transformPoint(pin.x, pin.y, inst.x, inst.y, inst.rot, inst.mirrored);
      pinMoves.push({
        oldX: oldPt.x,
        oldY: oldPt.y,
        newX: oldPt.x + mv.dx,
        newY: oldPt.y + mv.dy,
      });
    }
  }

  const moveMap = new Map(moves.map((m) => [m.partName, m]));
  const nextInstances = project.schematic.instances.map((i) => {
    const mv = moveMap.get(i.part);
    return mv ? { ...i, x: i.x + mv.dx, y: i.y + mv.dy } : i;
  });

  const EPS = 0.4;
  const nextNets = project.schematic.nets.map((net) => ({
    ...net,
    segments: net.segments.map((seg) => ({
      ...seg,
      wires: seg.wires.map((w) => {
        let { x1, y1, x2, y2 } = w;
        for (const pm of pinMoves) {
          if (Math.hypot(x1 - pm.oldX, y1 - pm.oldY) < EPS) {
            x1 = pm.newX;
            y1 = pm.newY;
          }
          if (Math.hypot(x2 - pm.oldX, y2 - pm.oldY) < EPS) {
            x2 = pm.newX;
            y2 = pm.newY;
          }
        }
        return { ...w, x1, y1, x2, y2 };
      }),
    })),
  }));

  return {
    ...project,
    schematic: {
      ...project.schematic,
      instances: nextInstances,
      nets: nextNets,
    },
  };
}

// =========================================================================
// Continuous Rubber-Band Wire & Trace Dragging (Authentic Autodesk EAGLE)
// Never breaks electrical connections at pins, pads, vias, corners, or T-junctions.
// =========================================================================

const CONN_EPS = 0.35;
const ORTHO_EPS = 0.05;

function ptNear(ax: number, ay: number, bx: number, by: number, eps = CONN_EPS): boolean {
  return Math.hypot(ax - bx, ay - by) <= eps;
}

function projectPointOnSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): { t: number; dist: number; projX: number; projY: number } {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-8) {
    return { t: 0, dist: Math.hypot(px - x1, py - y1), projX: x1, projY: y1 };
  }
  const t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  return { t, dist: Math.hypot(px - projX, py - projY), projX, projY };
}

function isOnSegmentInterior(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  eps = CONN_EPS
): boolean {
  const segLen = Math.hypot(x2 - x1, y2 - y1);
  if (segLen < eps * 2.2) return false;
  const { t, dist } = projectPointOnSegment(px, py, x1, y1, x2, y2);
  const margin = eps / segLen;
  return dist <= eps && t > margin && t < 1 - margin;
}

function isPointOnSegmentClosed(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  eps = CONN_EPS
): boolean {
  const segLen = Math.hypot(x2 - x1, y2 - y1);
  if (segLen < 1e-6) return Math.hypot(px - x1, py - y1) <= eps;
  const { t, dist } = projectPointOnSegment(px, py, x1, y1, x2, y2);
  const margin = eps / segLen;
  return dist <= eps && t >= -margin && t <= 1 + margin;
}

function isCollinearWithDirection(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  dx: number,
  dy: number
): boolean {
  const wLen = Math.hypot(x2 - x1, y2 - y1);
  const mLen = Math.hypot(dx, dy);
  if (wLen < 1e-5 || mLen < 1e-5) return false;
  const cross = Math.abs(((x2 - x1) * dy - (y2 - y1) * dx) / (wLen * mLen));
  return cross < 0.05; // within ~3 degrees of movement direction
}

function isPerpendicularToDirection(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  dx: number,
  dy: number
): boolean {
  const wLen = Math.hypot(x2 - x1, y2 - y1);
  const mLen = Math.hypot(dx, dy);
  if (wLen < 1e-5 || mLen < 1e-5) return false;
  const dot = Math.abs(((x2 - x1) * dx + (y2 - y1) * dy) / (wLen * mLen));
  return dot < 0.05;
}

interface GenericWire {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width: number;
  layer: number;
}

/**
 * Core topology-preserving wire/trace mover used by both Schematic nets and PCB signals.
 * Guarantees that dragging a segment NEVER disconnects it from pins/pads/vias,
 * adjacent segments, or T-junctions.
 */
function moveConnectedWireSet<T extends GenericWire>(
  wires: T[],
  draggedIds: Set<string>,
  rawDx: number,
  rawDy: number,
  fixedAnchors: { x: number; y: number }[],
  opts: {
    singleSegmentOrthoSlide: boolean;
    matchLayer: boolean;
    idPrefix: string;
    cleanupCollinear: boolean;
  }
): {
  wires: T[];
  effDx: number;
  effDy: number;
  movedSegmentsOld: T[];
  movedVertexMap: Array<{ oldX: number; oldY: number; newX: number; newY: number }>;
} {
  const draggedOrig = wires.filter((w) => draggedIds.has(w.id));
  if (draggedOrig.length === 0) {
    return { wires, effDx: 0, effDy: 0, movedSegmentsOld: [], movedVertexMap: [] };
  }

  let effDx = rawDx;
  let effDy = rawDy;
  let isOrthoSlide = false;

  // Authentic EAGLE single-segment orthogonal slide:
  // Horizontal segments slide cleanly up/down; vertical segments slide cleanly left/right.
  if (opts.singleSegmentOrthoSlide && draggedOrig.length === 1) {
    const w = draggedOrig[0];
    const isHoriz = Math.abs(w.y2 - w.y1) < ORTHO_EPS && Math.abs(w.x2 - w.x1) > ORTHO_EPS;
    const isVert = Math.abs(w.x2 - w.x1) < ORTHO_EPS && Math.abs(w.y2 - w.y1) > ORTHO_EPS;
    if (isHoriz) {
      effDx = 0;
      isOrthoSlide = true;
    } else if (isVert) {
      effDy = 0;
      isOrthoSlide = true;
    }
  }

  if (Math.hypot(effDx, effDy) < 1e-4) {
    return { wires, effDx: 0, effDy: 0, movedSegmentsOld: draggedOrig, movedVertexMap: [] };
  }

  const isFixedAnchor = (x: number, y: number) =>
    fixedAnchors.some((a) => ptNear(a.x, a.y, x, y));

  const nextWires: T[] = wires.map((w) => ({ ...w }));
  const stationaryIndices: number[] = [];
  const draggedIndices: number[] = [];
  nextWires.forEach((w, idx) => {
    if (draggedIds.has(w.id)) draggedIndices.push(idx);
    else stationaryIndices.push(idx);
  });

  const addedStubs: T[] = [];
  const stubDedup = new Set<string>();
  const movedVertexMap: Array<{ oldX: number; oldY: number; newX: number; newY: number }> = [];

  const pushStub = (template: T, x1: number, y1: number, x2: number, y2: number, tag: string) => {
    if (Math.hypot(x2 - x1, y2 - y1) < 0.01) return;
    const keyA = `${template.layer}:${x1.toFixed(3)},${y1.toFixed(3)}->${x2.toFixed(3)},${y2.toFixed(3)}`;
    const keyB = `${template.layer}:${x2.toFixed(3)},${y2.toFixed(3)}->${x1.toFixed(3)},${y1.toFixed(3)}`;
    if (stubDedup.has(keyA) || stubDedup.has(keyB)) return;
    stubDedup.add(keyA);
    addedStubs.push({
      ...template,
      id: `${opts.idPrefix}_${template.id}_${tag}_${addedStubs.length}`,
      x1,
      y1,
      x2,
      y2,
    });
  };

  // Track which stationary wire endpoints have already been stretched so we never double-shift
  const stretchedEnd1 = new Set<number>();
  const stretchedEnd2 = new Set<number>();

  // 1. Handle T-junctions where a stationary wire's endpoint touches the INTERIOR of a dragged segment
  for (const dIdx of draggedIndices) {
    const dw = wires[dIdx];
    for (const sIdx of stationaryIndices) {
      const sw = wires[sIdx];
      if (opts.matchLayer && sw.layer !== dw.layer) continue;

      if (!stretchedEnd1.has(sIdx) && isOnSegmentInterior(sw.x1, sw.y1, dw.x1, dw.y1, dw.x2, dw.y2)) {
        if (isFixedAnchor(sw.x1, sw.y1)) {
          pushStub(dw, sw.x1, sw.y1, sw.x1 + effDx, sw.y1 + effDy, 'tpin1');
        } else if (!isOrthoSlide || isCollinearWithDirection(sw.x1, sw.y1, sw.x2, sw.y2, effDx, effDy)) {
          nextWires[sIdx].x1 += effDx;
          nextWires[sIdx].y1 += effDy;
          stretchedEnd1.add(sIdx);
          movedVertexMap.push({ oldX: sw.x1, oldY: sw.y1, newX: sw.x1 + effDx, newY: sw.y1 + effDy });
        } else {
          // Stationary wire is perpendicular to move direction (would become slanted) -> insert bridge stub
          pushStub(dw, sw.x1, sw.y1, sw.x1 + effDx, sw.y1 + effDy, 'tbr1');
        }
      }

      if (!stretchedEnd2.has(sIdx) && isOnSegmentInterior(sw.x2, sw.y2, dw.x1, dw.y1, dw.x2, dw.y2)) {
        if (isFixedAnchor(sw.x2, sw.y2)) {
          pushStub(dw, sw.x2, sw.y2, sw.x2 + effDx, sw.y2 + effDy, 'tpin2');
        } else if (!isOrthoSlide || isCollinearWithDirection(sw.x1, sw.y1, sw.x2, sw.y2, effDx, effDy)) {
          nextWires[sIdx].x2 += effDx;
          nextWires[sIdx].y2 += effDy;
          stretchedEnd2.add(sIdx);
          movedVertexMap.push({ oldX: sw.x2, oldY: sw.y2, newX: sw.x2 + effDx, newY: sw.y2 + effDy });
        } else {
          pushStub(dw, sw.x2, sw.y2, sw.x2 + effDx, sw.y2 + effDy, 'tbr2');
        }
      }
    }

    // Also check if any fixed anchor (e.g. pin/pad/via) sits directly on the interior of the dragged segment
    for (const anchor of fixedAnchors) {
      if (isOnSegmentInterior(anchor.x, anchor.y, dw.x1, dw.y1, dw.x2, dw.y2)) {
        pushStub(dw, anchor.x, anchor.y, anchor.x + effDx, anchor.y + effDy, 'midpin');
      }
    }
  }

  // 2. Handle both endpoints of each dragged wire
  for (const dIdx of draggedIndices) {
    const dw = wires[dIdx];
    const endpoints: Array<{ x: number; y: number; tag: string }> = [
      { x: dw.x1, y: dw.y1, tag: 'e1' },
      { x: dw.x2, y: dw.y2, tag: 'e2' },
    ];

    for (const ep of endpoints) {
      const nx = ep.x + effDx;
      const ny = ep.y + effDy;

      const anchored = isFixedAnchor(ep.x, ep.y);
      const touchingStationary: Array<{ sIdx: number; end: 1 | 2 }> = [];
      for (const sIdx of stationaryIndices) {
        const sw = wires[sIdx];
        if (opts.matchLayer && sw.layer !== dw.layer) continue;
        if (ptNear(sw.x1, sw.y1, ep.x, ep.y)) touchingStationary.push({ sIdx, end: 1 });
        else if (ptNear(sw.x2, sw.y2, ep.x, ep.y)) touchingStationary.push({ sIdx, end: 2 });
      }

      if (anchored) {
        // Endpoint sits on a fixed pin / pad / via: NEVER pull off it — insert clean bridging stub!
        pushStub(dw, ep.x, ep.y, nx, ny, ep.tag);
        continue;
      }

      if (touchingStationary.length > 0) {
        if (isOrthoSlide) {
          // Stretch stationary wires aligned with the slide direction; bridge if any stationary wire is perpendicular to slide (collinear with dragged wire)
          let needsBridge = false;
          for (const touch of touchingStationary) {
            const sw = wires[touch.sIdx];
            if (isCollinearWithDirection(sw.x1, sw.y1, sw.x2, sw.y2, effDx, effDy)) {
              if (touch.end === 1 && !stretchedEnd1.has(touch.sIdx)) {
                nextWires[touch.sIdx].x1 = nx;
                nextWires[touch.sIdx].y1 = ny;
                stretchedEnd1.add(touch.sIdx);
                movedVertexMap.push({ oldX: ep.x, oldY: ep.y, newX: nx, newY: ny });
              } else if (touch.end === 2 && !stretchedEnd2.has(touch.sIdx)) {
                nextWires[touch.sIdx].x2 = nx;
                nextWires[touch.sIdx].y2 = ny;
                stretchedEnd2.add(touch.sIdx);
                movedVertexMap.push({ oldX: ep.x, oldY: ep.y, newX: nx, newY: ny });
              }
            } else {
              needsBridge = true;
            }
          }
          if (needsBridge) {
            pushStub(dw, ep.x, ep.y, nx, ny, `${ep.tag}_step`);
          }
        } else if (touchingStationary.length === 1) {
          // Single elbow/corner: rubber-band stretch the adjacent segment cleanly
          const touch = touchingStationary[0];
          if (touch.end === 1 && !stretchedEnd1.has(touch.sIdx)) {
            nextWires[touch.sIdx].x1 = nx;
            nextWires[touch.sIdx].y1 = ny;
            stretchedEnd1.add(touch.sIdx);
            movedVertexMap.push({ oldX: ep.x, oldY: ep.y, newX: nx, newY: ny });
          } else if (touch.end === 2 && !stretchedEnd2.has(touch.sIdx)) {
            nextWires[touch.sIdx].x2 = nx;
            nextWires[touch.sIdx].y2 = ny;
            stretchedEnd2.add(touch.sIdx);
            movedVertexMap.push({ oldX: ep.x, oldY: ep.y, newX: nx, newY: ny });
          }
        } else {
          // Multi-way stationary junction: preserve junction intact and add bridge stub
          pushStub(dw, ep.x, ep.y, nx, ny, `${ep.tag}_junc`);
        }
        continue;
      }

      // Check if this dragged endpoint sits on the INTERIOR of a stationary wire (sliding a T-branch along a bus!)
      let handledOnInterior = false;
      for (const sIdx of stationaryIndices) {
        const sw = wires[sIdx];
        if (opts.matchLayer && sw.layer !== dw.layer) continue;
        if (isOnSegmentInterior(ep.x, ep.y, sw.x1, sw.y1, sw.x2, sw.y2)) {
          handledOnInterior = true;
          if (isPointOnSegmentClosed(nx, ny, sw.x1, sw.y1, sw.x2, sw.y2)) {
            // Slid cleanly along the host stationary wire — stays connected!
            movedVertexMap.push({ oldX: ep.x, oldY: ep.y, newX: nx, newY: ny });
          } else if (isCollinearWithDirection(sw.x1, sw.y1, sw.x2, sw.y2, effDx, effDy)) {
            // Slid past the end of the host wire along the same line — extend the host wire's nearest end!
            const d1 = Math.hypot(nx - sw.x1, ny - sw.y1);
            const d2 = Math.hypot(nx - sw.x2, ny - sw.y2);
            if (d1 < d2 && !isFixedAnchor(sw.x1, sw.y1) && !stretchedEnd1.has(sIdx)) {
              nextWires[sIdx].x1 = nx;
              nextWires[sIdx].y1 = ny;
              stretchedEnd1.add(sIdx);
            } else if (!isFixedAnchor(sw.x2, sw.y2) && !stretchedEnd2.has(sIdx)) {
              nextWires[sIdx].x2 = nx;
              nextWires[sIdx].y2 = ny;
              stretchedEnd2.add(sIdx);
            } else {
              pushStub(dw, ep.x, ep.y, nx, ny, `${ep.tag}_host`);
            }
            movedVertexMap.push({ oldX: ep.x, oldY: ep.y, newX: nx, newY: ny });
          } else {
            // Pulled perpendicularly off the host wire — insert bridging stub!
            pushStub(dw, ep.x, ep.y, nx, ny, `${ep.tag}_tee`);
          }
          break;
        }
      }

      if (!handledOnInterior) {
        movedVertexMap.push({ oldX: ep.x, oldY: ep.y, newX: nx, newY: ny });
      }
    }
  }

  // 3. Translate all dragged wires by (effDx, effDy)
  for (const dIdx of draggedIndices) {
    nextWires[dIdx].x1 += effDx;
    nextWires[dIdx].y1 += effDy;
    nextWires[dIdx].x2 += effDx;
    nextWires[dIdx].y2 += effDy;
  }

  // 4. Filter zero-length wires (e.g. when a user drags back to the original position)
  let result = [...nextWires, ...addedStubs].filter(
    (w) => Math.hypot(w.x2 - w.x1, w.y2 - w.y1) >= 0.01
  );

  // 5. Optional cleanup: merge redundant collinear contiguous segments with same layer & width
  // when no fixed anchor and no 3rd wire meets at the shared vertex.
  if (opts.cleanupCollinear && result.length > 1) {
    let merged = true;
    while (merged) {
      merged = false;
      for (let i = 0; i < result.length && !merged; i++) {
        for (let j = i + 1; j < result.length && !merged; j++) {
          const a = result[i];
          const b = result[j];
          if (a.layer !== b.layer || Math.abs(a.width - b.width) > 0.005) continue;
          // Check collinearity
          const adx = a.x2 - a.x1;
          const ady = a.y2 - a.y1;
          const bdx = b.x2 - b.x1;
          const bdy = b.y2 - b.y1;
          const aLen = Math.hypot(adx, ady);
          const bLen = Math.hypot(bdx, bdy);
          if (aLen < 0.01 || bLen < 0.01) continue;
          const cross = Math.abs((adx * bdy - ady * bdx) / (aLen * bLen));
          if (cross > 0.01) continue;

          // Find shared endpoint
          let shared: { x: number; y: number } | null = null;
          let farA: { x: number; y: number } | null = null;
          let farB: { x: number; y: number } | null = null;

          if (ptNear(a.x2, a.y2, b.x1, b.y1, 0.08)) {
            shared = { x: a.x2, y: a.y2 };
            farA = { x: a.x1, y: a.y1 };
            farB = { x: b.x2, y: b.y2 };
          } else if (ptNear(a.x2, a.y2, b.x2, b.y2, 0.08)) {
            shared = { x: a.x2, y: a.y2 };
            farA = { x: a.x1, y: a.y1 };
            farB = { x: b.x1, y: b.y1 };
          } else if (ptNear(a.x1, a.y1, b.x1, b.y1, 0.08)) {
            shared = { x: a.x1, y: a.y1 };
            farA = { x: a.x2, y: a.y2 };
            farB = { x: b.x2, y: b.y2 };
          } else if (ptNear(a.x1, a.y1, b.x2, b.y2, 0.08)) {
            shared = { x: a.x1, y: a.y1 };
            farA = { x: a.x2, y: a.y2 };
            farB = { x: b.x1, y: b.y1 };
          }

          if (!shared || !farA || !farB) continue;
          // Ensure shared point is NOT a fixed anchor and NOT touched by a 3rd wire
          if (isFixedAnchor(shared.x, shared.y)) continue;
          const degreeOthers = result.some(
            (other, k) =>
              k !== i &&
              k !== j &&
              (!opts.matchLayer || other.layer === a.layer) &&
              (ptNear(other.x1, other.y1, shared!.x, shared!.y, 0.25) ||
                ptNear(other.x2, other.y2, shared!.x, shared!.y, 0.25))
          );
          if (degreeOthers) continue;

          // Keep the dragged wire's ID if one of them was dragged
          const kept = draggedIds.has(b.id) && !draggedIds.has(a.id) ? b : a;
          const combined: T = { ...kept, x1: farA.x, y1: farA.y, x2: farB.x, y2: farB.y };
          result = result.filter((_, k) => k !== i && k !== j);
          if (Math.hypot(combined.x2 - combined.x1, combined.y2 - combined.y1) >= 0.01) {
            result.push(combined);
          }
          merged = true;
        }
      }
    }
  }

  // Silence unused helper warning if optimized away
  void isPerpendicularToDirection;

  return { wires: result, effDx, effDy, movedSegmentsOld: draggedOrig, movedVertexMap };
}

/**
 * Moves schematic instances AND/OR net wire segments continuously without ever breaking a net.
 * Used both for live canvas drag preview and for final state commit on mouse-up.
 */
export function moveSchematicGroupContinuous(
  project: EagleProject,
  libraries: EagleLibrary[],
  partMoves: { partName: string; gate?: string; dx: number; dy: number }[],
  wireMoves: { netName: string; wireId: string; dx: number; dy: number }[],
  isPreview = false
): EagleProject {
  const movedPartSet = new Set(partMoves.map((m) => m.partName));
  const getMoveForInstance = (inst: { part: string; gate: string }) =>
    partMoves.find((m) => m.partName === inst.part && (m.gate === undefined || m.gate === inst.gate));

  // Collect pins of stationary parts (fixed anchors) AND pins of moved parts (for rubber-banding), scoped by sheet
  const stationaryPins: { x: number; y: number; sheet: number }[] = [];
  const movedPinShifts: { oldX: number; oldY: number; newX: number; newY: number; sheet: number }[] = [];

  for (const inst of project.schematic.instances) {
    const part = project.schematic.parts.find((p) => p.name === inst.part);
    if (!part) continue;
    const found = findDeviceSet(libraries, part.library, part.deviceset, inst.gate, part.device);
    if (!found?.symbol) continue;
    const mv = getMoveForInstance(inst);
    const instSheet = inst.sheet || 1;
    for (const pin of found.symbol.pins) {
      const pt = transformPoint(pin.x, pin.y, inst.x, inst.y, inst.rot, inst.mirrored);
      if (mv) {
        movedPinShifts.push({
          oldX: pt.x,
          oldY: pt.y,
          newX: pt.x + mv.dx,
          newY: pt.y + mv.dy,
          sheet: instSheet,
        });
      } else {
        stationaryPins.push({ x: pt.x, y: pt.y, sheet: instSheet });
      }
    }
  }

  const nextInstances =
    partMoves.length === 0
      ? project.schematic.instances
      : project.schematic.instances.map((i) => {
          const mv = getMoveForInstance(i);
          return mv ? { ...i, x: i.x + mv.dx, y: i.y + mv.dy } : i;
        });

  const wiresByNet = new Map<string, { ids: Set<string>; dx: number; dy: number }>();
  for (const wm of wireMoves) {
    const entry = wiresByNet.get(wm.netName) || { ids: new Set<string>(), dx: wm.dx, dy: wm.dy };
    entry.ids.add(wm.wireId);
    wiresByNet.set(wm.netName, entry);
  }

  const singleOrthoSlide = partMoves.length === 0 && wireMoves.length === 1;
  const idPrefix = isPreview ? 'prev_stub' : `nw_s_${Date.now().toString(36)}`;

  const nextNets = project.schematic.nets.map((net) => {
    const netDrag = wiresByNet.get(net.name);
    if (!netDrag && movedPinShifts.length === 0) return net;

    return {
      ...net,
      segments: net.segments.map((seg) => {
        const segSheet = seg.sheet || 1;
        const sheetMovedPins = movedPinShifts.filter((pm) => pm.sheet === segSheet);
        const sheetStationaryPins = stationaryPins.filter((sp) => sp.sheet === segSheet);

        // Step A: Rubber-band stationary wires attached to moved component pins on the same sheet
        let workingWires = seg.wires.map((w) => {
          if (netDrag?.ids.has(w.id)) return { ...w };
          let { x1, y1, x2, y2 } = w;
          for (const pm of sheetMovedPins) {
            if (Math.hypot(x1 - pm.oldX, y1 - pm.oldY) < 0.4) {
              x1 = pm.newX;
              y1 = pm.newY;
            }
            if (Math.hypot(x2 - pm.oldX, y2 - pm.oldY) < 0.4) {
              x2 = pm.newX;
              y2 = pm.newY;
            }
          }
          return { ...w, x1, y1, x2, y2 };
        });

        let workingJunctions = seg.junctions;
        let workingLabels = seg.labels;

        // Step B: Move dragged wires continuously while preserving all pin, corner, and T-junction connections
        if (netDrag && seg.wires.some((w) => netDrag.ids.has(w.id))) {
          const movedRes = moveConnectedWireSet(
            workingWires,
            netDrag.ids,
            netDrag.dx,
            netDrag.dy,
            sheetStationaryPins,
            {
              singleSegmentOrthoSlide: singleOrthoSlide,
              matchLayer: false,
              idPrefix,
              cleanupCollinear: !isPreview,
            }
          );
          workingWires = movedRes.wires.map((w) => ({ ...w, sheet: segSheet }));

          // Keep junction dots glued to moved wires & T-junctions!
          if (Math.hypot(movedRes.effDx, movedRes.effDy) > 1e-4) {
            workingJunctions = seg.junctions.map((j) => {
              const onMovedVertex = movedRes.movedVertexMap.find((v) => ptNear(j.x, j.y, v.oldX, v.oldY));
              if (onMovedVertex) {
                return { ...j, x: onMovedVertex.newX, y: onMovedVertex.newY };
              }
              const onMovedSeg = movedRes.movedSegmentsOld.some((mw) =>
                isPointOnSegmentClosed(j.x, j.y, mw.x1, mw.y1, mw.x2, mw.y2)
              );
              if (onMovedSeg && !stationaryPins.some((p) => ptNear(p.x, p.y, j.x, j.y))) {
                return { ...j, x: j.x + movedRes.effDx, y: j.y + movedRes.effDy };
              }
              return j;
            });

            // Keep net labels positioned directly along a moved wire moving cleanly with it
            workingLabels = seg.labels.map((lbl) => {
              const nearMovedSeg = movedRes.movedSegmentsOld.some((mw) => {
                const proj = projectPointOnSegment(lbl.x, lbl.y, mw.x1, mw.y1, mw.x2, mw.y2);
                return proj.t >= -0.08 && proj.t <= 1.08 && proj.dist <= 2.6;
              });
              if (nearMovedSeg) {
                return { ...lbl, x: lbl.x + movedRes.effDx, y: lbl.y + movedRes.effDy };
              }
              return lbl;
            });
          }
        }

        return {
          ...seg,
          wires: workingWires,
          junctions: workingJunctions,
          labels: workingLabels,
        };
      }),
    };
  });

  // Suppress unused variable if only used for clarity
  void movedPartSet;

  return {
    ...project,
    schematic: {
      ...project.schematic,
      instances: nextInstances,
      nets: nextNets,
    },
  };
}

/**
 * Moves PCB board elements AND/OR copper trace segments continuously without breaking routed signals.
 * Anchors trace ends to pads & vias, stretches adjacent segments on the same layer, and keeps T-junctions intact.
 */
export function moveBoardGroupContinuous(
  board: EagleBoard,
  libraries: EagleLibrary[],
  elementMoves: { name: string; dx: number; dy: number }[],
  traceMoves: { signal: string; wireId: string; dx: number; dy: number }[],
  isPreview = false,
  textMoves: { target: SelectedBoardText; dx: number; dy: number }[] = []
): EagleBoard {
  const elMoveMap = new Map(elementMoves.map((m) => [m.name, m]));
  const plainTextMoveMap = new Map<string, { dx: number; dy: number }>();
  const attrTextMoveMap = new Map<string, { dx: number; dy: number }>();
  for (const tm of textMoves) {
    if (tm.target.kind === 'plain') {
      plainTextMoveMap.set(tm.target.textId, { dx: tm.dx, dy: tm.dy });
    } else {
      attrTextMoveMap.set(`${tm.target.elementName}::${tm.target.attrName}`, { dx: tm.dx, dy: tm.dy });
    }
  }

  const nextElements =
    elementMoves.length === 0 && attrTextMoveMap.size === 0
      ? board.elements
      : board.elements.map((e) => {
          const mv = elMoveMap.get(e.name);
          let updated = e;
          if (mv && !e.locked) {
            updated = { ...updated, x: updated.x + mv.dx, y: updated.y + mv.dy };
          }
          if (updated.smashed && updated.attributes && attrTextMoveMap.size > 0) {
            let attrChanged = false;
            const nextAttrs = updated.attributes.map((a) => {
              const amv = attrTextMoveMap.get(`${e.name}::${a.name}`);
              if (!amv) return a;
              attrChanged = true;
              return { ...a, x: a.x + amv.dx, y: a.y + amv.dy };
            });
            if (attrChanged) {
              updated = { ...updated, attributes: nextAttrs };
            }
          }
          return updated;
        });

  const nextPlainTexts =
    plainTextMoveMap.size === 0
      ? board.plainTexts
      : board.plainTexts.map((t) => {
          const mv = plainTextMoveMap.get(t.id);
          return mv ? { ...t, x: t.x + mv.dx, y: t.y + mv.dy } : t;
        });

  if (traceMoves.length === 0) {
    return { ...board, elements: nextElements, plainTexts: nextPlainTexts };
  }

  const tracesBySig = new Map<string, { ids: Set<string>; dx: number; dy: number }>();
  for (const tm of traceMoves) {
    const entry = tracesBySig.get(tm.signal) || { ids: new Set<string>(), dx: tm.dx, dy: tm.dy };
    entry.ids.add(tm.wireId);
    tracesBySig.set(tm.signal, entry);
  }

  const singleOrthoSlide = elementMoves.length === 0 && traceMoves.length === 1;
  const idPrefix = isPreview ? 'prev_tr_stub' : `tr_s_${Date.now().toString(36)}`;

  const nextSignals = board.signals.map((sig) => {
    const sigDrag = tracesBySig.get(sig.name);
    if (!sigDrag) return sig;

    // Collect fixed anchors for this signal: pads of stationary elements + all vias on this signal
    const anchors: { x: number; y: number }[] = [];
    for (const ref of sig.contactrefs) {
      if (elMoveMap.has(ref.element)) continue; // element moved with group
      const el = board.elements.find((e) => e.name === ref.element);
      if (!el) continue;
      const pt = getElementPadWorldCoords(el, ref.pad, libraries);
      if (pt) anchors.push(pt);
    }
    for (const v of sig.vias) {
      anchors.push({ x: v.x, y: v.y });
    }

    const movedRes = moveConnectedWireSet(
      sig.wires,
      sigDrag.ids,
      sigDrag.dx,
      sigDrag.dy,
      anchors,
      {
        singleSegmentOrthoSlide: singleOrthoSlide,
        matchLayer: true,
        idPrefix,
        cleanupCollinear: !isPreview,
      }
    );

    return {
      ...sig,
      wires: movedRes.wires,
    };
  });

  return {
    ...board,
    elements: nextElements,
    plainTexts: nextPlainTexts,
    signals: nextSignals,
  };
}

/**
 * Intelligent Multi-Variant PathFinder Rip-Up & Reroute 2-Layer PCB AutoRouter.
 * Supports Steiner tree T-junctions, negotiated congestion rip-up, targeted blocker rip-up,
 * power net classes, board outline adherence, 45° pull-tight smoothing, and zero-crossing verification.
 */
export function autorouteBoard(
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
  return runSmartAutorouterSync(project, libraries, configOrWidth);
}

export function resizeBoardOutline(project: EagleProject, widthMm: number, heightMm: number): EagleProject {
  const w = Math.max(10, Math.min(500, widthMm));
  const h = Math.max(10, Math.min(500, heightMm));
  const nonDim = project.board.plainWires.filter((pw) => pw.layer !== 20);
  const dimWires = [
    { id: 'dim1', x1: 0, y1: 0, x2: w, y2: 0, width: 0.15, layer: 20 },
    { id: 'dim2', x1: w, y1: 0, x2: w, y2: h, width: 0.15, layer: 20 },
    { id: 'dim3', x1: w, y1: h, x2: 0, y2: h, width: 0.15, layer: 20 },
    { id: 'dim4', x1: 0, y1: h, x2: 0, y2: 0, width: 0.15, layer: 20 },
  ];
  return {
    ...project,
    board: {
      ...project.board,
      widthMm: w,
      heightMm: h,
      plainWires: [...dimWires, ...nonDim],
    },
  };
}

// =========================================================================
// AutoCAD-style Window (Left->Right) vs Crossing (Right->Left) Selection Math
// =========================================================================
export interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function normalizeRect(x1: number, y1: number, x2: number, y2: number): BBox {
  return {
    minX: Math.min(x1, x2),
    minY: Math.min(y1, y2),
    maxX: Math.max(x1, x2),
    maxY: Math.max(y1, y2),
  };
}

export function pointInRect(x: number, y: number, rect: BBox): boolean {
  return x >= rect.minX && x <= rect.maxX && y >= rect.minY && y <= rect.maxY;
}

export function boxInsideRect(inner: BBox, outer: BBox): boolean {
  return (
    inner.minX >= outer.minX &&
    inner.maxX <= outer.maxX &&
    inner.minY >= outer.minY &&
    inner.maxY <= outer.maxY
  );
}

export function boxIntersectsRect(a: BBox, b: BBox): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

export function segmentInsideRect(x1: number, y1: number, x2: number, y2: number, rect: BBox): boolean {
  return pointInRect(x1, y1, rect) && pointInRect(x2, y2, rect);
}

/**
 * Exact Liang-Barsky segment-AABB intersection test for AutoCAD Crossing selection.
 */
export function segmentIntersectsRect(x1: number, y1: number, x2: number, y2: number, rect: BBox): boolean {
  const dx = x2 - x1;
  const dy = y2 - y1;
  let t0 = 0;
  let t1 = 1;

  const p = [-dx, dx, -dy, dy];
  const q = [x1 - rect.minX, rect.maxX - x1, y1 - rect.minY, rect.maxY - y1];

  for (let i = 0; i < 4; i++) {
    if (Math.abs(p[i]) < 1e-9) {
      if (q[i] < 0) return false;
    } else {
      const t = q[i] / p[i];
      if (p[i] < 0) {
        if (t > t1) return false;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return false;
        if (t < t1) t1 = t;
      }
    }
  }
  return t0 <= t1;
}

export function getSchematicInstanceBBox(
  inst: { x: number; y: number; rot: number; mirrored?: boolean; gate?: string },
  part: { library: string; deviceset: string; device?: string } | undefined,
  libraries: EagleLibrary[]
): BBox {
  let minX = inst.x;
  let maxX = inst.x;
  let minY = inst.y;
  let maxY = inst.y;
  const expand = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };

  const found = part ? findDeviceSet(libraries, part.library, part.deviceset, inst.gate, part.device) : null;
  const sym = found?.symbol;
  if (!sym) {
    return { minX: inst.x - 3, maxX: inst.x + 3, minY: inst.y - 3, maxY: inst.y + 3 };
  }

  for (const w of sym.wires) {
    const a = transformPoint(w.x1, w.y1, inst.x, inst.y, inst.rot, inst.mirrored);
    const b = transformPoint(w.x2, w.y2, inst.x, inst.y, inst.rot, inst.mirrored);
    expand(a.x, a.y);
    expand(b.x, b.y);
  }
  for (const r of sym.rects) {
    const a = transformPoint(r.x1, r.y1, inst.x, inst.y, inst.rot, inst.mirrored);
    const b = transformPoint(r.x2, r.y2, inst.x, inst.y, inst.rot, inst.mirrored);
    expand(a.x, a.y);
    expand(b.x, b.y);
  }
  for (const c of sym.circles) {
    const p = transformPoint(c.x, c.y, inst.x, inst.y, inst.rot, inst.mirrored);
    expand(p.x - c.radius, p.y - c.radius);
    expand(p.x + c.radius, p.y + c.radius);
  }
  for (const pin of sym.pins) {
    const p = transformPoint(pin.x, pin.y, inst.x, inst.y, inst.rot, inst.mirrored);
    expand(p.x, p.y);
  }
  return { minX, minY, maxX, maxY };
}

export function getBoardElementBBox(el: EagleElement, libraries: EagleLibrary[]): BBox {
  let minX = el.x;
  let maxX = el.x;
  let minY = el.y;
  let maxY = el.y;
  const expand = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };

  const pkg = findPackage(libraries, el.library, el.packageName);
  if (!pkg) {
    return { minX: el.x - 2, maxX: el.x + 2, minY: el.y - 2, maxY: el.y + 2 };
  }

  for (const smd of pkg.smds) {
    const p = transformPoint(smd.x, smd.y, el.x, el.y, el.rot, el.mirrored);
    const rx = Math.max(smd.dx, smd.dy) / 2;
    expand(p.x - rx, p.y - rx);
    expand(p.x + rx, p.y + rx);
  }
  for (const pad of pkg.pads) {
    const p = transformPoint(pad.x, pad.y, el.x, el.y, el.rot, el.mirrored);
    const r = pad.diameter / 2;
    expand(p.x - r, p.y - r);
    expand(p.x + r, p.y + r);
  }
  for (const w of pkg.wires) {
    const a = transformPoint(w.x1, w.y1, el.x, el.y, el.rot, el.mirrored);
    const b = transformPoint(w.x2, w.y2, el.x, el.y, el.rot, el.mirrored);
    expand(a.x, a.y);
    expand(b.x, b.y);
  }
  for (const r of pkg.rects || []) {
    const a = transformPoint(r.x1, r.y1, el.x, el.y, el.rot, el.mirrored);
    const b = transformPoint(r.x2, r.y2, el.x, el.y, el.rot, el.mirrored);
    expand(a.x, a.y);
    expand(b.x, b.y);
  }
  for (const c of pkg.circles) {
    const p = transformPoint(c.x, c.y, el.x, el.y, el.rot, el.mirrored);
    expand(p.x - c.radius, p.y - c.radius);
    expand(p.x + c.radius, p.y + c.radius);
  }
  return { minX, minY, maxX, maxY };
}

// =========================================================================
// EAGLE Board SMASH & Text Rendering / Hit-Testing Helpers
// =========================================================================

export function swapTopBottomTextLayer(layer: number): number {
  if (layer === 21) return 22;
  if (layer === 22) return 21;
  if (layer === 25) return 26;
  if (layer === 26) return 25;
  if (layer === 27) return 28;
  if (layer === 28) return 27;
  if (layer === 1) return 16;
  if (layer === 16) return 1;
  return layer;
}

export function isBottomTextLayer(layer: number): boolean {
  return layer === 16 || layer === 22 || layer === 26 || layer === 28;
}

/**
 * Computes default world-space NAME and VALUE attribute positions for a board element
 * based on its footprint's `>NAME` and `>VALUE` text placeholders (or smart footprint-offset fallbacks).
 */
export function getDefaultElementAttributeTemplates(
  el: EagleElement,
  libraries: EagleLibrary[]
): EagleElementAttribute[] {
  const pkg = findPackage(libraries, el.library, el.packageName);
  const nameTemplate = pkg?.texts.find((t) => t.value.trim().toUpperCase() === '>NAME');
  const valueTemplate = pkg?.texts.find((t) => t.value.trim().toUpperCase() === '>VALUE');
  const bbox = getBoardElementBBox(el, libraries);

  const nameLayer = el.mirrored ? 26 : 25;
  const valueLayer = el.mirrored ? 28 : 27;

  let nameAttr: EagleElementAttribute;
  if (nameTemplate) {
    const pt = transformPoint(nameTemplate.x, nameTemplate.y, el.x, el.y, el.rot, el.mirrored);
    nameAttr = {
      name: 'NAME',
      x: Number(pt.x.toFixed(3)),
      y: Number(pt.y.toFixed(3)),
      size: nameTemplate.size || 1.0,
      layer: nameLayer,
      rot: (((el.rot + (nameTemplate.rot || 0)) % 360) + 360) % 360,
      mirrored: el.mirrored,
      display: 'value',
    };
  } else {
    nameAttr = {
      name: 'NAME',
      x: Number((el.x - 1.2).toFixed(3)),
      y: Number((bbox.maxY + 0.55).toFixed(3)),
      size: 1.0,
      layer: nameLayer,
      rot: 0,
      mirrored: el.mirrored,
      display: 'value',
    };
  }

  let valueAttr: EagleElementAttribute;
  if (valueTemplate) {
    const pt = transformPoint(valueTemplate.x, valueTemplate.y, el.x, el.y, el.rot, el.mirrored);
    valueAttr = {
      name: 'VALUE',
      x: Number(pt.x.toFixed(3)),
      y: Number(pt.y.toFixed(3)),
      size: valueTemplate.size || 0.9,
      layer: valueLayer,
      rot: (((el.rot + (valueTemplate.rot || 0)) % 360) + 360) % 360,
      mirrored: el.mirrored,
      display: 'value',
    };
  } else {
    valueAttr = {
      name: 'VALUE',
      x: Number((el.x - 1.2).toFixed(3)),
      y: Number((bbox.minY - 1.25).toFixed(3)),
      size: 0.9,
      layer: valueLayer,
      rot: 0,
      mirrored: el.mirrored,
      display: 'value',
    };
  }

  return [nameAttr, valueAttr];
}

export function smashBoardElement(el: EagleElement, libraries: EagleLibrary[]): EagleElement {
  if (el.smashed && el.attributes && el.attributes.length > 0) {
    return el;
  }
  return {
    ...el,
    smashed: true,
    attributes: getDefaultElementAttributeTemplates(el, libraries),
  };
}

export function unsmashBoardElement(el: EagleElement): EagleElement {
  if (!el.smashed && !el.attributes) return el;
  const { smashed: _s, attributes: _a, ...rest } = el;
  void _s;
  void _a;
  return rest;
}

export interface RenderedElementText {
  attrName: string;
  text: string;
  x: number;
  y: number;
  size: number;
  layer: number;
  rot: number;
  mirrored: boolean;
  smashed: boolean;
}

export function getBoardElementTexts(el: EagleElement, libraries: EagleLibrary[]): RenderedElementText[] {
  const attrs =
    el.smashed && el.attributes && el.attributes.length > 0
      ? el.attributes
      : getDefaultElementAttributeTemplates(el, libraries);

  const list: RenderedElementText[] = [];
  for (const attr of attrs) {
    if (attr.display === 'off') continue;
    const upper = attr.name.toUpperCase();
    const resolvedText = upper === 'NAME' ? (el.locked ? `${el.name} [L]` : el.name) : upper === 'VALUE' ? el.value : attr.name;
    if (!resolvedText) continue;
    list.push({
      attrName: attr.name,
      text: resolvedText,
      x: attr.x,
      y: attr.y,
      size: attr.size || 1.0,
      layer: attr.layer,
      rot: attr.rot || 0,
      mirrored: Boolean(attr.mirrored),
      smashed: Boolean(el.smashed),
    });
  }
  return list;
}

/**
 * Computes world-space axis-aligned bounding box for a board text string at (x, y) with rotation & mirror.
 * Text baseline starts at local (0, 0) and extends along +X (width) and +Y (height = size).
 */
export function getTextWorldBBox(
  text: string,
  x: number,
  y: number,
  size: number,
  rot = 0,
  mirrored = false
): BBox {
  const s = Math.max(0.5, size);
  const w = Math.max(s * 0.8, text.length * s * 0.62);
  const h = s * 1.05;
  const corners = [
    { lx: 0, ly: -s * 0.15 },
    { lx: w, ly: -s * 0.15 },
    { lx: w, ly: h },
    { lx: 0, ly: h },
  ].map((c) => transformPoint(c.lx, c.ly, x, y, rot, mirrored));

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const c of corners) {
    if (c.x < minX) minX = c.x;
    if (c.x > maxX) maxX = c.x;
    if (c.y < minY) minY = c.y;
    if (c.y > maxY) maxY = c.y;
  }
  return { minX, minY, maxX, maxY };
}


