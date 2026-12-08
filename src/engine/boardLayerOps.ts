import type { BoardLayerPreset, EagleBoard, EagleLayer, EagleLibrary } from '../types/eagle';
import { findPackage } from './eagleCadOps';

export type LayerCategory = 'all' | 'copper' | 'silkscreen' | 'keepout' | 'mechanical' | 'used' | 'schematic';

export const CUSTOM_LAYER_PRESETS_KEY = 'eagle_cloud_custom_layer_presets_v1';

export const ALL_COPPER_LAYERS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16] as const;

export interface StackupPreset {
  id: string;
  label: string;
  layers: number[];
}

export const STACKUP_PRESETS: StackupPreset[] = [
  { id: '2L', label: '2L (1, 16)', layers: [1, 16] },
  { id: '4L', label: '4L (1–3, 16)', layers: [1, 2, 3, 16] },
  { id: '6L', label: '6L (1–3, 14–16)', layers: [1, 2, 3, 14, 15, 16] },
  { id: '8L', label: '8L (1–4, 13–16)', layers: [1, 2, 3, 4, 13, 14, 15, 16] },
  { id: '16L', label: '16L (1–16)', layers: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16] },
];

export function getCopperLayerName(layerNum: number): string {
  if (layerNum === 1) return 'Top';
  if (layerNum === 16) return 'Bottom';
  if (layerNum >= 2 && layerNum <= 15) return `Route${layerNum}`;
  return `Layer${layerNum}`;
}

export function getCopperLayerShortLabel(layerNum: number): string {
  if (layerNum === 1) return '1 Top';
  if (layerNum === 16) return '16 Bot';
  if (layerNum >= 2 && layerNum <= 15) return `${layerNum} R${layerNum}`;
  return `L${layerNum}`;
}

export function getUsedCopperLayers(board: EagleBoard): number[] {
  const used = new Set<number>([1, 16]);
  for (const sig of board.signals) {
    for (const w of sig.wires) {
      if (w.layer >= 1 && w.layer <= 16) used.add(w.layer);
    }
    for (const poly of sig.polygons) {
      if (poly.layer >= 1 && poly.layer <= 16) used.add(poly.layer);
    }
  }
  return Array.from(used).sort((a, b) => a - b);
}

export const BUILTIN_BOARD_LAYER_PRESETS: BoardLayerPreset[] = [
  {
    id: 'all',
    name: 'Vše',
    visibleLayers: [
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16,
      17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32,
      39, 40, 41, 42, 43, 45, 46, 48, 49, 51, 52,
    ],
    builtIn: true,
  },
  {
    id: 'top',
    name: 'Top',
    visibleLayers: [1, 17, 18, 19, 20, 21, 23, 25, 39, 41, 43, 45, 46, 51],
    builtIn: true,
  },
  {
    id: 'bottom',
    name: 'Bottom',
    visibleLayers: [16, 17, 18, 19, 20, 22, 24, 26, 40, 42, 43, 45, 46, 52],
    builtIn: true,
  },
  {
    id: 'copper',
    name: 'Pouze měď (1–16)',
    visibleLayers: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 45, 46],
    builtIn: true,
  },
  {
    id: 'assembly',
    name: 'Potisk & Osazení',
    visibleLayers: [17, 20, 21, 22, 23, 24, 25, 26, 27, 28, 45, 48, 49, 51, 52],
    builtIn: true,
  },
  {
    id: 'keepout',
    name: 'Keepout / Restrict',
    visibleLayers: [1, 2, 3, 16, 17, 18, 20, 39, 40, 41, 42, 43, 45, 46],
    builtIn: true,
  },
  {
    id: 'none',
    name: 'Žádné (jen obrys)',
    visibleLayers: [20],
    builtIn: true,
  },
];

export function loadCustomLayerPresets(): BoardLayerPreset[] {
  try {
    const raw = window.localStorage.getItem(CUSTOM_LAYER_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (p): p is BoardLayerPreset =>
        Boolean(p && typeof p.id === 'string' && typeof p.name === 'string' && Array.isArray(p.visibleLayers))
    );
  } catch {
    return [];
  }
}

export function saveCustomLayerPresets(presets: BoardLayerPreset[]): void {
  try {
    window.localStorage.setItem(CUSTOM_LAYER_PRESETS_KEY, JSON.stringify(presets));
  } catch {
    // ignore storage quota failures
  }
}

export function getLayerCategory(layerNum: number): Exclude<LayerCategory, 'all' | 'used'> {
  if (layerNum >= 1 && layerNum <= 18) return 'copper';
  if (layerNum >= 91 && layerNum <= 98) return 'schematic';
  if ([39, 40, 41, 42, 43].includes(layerNum)) return 'keepout';
  if ([21, 22, 23, 24, 25, 26, 27, 28, 48, 49, 51, 52].includes(layerNum)) return 'silkscreen';
  return 'mechanical';
}

export function isBoardLayer(layerNum: number): boolean {
  return layerNum < 91 || layerNum >= 100;
}

export function computeBoardLayerCounts(board: EagleBoard, libraries: EagleLibrary[]): Map<number, number> {
  const counts = new Map<number, number>();
  const inc = (layer: number, delta = 1) => {
    counts.set(layer, (counts.get(layer) || 0) + delta);
  };

  for (const sig of board.signals) {
    for (const w of sig.wires) {
      inc(w.layer);
    }
    if (sig.vias.length > 0) inc(18, sig.vias.length);
    for (const poly of sig.polygons) {
      inc(poly.layer);
    }
  }

  for (const w of board.plainWires) inc(w.layer);
  for (const r of board.plainRects || []) inc(r.layer);
  for (const c of board.plainCircles || []) inc(c.layer);
  for (const p of board.plainPolygons || []) inc(p.layer);
  for (const t of board.plainTexts) inc(t.layer);
  if (board.holes.length > 0) inc(45, board.holes.length);

  const flip = (layer: number, mirrored?: boolean): number => {
    if (!mirrored) return layer;
    const pairs: Record<number, number> = {
      1: 16,
      16: 1,
      21: 22,
      22: 21,
      25: 26,
      26: 25,
      27: 28,
      28: 27,
      39: 40,
      40: 39,
      41: 42,
      42: 41,
      51: 52,
      52: 51,
    };
    return pairs[layer] ?? layer;
  };

  for (const el of board.elements) {
    inc(el.mirrored ? 24 : 23);
    inc(el.mirrored ? 26 : 25);
    const pkg = findPackage(libraries, el.library, el.packageName);
    if (!pkg) continue;
    for (const s of pkg.smds) inc(flip(s.layer, el.mirrored));
    if (pkg.pads.length > 0) inc(17, pkg.pads.length);
    for (const w of pkg.wires) inc(flip(w.layer, el.mirrored));
    for (const r of pkg.rects || []) inc(flip(r.layer, el.mirrored));
    for (const c of pkg.circles || []) inc(flip(c.layer, el.mirrored));
    for (const t of pkg.texts || []) inc(flip(t.layer, el.mirrored));
    if (pkg.holes.length > 0) inc(45, pkg.holes.length);
  }

  return counts;
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
  }
  return `rgba(212, 216, 223, ${alpha})`;
}

export function getLayerColor(layerMap: Map<number, EagleLayer>, num: number, fallback: string): string {
  return layerMap.get(num)?.color || fallback;
}
