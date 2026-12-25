import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Eye,
  Maximize2,
  Sparkles,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { STANDARD_EAGLE_LAYERS, type AutorouterDiagnosticReport, type EagleLibrary, type EagleProject } from '../types/eagle';
import { getCopperLayerShortLabel } from '../engine/boardLayerOps';
import {
  computeAirwires,
  computeEagleArcPoints,
  findPackage,
  analyzeDrc,
  transformPoint,
} from '../engine/eagleCadOps';
import { boardOutline, COPPER_SCALE } from '../engine/copperPour';
import { computeSignalCopperLengthMm, getProjectDiffPairs } from '../engine/netRules';

interface VariantBoardPreviewProps {
  project: EagleProject;
  libraries: EagleLibrary[];
  variantLabel: string;
  live?: boolean;
  report?: AutorouterDiagnosticReport;
  variantStrategy: string;
}

type LayerFilter = 'all' | number;

const COPPER_COLOR_BY_LAYER = new Map<number, string>(
  STANDARD_EAGLE_LAYERS.filter((l) => l.number >= 1 && l.number <= 16).map((l) => [l.number, l.color])
);

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(148, 163, 184, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function pointToSegDist(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-9) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export const VariantBoardPreview: React.FC<VariantBoardPreviewProps> = ({
  project,
  libraries,
  variantLabel,
  live,
  report,
  variantStrategy,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const initializedFitRef = useRef(false);

  const [layerFilter, setLayerFilter] = useState<LayerFilter>('all');
  const [showParts, setShowParts] = useState(true);
  const [showDimensions, setShowDimensions] = useState(true);
  const [showAirwires, setShowAirwires] = useState(true);
  const [highlightSpecial, setHighlightSpecial] = useState(true);
  const [camera, setCamera] = useState({ offsetX: 0, offsetY: 0, scale: 8 });
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null);
  const [hoveredTrace, setHoveredTrace] = useState<{
    signal: string;
    layer: number;
    width: number;
    totalLenMm: number;
    isDiff: boolean;
  } | null>(null);

  const { board } = project;

  // A live snapshot has no pours yet. The worker already checked the
  // completed variant, so never re-pour it on the editor thread.
  const { airwires, violations: drcViolations } = useMemo(() => {
    if (live) return { airwires: computeAirwires(board, libraries, [], project), violations: [] };
    if (report?.remainingAirwires) {
      return { airwires: report.remainingAirwires, violations: report.postRouteCopperViolations };
    }
    return analyzeDrc(project, libraries);
  }, [board, libraries, project, live, report]);
  const dimensionOutline = useMemo(
    () => boardOutline(board, libraries, false).map(path => path.map(point => ({
      x: point.X / COPPER_SCALE,
      y: point.Y / COPPER_SCALE,
    }))),
    [board, libraries]
  );

  const diffPairSignals = useMemo(() => {
    const s = new Set<string>();
    for (const dp of getProjectDiffPairs(project)) {
      s.add(dp.posSignal);
      s.add(dp.negSignal);
    }
    return s;
  }, [project]);

  const copperStats = useMemo(() => {
    const lengthByLayer = new Map<number, number>();
    let vias = 0;
    const lenBySignal = new Map<string, number>();
    const usedSet = new Set<number>([1, 16]);
    for (const sig of board.signals) {
      let sLen = 0;
      for (const w of sig.wires) {
        if (w.layer < 1 || w.layer > 16) continue;
        usedSet.add(w.layer);
        const l = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
        sLen += l;
        lengthByLayer.set(w.layer, (lengthByLayer.get(w.layer) || 0) + l);
      }
      for (const poly of sig.polygons) {
        if (poly.layer >= 1 && poly.layer <= 16) usedSet.add(poly.layer);
      }
      lenBySignal.set(sig.name, Number(sLen.toFixed(2)));
      vias += sig.vias.length;
    }
    const usedLayers = Array.from(usedSet).sort((a, b) => a - b);
    return {
      usedLayers,
      lengthByLayer,
      vias,
      lenBySignal,
    };
  }, [board.signals]);

  const boardBounds = useMemo(() => {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const pushPt = (x: number, y: number) => {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    };

    for (const path of dimensionOutline) {
      for (const point of path) pushPt(point.x, point.y);
    }
    for (const el of board.elements) {
      pushPt(el.x - 2, el.y - 2);
      pushPt(el.x + 2, el.y + 2);
    }
    for (const sig of board.signals) {
      for (const w of sig.wires) {
        if (w.layer === 19) continue;
        pushPt(w.x1, w.y1);
        pushPt(w.x2, w.y2);
      }
    }

    if (!Number.isFinite(minX)) {
      minX = 0;
      minY = 0;
      maxX = board.widthMm || 60;
      maxY = board.heightMm || 40;
    }
    return { minX, minY, maxX, maxY };
  }, [board, dimensionOutline]);

  const fitToBoard = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 20) return;

    const pad = 28;
    const bw = Math.max(8, boardBounds.maxX - boardBounds.minX);
    const bh = Math.max(8, boardBounds.maxY - boardBounds.minY);
    const scale = Math.max(1.5, Math.min(45, Math.min((rect.width - pad * 2) / bw, (rect.height - pad * 2) / bh)));
    const cx = (boardBounds.minX + boardBounds.maxX) / 2;
    const cy = (boardBounds.minY + boardBounds.maxY) / 2;
    setCamera({
      scale,
      offsetX: rect.width / 2 - cx * scale,
      offsetY: rect.height / 2 + cy * scale,
    });
  }, [boardBounds]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new ResizeObserver(() => {
      if (!initializedFitRef.current) {
        const rect = container.getBoundingClientRect();
        if (rect.width > 40 && rect.height > 40) {
          initializedFitRef.current = true;
          fitToBoard();
        }
      }
    });
    observer.observe(container);
    if (!initializedFitRef.current) {
      const rect = container.getBoundingClientRect();
      if (rect.width > 40 && rect.height > 40) {
        initializedFitRef.current = true;
        fitToBoard();
      }
    }
    return () => observer.disconnect();
  }, [fitToBoard]);

  // High-DPI Canvas Rendering across ALL 1..16 copper layers
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;
    const rect = container.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;

    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.floor(rect.width * dpr);
    const targetH = Math.floor(rect.height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const w = rect.width;
    const h = rect.height;
    const toSx = (wx: number) => wx * camera.scale + camera.offsetX;
    const toSy = (wy: number) => -wy * camera.scale + camera.offsetY;

    // 1. Background
    ctx.fillStyle = '#090C11';
    ctx.fillRect(0, 0, w, h);

    // Subtle reference grid
    const gridStep = camera.scale > 12 ? 2.54 : 5.08;
    const gx0 = Math.floor(-camera.offsetX / camera.scale / gridStep) * gridStep;
    const gx1 = Math.ceil((w - camera.offsetX) / camera.scale / gridStep) * gridStep;
    const gy0 = Math.floor((camera.offsetY - h) / camera.scale / gridStep) * gridStep;
    const gy1 = Math.ceil(camera.offsetY / camera.scale / gridStep) * gridStep;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = gx0; x <= gx1; x += gridStep) {
      const sx = toSx(x);
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, h);
    }
    for (let y = gy0; y <= gy1; y += gridStep) {
      const sy = toSy(y);
      ctx.moveTo(0, sy);
      ctx.lineTo(w, sy);
    }
    ctx.stroke();

    // 2. Board substrate subtle fill
    if (showDimensions && dimensionOutline.length) {
      ctx.beginPath();
      for (const path of dimensionOutline) {
        path.forEach((point, index) => {
          if (index === 0) ctx.moveTo(toSx(point.x), toSy(point.y));
          else ctx.lineTo(toSx(point.x), toSy(point.y));
        });
        ctx.closePath();
      }
      ctx.fillStyle = 'rgba(16, 29, 26, 0.55)';
      ctx.fill('evenodd');
    }

    const layerOrderBottomToTop = [16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1];

    // 3. Copper Polygons (Ground Planes) across all layers 1..16
    for (const layerNum of layerOrderBottomToTop) {
      if (layerFilter !== 'all' && layerFilter !== layerNum) continue;
      const baseHex = COPPER_COLOR_BY_LAYER.get(layerNum) || '#94A3B8';
      for (const sig of board.signals) {
        for (const poly of sig.polygons) {
          if (poly.layer !== layerNum || poly.vertices.length < 3) continue;
          ctx.beginPath();
          ctx.moveTo(toSx(poly.vertices[0].x), toSy(poly.vertices[0].y));
          for (let i = 1; i < poly.vertices.length; i++) {
            ctx.lineTo(toSx(poly.vertices[i].x), toSy(poly.vertices[i].y));
          }
          ctx.closePath();
          ctx.fillStyle = hexToRgba(baseHex, 0.14);
          ctx.fill();
          ctx.strokeStyle = hexToRgba(baseHex, 0.45);
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 3]);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
    }

    // 4. Component footprints (pads)
    const drawElementPads = (passLayer: 'bottom' | 'top' | 'tht') => {
      for (const el of board.elements) {
        const pkg = findPackage(libraries, el.library, el.packageName);
        if (!pkg) continue;

        if (passLayer === 'bottom' || passLayer === 'top') {
          for (const smd of pkg.smds) {
            const actualLayer = el.mirrored ? (smd.layer === 1 ? 16 : 1) : smd.layer;
            if (passLayer === 'bottom' && actualLayer !== 16) continue;
            if (passLayer === 'top' && actualLayer !== 1) continue;
            if (layerFilter !== 'all' && layerFilter !== actualLayer) continue;

            const pt = transformPoint(smd.x, smd.y, el.x, el.y, el.rot, el.mirrored);
            const totalRot = ((el.rot + (smd.rot || 0)) * Math.PI) / 180;
            ctx.save();
            ctx.translate(toSx(pt.x), toSy(pt.y));
            ctx.rotate(-totalRot);
            ctx.fillStyle = actualLayer === 1 ? 'rgba(220, 62, 62, 0.85)' : 'rgba(66, 128, 255, 0.85)';
            const pw = Math.max(1.5, smd.dx * camera.scale);
            const ph = Math.max(1.5, smd.dy * camera.scale);
            ctx.fillRect(-pw / 2, -ph / 2, pw, ph);
            ctx.restore();
          }
        } else {
          for (const pad of pkg.pads) {
            const pt = transformPoint(pad.x, pad.y, el.x, el.y, el.rot, el.mirrored);
            const sx = toSx(pt.x);
            const sy = toSy(pt.y);
            const restringDia = pad.drill + 2 * Math.max(0.254, Math.min(0.508, pad.drill * 0.25));
            const effPadDia =
              Math.abs(pad.diameter - pad.drill * 1.8) < 0.03 || pad.diameter > pad.drill + 0.62
                ? restringDia
                : pad.diameter;
            const rOuter = Math.max(2, (effPadDia / 2) * camera.scale);
            const rInner = Math.max(0.8, (pad.drill / 2) * camera.scale);
            ctx.fillStyle = '#22C55E';
            ctx.beginPath();
            if (pad.shape === 'square') {
              ctx.rect(sx - rOuter, sy - rOuter, rOuter * 2, rOuter * 2);
            } else {
              ctx.arc(sx, sy, rOuter, 0, Math.PI * 2);
            }
            ctx.fill();
            ctx.fillStyle = '#090C11';
            ctx.beginPath();
            ctx.arc(sx, sy, rInner, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    };

    const drawTracesForLayer = (layerNum: number) => {
      if (layerFilter !== 'all' && layerFilter !== layerNum) return;
      const traceColor =
        layerNum === 1
          ? '#EF4444'
          : layerNum === 16
            ? '#3B82F6'
            : COPPER_COLOR_BY_LAYER.get(layerNum) || '#10B981';

      for (const sig of board.signals) {
        const isHoveredSig = hoveredTrace?.signal === sig.name;
        const isDiff = diffPairSignals.has(sig.name);
        const rulesOv = project.netRuleOverrides?.[sig.name];
        const isHs = Boolean(isDiff || rulesOv?.highSpeed || rulesOv?.lengthGroup);

        for (const wire of sig.wires) {
          if (wire.layer !== layerNum) continue;
          const strokeW = Math.max(1.2, (wire.width || 0.254) * camera.scale);
          const hasArc = Boolean(wire.curve && Math.abs(wire.curve) > 0.1);
          const arcPts = hasArc
            ? computeEagleArcPoints(wire.x1, wire.y1, wire.x2, wire.y2, wire.curve, 14)
            : null;

          const strokeTracePath = () => {
            ctx.beginPath();
            if (arcPts && arcPts.length >= 2) {
              ctx.moveTo(toSx(arcPts[0].x), toSy(arcPts[0].y));
              for (let k = 1; k < arcPts.length; k++) {
                ctx.lineTo(toSx(arcPts[k].x), toSy(arcPts[k].y));
              }
            } else {
              ctx.moveTo(toSx(wire.x1), toSy(wire.y1));
              ctx.lineTo(toSx(wire.x2), toSy(wire.y2));
            }
            ctx.stroke();
          };

          if (isHoveredSig) {
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
            ctx.lineWidth = strokeW + 3.5;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            strokeTracePath();
          } else if (highlightSpecial && isHs) {
            ctx.strokeStyle = isDiff ? 'rgba(56, 189, 248, 0.38)' : 'rgba(251, 191, 36, 0.28)';
            ctx.lineWidth = strokeW + 2.4;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            strokeTracePath();
          }

          ctx.strokeStyle = isHoveredSig ? '#FDE047' : traceColor;
          ctx.lineWidth = strokeW;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          strokeTracePath();
        }
      }
    };

    drawElementPads('bottom');
    drawTracesForLayer(16);
    for (let l = 15; l >= 2; l--) {
      drawTracesForLayer(l);
    }
    drawElementPads('top');
    drawTracesForLayer(1);
    drawElementPads('tht');

    // 5. Vias
    for (const sig of board.signals) {
      const isHoveredSig = hoveredTrace?.signal === sig.name;
      for (const via of sig.vias) {
        const sx = toSx(via.x);
        const sy = toSy(via.y);
        const rOuter = Math.max(2.2, ((via.diameter || 0.7) / 2) * camera.scale);
        const rInner = Math.max(0.9, ((via.drill || 0.35) / 2) * camera.scale);
        ctx.fillStyle = isHoveredSig ? '#FDE047' : '#34D399';
        ctx.beginPath();
        ctx.arc(sx, sy, rOuter, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#090C11';
        ctx.beginPath();
        ctx.arc(sx, sy, rInner, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 6. Component silkscreen & names
    if (showParts) {
      for (const el of board.elements) {
        const pkg = findPackage(libraries, el.library, el.packageName);
        if (!pkg) continue;
        ctx.strokeStyle = 'rgba(203, 213, 225, 0.32)';
        ctx.lineWidth = 1;
        for (const pw of pkg.wires) {
          if (pw.layer !== 21 && pw.layer !== 22 && pw.layer !== 51) continue;
          if (pw.curve && Math.abs(pw.curve) > 0.1) {
            const pts = computeEagleArcPoints(pw.x1, pw.y1, pw.x2, pw.y2, pw.curve, 14);
            ctx.beginPath();
            pts.forEach((p, idx) => {
              const wp = transformPoint(p.x, p.y, el.x, el.y, el.rot, el.mirrored);
              if (idx === 0) ctx.moveTo(toSx(wp.x), toSy(wp.y));
              else ctx.lineTo(toSx(wp.x), toSy(wp.y));
            });
            ctx.stroke();
          } else {
            const p1 = transformPoint(pw.x1, pw.y1, el.x, el.y, el.rot, el.mirrored);
            const p2 = transformPoint(pw.x2, pw.y2, el.x, el.y, el.rot, el.mirrored);
            ctx.beginPath();
            ctx.moveTo(toSx(p1.x), toSy(p1.y));
            ctx.lineTo(toSx(p2.x), toSy(p2.y));
            ctx.stroke();
          }
        }
        if (camera.scale >= 4.5) {
          ctx.fillStyle = 'rgba(226, 232, 240, 0.65)';
          ctx.font = `600 ${Math.max(8, Math.min(11, camera.scale * 0.9))}px monospace`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(el.name, toSx(el.x), toSy(el.y));
        }
      }
    }

    // 7. Mounting holes
    for (const hole of board.holes) {
      const sx = toSx(hole.x);
      const sy = toSy(hole.y);
      const r = Math.max(2, (hole.drill / 2) * camera.scale);
      ctx.strokeStyle = 'rgba(203, 213, 225, 0.7)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 7b. Keepout, Restrict & Milling Zones
    const zoneColor = (layer: number): { fill: string; stroke: string } | null => {
      if (layer === 41) return { fill: 'rgba(244, 63, 94, 0.16)', stroke: '#F43F5E' };
      if (layer === 42) return { fill: 'rgba(59, 130, 246, 0.16)', stroke: '#3B82F6' };
      if (layer === 43) return { fill: 'rgba(16, 185, 129, 0.16)', stroke: '#10B981' };
      if (layer === 46) return { fill: 'rgba(34, 211, 238, 0.16)', stroke: '#22D3EE' };
      if (layer === 39) return { fill: 'rgba(245, 158, 11, 0.12)', stroke: '#F59E0B' };
      if (layer === 40) return { fill: 'rgba(168, 85, 247, 0.12)', stroke: '#A855F7' };
      return null;
    };
    for (const pr of board.plainRects || []) {
      const col = zoneColor(pr.layer);
      if (!col) continue;
      if (layerFilter === 1 && pr.layer === 42) continue;
      if (layerFilter === 16 && pr.layer === 41) continue;
      const x0 = toSx(Math.min(pr.x1, pr.x2));
      const y0 = toSy(Math.max(pr.y1, pr.y2));
      const rw = Math.abs(pr.x2 - pr.x1) * camera.scale;
      const rh = Math.abs(pr.y2 - pr.y1) * camera.scale;
      ctx.fillStyle = col.fill;
      ctx.fillRect(x0, y0, rw, rh);
      ctx.strokeStyle = col.stroke;
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 2]);
      ctx.strokeRect(x0, y0, rw, rh);
      ctx.setLineDash([]);
    }
    for (const pc of board.plainCircles || []) {
      const col = zoneColor(pc.layer);
      if (!col) continue;
      const sx = toSx(pc.x);
      const sy = toSy(pc.y);
      const r = Math.max(2, pc.radius * camera.scale);
      ctx.fillStyle = col.fill;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = col.stroke;
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
    for (const pp of board.plainPolygons || []) {
      const col = zoneColor(pp.layer);
      if (!col || pp.vertices.length < 3) continue;
      ctx.beginPath();
      pp.vertices.forEach((v, idx) => {
        if (idx === 0) ctx.moveTo(toSx(v.x), toSy(v.y));
        else ctx.lineTo(toSx(v.x), toSy(v.y));
      });
      ctx.closePath();
      ctx.fillStyle = col.fill;
      ctx.fill();
      ctx.strokeStyle = col.stroke;
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
    for (const pw of board.plainWires) {
      const col = zoneColor(pw.layer);
      if (!col) continue;
      ctx.strokeStyle = col.stroke;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(toSx(pw.x1), toSy(pw.y1));
      ctx.lineTo(toSx(pw.x2), toSy(pw.y2));
      ctx.stroke();
    }

    // 8. Board Outline (Layer 20 Dimension), including placed frame footprints
    if (showDimensions) {
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 1.8;
      for (const path of dimensionOutline) {
        if (!path.length) continue;
        ctx.beginPath();
        path.forEach((point, index) => {
          if (index === 0) ctx.moveTo(toSx(point.x), toSy(point.y));
          else ctx.lineTo(toSx(point.x), toSy(point.y));
        });
        ctx.closePath();
        ctx.stroke();
      }
    }

    // 9. Remaining Unrouted Airwires
    if (showAirwires && airwires.length > 0) {
      ctx.strokeStyle = '#FACC15';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([5, 4]);
      for (const aw of airwires) {
        ctx.beginPath();
        ctx.moveTo(toSx(aw.x1), toSy(aw.y1));
        ctx.lineTo(toSx(aw.x2), toSy(aw.y2));
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }
  }, [
    board,
    libraries,
    camera,
    layerFilter,
    showParts,
    showDimensions,
    showAirwires,
    highlightSpecial,
    airwires,
    dimensionOutline,
    hoveredTrace,
    diffPairSignals,
    project.netRuleOverrides,
  ]);

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
    setCamera((prev) => {
      const nextScale = Math.max(1.2, Math.min(80, prev.scale * factor));
      const wx = (mx - prev.offsetX) / prev.scale;
      const wy = -(my - prev.offsetY) / prev.scale;
      return {
        scale: nextScale,
        offsetX: mx - wx * nextScale,
        offsetY: my + wy * nextScale,
      };
    });
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button === 0 || e.button === 1) {
      setIsPanning(true);
      panStartRef.current = { sx: e.clientX, sy: e.clientY, ox: camera.offsetX, oy: camera.offsetY };
    }
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (isPanning && panStartRef.current) {
      const start = panStartRef.current;
      const dx = e.clientX - start.sx;
      const dy = e.clientY - start.sy;
      setCamera((prev) => ({ ...prev, offsetX: start.ox + dx, offsetY: start.oy + dy }));
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const wx = (e.clientX - rect.left - camera.offsetX) / camera.scale;
    const wy = -(e.clientY - rect.top - camera.offsetY) / camera.scale;
    const hitTol = Math.max(0.45, 6 / camera.scale);

    let best: typeof hoveredTrace = null;
    let bestDist = hitTol;

    for (const sig of board.signals) {
      for (const wire of sig.wires) {
        if (wire.layer < 1 || wire.layer > 16) continue;
        if (layerFilter !== 'all' && wire.layer !== layerFilter) continue;
        let d = Infinity;
        if (wire.curve && Math.abs(wire.curve) > 0.1) {
          const pts = computeEagleArcPoints(wire.x1, wire.y1, wire.x2, wire.y2, wire.curve, 10);
          for (let k = 0; k < pts.length - 1; k++) {
            const sd = pointToSegDist(wx, wy, pts[k].x, pts[k].y, pts[k + 1].x, pts[k + 1].y);
            if (sd < d) d = sd;
          }
        } else {
          d = pointToSegDist(wx, wy, wire.x1, wire.y1, wire.x2, wire.y2);
        }
        if (d < bestDist) {
          bestDist = d;
          best = {
            signal: sig.name,
            layer: wire.layer,
            width: wire.width,
            totalLenMm: copperStats.lenBySignal.get(sig.name) ?? computeSignalCopperLengthMm(sig),
            isDiff: diffPairSignals.has(sig.name),
          };
        }
      }
    }
    setHoveredTrace(best);
  };

  const handleMouseUp = () => {
    setIsPanning(false);
    panStartRef.current = null;
  };

  const zoomBy = (factor: number) => {
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const mx = rect.width / 2;
    const my = rect.height / 2;
    setCamera((prev) => {
      const nextScale = Math.max(1.2, Math.min(80, prev.scale * factor));
      const wx = (mx - prev.offsetX) / prev.scale;
      const wy = -(my - prev.offsetY) / prev.scale;
      return {
        scale: nextScale,
        offsetX: mx - wx * nextScale,
        offsetY: my + wy * nextScale,
      };
    });
  };

  return (
    <div className="flex flex-col h-full bg-[#12161D] border border-[#2A303C] rounded overflow-hidden">
      {/* Preview Toolbar */}
      <div className="px-3 py-2 bg-[#161B23] border-b border-[#262D39] flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="min-w-0">
          <div className="font-semibold text-white truncate flex items-center gap-1.5">
            <Eye className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>Náhled: {variantLabel}</span>
          </div>
          <div className="text-[10px] text-[#8B95A5] truncate">{variantStrategy}</div>
        </div>

        <div className="flex items-center gap-1 flex-wrap">
          <button
            type="button"
            onClick={() => setLayerFilter('all')}
            className={`px-2 py-0.5 rounded font-mono-cad border transition-colors ${
              layerFilter === 'all'
                ? 'bg-emerald-900/50 border-emerald-500 text-white'
                : 'bg-[#1D232E] border-[#303846] text-[#9AA5B4] hover:text-white'
            }`}
          >
            Vše ({copperStats.usedLayers.length}L)
          </button>

          {copperStats.usedLayers.map((lNum) => {
            const col = COPPER_COLOR_BY_LAYER.get(lNum) || '#94A3B8';
            const active = layerFilter === lNum;
            return (
              <button
                key={lNum}
                type="button"
                onClick={() => setLayerFilter(lNum)}
                className={`px-2 py-0.5 rounded font-mono-cad border transition-colors inline-flex items-center gap-1 ${
                  active
                    ? 'bg-[#252D3D] border-white/60 text-white'
                    : 'bg-[#1D232E] border-[#303846] text-[#9AA5B4] hover:text-white'
                }`}
              >
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: col }} />
                {getCopperLayerShortLabel(lNum)}
              </button>
            );
          })}

          <div className="h-3.5 w-px bg-[#2E3440] mx-0.5" />

          <button
            type="button"
            aria-pressed={showDimensions}
            onClick={() => setShowDimensions((value) => !value)}
            title="Zobrazit/skrýt obrys desky z Layer 20 Dimension"
            className={`px-1.5 py-0.5 rounded border transition-colors ${
              showDimensions
                ? 'bg-amber-950/60 border-amber-500/60 text-amber-200'
                : 'bg-[#171B22] border-[#29303C] text-[#64748B]'
            }`}
          >
            20 Dimension
          </button>

          <button
            type="button"
            onClick={() => setShowParts((v) => !v)}
            title="Zobrazit/skrýt potisk a označení součástek"
            className={`px-1.5 py-0.5 rounded border transition-colors ${
              showParts
                ? 'bg-[#252C38] border-[#424E61] text-[#E6E9EF]'
                : 'bg-[#171B22] border-[#29303C] text-[#64748B]'
            }`}
          >
            Součástky
          </button>

          <button
            type="button"
            onClick={() => setHighlightSpecial((v) => !v)}
            title="Zvýraznit diferenciální páry a vysokorychlostní trasy"
            className={`px-1.5 py-0.5 rounded border transition-colors inline-flex items-center gap-1 ${
              highlightSpecial
                ? 'bg-sky-950/60 border-sky-500/60 text-sky-200'
                : 'bg-[#171B22] border-[#29303C] text-[#64748B]'
            }`}
          >
            <Sparkles className="w-3 h-3" />
            Diff/HS
          </button>

          {airwires.length > 0 && (
            <button
              type="button"
              onClick={() => setShowAirwires((v) => !v)}
              title="Zobrazit/skrýt zbývající nepropojené spoje"
              className={`px-1.5 py-0.5 rounded border transition-colors ${
                showAirwires
                  ? 'bg-amber-950/60 border-amber-500/60 text-amber-200'
                  : 'bg-[#171B22] border-[#29303C] text-[#64748B]'
              }`}
            >
              Airwires ({airwires.length})
            </button>
          )}

          <div className="h-3.5 w-px bg-[#2E3440] mx-0.5" />

          <button
            type="button"
            onClick={() => zoomBy(1.25)}
            title="Přiblížit"
            className="p-1 rounded bg-[#1D232E] hover:bg-[#2A3241] text-[#C5CCD6]"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => zoomBy(1 / 1.25)}
            title="Oddálit"
            className="p-1 rounded bg-[#1D232E] hover:bg-[#2A3241] text-[#C5CCD6]"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={fitToBoard}
            title="Přizpůsobit celou desku"
            className="p-1 rounded bg-[#1D232E] hover:bg-[#2A3241] text-[#C5CCD6]"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Interactive PCB Preview Viewport */}
      <div
        ref={containerRef}
        className="relative flex-1 min-h-[340px] w-full overflow-hidden select-none"
      >
        <canvas
          ref={canvasRef}
          onWheel={handleWheel}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={() => {
            handleMouseUp();
            setHoveredTrace(null);
          }}
          className={`w-full h-full block ${isPanning ? 'cursor-grabbing' : 'cursor-grab'}`}
        />

        {/* Hover Trace Inspector HUD */}
        {hoveredTrace && (
          <div className="pointer-events-none absolute top-2.5 left-2.5 bg-[#12161D]/92 border border-[#384457] rounded px-2.5 py-1.5 text-[11px] font-mono-cad shadow-lg flex items-center gap-2">
            <span className="font-semibold text-amber-300">{hoveredTrace.signal}</span>
            <span
              className="inline-flex items-center gap-1"
              style={{ color: COPPER_COLOR_BY_LAYER.get(hoveredTrace.layer) || '#94A3B8' }}
            >
              <span
                className="w-2 h-2 rounded-full"
                style={{ backgroundColor: COPPER_COLOR_BY_LAYER.get(hoveredTrace.layer) || '#94A3B8' }}
              />
              {getCopperLayerShortLabel(hoveredTrace.layer)}
            </span>
            <span className="text-[#CBD5E1]">{hoveredTrace.width.toFixed(2)} mm</span>
            <span className="text-[#8B95A5]">L={hoveredTrace.totalLenMm.toFixed(2)} mm</span>
            {hoveredTrace.isDiff && (
              <span className="px-1 py-0.2 bg-sky-900/70 text-sky-200 rounded text-[10px]">DIFF</span>
            )}
          </div>
        )}

        {/* Bottom-right Legend */}
        <div className="pointer-events-none absolute bottom-2 right-2 bg-[#12161D]/88 border border-[#2A3240] rounded px-2.5 py-1 text-[10px] text-[#9AA5B4] flex flex-wrap items-center gap-2.5">
          {copperStats.usedLayers.slice(0, 6).map((lNum) => (
            <span key={lNum} className="inline-flex items-center gap-1">
              <span
                className="w-2.5 h-1 rounded-full inline-block"
                style={{ backgroundColor: COPPER_COLOR_BY_LAYER.get(lNum) || '#94A3B8' }}
              />
              {getCopperLayerShortLabel(lNum)}
            </span>
          ))}
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-emerald-400 inline-block" /> Via
          </span>
          <span className="text-[#64748B] hidden sm:inline">Kolečko = Zoom · Tah = Posun</span>
        </div>
      </div>

      {/* Variant Metrics & DRC Strip */}
      <div className="px-3 py-2 bg-[#151A22] border-t border-[#262D39] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-cad">
        <div className="flex flex-wrap items-center gap-3 text-[#C5CCD6]">
          {copperStats.usedLayers.map((lNum) => {
            const len = copperStats.lengthByLayer.get(lNum) || 0;
            if (len <= 0 && lNum !== 1 && lNum !== 16) return null;
            return (
              <span key={lNum}>
                <span style={{ color: COPPER_COLOR_BY_LAYER.get(lNum) || '#94A3B8' }}>
                  {getCopperLayerShortLabel(lNum)}:
                </span>{' '}
                {len.toFixed(1)} mm
              </span>
            );
          })}
          <span>
            <span className="text-emerald-400">Vias:</span> {copperStats.vias}
          </span>
          {airwires.length > 0 && (
            <span className="text-amber-400">Zbývá: {airwires.length}</span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {(() => {
            if (live) return <span>Náhled bez polygonů · DRC po dokončení</span>;
            const copperViolations = drcViolations.filter((v) => v.code !== 'DRC-AIRWIRE');
            return copperViolations.length === 0 ? (
              <span
                className="inline-flex items-center gap-1 text-emerald-400"
                title="Výsledná měď a prokovy neobsahují nově nalezené DRC konflikty"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                DRC mědi: 0 nových kolizí
              </span>
            ) : (
              <span
                className="inline-flex items-center gap-1 text-amber-300"
                title={copperViolations.slice(0, 6).map((v) => v.message).join('\n')}
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                DRC mědi: {copperViolations.length} nálezů
              </span>
            );
          })()}
        </div>
      </div>
    </div>
  );
};

export const EmptyVariantPreview: React.FC<{ isRunning: boolean }> = ({ isRunning }) => (
  <div className="flex flex-col items-center justify-center h-full min-h-[360px] bg-[#11151C] border border-[#2A303C] rounded p-6 text-center space-y-2">
    <Cpu className={`w-8 h-8 ${isRunning ? 'text-emerald-400 animate-pulse' : 'text-[#475569]'}`} />
    <div className="text-sm font-medium text-[#CBD5E1]">
      {isRunning ? 'Paralelní výpočet na jádrech CPU...' : 'Náhled vybrané varianty DPS'}
    </div>
    <p className="text-xs text-[#8B95A5] max-w-xs">
      {isRunning
        ? 'Jakmile se dokončí první varianta, zobrazí se zde interaktivní náhled všech vrstev, tras a prokovů.'
        : 'Klikněte na kteroukoli dokončenou variantu vlevo (nebo přepínejte šipkami ↑/↓) pro živý náhled se zoomem.'}
    </p>
  </div>
);
