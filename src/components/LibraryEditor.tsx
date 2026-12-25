import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Circle,
  CircleDot,
  Cpu,
  Crosshair,
  Download,
  GitBranch,
  Link2,
  Maximize2,
  MousePointer2,
  Plus,
  Save,
  Slash,
  Square,
  Trash2,
  Type,
  Unlink2,
  Wand2,
} from 'lucide-react';
import type {
  EagleDeviceSet,
  EagleDeviceVariant,
  EagleLibrary,
  EaglePackage,
  EaglePin,
  EagleSmd,
  EagleSymbol,
} from '../types/eagle';
import { snapToGrid } from '../engine/eagleCadOps';
import { getDeviceVariants, resolveDeviceVariant, updateDeviceVariant } from '../engine/deviceVariants';

interface LibraryEditorProps {
  libraries: EagleLibrary[];
  activeLibraryId: string;
  onSelectLibrary: (libId: string) => void;
  onSaveLibrary: (updated: EagleLibrary) => void;
  onPushLibraryToGit: (lib: EagleLibrary) => void;
  onExportLibraryXml: (lib: EagleLibrary) => void;
  onCreateNewLibrary: () => void;
}

type LibTab = 'device' | 'symbol' | 'package';
type SymTool = 'select' | 'pin' | 'wire' | 'rect' | 'circle' | 'text' | 'delete';
type PkgTool = 'select' | 'smd' | 'pad' | 'hole' | 'wire' | 'circle' | 'text' | 'delete';

type SelectedSymItem =
  | { kind: 'pin'; index: number }
  | { kind: 'wire'; index: number }
  | { kind: 'text'; index: number }
  | null;

type SelectedPkgItem =
  | { kind: 'smd'; index: number }
  | { kind: 'pad'; index: number }
  | { kind: 'hole'; index: number }
  | { kind: 'wire'; index: number }
  | { kind: 'text'; index: number }
  | null;

export const LibraryEditor: React.FC<LibraryEditorProps> = ({
  libraries,
  activeLibraryId,
  onSelectLibrary,
  onSaveLibrary,
  onPushLibraryToGit,
  onExportLibraryXml,
  onCreateNewLibrary,
}) => {
  const sourceLib = libraries.find((l) => l.id === activeLibraryId) || libraries[0];
  const [draft, setDraft] = useState<EagleLibrary>(() => JSON.parse(JSON.stringify(sourceLib)) as EagleLibrary);
  const [tab, setTab] = useState<LibTab>('device');

  const [selectedDeviceKey, setSelectedDeviceKey] = useState<string>(Object.keys(sourceLib?.devicesets || {})[0] || '');
  const [selectedVariant, setSelectedVariant] = useState<{ key: string; name: string } | null>(null);
  const [selectedGateName, setSelectedGateName] = useState('');
  const [selectedSymbolKey, setSelectedSymbolKey] = useState<string>(Object.keys(sourceLib?.symbols || {})[0] || '');
  const [selectedPackageKey, setSelectedPackageKey] = useState<string>(Object.keys(sourceLib?.packages || {})[0] || '');

  // Interactive Canvas state
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [camera, setCamera] = useState({ offsetX: 280, offsetY: 240, scale: 18 });
  const [gridMm, setGridMm] = useState<number>(1.27);
  const [mouseWorld, setMouseWorld] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null);

  // Active Tools & Placement defaults
  const [symTool, setSymTool] = useState<SymTool>('select');
  const [pkgTool, setPkgTool] = useState<PkgTool>('select');
  const [drawStart, setDrawStart] = useState<{ x: number; y: number } | null>(null);
  const [placeRot, setPlaceRot] = useState<number>(0);

  // Selected editable elements on canvas
  const [selSymItem, setSelSymItem] = useState<SelectedSymItem>(null);
  const [selPkgItem, setSelPkgItem] = useState<SelectedPkgItem>(null);
  const [isDraggingItem, setIsDraggingItem] = useState(false);

  // Placement parameter defaults
  const [smdDx, setSmdDx] = useState(1.2);
  const [smdDy, setSmdDy] = useState(0.65);
  const [smdLayer, setSmdLayer] = useState<1 | 16>(1);
  const [thtDrill, setThtDrill] = useState(0.9);
  const [thtDiam, setThtDiam] = useState(1.7);
  const [thtShape, setThtShape] = useState<'round' | 'square' | 'octagon' | 'long'>('round');
  const [pkgWireLayer, setPkgWireLayer] = useState<21 | 51>(21);
  const [pinDir, setPinDir] = useState<EaglePin['direction']>('io');
  const [pinLen, setPinLen] = useState<EaglePin['length']>('short');

  // Device Connect Picker states
  const [pickPin, setPickPin] = useState<string>('');
  const [pickPad, setPickPad] = useState<string>('');

  // Footprint Generator Wizard state
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizType, setWizType] = useState<'soic' | 'dip' | 'header' | 'chip' | 'qfn'>('soic');
  const [wizPins, setWizPins] = useState(8);
  const [wizPitch, setWizPitch] = useState(1.27);
  const [wizSpan, setWizSpan] = useState(5.4);
  const [wizPadW, setWizPadW] = useState(1.55);
  const [wizPadH, setWizPadH] = useState(0.6);

  // Inline creation prompt inside Library Editor
  const [newItemModal, setNewItemModal] = useState<{ kind: 'device' | 'symbol' | 'package' | 'text'; value: string; pos?: { x: number; y: number } } | null>(null);

  useEffect(() => {
    if (sourceLib) {
      const cloned = JSON.parse(JSON.stringify(sourceLib)) as EagleLibrary;
      setDraft(cloned);
      const firstDev = Object.keys(cloned.devicesets)[0] || '';
      setSelectedDeviceKey(firstDev);
      setSelectedSymbolKey(cloned.devicesets[firstDev]?.symbolName || Object.keys(cloned.symbols)[0] || '');
      setSelectedPackageKey(cloned.devicesets[firstDev]?.packageName || Object.keys(cloned.packages)[0] || '');
      setSelSymItem(null);
      setSelPkgItem(null);
      setDrawStart(null);
    }
  }, [sourceLib?.id]);

  const activeDevice: EagleDeviceSet | undefined = draft?.devicesets[selectedDeviceKey];
  const variantKey = JSON.stringify([draft?.id, selectedDeviceKey]);
  const activeVariant = activeDevice ? resolveDeviceVariant(activeDevice,
    selectedVariant?.key === variantKey ? selectedVariant.name : undefined) : undefined;
  const deviceGates = activeDevice?.gates?.length ? activeDevice.gates
    : [{ name: 'G$1', symbol: activeDevice?.symbolName || '', x: 0, y: 0 }];
  const activeGate = deviceGates.find((gate) => gate.name === selectedGateName) || deviceGates[0];
  const activeSymbol: EagleSymbol | undefined =
    tab === 'symbol'
      ? draft?.symbols[selectedSymbolKey]
      : activeDevice
      ? draft?.symbols[activeGate.symbol]
      : draft?.symbols[selectedSymbolKey];
  const activePackage: EaglePackage | undefined =
    tab === 'package'
      ? draft?.packages[selectedPackageKey]
      : activeDevice
      ? draft?.packages[activeVariant?.packageName || '']
      : draft?.packages[selectedPackageKey];

  // Auto-adjust grid & fit camera when switching between Symbol / Package / Device tabs
  const fitCanvas = () => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setCamera({
      offsetX: rect.width / 2,
      offsetY: rect.height / 2,
      scale: tab === 'symbol' ? 14 : 26,
    });
  };

  useEffect(() => {
    setDrawStart(null);
    setSelSymItem(null);
    setSelPkgItem(null);
    setGridMm(tab === 'symbol' ? 2.54 : 0.5);
    fitCanvas();
  }, [tab, selectedSymbolKey, selectedPackageKey, selectedDeviceKey, activeVariant?.name, activeVariant?.packageName, activeGate.name]);

  useEffect(() => {
    setPickPin('');
    setPickPad('');
  }, [variantKey, activeVariant?.name, activeVariant?.packageName, activeGate.name]);

  // Keyboard shortcuts inside Library Editor (Esc cancels draw, R rotates pin placement)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) {
        return;
      }
      if (e.key === 'Escape') {
        setDrawStart(null);
        setIsDraggingItem(false);
        setSymTool('select');
        setPkgTool('select');
      } else if (e.key.toLowerCase() === 'r' && (symTool === 'pin' || pkgTool === 'smd')) {
        e.preventDefault();
        setPlaceRot((r) => (r + 90) % 360);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [symTool, pkgTool]);

  const worldToScreen = (wx: number, wy: number) => ({
    sx: camera.offsetX + wx * camera.scale,
    sy: camera.offsetY - wy * camera.scale,
  });

  const screenToWorld = (sx: number, sy: number) => ({
    wx: (sx - camera.offsetX) / camera.scale,
    wy: (camera.offsetY - sy) / camera.scale,
  });

  const updateSymbol = (updater: (sym: EagleSymbol) => EagleSymbol) => {
    if (!activeSymbol) return;
    const next = updater(activeSymbol);
    setDraft((prev) => ({
      ...prev,
      symbols: { ...prev.symbols, [activeSymbol.name]: next },
    }));
  };

  const updatePackage = (updater: (pkg: EaglePackage) => EaglePackage) => {
    if (!activePackage) return;
    const next = updater(activePackage);
    setDraft((prev) => ({
      ...prev,
      packages: { ...prev.packages, [activePackage.name]: next },
    }));
  };

  const updateDevice = (updater: (dev: EagleDeviceSet) => EagleDeviceSet) => {
    if (!activeDevice) return;
    const next = updater(activeDevice);
    setDraft((prev) => ({
      ...prev,
      devicesets: { ...prev.devicesets, [activeDevice.name]: next },
    }));
  };

  const updateVariant = (update: Partial<Pick<EagleDeviceVariant, 'packageName' | 'connects'>>) => {
    if (!activeVariant) return;
    updateDevice((device) => updateDeviceVariant(device, activeVariant.name, update));
  };

  // =========================================================================
  // High-DPI Interactive Vector Render Loop (Symbol, Package, or Device Split)
  // =========================================================================
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = container.getBoundingClientRect();
    if (canvas.width !== Math.floor(rect.width * dpr) || canvas.height !== Math.floor(rect.height * dpr)) {
      canvas.width = Math.floor(rect.width * dpr);
      canvas.height = Math.floor(rect.height * dpr);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const w = rect.width;
    const h = rect.height;

    const drawSymbolOnCtx = (
      sym: EagleSymbol,
      ox: number,
      oy: number,
      sc: number,
      showSel: boolean
    ) => {
      const toS = (wx: number, wy: number) => ({ sx: ox + wx * sc, sy: oy - wy * sc });

      // Wires
      sym.wires.forEach((sw, idx) => {
        const isSel = showSel && selSymItem?.kind === 'wire' && selSymItem.index === idx;
        const a = toS(sw.x1, sw.y1);
        const b = toS(sw.x2, sw.y2);
        ctx.strokeStyle = isSel ? '#2563EB' : '#991B1B';
        ctx.lineWidth = Math.max(2, sw.width * sc);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.stroke();
      });

      // Rects
      ctx.fillStyle = '#991B1B';
      for (const r of sym.rects) {
        const a = toS(r.x1, r.y1);
        const b = toS(r.x2, r.y2);
        ctx.fillRect(Math.min(a.sx, b.sx), Math.min(a.sy, b.sy), Math.abs(b.sx - a.sx), Math.abs(b.sy - a.sy));
      }

      // Circles
      ctx.strokeStyle = '#991B1B';
      for (const c of sym.circles) {
        const pt = toS(c.x, c.y);
        ctx.lineWidth = Math.max(1.5, c.width * sc);
        ctx.beginPath();
        ctx.arc(pt.sx, pt.sy, c.radius * sc, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Pins
      sym.pins.forEach((pin, idx) => {
        const isSel = showSel && selSymItem?.kind === 'pin' && selSymItem.index === idx;
        const len = pin.length === 'point' ? 0 : pin.length === 'short' ? 2.54 : pin.length === 'middle' ? 5.08 : 7.62;
        const rad = (pin.rot * Math.PI) / 180;
        const pStart = toS(pin.x, pin.y);
        const pEnd = toS(pin.x + Math.cos(rad) * len, pin.y + Math.sin(rad) * len);

        ctx.strokeStyle = isSel ? '#2563EB' : '#16A34A';
        ctx.lineWidth = isSel ? 3 : 2;
        ctx.beginPath();
        ctx.moveTo(pStart.sx, pStart.sy);
        ctx.lineTo(pEnd.sx, pEnd.sy);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(pStart.sx, pStart.sy, isSel ? 5.5 : 4, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = isSel ? '#2563EB' : '#0F172A';
        ctx.font = '600 11px "IBM Plex Mono", monospace';
        ctx.fillText(`${pin.name}`, pEnd.sx + 4, pEnd.sy + 4);
      });

      // Texts
      sym.texts.forEach((t, idx) => {
        const isSel = showSel && selSymItem?.kind === 'text' && selSymItem.index === idx;
        const pt = toS(t.x, t.y);
        ctx.fillStyle = isSel ? '#2563EB' : t.value === '>NAME' ? '#0F172A' : '#475569';
        ctx.font = `600 ${Math.max(10, t.size * sc * 0.75)}px "IBM Plex Mono", monospace`;
        ctx.fillText(t.value, pt.sx, pt.sy);
      });
    };

    const drawPackageOnCtx = (
      pkg: EaglePackage,
      ox: number,
      oy: number,
      sc: number,
      showSel: boolean
    ) => {
      const toS = (wx: number, wy: number) => ({ sx: ox + wx * sc, sy: oy - wy * sc });

      // SMD Pads
      pkg.smds.forEach((smd, idx) => {
        const isSel = showSel && selPkgItem?.kind === 'smd' && selPkgItem.index === idx;
        const pt = toS(smd.x, smd.y);
        ctx.save();
        ctx.translate(pt.sx, pt.sy);
        ctx.rotate((-(smd.rot || 0) * Math.PI) / 180);
        const rw = smd.dx * sc;
        const rh = smd.dy * sc;
        ctx.fillStyle = smd.layer === 1 ? '#CC2929' : '#2952CC';
        ctx.fillRect(-rw / 2, -rh / 2, rw, rh);
        if (isSel) {
          ctx.strokeStyle = '#60A5FA';
          ctx.lineWidth = 2;
          ctx.strokeRect(-rw / 2 - 2, -rh / 2 - 2, rw + 4, rh + 4);
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.font = '600 10px "IBM Plex Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillText(smd.name, 0, 3.5);
        ctx.restore();
      });

      // THT Pads
      pkg.pads.forEach((pad, idx) => {
        const isSel = showSel && selPkgItem?.kind === 'pad' && selPkgItem.index === idx;
        const pt = toS(pad.x, pad.y);
        const rOut = (pad.diameter / 2) * sc;
        const rDrill = (pad.drill / 2) * sc;
        ctx.fillStyle = '#1FA65A';
        if (pad.shape === 'square') {
          ctx.fillRect(pt.sx - rOut, pt.sy - rOut, rOut * 2, rOut * 2);
        } else {
          ctx.beginPath();
          ctx.arc(pt.sx, pt.sy, rOut, 0, Math.PI * 2);
          ctx.fill();
        }
        if (isSel) {
          ctx.strokeStyle = '#60A5FA';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(pt.sx, pt.sy, rOut + 3, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.fillStyle = '#090C10';
        ctx.beginPath();
        ctx.arc(pt.sx, pt.sy, Math.max(1.5, rDrill), 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = '600 10px "IBM Plex Mono", monospace';
        ctx.fillText(pad.name, pt.sx + rOut + 4, pt.sy + 3);
      });

      // Mounting Holes
      pkg.holes.forEach((hole, idx) => {
        const isSel = showSel && selPkgItem?.kind === 'hole' && selPkgItem.index === idx;
        const pt = toS(hole.x, hole.y);
        const r = (hole.drill / 2) * sc;
        ctx.strokeStyle = isSel ? '#60A5FA' : '#E5E7EB';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(pt.sx, pt.sy, r, 0, Math.PI * 2);
        ctx.stroke();
      });

      // Silkscreen & Docu Wires
      pkg.wires.forEach((pw, idx) => {
        const isSel = showSel && selPkgItem?.kind === 'wire' && selPkgItem.index === idx;
        const a = toS(pw.x1, pw.y1);
        const b = toS(pw.x2, pw.y2);
        ctx.strokeStyle = isSel ? '#60A5FA' : pw.layer === 51 ? '#64748B' : '#E2E8F0';
        ctx.lineWidth = Math.max(1.5, pw.width * sc);
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.stroke();
      });

      // Circles
      for (const c of pkg.circles) {
        const pt = toS(c.x, c.y);
        ctx.strokeStyle = '#E2E8F0';
        ctx.lineWidth = Math.max(1.2, c.width * sc);
        ctx.beginPath();
        ctx.arc(pt.sx, pt.sy, c.radius * sc, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Texts
      pkg.texts.forEach((t, idx) => {
        const isSel = showSel && selPkgItem?.kind === 'text' && selPkgItem.index === idx;
        const pt = toS(t.x, t.y);
        ctx.fillStyle = isSel ? '#60A5FA' : '#CBD5E1';
        ctx.font = `600 ${Math.max(10, t.size * sc * 0.8)}px "IBM Plex Mono", monospace`;
        ctx.fillText(t.value, pt.sx, pt.sy);
      });
    };

    // Device Split Preview (Top half Symbol, Bottom half Footprint)
    if (tab === 'device') {
      const midY = Math.floor(h / 2);
      // Top half: Symbol
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(0, 0, w, midY);
      if (activeSymbol) {
        drawSymbolOnCtx(activeSymbol, w / 2, midY / 2, 10, false);
      }
      ctx.fillStyle = '#0F172A';
      ctx.font = '600 11px "IBM Plex Mono", monospace';
      ctx.fillText(`SYMBOL: ${activeSymbol?.name || '—'}`, 12, 20);

      // Divider
      ctx.fillStyle = '#2E3440';
      ctx.fillRect(0, midY - 1, w, 2);

      // Bottom half: Footprint
      ctx.fillStyle = '#090C10';
      ctx.fillRect(0, midY + 1, w, h - midY - 1);
      if (activePackage) {
        drawPackageOnCtx(activePackage, w / 2, midY + (h - midY) / 2, 20, false);
      }
      ctx.fillStyle = '#CBD5E1';
      ctx.font = '600 11px "IBM Plex Mono", monospace';
      ctx.fillText(`FOOTPRINT: ${activePackage?.name || '—'}`, 12, midY + 20);
      return;
    }

    // Interactive Symbol or Package Canvas
    const isSym = tab === 'symbol';
    ctx.fillStyle = isSym ? '#F8FAFC' : '#090C10';
    ctx.fillRect(0, 0, w, h);

    // Grid
    const stepPx = gridMm * camera.scale;
    if (stepPx >= 6) {
      const tl = screenToWorld(0, 0);
      const br = screenToWorld(w, h);
      const sx0 = Math.floor(tl.wx / gridMm) * gridMm;
      const sx1 = Math.ceil(br.wx / gridMm) * gridMm;
      const sy0 = Math.floor(br.wy / gridMm) * gridMm;
      const sy1 = Math.ceil(tl.wy / gridMm) * gridMm;
      ctx.strokeStyle = isSym ? 'rgba(15,23,42,0.08)' : 'rgba(148,163,184,0.11)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let gx = sx0; gx <= sx1; gx += gridMm) {
        const sx = Math.round(camera.offsetX + gx * camera.scale) + 0.5;
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, h);
      }
      for (let gy = sy0; gy <= sy1; gy += gridMm) {
        const sy = Math.round(camera.offsetY - gy * camera.scale) + 0.5;
        ctx.moveTo(0, sy);
        ctx.lineTo(w, sy);
      }
      ctx.stroke();
    }

    // Origin cross
    const orig = worldToScreen(0, 0);
    ctx.strokeStyle = isSym ? 'rgba(15,23,42,0.4)' : 'rgba(226,232,240,0.4)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(orig.sx - 12, orig.sy);
    ctx.lineTo(orig.sx + 12, orig.sy);
    ctx.moveTo(orig.sx, orig.sy - 12);
    ctx.lineTo(orig.sx, orig.sy + 12);
    ctx.stroke();

    if (isSym && activeSymbol) {
      drawSymbolOnCtx(activeSymbol, camera.offsetX, camera.offsetY, camera.scale, true);
    } else if (!isSym && activePackage) {
      drawPackageOnCtx(activePackage, camera.offsetX, camera.offsetY, camera.scale, true);
    }

    // Live Drawing / Placement Preview
    const mS = worldToScreen(mouseWorld.x, mouseWorld.y);
    if (isSym) {
      if (symTool === 'pin') {
        const len = pinLen === 'point' ? 0 : pinLen === 'short' ? 2.54 : pinLen === 'middle' ? 5.08 : 7.62;
        const rad = (placeRot * Math.PI) / 180;
        const pEnd = worldToScreen(mouseWorld.x + Math.cos(rad) * len, mouseWorld.y + Math.sin(rad) * len);
        ctx.strokeStyle = 'rgba(22, 163, 74, 0.75)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(mS.sx, mS.sy);
        ctx.lineTo(pEnd.sx, pEnd.sy);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(mS.sx, mS.sy, 4, 0, Math.PI * 2);
        ctx.stroke();
      } else if (drawStart && (symTool === 'wire' || symTool === 'rect' || symTool === 'circle')) {
        const dA = worldToScreen(drawStart.x, drawStart.y);
        ctx.strokeStyle = '#2563EB';
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 4]);
        if (symTool === 'wire') {
          ctx.beginPath();
          ctx.moveTo(dA.sx, dA.sy);
          ctx.lineTo(mS.sx, mS.sy);
          ctx.stroke();
        } else if (symTool === 'rect') {
          ctx.strokeRect(
            Math.min(dA.sx, mS.sx),
            Math.min(dA.sy, mS.sy),
            Math.abs(mS.sx - dA.sx),
            Math.abs(mS.sy - dA.sy)
          );
        } else if (symTool === 'circle') {
          const r = Math.hypot(mS.sx - dA.sx, mS.sy - dA.sy);
          ctx.beginPath();
          ctx.arc(dA.sx, dA.sy, r, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.setLineDash([]);
      }
    } else {
      if (pkgTool === 'smd') {
        ctx.save();
        ctx.translate(mS.sx, mS.sy);
        ctx.rotate((-placeRot * Math.PI) / 180);
        ctx.fillStyle = smdLayer === 1 ? 'rgba(204,41,41,0.65)' : 'rgba(41,82,204,0.65)';
        ctx.fillRect((-smdDx * camera.scale) / 2, (-smdDy * camera.scale) / 2, smdDx * camera.scale, smdDy * camera.scale);
        ctx.restore();
      } else if (pkgTool === 'pad') {
        ctx.strokeStyle = '#1FA65A';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(mS.sx, mS.sy, (thtDiam / 2) * camera.scale, 0, Math.PI * 2);
        ctx.stroke();
      } else if (drawStart && (pkgTool === 'wire' || pkgTool === 'circle')) {
        const dA = worldToScreen(drawStart.x, drawStart.y);
        ctx.strokeStyle = '#60A5FA';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([4, 3]);
        if (pkgTool === 'wire') {
          ctx.beginPath();
          ctx.moveTo(dA.sx, dA.sy);
          ctx.lineTo(mS.sx, mS.sy);
          ctx.stroke();
        } else {
          const r = Math.hypot(mS.sx - dA.sx, mS.sy - dA.sy);
          ctx.beginPath();
          ctx.arc(dA.sx, dA.sy, r, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.setLineDash([]);
      }
    }

    // Cursor Crosshair
    ctx.strokeStyle = isSym ? 'rgba(15,23,42,0.18)' : 'rgba(226,232,240,0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(mS.sx, 0);
    ctx.lineTo(mS.sx, h);
    ctx.moveTo(0, mS.sy);
    ctx.lineTo(w, mS.sy);
    ctx.stroke();
  }, [
    draft,
    tab,
    activeSymbol,
    activePackage,
    camera,
    gridMm,
    mouseWorld,
    symTool,
    pkgTool,
    drawStart,
    placeRot,
    selSymItem,
    selPkgItem,
    smdDx,
    smdDy,
    smdLayer,
    thtDiam,
    pinLen,
  ]);

  // Hit-testing helpers on Library Canvas
  const hitTestSymbol = (wx: number, wy: number): SelectedSymItem => {
    if (!activeSymbol) return null;
    for (let i = 0; i < activeSymbol.pins.length; i++) {
      const p = activeSymbol.pins[i];
      if (Math.hypot(p.x - wx, p.y - wy) < 1.8) return { kind: 'pin', index: i };
    }
    for (let i = 0; i < activeSymbol.texts.length; i++) {
      const t = activeSymbol.texts[i];
      if (Math.hypot(t.x - wx, t.y - wy) < 2.2) return { kind: 'text', index: i };
    }
    for (let i = 0; i < activeSymbol.wires.length; i++) {
      const w = activeSymbol.wires[i];
      const dx = w.x2 - w.x1;
      const dy = w.y2 - w.y1;
      const t = Math.max(0, Math.min(1, ((wx - w.x1) * dx + (wy - w.y1) * dy) / (dx * dx + dy * dy || 1)));
      if (Math.hypot(wx - (w.x1 + t * dx), wy - (w.y1 + t * dy)) < 1.0) {
        return { kind: 'wire', index: i };
      }
    }
    return null;
  };

  const hitTestPackage = (wx: number, wy: number): SelectedPkgItem => {
    if (!activePackage) return null;
    for (let i = 0; i < activePackage.smds.length; i++) {
      const s = activePackage.smds[i];
      if (Math.abs(wx - s.x) <= Math.max(0.5, s.dx / 2 + 0.2) && Math.abs(wy - s.y) <= Math.max(0.5, s.dy / 2 + 0.2)) {
        return { kind: 'smd', index: i };
      }
    }
    for (let i = 0; i < activePackage.pads.length; i++) {
      const p = activePackage.pads[i];
      if (Math.hypot(p.x - wx, p.y - wy) <= Math.max(0.6, p.diameter / 2 + 0.2)) {
        return { kind: 'pad', index: i };
      }
    }
    for (let i = 0; i < activePackage.holes.length; i++) {
      const h = activePackage.holes[i];
      if (Math.hypot(h.x - wx, h.y - wy) <= Math.max(0.6, h.drill / 2 + 0.2)) {
        return { kind: 'hole', index: i };
      }
    }
    for (let i = 0; i < activePackage.texts.length; i++) {
      const t = activePackage.texts[i];
      if (Math.hypot(t.x - wx, t.y - wy) < 1.2) return { kind: 'text', index: i };
    }
    for (let i = 0; i < activePackage.wires.length; i++) {
      const w = activePackage.wires[i];
      const dx = w.x2 - w.x1;
      const dy = w.y2 - w.y1;
      const t = Math.max(0, Math.min(1, ((wx - w.x1) * dx + (wy - w.y1) * dy) / (dx * dx + dy * dy || 1)));
      if (Math.hypot(wx - (w.x1 + t * dx), wy - (w.y1 + t * dy)) < 0.5) {
        return { kind: 'wire', index: i };
      }
    }
    return null;
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (tab === 'device') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (isPanning && panStartRef.current) {
      if (e.buttons === 0) {
        setIsPanning(false);
        panStartRef.current = null;
        return;
      }
      const { sx: startSx, sy: startSy, ox, oy } = panStartRef.current;
      const nextOffsetX = ox + (sx - startSx);
      const nextOffsetY = oy + (sy - startSy);
      setCamera((c) => ({
        ...c,
        offsetX: nextOffsetX,
        offsetY: nextOffsetY,
      }));
      return;
    }

    const raw = screenToWorld(sx, sy);
    const snapped = { x: snapToGrid(raw.wx, gridMm), y: snapToGrid(raw.wy, gridMm) };
    setMouseWorld(snapped);

    // Live drag selected item snapped to grid
    if (isDraggingItem) {
      if (tab === 'symbol' && selSymItem) {
        if (selSymItem.kind === 'pin') {
          updateSymbol((sym) => ({
            ...sym,
            pins: sym.pins.map((p, i) => (i === selSymItem.index ? { ...p, x: snapped.x, y: snapped.y } : p)),
          }));
        } else if (selSymItem.kind === 'text') {
          updateSymbol((sym) => ({
            ...sym,
            texts: sym.texts.map((t, i) => (i === selSymItem.index ? { ...t, x: snapped.x, y: snapped.y } : t)),
          }));
        }
      } else if (tab === 'package' && selPkgItem) {
        if (selPkgItem.kind === 'smd') {
          updatePackage((pkg) => ({
            ...pkg,
            smds: pkg.smds.map((s, i) => (i === selPkgItem.index ? { ...s, x: snapped.x, y: snapped.y } : s)),
          }));
        } else if (selPkgItem.kind === 'pad') {
          updatePackage((pkg) => ({
            ...pkg,
            pads: pkg.pads.map((p, i) => (i === selPkgItem.index ? { ...p, x: snapped.x, y: snapped.y } : p)),
          }));
        } else if (selPkgItem.kind === 'hole') {
          updatePackage((pkg) => ({
            ...pkg,
            holes: pkg.holes.map((h, i) => (i === selPkgItem.index ? { ...h, x: snapped.x, y: snapped.y } : h)),
          }));
        } else if (selPkgItem.kind === 'text') {
          updatePackage((pkg) => ({
            ...pkg,
            texts: pkg.texts.map((t, i) => (i === selPkgItem.index ? { ...t, x: snapped.x, y: snapped.y } : t)),
          }));
        }
      }
    }
  };

  const handleCanvasMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (tab === 'device') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (e.button === 1 || (e.button === 0 && e.shiftKey)) {
      e.preventDefault();
      setIsPanning(true);
      panStartRef.current = { sx, sy, ox: camera.offsetX, oy: camera.offsetY };
      return;
    }

    if (e.button === 2) {
      e.preventDefault();
      if (symTool === 'pin' || pkgTool === 'smd') {
        setPlaceRot((r) => (r + 90) % 360);
      } else {
        setDrawStart(null);
      }
      return;
    }

    const raw = screenToWorld(sx, sy);
    const snapped = { x: snapToGrid(raw.wx, gridMm), y: snapToGrid(raw.wy, gridMm) };

    if (tab === 'symbol' && activeSymbol) {
      if (symTool === 'select') {
        const hit = hitTestSymbol(raw.wx, raw.wy);
        setSelSymItem(hit);
        if (hit && (hit.kind === 'pin' || hit.kind === 'text')) {
          setIsDraggingItem(true);
        }
        return;
      }
      if (symTool === 'delete') {
        const hit = hitTestSymbol(raw.wx, raw.wy);
        if (!hit) return;
        updateSymbol((sym) => ({
          ...sym,
          pins: hit.kind === 'pin' ? sym.pins.filter((_, i) => i !== hit.index) : sym.pins,
          wires: hit.kind === 'wire' ? sym.wires.filter((_, i) => i !== hit.index) : sym.wires,
          texts: hit.kind === 'text' ? sym.texts.filter((_, i) => i !== hit.index) : sym.texts,
        }));
        setSelSymItem(null);
        return;
      }
      if (symTool === 'pin') {
        const nextNum = activeSymbol.pins.length + 1;
        updateSymbol((sym) => ({
          ...sym,
          pins: [
            ...sym.pins,
            { name: `P${nextNum}`, x: snapped.x, y: snapped.y, length: pinLen, direction: pinDir, rot: placeRot },
          ],
        }));
        setSelSymItem({ kind: 'pin', index: activeSymbol.pins.length });
        return;
      }
      if (symTool === 'wire') {
        if (!drawStart) {
          setDrawStart(snapped);
        } else {
          updateSymbol((sym) => ({
            ...sym,
            wires: [
              ...sym.wires,
              { id: `sw_${Date.now().toString(36)}`, x1: drawStart.x, y1: drawStart.y, x2: snapped.x, y2: snapped.y, width: 0.254, layer: 94 },
            ],
          }));
          setDrawStart(snapped);
        }
        return;
      }
      if (symTool === 'rect') {
        if (!drawStart) {
          setDrawStart(snapped);
        } else {
          updateSymbol((sym) => ({
            ...sym,
            wires: [
              ...sym.wires,
              { id: `sr1_${Date.now().toString(36)}`, x1: drawStart.x, y1: drawStart.y, x2: snapped.x, y2: drawStart.y, width: 0.254, layer: 94 },
              { id: `sr2_${Date.now().toString(36)}`, x1: snapped.x, y1: drawStart.y, x2: snapped.x, y2: snapped.y, width: 0.254, layer: 94 },
              { id: `sr3_${Date.now().toString(36)}`, x1: snapped.x, y1: snapped.y, x2: drawStart.x, y2: snapped.y, width: 0.254, layer: 94 },
              { id: `sr4_${Date.now().toString(36)}`, x1: drawStart.x, y1: snapped.y, x2: drawStart.x, y2: drawStart.y, width: 0.254, layer: 94 },
            ],
          }));
          setDrawStart(null);
        }
        return;
      }
      if (symTool === 'circle') {
        if (!drawStart) {
          setDrawStart(snapped);
        } else {
          const r = Math.max(0.5, Math.hypot(snapped.x - drawStart.x, snapped.y - drawStart.y));
          updateSymbol((sym) => ({
            ...sym,
            circles: [...sym.circles, { x: drawStart.x, y: drawStart.y, radius: r, width: 0.254, layer: 94 }],
          }));
          setDrawStart(null);
        }
        return;
      }
      if (symTool === 'text') {
        setNewItemModal({ kind: 'text', value: '>NAME', pos: snapped });
      }
      return;
    }

    if (tab === 'package' && activePackage) {
      if (pkgTool === 'select') {
        const hit = hitTestPackage(raw.wx, raw.wy);
        setSelPkgItem(hit);
        if (hit && hit.kind !== 'wire') {
          setIsDraggingItem(true);
        }
        return;
      }
      if (pkgTool === 'delete') {
        const hit = hitTestPackage(raw.wx, raw.wy);
        if (!hit) return;
        updatePackage((pkg) => ({
          ...pkg,
          smds: hit.kind === 'smd' ? pkg.smds.filter((_, i) => i !== hit.index) : pkg.smds,
          pads: hit.kind === 'pad' ? pkg.pads.filter((_, i) => i !== hit.index) : pkg.pads,
          holes: hit.kind === 'hole' ? pkg.holes.filter((_, i) => i !== hit.index) : pkg.holes,
          wires: hit.kind === 'wire' ? pkg.wires.filter((_, i) => i !== hit.index) : pkg.wires,
          texts: hit.kind === 'text' ? pkg.texts.filter((_, i) => i !== hit.index) : pkg.texts,
        }));
        setSelPkgItem(null);
        return;
      }
      if (pkgTool === 'smd') {
        const nextNum = activePackage.smds.length + activePackage.pads.length + 1;
        updatePackage((pkg) => ({
          ...pkg,
          smds: [
            ...pkg.smds,
            { name: `${nextNum}`, x: snapped.x, y: snapped.y, dx: smdDx, dy: smdDy, layer: smdLayer, rot: placeRot },
          ],
        }));
        setSelPkgItem({ kind: 'smd', index: activePackage.smds.length });
        return;
      }
      if (pkgTool === 'pad') {
        const nextNum = activePackage.smds.length + activePackage.pads.length + 1;
        updatePackage((pkg) => ({
          ...pkg,
          pads: [
            ...pkg.pads,
            { name: `${nextNum}`, x: snapped.x, y: snapped.y, drill: thtDrill, diameter: thtDiam, shape: thtShape },
          ],
        }));
        setSelPkgItem({ kind: 'pad', index: activePackage.pads.length });
        return;
      }
      if (pkgTool === 'hole') {
        updatePackage((pkg) => ({
          ...pkg,
          holes: [...pkg.holes, { id: `lh_${Date.now().toString(36)}`, x: snapped.x, y: snapped.y, drill: 3.2 }],
        }));
        return;
      }
      if (pkgTool === 'wire') {
        if (!drawStart) {
          setDrawStart(snapped);
        } else {
          updatePackage((pkg) => ({
            ...pkg,
            wires: [
              ...pkg.wires,
              { id: `pw_${Date.now().toString(36)}`, x1: drawStart.x, y1: drawStart.y, x2: snapped.x, y2: snapped.y, width: 0.127, layer: pkgWireLayer },
            ],
          }));
          setDrawStart(snapped);
        }
        return;
      }
      if (pkgTool === 'circle') {
        if (!drawStart) {
          setDrawStart(snapped);
        } else {
          const r = Math.max(0.15, Math.hypot(snapped.x - drawStart.x, snapped.y - drawStart.y));
          updatePackage((pkg) => ({
            ...pkg,
            circles: [...pkg.circles, { x: drawStart.x, y: drawStart.y, radius: r, width: 0.127, layer: pkgWireLayer }],
          }));
          setDrawStart(null);
        }
        return;
      }
      if (pkgTool === 'text') {
        setNewItemModal({ kind: 'text', value: '>NAME', pos: snapped });
      }
    }
  };

  const handleCanvasMouseUp = () => {
    setIsPanning(false);
    panStartRef.current = null;
    setIsDraggingItem(false);
  };

  const handleCanvasWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (tab === 'device') return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const before = screenToWorld(sx, sy);
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    const nextScale = Math.max(4, Math.min(80, camera.scale * factor));
    setCamera({
      scale: nextScale,
      offsetX: sx - before.wx * nextScale,
      offsetY: sy + before.wy * nextScale,
    });
  };

  // =========================================================================
  // IPC Footprint Generator Wizard
  // =========================================================================
  const handleRunFootprintWizard = () => {
    if (!activePackage) return;
    const smds: EagleSmd[] = [];
    const pads: EaglePackage['pads'] = [];
    const wires: EaglePackage['wires'] = [];
    const circles: EaglePackage['circles'] = [];

    const n = Math.max(2, wizPins);
    const pitch = Math.max(0.4, wizPitch);

    if (wizType === 'soic') {
      const half = Math.ceil(n / 2);
      const startY = ((half - 1) * pitch) / 2;
      for (let i = 0; i < half; i++) {
        smds.push({ name: `${i + 1}`, x: -wizSpan / 2, y: startY - i * pitch, dx: wizPadW, dy: wizPadH, layer: 1 });
      }
      for (let i = 0; i < n - half; i++) {
        smds.push({ name: `${half + i + 1}`, x: wizSpan / 2, y: -startY + i * pitch, dx: wizPadW, dy: wizPadH, layer: 1 });
      }
      const bw = Math.max(1.8, wizSpan - wizPadW - 0.6);
      const bh = half * pitch + 0.6;
      wires.push(
        { id: 'w1', x1: -bw / 2, y1: bh / 2, x2: bw / 2, y2: bh / 2, width: 0.127, layer: 21 },
        { id: 'w2', x1: bw / 2, y1: bh / 2, x2: bw / 2, y2: -bh / 2, width: 0.127, layer: 21 },
        { id: 'w3', x1: bw / 2, y1: -bh / 2, x2: -bw / 2, y2: -bh / 2, width: 0.127, layer: 21 },
        { id: 'w4', x1: -bw / 2, y1: -bh / 2, x2: -bw / 2, y2: bh / 2, width: 0.127, layer: 21 }
      );
      circles.push({ x: -bw / 2 + 0.6, y: bh / 2 - 0.6, radius: 0.25, width: 0.15, layer: 21 });
    } else if (wizType === 'dip') {
      const half = Math.ceil(n / 2);
      const startY = ((half - 1) * pitch) / 2;
      for (let i = 0; i < half; i++) {
        pads.push({ name: `${i + 1}`, x: -wizSpan / 2, y: startY - i * pitch, drill: 0.85, diameter: 1.6, shape: i === 0 ? 'square' : 'round' });
      }
      for (let i = 0; i < n - half; i++) {
        pads.push({ name: `${half + i + 1}`, x: wizSpan / 2, y: -startY + i * pitch, drill: 0.85, diameter: 1.6, shape: 'round' });
      }
      const bw = wizSpan - 1.2;
      const bh = half * pitch + 1.0;
      wires.push(
        { id: 'w1', x1: -bw / 2, y1: bh / 2, x2: bw / 2, y2: bh / 2, width: 0.15, layer: 21 },
        { id: 'w2', x1: bw / 2, y1: bh / 2, x2: bw / 2, y2: -bh / 2, width: 0.15, layer: 21 },
        { id: 'w3', x1: bw / 2, y1: -bh / 2, x2: -bw / 2, y2: -bh / 2, width: 0.15, layer: 21 },
        { id: 'w4', x1: -bw / 2, y1: -bh / 2, x2: -bw / 2, y2: bh / 2, width: 0.15, layer: 21 }
      );
    } else if (wizType === 'header') {
      const startX = -((n - 1) * pitch) / 2;
      for (let i = 0; i < n; i++) {
        pads.push({ name: `${i + 1}`, x: startX + i * pitch, y: 0, drill: 1.0, diameter: 1.8, shape: i === 0 ? 'square' : 'round' });
      }
      const bw = n * pitch;
      wires.push(
        { id: 'w1', x1: -bw / 2, y1: 1.27, x2: bw / 2, y2: 1.27, width: 0.15, layer: 21 },
        { id: 'w2', x1: bw / 2, y1: 1.27, x2: bw / 2, y2: -1.27, width: 0.15, layer: 21 },
        { id: 'w3', x1: bw / 2, y1: -1.27, x2: -bw / 2, y2: -1.27, width: 0.15, layer: 21 },
        { id: 'w4', x1: -bw / 2, y1: -1.27, x2: -bw / 2, y2: 1.27, width: 0.15, layer: 21 }
      );
    } else if (wizType === 'chip') {
      smds.push(
        { name: '1', x: -wizSpan / 2, y: 0, dx: wizPadW, dy: wizPadH, layer: 1 },
        { name: '2', x: wizSpan / 2, y: 0, dx: wizPadW, dy: wizPadH, layer: 1 }
      );
      const bw = wizSpan + wizPadW + 0.4;
      const bh = wizPadH + 0.5;
      wires.push(
        { id: 'w1', x1: -bw / 2, y1: bh / 2, x2: bw / 2, y2: bh / 2, width: 0.127, layer: 21 },
        { id: 'w2', x1: -bw / 2, y1: -bh / 2, x2: bw / 2, y2: -bh / 2, width: 0.127, layer: 21 }
      );
    } else if (wizType === 'qfn') {
      const perSide = Math.max(1, Math.floor(n / 4));
      const span = wizSpan / 2;
      const start = ((perSide - 1) * pitch) / 2;
      let idx = 1;
      for (let i = 0; i < perSide; i++) smds.push({ name: `${idx++}`, x: -span, y: start - i * pitch, dx: wizPadW, dy: wizPadH, layer: 1 });
      for (let i = 0; i < perSide; i++) smds.push({ name: `${idx++}`, x: -start + i * pitch, y: -span, dx: wizPadH, dy: wizPadW, layer: 1 });
      for (let i = 0; i < perSide; i++) smds.push({ name: `${idx++}`, x: span, y: -start + i * pitch, dx: wizPadW, dy: wizPadH, layer: 1 });
      for (let i = 0; i < perSide; i++) smds.push({ name: `${idx++}`, x: start - i * pitch, y: span, dx: wizPadH, dy: wizPadW, layer: 1 });
      // Center thermal pad
      smds.push({ name: 'EP', x: 0, y: 0, dx: Math.max(1.2, wizSpan * 0.48), dy: Math.max(1.2, wizSpan * 0.48), layer: 1 });
      const b = span + 0.3;
      wires.push(
        { id: 'w1', x1: -b, y1: b, x2: b, y2: b, width: 0.127, layer: 21 },
        { id: 'w2', x1: b, y1: b, x2: b, y2: -b, width: 0.127, layer: 21 },
        { id: 'w3', x1: b, y1: -b, x2: -b, y2: -b, width: 0.127, layer: 21 },
        { id: 'w4', x1: -b, y1: -b, x2: -b, y2: b, width: 0.127, layer: 21 }
      );
      circles.push({ x: -b - 0.3, y: b + 0.3, radius: 0.2, width: 0.15, layer: 21 });
    }

    updatePackage((pkg) => ({
      ...pkg,
      smds,
      pads,
      wires,
      circles,
      texts: [{ id: 'pt_name', x: -2, y: Math.max(2.5, wizSpan / 2 + 1.2), size: 0.9, layer: 25, value: '>NAME' }],
    }));
    setWizardOpen(false);
    setSelPkgItem(null);
  };

  // Create new Symbol / Package / Device / Text handler
  const handleConfirmNewItem = () => {
    if (!newItemModal || !newItemModal.value.trim()) return;
    const name = newItemModal.value.trim();

    if (newItemModal.kind === 'text' && newItemModal.pos) {
      if (tab === 'symbol') {
        updateSymbol((sym) => ({
          ...sym,
          texts: [...sym.texts, { id: `st_${Date.now().toString(36)}`, x: newItemModal.pos!.x, y: newItemModal.pos!.y, size: 1.524, layer: 95, value: name }],
        }));
      } else if (tab === 'package') {
        updatePackage((pkg) => ({
          ...pkg,
          texts: [...pkg.texts, { id: `pt_${Date.now().toString(36)}`, x: newItemModal.pos!.x, y: newItemModal.pos!.y, size: 0.9, layer: 25, value: name }],
        }));
      }
      setNewItemModal(null);
      return;
    }

    const key = name.toUpperCase().replace(/[^A-Z0-9_\-.]/g, '_');
    if (newItemModal.kind === 'symbol') {
      setDraft((prev) => ({
        ...prev,
        symbols: {
          ...prev.symbols,
          [key]: {
            name: key,
            wires: [
              { id: 'w1', x1: -5.08, y1: 5.08, x2: 5.08, y2: 5.08, width: 0.254, layer: 94 },
              { id: 'w2', x1: 5.08, y1: 5.08, x2: 5.08, y2: -5.08, width: 0.254, layer: 94 },
              { id: 'w3', x1: 5.08, y1: -5.08, x2: -5.08, y2: -5.08, width: 0.254, layer: 94 },
              { id: 'w4', x1: -5.08, y1: -5.08, x2: -5.08, y2: 5.08, width: 0.254, layer: 94 },
            ],
            rects: [],
            circles: [],
            texts: [
              { id: 't1', x: -5.08, y: 6.35, size: 1.524, layer: 95, value: '>NAME' },
              { id: 't2', x: -5.08, y: -7.62, size: 1.524, layer: 96, value: '>VALUE' },
            ],
            pins: [
              { name: 'P1', x: -7.62, y: 2.54, length: 'short', direction: 'io', rot: 0 },
              { name: 'P2', x: 7.62, y: 2.54, length: 'short', direction: 'io', rot: 180 },
            ],
          },
        },
      }));
      setSelectedSymbolKey(key);
      setTab('symbol');
    } else if (newItemModal.kind === 'package') {
      setDraft((prev) => ({
        ...prev,
        packages: {
          ...prev.packages,
          [key]: {
            name: key,
            description: 'Custom Footprint',
            wires: [],
            rects: [],
            circles: [],
            texts: [{ id: 'pt1', x: -1.5, y: 2.0, size: 0.9, layer: 25, value: '>NAME' }],
            smds: [
              { name: '1', x: -1.2, y: 0, dx: 1.0, dy: 0.8, layer: 1 },
              { name: '2', x: 1.2, y: 0, dx: 1.0, dy: 0.8, layer: 1 },
            ],
            pads: [],
            holes: [],
          },
        },
      }));
      setSelectedPackageKey(key);
      setTab('package');
    } else if (newItemModal.kind === 'device') {
      const symName = Object.keys(draft.symbols)[0] || '';
      const pkgName = Object.keys(draft.packages)[0] || '';
      setDraft((prev) => ({
        ...prev,
        devicesets: {
          ...prev.devicesets,
          [key]: {
            name: key,
            prefix: 'U',
            description: 'Custom EAGLE Device',
            symbolName: symName,
            packageName: pkgName,
            defaultValue: key,
            connects: [],
          },
        },
      }));
      setSelectedDeviceKey(key);
      setTab('device');
    }
    setNewItemModal(null);
  };

  // Interactive Pin-Pad Connect helpers for Device tab
  const unconnectedPins = useMemo(() => {
    if (!activeDevice || !activeSymbol) return [];
    const used = new Set(activeVariant?.connects.filter((c) => c.gate === activeGate.name).map((c) => c.pin));
    return activeSymbol.pins.map((p) => p.name).filter((n) => !used.has(n));
  }, [activeDevice, activeVariant, activeSymbol, activeGate.name]);

  const unconnectedPads = useMemo(() => {
    if (!activeDevice || !activePackage) return [];
    const used = new Set(activeVariant?.connects.flatMap((c) => c.pad.trim().split(/\s+/)));
    const allPadNames = [...activePackage.smds.map((s) => s.name), ...activePackage.pads.map((p) => p.name)];
    return allPadNames.filter((n) => !used.has(n));
  }, [activeDevice, activeVariant, activePackage]);

  const handleConnectPinPad = () => {
    if (!pickPin || !pickPad || !activeVariant) return;
    updateVariant({ connects: [...activeVariant.connects, { gate: activeGate.name, pin: pickPin, pad: pickPad }] });
    setPickPin('');
    setPickPad('');
  };

  const handleAutoConnect = () => {
    if (!activeVariant || !activeSymbol || !activePackage) return;
    const allPads = [...activePackage.smds.map((s) => s.name), ...activePackage.pads.map((p) => p.name)];
    const usedPins = new Set(activeVariant.connects.filter((c) => c.gate === activeGate.name).map((c) => c.pin));
    const usedPads = new Set(activeVariant.connects.flatMap((c) => c.pad.trim().split(/\s+/)));
    const nextConnects = [...activeVariant.connects];

    // 1. Exact name match
    for (const pin of activeSymbol.pins) {
      if (usedPins.has(pin.name)) continue;
      if (allPads.includes(pin.name) && !usedPads.has(pin.name)) {
        nextConnects.push({ gate: activeGate.name, pin: pin.name, pad: pin.name });
        usedPins.add(pin.name);
        usedPads.add(pin.name);
      }
    }
    // 2. Remaining by order
    const remPins = activeSymbol.pins.map((p) => p.name).filter((n) => !usedPins.has(n));
    const remPads = allPads.filter((n) => !usedPads.has(n));
    const count = Math.min(remPins.length, remPads.length);
    for (let i = 0; i < count; i++) {
      nextConnects.push({ gate: activeGate.name, pin: remPins[i], pad: remPads[i] });
    }
    updateVariant({ connects: nextConnects });
  };

  const handleSave = () => {
    const isBuiltIn = Boolean(draft.builtIn);
    const saved: EagleLibrary = isBuiltIn
      ? {
          ...draft,
          id: `lib_custom_${Date.now().toString(36)}`,
          name: draft.name.replace(/\.lbr$/i, '') + '-custom.lbr',
          builtIn: false,
          updatedAt: new Date().toISOString(),
        }
      : {
          ...draft,
          updatedAt: new Date().toISOString(),
        };
    onSaveLibrary(saved);
  };

  if (!draft) return null;

  const selectedPin =
    tab === 'symbol' && selSymItem?.kind === 'pin' && activeSymbol ? activeSymbol.pins[selSymItem.index] : null;
  const selectedSmd =
    tab === 'package' && selPkgItem?.kind === 'smd' && activePackage ? activePackage.smds[selPkgItem.index] : null;
  const selectedPad =
    tab === 'package' && selPkgItem?.kind === 'pad' && activePackage ? activePackage.pads[selPkgItem.index] : null;

  return (
    <div className="flex flex-1 min-h-0 bg-[#181B20] overflow-hidden select-none">
      {/* Left EAGLE Library Table of Contents (Devices / Symbols / Footprints) */}
      <aside className="w-[265px] bg-[#1D2128] border-r border-[#2E3440] flex flex-col min-h-0 shrink-0">
        <div className="p-3 border-b border-[#2E3440] space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#C5CCD6]">Knihovna (.lbr)</span>
            <button onClick={onCreateNewLibrary} className="inline-flex items-center gap-1 text-xs text-[#58A6FF] hover:underline">
              <Plus className="w-3.5 h-3.5" />
              Nová .lbr
            </button>
          </div>
          <select
            value={activeLibraryId}
            onChange={(e) => onSelectLibrary(e.target.value)}
            className="w-full bg-[#14171D] border border-[#343B47] rounded px-2 py-1.5 text-xs text-white font-mono-cad focus:outline-none focus:border-[#2E7DDF]"
          >
            {libraries.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name} {l.builtIn ? '(vestavěná)' : '(vlastní)'}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            placeholder="název-knihovny.lbr"
            className="w-full bg-[#14171D] border border-[#343B47] rounded px-2 py-1 text-xs text-white font-mono-cad"
          />
        </div>

        {/* Authentic 3-Section EAGLE TOC */}
        <div className="flex-1 overflow-y-auto p-2 space-y-3 text-xs">
          {/* DEVICES */}
          <div>
            <div className="flex items-center justify-between px-1 py-1 text-[11px] font-semibold text-[#94A3B8]">
              <span className="inline-flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-[#58A6FF]" />
                Devices ({Object.keys(draft.devicesets).length})
              </span>
              <button
                onClick={() => setNewItemModal({ kind: 'device', value: `DEV_${Object.keys(draft.devicesets).length + 1}` })}
                className="text-[#58A6FF] hover:underline inline-flex items-center gap-0.5"
              >
                <Plus className="w-3 h-3" /> Nový
              </button>
            </div>
            <div className="space-y-0.5">
              {Object.values(draft.devicesets).map((ds) => (
                <div
                  key={ds.name}
                  className={`flex items-center justify-between px-2 py-1 rounded font-mono-cad cursor-pointer ${
                    tab === 'device' && selectedDeviceKey === ds.name
                      ? 'bg-[#2E7DDF]/25 text-white'
                      : 'text-[#C5CCD6] hover:bg-[#262C36]'
                  }`}
                  onClick={() => {
                    setSelectedDeviceKey(ds.name);
                    setSelectedSymbolKey(ds.symbolName);
                    setSelectedPackageKey(ds.packageName);
                    setTab('device');
                  }}
                >
                  <span className="truncate">{ds.name}</span>
                  {Object.keys(draft.devicesets).length > 1 && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        const next = { ...draft.devicesets };
                        delete next[ds.name];
                        setDraft({ ...draft, devicesets: next });
                        if (selectedDeviceKey === ds.name) setSelectedDeviceKey(Object.keys(next)[0] || '');
                      }}
                      className="text-[#64748B] hover:text-red-400 p-0.5"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* SYMBOLS */}
          <div>
            <div className="flex items-center justify-between px-1 py-1 text-[11px] font-semibold text-[#94A3B8]">
              <span className="inline-flex items-center gap-1.5">
                <Square className="w-3.5 h-3.5 text-emerald-400" />
                Symbols ({Object.keys(draft.symbols).length})
              </span>
              <button
                onClick={() => setNewItemModal({ kind: 'symbol', value: `SYM_${Object.keys(draft.symbols).length + 1}` })}
                className="text-[#58A6FF] hover:underline inline-flex items-center gap-0.5"
              >
                <Plus className="w-3 h-3" /> Nový
              </button>
            </div>
            <div className="space-y-0.5">
              {Object.values(draft.symbols).map((sym) => (
                <div
                  key={sym.name}
                  onClick={() => {
                    setSelectedSymbolKey(sym.name);
                    setTab('symbol');
                  }}
                  className={`flex items-center justify-between px-2 py-1 rounded font-mono-cad cursor-pointer ${
                    tab === 'symbol' && selectedSymbolKey === sym.name
                      ? 'bg-[#2E7DDF]/25 text-white'
                      : 'text-[#C5CCD6] hover:bg-[#262C36]'
                  }`}
                >
                  <span className="truncate">{sym.name}</span>
                  <span className="text-[10px] text-[#8B95A5]">{sym.pins.length}p</span>
                </div>
              ))}
            </div>
          </div>

          {/* PACKAGES / FOOTPRINTS */}
          <div>
            <div className="flex items-center justify-between px-1 py-1 text-[11px] font-semibold text-[#94A3B8]">
              <span className="inline-flex items-center gap-1.5">
                <Box className="w-3.5 h-3.5 text-amber-400" />
                Footprints ({Object.keys(draft.packages).length})
              </span>
              <button
                onClick={() => setNewItemModal({ kind: 'package', value: `PKG_${Object.keys(draft.packages).length + 1}` })}
                className="text-[#58A6FF] hover:underline inline-flex items-center gap-0.5"
              >
                <Plus className="w-3 h-3" /> Nový
              </button>
            </div>
            <div className="space-y-0.5">
              {Object.values(draft.packages).map((pkg) => (
                <div
                  key={pkg.name}
                  onClick={() => {
                    setSelectedPackageKey(pkg.name);
                    setTab('package');
                  }}
                  className={`flex items-center justify-between px-2 py-1 rounded font-mono-cad cursor-pointer ${
                    tab === 'package' && selectedPackageKey === pkg.name
                      ? 'bg-[#2E7DDF]/25 text-white'
                      : 'text-[#C5CCD6] hover:bg-[#262C36]'
                  }`}
                >
                  <span className="truncate">{pkg.name}</span>
                  <span className="text-[10px] text-[#8B95A5]">{pkg.smds.length + pkg.pads.length}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Save / Git / Export */}
        <div className="p-3 border-t border-[#2E3440] space-y-2">
          <button
            onClick={handleSave}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-[#2E7DDF] hover:bg-[#3A8BEE] text-white text-xs font-medium rounded transition-colors"
          >
            <Save className="w-3.5 h-3.5" />
            {draft.builtIn ? 'Uložit jako vlastní .lbr' : 'Uložit do cloudu'}
          </button>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              onClick={() => onPushLibraryToGit(draft)}
              className="inline-flex items-center justify-center gap-1 px-2 py-1.5 bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-medium rounded transition-colors"
            >
              <GitBranch className="w-3.5 h-3.5" />
              Push Git
            </button>
            <button
              onClick={() => onExportLibraryXml(draft)}
              className="inline-flex items-center justify-center gap-1 px-2 py-1.5 bg-[#262C36] hover:bg-[#323A47] text-[#E6E9EF] text-xs font-medium rounded transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              Export .lbr
            </button>
          </div>
        </div>
      </aside>

      {/* Center Interactive CAD Workspace */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Top Mode Tabs + Parameter Toolbar */}
        <div className="h-10 bg-[#1B1F26] border-b border-[#2E3440] px-3 flex items-center justify-between gap-3 text-xs shrink-0 overflow-x-auto">
          <div className="flex items-center gap-1 bg-[#14171D] p-1 rounded shrink-0">
            <button
              onClick={() => setTab('device')}
              className={`px-2.5 py-1 rounded font-medium transition-colors ${
                tab === 'device' ? 'bg-[#2E7DDF] text-white' : 'text-[#9AA5B4] hover:text-white'
              }`}
            >
              Device ({activeDevice?.name || '—'})
            </button>
            <button
              onClick={() => setTab('symbol')}
              className={`px-2.5 py-1 rounded font-medium transition-colors ${
                tab === 'symbol' ? 'bg-[#2E7DDF] text-white' : 'text-[#9AA5B4] hover:text-white'
              }`}
            >
              Symbol ({activeSymbol?.name || '—'})
            </button>
            <button
              onClick={() => setTab('package')}
              className={`px-2.5 py-1 rounded font-medium transition-colors ${
                tab === 'package' ? 'bg-[#2E7DDF] text-white' : 'text-[#9AA5B4] hover:text-white'
              }`}
            >
              Footprint ({activePackage?.name || '—'})
            </button>
          </div>

          {tab !== 'device' && (
            <div className="flex items-center gap-2 shrink-0">
              <label className="flex items-center gap-1.5 text-[#8B95A5]">
                <span>Grid:</span>
                <select
                  value={gridMm}
                  onChange={(e) => setGridMm(parseFloat(e.target.value))}
                  className="bg-[#14171D] border border-[#343B47] rounded px-1.5 py-0.5 text-white font-mono-cad"
                >
                  <option value={2.54}>2.54 mm (0.1&quot;)</option>
                  <option value={1.27}>1.27 mm (50mil)</option>
                  <option value={0.5}>0.50 mm</option>
                  <option value={0.25}>0.25 mm</option>
                  <option value={0.1}>0.10 mm</option>
                </select>
              </label>

              {tab === 'package' && (
                <button
                  onClick={() => setWizardOpen((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-600/90 hover:bg-amber-500 text-white rounded font-medium transition-colors"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  Generátor pouzder (IPC)
                </button>
              )}

              <button
                onClick={fitCanvas}
                title="Vycentrovat pohled"
                className="p-1.5 rounded bg-[#252B36] hover:bg-[#313947] text-[#C5CCD6]"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>

              <span className="font-mono-cad text-[#94A3B8] hidden xl:inline">
                ({mouseWorld.x.toFixed(2)}, {mouseWorld.y.toFixed(2)}) mm
              </span>
            </div>
          )}
        </div>

        {/* Main Editor Body: Left Vertical Tool Palette + Interactive Canvas + Right Inspector */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* Vertical Drawing Tool Palette for Symbol / Package */}
          {tab !== 'device' && (
            <aside className="w-[46px] bg-[#1E2229] border-r border-[#2E3440] flex flex-col items-center py-2 gap-1 shrink-0">
              {tab === 'symbol'
                ? (
                    [
                      { id: 'select', label: 'Select / Move', icon: MousePointer2 },
                      { id: 'pin', label: 'Vložit Pin (R / Pravý klik = otočit)', icon: Crosshair },
                      { id: 'wire', label: 'Kreslit čáru (Wire)', icon: Slash },
                      { id: 'rect', label: 'Obdélník těla (Rect)', icon: Square },
                      { id: 'circle', label: 'Kružnice (Circle)', icon: Circle },
                      { id: 'text', label: 'Text (>NAME / >VALUE)', icon: Type },
                      { id: 'delete', label: 'Smazat prvek', icon: Trash2 },
                    ] as { id: SymTool; label: string; icon: React.ComponentType<{ className?: string }> }[]
                  ).map((t) => {
                    const Icon = t.icon;
                    return (
                      <button
                        key={t.id}
                        onClick={() => {
                          setDrawStart(null);
                          setSymTool(t.id);
                        }}
                        title={t.label}
                        className={`w-8 h-8 rounded flex items-center justify-center transition-colors ${
                          symTool === t.id ? 'bg-[#2E7DDF] text-white' : 'text-[#A5AEBD] hover:bg-[#2A303A] hover:text-white'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                      </button>
                    );
                  })
                : (
                    [
                      { id: 'select', label: 'Select / Move Pad', icon: MousePointer2 },
                      { id: 'smd', label: 'Vložit SMD Pad (R = otočit)', icon: Square },
                      { id: 'pad', label: 'Vložit THT Pad (vývodový)', icon: CircleDot },
                      { id: 'hole', label: 'Montážní otvor (Hole)', icon: Crosshair },
                      { id: 'wire', label: 'Potisk / Silkscreen čára', icon: Slash },
                      { id: 'circle', label: 'Kružnice (Pin 1 značka)', icon: Circle },
                      { id: 'text', label: 'Text (>NAME)', icon: Type },
                      { id: 'delete', label: 'Smazat prvek', icon: Trash2 },
                    ] as { id: PkgTool; label: string; icon: React.ComponentType<{ className?: string }> }[]
                  ).map((t) => {
                    const Icon = t.icon;
                    return (
                      <button
                        key={t.id}
                        onClick={() => {
                          setDrawStart(null);
                          setPkgTool(t.id);
                        }}
                        title={t.label}
                        className={`w-8 h-8 rounded flex items-center justify-center transition-colors ${
                          pkgTool === t.id ? 'bg-[#2E7DDF] text-white' : 'text-[#A5AEBD] hover:bg-[#2A303A] hover:text-white'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                      </button>
                    );
                  })}
            </aside>
          )}

          {/* Interactive Vector Canvas */}
          <div ref={containerRef} className="relative flex-1 min-w-0 min-h-0 border-r border-[#2E3440]">
            <canvas
              ref={canvasRef}
              onMouseMove={handleCanvasMouseMove}
              onMouseDown={handleCanvasMouseDown}
              onMouseUp={handleCanvasMouseUp}
              onWheel={handleCanvasWheel}
              onContextMenu={(e) => e.preventDefault()}
              className="w-full h-full block cursor-crosshair"
            />
            {tab !== 'device' && (
              <div className="absolute bottom-2.5 left-2.5 bg-[#14171D]/90 border border-[#2E3440] px-2.5 py-1 rounded text-[11px] text-[#C5CCD6] font-mono-cad">
                {tab === 'symbol'
                  ? `Nástroj: ${symTool.toUpperCase()} · Pravý klik = otočit (${placeRot}°) · Esc = Select`
                  : `Nástroj: ${pkgTool.toUpperCase()} · Pravý klik = otočit (${placeRot}°) · Esc = Select`}
              </div>
            )}
          </div>

          {/* Right Properties / Connect / IPC Wizard Panel */}
          <div className="w-[330px] bg-[#1D2128] overflow-y-auto p-4 space-y-4 text-xs shrink-0">
            {/* DEVICE TAB INSPECTOR + INTERACTIVE CONNECT TABLE */}
            {tab === 'device' && activeDevice && activeVariant && (
              <>
                <div className="space-y-2.5">
                  <h3 className="font-display text-sm font-semibold text-white">Device: {activeDevice.name}</h3>
                  <label className="block text-[#8B95A5]">
                    Varianta zařízení
                    <select
                      aria-label="Varianta zařízení"
                      value={activeVariant.name}
                      onChange={(e) => setSelectedVariant({ key: variantKey, name: e.target.value })}
                      className="mt-1 w-full bg-[#14171D] border border-[#343B47] rounded px-2 py-1.5 text-white font-mono-cad"
                    >
                      {getDeviceVariants(activeDevice).map((variant) => (
                        <option key={variant.name} value={variant.name}>{variant.name || '(výchozí)'} — {variant.packageName || 'Bez pouzdra'}</option>
                      ))}
                    </select>
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[#8B95A5] mb-1">Prefix (R, C, U, J)</label>
                      <input
                        value={activeDevice.prefix}
                        onChange={(e) => updateDevice((d) => ({ ...d, prefix: e.target.value }))}
                        className="w-full bg-[#14171D] border border-[#343B47] rounded px-2 py-1.5 text-white font-mono-cad"
                      />
                    </div>
                    <div>
                      <label className="block text-[#8B95A5] mb-1">Výchozí hodnota</label>
                      <input
                        value={activeDevice.defaultValue || ''}
                        onChange={(e) => updateDevice((d) => ({ ...d, defaultValue: e.target.value }))}
                        className="w-full bg-[#14171D] border border-[#343B47] rounded px-2 py-1.5 text-white font-mono-cad"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[#8B95A5] mb-1">Popis součástky</label>
                    <input
                      value={activeDevice.description}
                      onChange={(e) => updateDevice((d) => ({ ...d, description: e.target.value }))}
                      className="w-full bg-[#14171D] border border-[#343B47] rounded px-2 py-1.5 text-white"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[#8B95A5] mb-1">Přiřazený Symbol</label>
                      <select
                        value={activeGate.symbol}
                        onChange={(e) => {
                          setSelectedSymbolKey(e.target.value);
                          const symbol = e.target.value;
                          updateDevice((d) => ({
                            ...d,
                            symbolName: activeGate.name === deviceGates[0].name ? symbol : d.symbolName,
                            gates: deviceGates.map((gate) => gate.name === activeGate.name ? { ...gate, symbol } : gate),
                          }));
                        }}
                        className="w-full bg-[#14171D] border border-[#343B47] rounded px-2 py-1.5 text-white font-mono-cad"
                      >
                        {Object.keys(draft.symbols).map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[#8B95A5] mb-1">Přiřazený Footprint</label>
                      <select
                        value={activeVariant.packageName === 'SUPPLY_NONE' ? '' : activeVariant.packageName}
                        onChange={(e) => {
                          setSelectedPackageKey(e.target.value);
                          updateVariant({ packageName: e.target.value, connects: [] });
                        }}
                        className="w-full bg-[#14171D] border border-[#343B47] rounded px-2 py-1.5 text-white font-mono-cad"
                      >
                        <option value="">Bez pouzdra</option>
                        {Object.keys(draft.packages).map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <p className="text-[11px] text-[#8B95A5]">Změna pouzdra vymaže propojení pinů pouze vybrané varianty.</p>
                </div>

                {/* Authentic EAGLE CONNECT Pin-to-Pad Mapper */}
                <div className="pt-3 border-t border-[#2E3440] space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h4 className="font-semibold text-white">CONNECT (Pin → Pad)</h4>
                    <button
                      onClick={handleAutoConnect}
                      className="text-[11px] text-emerald-400 hover:underline font-medium"
                    >
                      Auto-Connect (1→1)
                    </button>
                  </div>
                  <label className="block text-[#8B95A5]">
                    Brána
                    <select
                      aria-label="Brána"
                      value={activeGate.name}
                      onChange={(e) => setSelectedGateName(e.target.value)}
                      className="ml-2 bg-[#14171D] border border-[#343B47] rounded px-2 py-1.5 text-white font-mono-cad"
                    >
                      {deviceGates.map((gate) => <option key={gate.name} value={gate.name}>{gate.name} — {gate.symbol}</option>)}
                    </select>
                  </label>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <div className="text-[11px] text-[#8B95A5] mb-1">Volné Piny ({unconnectedPins.length})</div>
                      <div className="h-28 overflow-y-auto bg-[#14171D] border border-[#2E3440] rounded p-1 space-y-0.5 font-mono-cad">
                        {unconnectedPins.map((pin) => (
                          <button
                            key={pin}
                            onClick={() => setPickPin(pin)}
                            className={`w-full text-left px-2 py-1 rounded ${
                              pickPin === pin ? 'bg-[#2E7DDF] text-white' : 'text-emerald-300 hover:bg-[#262C36]'
                            }`}
                          >
                            {pin}
                          </button>
                        ))}
                        {unconnectedPins.length === 0 && (
                          <div className="text-[#64748B] p-1 text-[11px]">Vše připojeno</div>
                        )}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[#8B95A5] mb-1">Volné Pady ({unconnectedPads.length})</div>
                      <div className="h-28 overflow-y-auto bg-[#14171D] border border-[#2E3440] rounded p-1 space-y-0.5 font-mono-cad">
                        {unconnectedPads.map((pad) => (
                          <button
                            key={pad}
                            onClick={() => setPickPad(pad)}
                            className={`w-full text-left px-2 py-1 rounded ${
                              pickPad === pad ? 'bg-[#2E7DDF] text-white' : 'text-amber-300 hover:bg-[#262C36]'
                            }`}
                          >
                            {pad}
                          </button>
                        ))}
                        {unconnectedPads.length === 0 && (
                          <div className="text-[#64748B] p-1 text-[11px]">Vše připojeno</div>
                        )}
                      </div>
                    </div>
                  </div>

                  <button
                    disabled={!pickPin || !pickPad}
                    onClick={handleConnectPinPad}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 bg-[#2E7DDF] hover:bg-[#3A8BEE] disabled:opacity-40 text-white rounded font-medium"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    Propojit {pickPin || '?'} → {pickPad || '?'}
                  </button>

                  <div className="space-y-1">
                    <div className="text-[11px] text-[#8B95A5]">Propojené páry ({activeVariant.connects.length})</div>
                    <div className="max-h-44 overflow-y-auto bg-[#14171D] border border-[#2E3440] rounded divide-y divide-[#242A35] font-mono-cad">
                      {activeVariant.connects.map((c, idx) => (
                        <div key={`${c.pin}_${c.pad}_${idx}`} className="flex items-center justify-between px-2.5 py-1">
                          <span>
                            <span className="text-emerald-300">{c.gate}.{c.pin}</span>
                            <span className="text-[#64748B] mx-1.5">→</span>
                            <span className="text-amber-300">{c.pad}</span>
                          </span>
                          <button
                            onClick={() =>
                              updateVariant({ connects: activeVariant.connects.filter((_, i) => i !== idx) })
                            }
                            title="Odpojit"
                            className="text-[#8B95A5] hover:text-red-400"
                          >
                            <Unlink2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </>
            )}

            {/* SYMBOL TAB INSPECTOR */}
            {tab === 'symbol' && activeSymbol && (
              <>
                <div className="space-y-2.5">
                  <h3 className="font-display text-sm font-semibold text-white">Symbol: {activeSymbol.name}</h3>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[#8B95A5] mb-1">Výchozí směr pinu</label>
                      <select
                        value={pinDir}
                        onChange={(e) => setPinDir(e.target.value as EaglePin['direction'])}
                        className="w-full bg-[#14171D] border border-[#343B47] rounded px-2 py-1 text-white font-mono-cad"
                      >
                        <option value="io">I/O</option>
                        <option value="in">IN</option>
                        <option value="out">OUT</option>
                        <option value="pwr">PWR</option>
                        <option value="pas">PAS</option>
                        <option value="nc">NC</option>
                        <option value="sup">SUP</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[#8B95A5] mb-1">Délka pinu</label>
                      <select
                        value={pinLen}
                        onChange={(e) => setPinLen(e.target.value as EaglePin['length'])}
                        className="w-full bg-[#14171D] border border-[#343B47] rounded px-2 py-1 text-white font-mono-cad"
                      >
                        <option value="short">Short (2.54mm)</option>
                        <option value="middle">Middle (5.08mm)</option>
                        <option value="long">Long (7.62mm)</option>
                        <option value="point">Point (0mm)</option>
                      </select>
                    </div>
                  </div>
                </div>

                {selectedPin && selSymItem?.kind === 'pin' && (
                  <div className="p-3 bg-[#151820] border border-[#2E7DDF]/60 rounded space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#58A6FF]">Vybraný Pin</span>
                      <button
                        onClick={() => {
                          updateSymbol((s) => ({ ...s, pins: s.pins.filter((_, i) => i !== selSymItem.index) }));
                          setSelSymItem(null);
                        }}
                        className="text-red-400 hover:underline text-[11px]"
                      >
                        Smazat pin
                      </button>
                    </div>
                    <div>
                      <label className="block text-[#8B95A5] mb-0.5">Název pinu</label>
                      <input
                        value={selectedPin.name}
                        onChange={(e) =>
                          updateSymbol((s) => ({
                            ...s,
                            pins: s.pins.map((p, i) => (i === selSymItem.index ? { ...p, name: e.target.value } : p)),
                          }))
                        }
                        className="w-full bg-[#101318] border border-[#343B47] rounded px-2 py-1 text-white font-mono-cad"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[#8B95A5] mb-0.5">Směr (Direction)</label>
                        <select
                          value={selectedPin.direction}
                          onChange={(e) =>
                            updateSymbol((s) => ({
                              ...s,
                              pins: s.pins.map((p, i) =>
                                i === selSymItem.index ? { ...p, direction: e.target.value as EaglePin['direction'] } : p
                              ),
                            }))
                          }
                          className="w-full bg-[#101318] border border-[#343B47] rounded px-2 py-1 text-white font-mono-cad"
                        >
                          <option value="io">io</option>
                          <option value="in">in</option>
                          <option value="out">out</option>
                          <option value="pwr">pwr</option>
                          <option value="pas">pas</option>
                          <option value="nc">nc</option>
                          <option value="sup">sup</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[#8B95A5] mb-0.5">Otočení</label>
                        <select
                          value={selectedPin.rot}
                          onChange={(e) =>
                            updateSymbol((s) => ({
                              ...s,
                              pins: s.pins.map((p, i) =>
                                i === selSymItem.index ? { ...p, rot: parseInt(e.target.value, 10) } : p
                              ),
                            }))
                          }
                          className="w-full bg-[#101318] border border-[#343B47] rounded px-2 py-1 text-white font-mono-cad"
                        >
                          <option value={0}>0° (Vpravo)</option>
                          <option value={90}>90° (Nahoru)</option>
                          <option value={180}>180° (Vlevo)</option>
                          <option value={270}>270° (Dolů)</option>
                        </select>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[#8B95A5] mb-0.5">X (mm)</label>
                        <input
                          type="number"
                          step="1.27"
                          value={Number(selectedPin.x.toFixed(2))}
                          onChange={(e) =>
                            updateSymbol((s) => ({
                              ...s,
                              pins: s.pins.map((p, i) => (i === selSymItem.index ? { ...p, x: parseFloat(e.target.value) || 0 } : p)),
                            }))
                          }
                          className="w-full bg-[#101318] border border-[#343B47] rounded px-2 py-1 text-white font-mono-cad"
                        />
                      </div>
                      <div>
                        <label className="block text-[#8B95A5] mb-0.5">Y (mm)</label>
                        <input
                          type="number"
                          step="1.27"
                          value={Number(selectedPin.y.toFixed(2))}
                          onChange={(e) =>
                            updateSymbol((s) => ({
                              ...s,
                              pins: s.pins.map((p, i) => (i === selSymItem.index ? { ...p, y: parseFloat(e.target.value) || 0 } : p)),
                            }))
                          }
                          className="w-full bg-[#101318] border border-[#343B47] rounded px-2 py-1 text-white font-mono-cad"
                        />
                      </div>
                    </div>
                  </div>
                )}

                <div className="pt-2 border-t border-[#2E3440] space-y-1">
                  <div className="text-[11px] font-semibold text-[#94A3B8]">Piny v symbolu ({activeSymbol.pins.length})</div>
                  <div className="space-y-1 max-h-60 overflow-y-auto">
                    {activeSymbol.pins.map((p, idx) => (
                      <button
                        key={`${p.name}_${idx}`}
                        onClick={() => setSelSymItem({ kind: 'pin', index: idx })}
                        className={`w-full flex items-center justify-between px-2.5 py-1 rounded font-mono-cad text-left ${
                          selSymItem?.kind === 'pin' && selSymItem.index === idx
                            ? 'bg-[#2E7DDF]/25 text-white'
                            : 'bg-[#171B22] text-[#C5CCD6] hover:bg-[#252B36]'
                        }`}
                      >
                        <span>{p.name}</span>
                        <span className="text-[10px] text-[#8B95A5]">
                          {p.direction} ({p.x.toFixed(1)}, {p.y.toFixed(1)})
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            {/* PACKAGE / FOOTPRINT TAB INSPECTOR + IPC WIZARD */}
            {tab === 'package' && activePackage && (
              <>
                {wizardOpen && (
                  <div className="p-3 bg-[#151922] border border-amber-500/60 rounded space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-amber-300 inline-flex items-center gap-1.5">
                        <Wand2 className="w-3.5 h-3.5" />
                        IPC Footprint Wizard
                      </span>
                      <button onClick={() => setWizardOpen(false)} className="text-[#8B95A5] hover:text-white">
                        ✕
                      </button>
                    </div>
                    <div>
                      <label className="block text-[#8B95A5] mb-1">Typ pouzdra</label>
                      <select
                        value={wizType}
                        onChange={(e) => {
                          const t = e.target.value as typeof wizType;
                          setWizType(t);
                          if (t === 'soic') {
                            setWizPins(8); setWizPitch(1.27); setWizSpan(5.4); setWizPadW(1.55); setWizPadH(0.6);
                          } else if (t === 'dip') {
                            setWizPins(8); setWizPitch(2.54); setWizSpan(7.62);
                          } else if (t === 'header') {
                            setWizPins(6); setWizPitch(2.54);
                          } else if (t === 'chip') {
                            setWizPins(2); setWizSpan(1.6); setWizPadW(0.9); setWizPadH(0.95);
                          } else if (t === 'qfn') {
                            setWizPins(16); setWizPitch(0.5); setWizSpan(3.8); setWizPadW(0.8); setWizPadH(0.3);
                          }
                        }}
                        className="w-full bg-[#101318] border border-[#343B47] rounded px-2 py-1 text-white"
                      >
                        <option value="soic">SOIC / SOP (SMD 2 řady)</option>
                        <option value="dip">DIP (THT 2 řady)</option>
                        <option value="header">Pin Header 1×N (THT)</option>
                        <option value="chip">SMD Chip 2-pin (0603/0805)</option>
                        <option value="qfn">QFN (4-stranný SMD + Thermal Pad)</option>
                      </select>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[#8B95A5] mb-0.5">Počet pinů</label>
                        <input type="number" min="2" max="64" value={wizPins} onChange={(e) => setWizPins(parseInt(e.target.value, 10) || 8)} className="w-full bg-[#101318] border border-[#343B47] rounded px-2 py-1 text-white font-mono-cad" />
                      </div>
                      <div>
                        <label className="block text-[#8B95A5] mb-0.5">Rozteč Pitch (mm)</label>
                        <input type="number" step="0.05" value={wizPitch} onChange={(e) => setWizPitch(parseFloat(e.target.value) || 1.27)} className="w-full bg-[#101318] border border-[#343B47] rounded px-2 py-1 text-white font-mono-cad" />
                      </div>
                      <div>
                        <label className="block text-[#8B95A5] mb-0.5">Rozpětí řad (mm)</label>
                        <input type="number" step="0.1" value={wizSpan} onChange={(e) => setWizSpan(parseFloat(e.target.value) || 5.4)} className="w-full bg-[#101318] border border-[#343B47] rounded px-2 py-1 text-white font-mono-cad" />
                      </div>
                      <div>
                        <label className="block text-[#8B95A5] mb-0.5">Pad dx × dy (mm)</label>
                        <div className="flex gap-1">
                          <input type="number" step="0.05" value={wizPadW} onChange={(e) => setWizPadW(parseFloat(e.target.value) || 1.2)} className="w-1/2 bg-[#101318] border border-[#343B47] rounded px-1 py-1 text-white font-mono-cad" />
                          <input type="number" step="0.05" value={wizPadH} onChange={(e) => setWizPadH(parseFloat(e.target.value) || 0.6)} className="w-1/2 bg-[#101318] border border-[#343B47] rounded px-1 py-1 text-white font-mono-cad" />
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={handleRunFootprintWizard}
                      className="w-full py-1.5 bg-amber-600 hover:bg-amber-500 text-white font-medium rounded"
                    >
                      Vygenerovat pouzdro
                    </button>
                  </div>
                )}

                <div className="space-y-2">
                  <h3 className="font-display text-sm font-semibold text-white">Footprint: {activePackage.name}</h3>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[#8B95A5] mb-0.5">Nový SMD dx / dy</label>
                      <div className="flex gap-1">
                        <input type="number" step="0.1" value={smdDx} onChange={(e) => setSmdDx(parseFloat(e.target.value) || 1)} className="w-1/2 bg-[#14171D] border border-[#343B47] rounded px-1.5 py-1 text-white font-mono-cad" />
                        <input type="number" step="0.1" value={smdDy} onChange={(e) => setSmdDy(parseFloat(e.target.value) || 0.6)} className="w-1/2 bg-[#14171D] border border-[#343B47] rounded px-1.5 py-1 text-white font-mono-cad" />
                      </div>
                    </div>
                    <div>
                      <label className="block text-[#8B95A5] mb-0.5">SMD Vrstva</label>
                      <select value={smdLayer} onChange={(e) => setSmdLayer(parseInt(e.target.value, 10) as 1 | 16)} className="w-full bg-[#14171D] border border-[#343B47] rounded px-2 py-1 text-white font-mono-cad">
                        <option value={1}>1 Top</option>
                        <option value={16}>16 Bottom</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[#8B95A5] mb-0.5">THT Drill / Diam</label>
                      <div className="flex gap-1">
                        <input type="number" step="0.1" value={thtDrill} onChange={(e) => setThtDrill(parseFloat(e.target.value) || 0.9)} className="w-1/2 bg-[#14171D] border border-[#343B47] rounded px-1.5 py-1 text-white font-mono-cad" />
                        <input type="number" step="0.1" value={thtDiam} onChange={(e) => setThtDiam(parseFloat(e.target.value) || 1.7)} className="w-1/2 bg-[#14171D] border border-[#343B47] rounded px-1.5 py-1 text-white font-mono-cad" />
                      </div>
                    </div>
                    <div>
                      <label className="block text-[#8B95A5] mb-0.5">THT Tvar / Potisk</label>
                      <div className="flex gap-1">
                        <select value={thtShape} onChange={(e) => setThtShape(e.target.value as typeof thtShape)} className="w-1/2 bg-[#14171D] border border-[#343B47] rounded px-1 py-1 text-white">
                          <option value="round">Round</option>
                          <option value="square">Square</option>
                          <option value="octagon">Octagon</option>
                        </select>
                        <select value={pkgWireLayer} onChange={(e) => setPkgWireLayer(parseInt(e.target.value, 10) as 21 | 51)} className="w-1/2 bg-[#14171D] border border-[#343B47] rounded px-1 py-1 text-white">
                          <option value={21}>21 tPlace</option>
                          <option value={51}>51 tDocu</option>
                        </select>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Selected SMD Pad Editor */}
                {selectedSmd && selPkgItem?.kind === 'smd' && (
                  <div className="p-3 bg-[#151820] border border-[#2E7DDF]/60 rounded space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#58A6FF]">Vybraný SMD Pad</span>
                      <button
                        onClick={() => {
                          updatePackage((p) => ({ ...p, smds: p.smds.filter((_, i) => i !== selPkgItem.index) }));
                          setSelPkgItem(null);
                        }}
                        className="text-red-400 hover:underline text-[11px]"
                      >
                        Smazat
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[#8B95A5] mb-0.5">Název</label>
                        <input
                          value={selectedSmd.name}
                          onChange={(e) =>
                            updatePackage((p) => ({
                              ...p,
                              smds: p.smds.map((s, i) => (i === selPkgItem.index ? { ...s, name: e.target.value } : s)),
                            }))
                          }
                          className="w-full bg-[#101318] border border-[#343B47] rounded px-2 py-1 text-white font-mono-cad"
                        />
                      </div>
                      <div>
                        <label className="block text-[#8B95A5] mb-0.5">Vrstva</label>
                        <select
                          value={selectedSmd.layer}
                          onChange={(e) =>
                            updatePackage((p) => ({
                              ...p,
                              smds: p.smds.map((s, i) =>
                                i === selPkgItem.index ? { ...s, layer: parseInt(e.target.value, 10) } : s
                              ),
                            }))
                          }
                          className="w-full bg-[#101318] border border-[#343B47] rounded px-2 py-1 text-white font-mono-cad"
                        >
                          <option value={1}>1 Top</option>
                          <option value={16}>16 Bottom</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[#8B95A5] mb-0.5">X / Y (mm)</label>
                        <div className="flex gap-1">
                          <input type="number" step="0.1" value={Number(selectedSmd.x.toFixed(2))} onChange={(e) => updatePackage((p) => ({ ...p, smds: p.smds.map((s, i) => (i === selPkgItem.index ? { ...s, x: parseFloat(e.target.value) || 0 } : s)) }))} className="w-1/2 bg-[#101318] border border-[#343B47] rounded px-1 py-1 text-white font-mono-cad" />
                          <input type="number" step="0.1" value={Number(selectedSmd.y.toFixed(2))} onChange={(e) => updatePackage((p) => ({ ...p, smds: p.smds.map((s, i) => (i === selPkgItem.index ? { ...s, y: parseFloat(e.target.value) || 0 } : s)) }))} className="w-1/2 bg-[#101318] border border-[#343B47] rounded px-1 py-1 text-white font-mono-cad" />
                        </div>
                      </div>
                      <div>
                        <label className="block text-[#8B95A5] mb-0.5">dx / dy (mm)</label>
                        <div className="flex gap-1">
                          <input type="number" step="0.05" value={Number(selectedSmd.dx.toFixed(2))} onChange={(e) => updatePackage((p) => ({ ...p, smds: p.smds.map((s, i) => (i === selPkgItem.index ? { ...s, dx: Math.max(0.1, parseFloat(e.target.value) || 0.5) } : s)) }))} className="w-1/2 bg-[#101318] border border-[#343B47] rounded px-1 py-1 text-white font-mono-cad" />
                          <input type="number" step="0.05" value={Number(selectedSmd.dy.toFixed(2))} onChange={(e) => updatePackage((p) => ({ ...p, smds: p.smds.map((s, i) => (i === selPkgItem.index ? { ...s, dy: Math.max(0.1, parseFloat(e.target.value) || 0.5) } : s)) }))} className="w-1/2 bg-[#101318] border border-[#343B47] rounded px-1 py-1 text-white font-mono-cad" />
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Selected THT Pad Editor */}
                {selectedPad && selPkgItem?.kind === 'pad' && (
                  <div className="p-3 bg-[#151820] border border-emerald-500/60 rounded space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-emerald-400">Vybraný THT Pad</span>
                      <button
                        onClick={() => {
                          updatePackage((p) => ({ ...p, pads: p.pads.filter((_, i) => i !== selPkgItem.index) }));
                          setSelPkgItem(null);
                        }}
                        className="text-red-400 hover:underline text-[11px]"
                      >
                        Smazat
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[#8B95A5] mb-0.5">Název</label>
                        <input value={selectedPad.name} onChange={(e) => updatePackage((p) => ({ ...p, pads: p.pads.map((pd, i) => (i === selPkgItem.index ? { ...pd, name: e.target.value } : pd)) }))} className="w-full bg-[#101318] border border-[#343B47] rounded px-2 py-1 text-white font-mono-cad" />
                      </div>
                      <div>
                        <label className="block text-[#8B95A5] mb-0.5">Tvar</label>
                        <select value={selectedPad.shape || 'round'} onChange={(e) => updatePackage((p) => ({ ...p, pads: p.pads.map((pd, i) => (i === selPkgItem.index ? { ...pd, shape: e.target.value as 'round' | 'square' | 'octagon' | 'long' } : pd)) }))} className="w-full bg-[#101318] border border-[#343B47] rounded px-2 py-1 text-white">
                          <option value="round">Round</option>
                          <option value="square">Square</option>
                          <option value="octagon">Octagon</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[#8B95A5] mb-0.5">Drill (mm)</label>
                        <input type="number" step="0.05" value={selectedPad.drill} onChange={(e) => updatePackage((p) => ({ ...p, pads: p.pads.map((pd, i) => (i === selPkgItem.index ? { ...pd, drill: Math.max(0.2, parseFloat(e.target.value) || 0.8) } : pd)) }))} className="w-full bg-[#101318] border border-[#343B47] rounded px-2 py-1 text-white font-mono-cad" />
                      </div>
                      <div>
                        <label className="block text-[#8B95A5] mb-0.5">Průměr (mm)</label>
                        <input type="number" step="0.1" value={selectedPad.diameter} onChange={(e) => updatePackage((p) => ({ ...p, pads: p.pads.map((pd, i) => (i === selPkgItem.index ? { ...pd, diameterAuto: false, diameter: Math.max(0.4, parseFloat(e.target.value) || 1.6) } : pd)) }))} className="w-full bg-[#101318] border border-[#343B47] rounded px-2 py-1 text-white font-mono-cad" />
                      </div>
                    </div>
                  </div>
                )}

                <div className="pt-2 border-t border-[#2E3440] space-y-1">
                  <div className="text-[11px] font-semibold text-[#94A3B8]">
                    Plošky pouzdra ({activePackage.smds.length} SMD · {activePackage.pads.length} THT)
                  </div>
                  <div className="space-y-1 max-h-52 overflow-y-auto font-mono-cad">
                    {activePackage.smds.map((s, idx) => (
                      <button
                        key={`smd_${s.name}_${idx}`}
                        onClick={() => setSelPkgItem({ kind: 'smd', index: idx })}
                        className={`w-full flex items-center justify-between px-2.5 py-1 rounded text-left ${
                          selPkgItem?.kind === 'smd' && selPkgItem.index === idx
                            ? 'bg-[#2E7DDF]/25 text-white'
                            : 'bg-[#171B22] text-[#C5CCD6] hover:bg-[#252B36]'
                        }`}
                      >
                        <span>SMD {s.name}</span>
                        <span className="text-[10px] text-[#8B95A5]">
                          {s.dx}×{s.dy} ({s.x.toFixed(1)}, {s.y.toFixed(1)})
                        </span>
                      </button>
                    ))}
                    {activePackage.pads.map((p, idx) => (
                      <button
                        key={`pad_${p.name}_${idx}`}
                        onClick={() => setSelPkgItem({ kind: 'pad', index: idx })}
                        className={`w-full flex items-center justify-between px-2.5 py-1 rounded text-left ${
                          selPkgItem?.kind === 'pad' && selPkgItem.index === idx
                            ? 'bg-[#2E7DDF]/25 text-white'
                            : 'bg-[#171B22] text-[#C5CCD6] hover:bg-[#252B36]'
                        }`}
                      >
                        <span>THT {p.name}</span>
                        <span className="text-[10px] text-[#8B95A5]">
                          Ø{p.drill}/{p.diameter} ({p.x.toFixed(1)}, {p.y.toFixed(1)})
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Inline Creation Modal */}
      {newItemModal && (
        <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleConfirmNewItem();
            }}
            className="w-full max-w-sm bg-[#1E2229] border border-[#343B47] rounded-lg p-5 space-y-4 shadow-2xl"
          >
            <h3 className="font-display text-sm font-semibold text-white">
              {newItemModal.kind === 'device'
                ? 'Nový Device'
                : newItemModal.kind === 'symbol'
                ? 'Nový Symbol'
                : newItemModal.kind === 'package'
                ? 'Nový Footprint (Package)'
                : 'Vložit textový popisek'}
            </h3>
            <input
              type="text"
              autoFocus
              value={newItemModal.value}
              onChange={(e) => setNewItemModal({ ...newItemModal, value: e.target.value })}
              className="w-full bg-[#13161B] border border-[#343B47] rounded px-3 py-2 text-xs text-white font-mono-cad focus:outline-none focus:border-[#2E7DDF]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewItemModal(null)}
                className="px-3 py-1.5 bg-[#262C36] hover:bg-[#323A47] text-[#C5CCD6] text-xs rounded"
              >
                Zrušit
              </button>
              <button
                type="submit"
                className="px-3.5 py-1.5 bg-[#2E7DDF] hover:bg-[#3A8BEE] text-white text-xs font-medium rounded"
              >
                Vytvořit
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
