import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Layers,
  Loader2,
  Play,
  Plus,
  Settings2,
  ShieldCheck,
  Square,
  Trophy,
  X,
  Zap,
} from 'lucide-react';
import {
  STANDARD_EAGLE_LAYERS,
  type AutorouterEffort,
  type AutorouterVariantResult,
  type EagleLibrary,
  type EagleNetRuleOverride,
  type EagleProject,
  type EagleRouteConfig,
} from '../types/eagle';
import {
  ALL_COPPER_LAYERS,
  STACKUP_PRESETS,
  getCopperLayerName,
  getCopperLayerShortLabel,
} from '../engine/boardLayerOps';
import { computeAirwires } from '../engine/eagleCadOps';
import { getProjectDiffPairs, getProjectNetClasses } from '../engine/netRules';
import { getDetectedCpuCores, runSmartAutorouterAsync } from '../engine/smartAutorouter';
import { EmptyVariantPreview, VariantBoardPreview } from './VariantBoardPreview';

interface AutorouterModalProps {
  open: boolean;
  project: EagleProject;
  libraries: EagleLibrary[];
  routeConfig: EagleRouteConfig;
  onChangeRouteConfig: (updates: Partial<EagleRouteConfig>) => void;
  onUpdateNetRuleOverride?: (signalName: string, patch: Partial<EagleNetRuleOverride>) => void;
  onApplyRoutedProject: (routedProject: EagleProject, summary: string) => void;
  onOpenNetClasses?: () => void;
  onClose: () => void;
}

const COPPER_COLOR_MAP = new Map<number, string>(
  STANDARD_EAGLE_LAYERS.filter((l) => l.number >= 1 && l.number <= 16).map((l) => [l.number, l.color])
);

export const AutorouterModal: React.FC<AutorouterModalProps> = ({
  open,
  project,
  libraries,
  routeConfig,
  onChangeRouteConfig,
  onUpdateNetRuleOverride,
  onApplyRoutedProject,
  onOpenNetClasses,
  onClose,
}) => {
  const [tab, setTab] = useState<'setup' | 'variants'>('setup');
  const [isRunning, setIsRunning] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [activeThreads, setActiveThreads] = useState(0);
  const [maxThreadsUsed, setMaxThreadsUsed] = useState(0);
  const [variants, setVariants] = useState<AutorouterVariantResult[]>([]);
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(null);
  const [assignSignal, setAssignSignal] = useState('');
  const [assignLayer, setAssignLayer] = useState<number>(2);
  const abortRef = useRef<AbortController | null>(null);

  const detectedCores = useMemo(() => getDetectedCpuCores(), []);

  const currentAirwiresCount = useMemo(
    () => computeAirwires(project.board, libraries).length,
    [project.board, libraries]
  );

  const existingPolygonSignals = useMemo(
    () => project.board.signals.filter((s) => s.polygons.length > 0).map((s) => s.name),
    [project.board.signals]
  );

  const allSignalNames = useMemo(
    () =>
      Array.from(new Set(project.board.signals.map((s) => s.name))).sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true })
      ),
    [project.board.signals]
  );

  useEffect(() => {
    if (allSignalNames.length > 0 && !assignSignal) {
      const preferred =
        allSignalNames.find((n) => /^GND$/i.test(n)) ||
        allSignalNames.find((n) => /^(\+?5V|VCC|\+?3V3)$/i.test(n)) ||
        allSignalNames[0];
      setAssignSignal(preferred);
    }
  }, [allSignalNames, assignSignal]);

  const activeCopperLayers = useMemo(() => {
    const raw = routeConfig.activeCopperLayers;
    if (raw && raw.length > 0) {
      return Array.from(new Set(raw.filter((l) => l >= 1 && l <= 16))).sort((a, b) => a - b);
    }
    return [1, 16];
  }, [routeConfig.activeCopperLayers]);

  const signalLayerAssignments = useMemo(() => {
    const overrides = project.netRuleOverrides || {};
    return Object.values(overrides)
      .filter((ov) => ov.routingLayers && ov.routingLayers.length > 0)
      .sort((a, b) => a.signalName.localeCompare(b.signalName));
  }, [project.netRuleOverrides]);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      setIsRunning(false);
      setActiveThreads(0);
    }
  }, [open]);

  // ArrowUp / ArrowDown keyboard navigation to quickly flip between finished routing variants
  useEffect(() => {
    if (!open || tab !== 'variants') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const doneVariants = variants.filter((v) => v.status === 'done' && v.project);
      if (doneVariants.length < 2) return;
      e.preventDefault();
      const idx = doneVariants.findIndex((v) => v.id === selectedVariantId);
      const nextIdx =
        e.key === 'ArrowDown'
          ? (idx + 1) % doneVariants.length
          : (idx - 1 + doneVariants.length) % doneVariants.length;
      setSelectedVariantId(doneVariants[nextIdx].id);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, tab, variants, selectedVariantId]);

  if (!open) return null;

  const effort: AutorouterEffort = routeConfig.effort || 'medium';
  const powerWidth = routeConfig.powerTraceWidthMm ?? Math.max(routeConfig.traceWidthMm, 0.4);
  const configuredThreads = routeConfig.maxThreads || 0; // 0 = auto all cores

  const toggleCopperLayer = (layerNum: number) => {
    const exists = activeCopperLayers.includes(layerNum);
    if (exists && activeCopperLayers.length <= 1) return; // keep at least 1 layer
    const next = exists
      ? activeCopperLayers.filter((l) => l !== layerNum)
      : [...activeCopperLayers, layerNum].sort((a, b) => a - b);
    onChangeRouteConfig({
      activeCopperLayers: next,
      topDirection: next.includes(1)
        ? routeConfig.topDirection === 'off'
          ? '-'
          : routeConfig.topDirection
        : 'off',
      bottomDirection: next.includes(16)
        ? routeConfig.bottomDirection === 'off'
          ? '|'
          : routeConfig.bottomDirection
        : 'off',
    });
  };

  const applyStackupPreset = (layers: number[]) => {
    const sorted = [...layers].sort((a, b) => a - b);
    onChangeRouteConfig({
      activeCopperLayers: sorted,
      topDirection: sorted.includes(1)
        ? routeConfig.topDirection === 'off'
          ? '-'
          : routeConfig.topDirection
        : 'off',
      bottomDirection: sorted.includes(16)
        ? routeConfig.bottomDirection === 'off'
          ? '|'
          : routeConfig.bottomDirection
        : 'off',
    });
  };

  const handleAssignSignalToLayer = () => {
    if (!assignSignal || !onUpdateNetRuleOverride) return;
    const currentOv = project.netRuleOverrides?.[assignSignal];
    const nextLayers = Array.from(new Set([...(currentOv?.routingLayers || []), assignLayer])).sort(
      (a, b) => a - b
    );
    onUpdateNetRuleOverride(assignSignal, { routingLayers: nextLayers });
    // Automatically enable that copper layer in stackup if not already active
    if (!activeCopperLayers.includes(assignLayer)) {
      onChangeRouteConfig({
        activeCopperLayers: [...activeCopperLayers, assignLayer].sort((a, b) => a - b),
      });
    }
  };

  const handleRemoveSignalLayerAssignment = (signalName: string, layerToRemove?: number) => {
    if (!onUpdateNetRuleOverride) return;
    const current = project.netRuleOverrides?.[signalName]?.routingLayers || [];
    const next =
      layerToRemove !== undefined ? current.filter((l) => l !== layerToRemove) : [];
    onUpdateNetRuleOverride(signalName, {
      routingLayers: next.length > 0 ? next : undefined,
    });
  };

  const handleStartRouting = async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setTab('variants');
    setIsRunning(true);
    setSelectedVariantId(null);
    setStatusText(`Spouštím paralelní multi-core AutoRouter (${configuredThreads || detectedCores} CPU vláken)...`);

    try {
      const sortedResults = await runSmartAutorouterAsync(
        project,
        libraries,
        {
          ...routeConfig,
          activeCopperLayers,
          effort,
          maxThreads: configuredThreads || detectedCores,
          powerTraceWidthMm: powerWidth,
          respectBoardOutline: routeConfig.respectBoardOutline !== false,
          optimizeTraces: routeConfig.optimizeTraces !== false,
        },
        {
          signal: controller.signal,
          onVariantsInit: (initList) => {
            setVariants(initList);
          },
          onVariantUpdate: (updated) => {
            setVariants((prev) => prev.map((v) => (v.id === updated.id ? updated : v)));
            if (updated.status === 'done' && updated.project) {
              setSelectedVariantId((cur) => cur || updated.id);
            }
          },
          onActiveThreadsChange: (active, max) => {
            setActiveThreads(active);
            setMaxThreadsUsed(max);
          },
          onStatusText: (txt) => setStatusText(txt),
        }
      );

      setVariants(sortedResults);
      const bestDone = sortedResults.find((v) => v.status === 'done' && v.project);
      if (bestDone) {
        setSelectedVariantId(bestDone.id);
        setStatusText(
          `Dokončeno! Nejlepší: ${bestDone.label} — ${bestDone.completionPct}% (${bestDone.routedCount} spojů, ${bestDone.viaCount} prokovů)`
        );
      } else {
        setStatusText('Routování ukončeno.');
      }
    } finally {
      setIsRunning(false);
      setActiveThreads(0);
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
    setStatusText('Okamžitě ukončuji všechny CPU worker vlákna...');
  };

  const selectedVariant = variants.find((v) => v.id === selectedVariantId && v.project) || null;
  const completedCount = variants.filter((v) => v.status === 'done').length;

  const handleApplySelected = () => {
    if (!selectedVariant?.project) return;
    const summary =
      selectedVariant.unroutedCount === 0
        ? `AutoRouter (${selectedVariant.label}): 100% naroutováno (${selectedVariant.routedCount} spojů, ${selectedVariant.viaCount} prokovů, ${selectedVariant.totalLengthMm} mm)`
        : `AutoRouter (${selectedVariant.label}): ${selectedVariant.completionPct}% (${selectedVariant.routedCount} spojů, ${selectedVariant.unroutedCount} zbývá, ${selectedVariant.viaCount} prokovů)`;
    onApplyRoutedProject(selectedVariant.project, summary);
    onClose();
  };

  const threadOptions = Array.from(
    new Set([1, 2, 4, 6, 8, 12, 16, detectedCores].filter((n) => n <= Math.max(16, detectedCores)))
  ).sort((a, b) => a - b);

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-3 sm:p-4">
      <div
        className={`w-full ${
          tab === 'variants' ? 'max-w-6xl' : 'max-w-4xl'
        } bg-[#1A1E25] border border-[#343C4A] rounded-lg shadow-2xl overflow-hidden flex flex-col max-h-[92vh] transition-[max-width] duration-200`}
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#14171D] border-b border-[#2A303C] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Cpu className="w-4 h-4 text-emerald-400" />
            <div>
              <h2 className="font-display text-sm font-semibold text-white">
                EAGLE Smart AutoRouter — Multi-Core PathFinder (1–16 vrstev)
              </h2>
              <p className="text-[11px] text-[#8B95A5]">
                Paralelní výpočet přes Web Workers na všech jádrech CPU · Vrstvy 1–16 · Přiřazení signálů do konkrétních vrstev
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1 text-[#8B95A5] hover:text-white rounded hover:bg-[#252A34]"
            title="Zavřít"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-2.5 bg-[#171B22] border-b border-[#2A303C] flex items-center justify-between">
          <div className="flex items-center gap-1">
            <button
              onClick={() => setTab('setup')}
              disabled={isRunning}
              className={`px-3 py-1.5 text-xs font-medium rounded-t border-t border-x transition-colors flex items-center gap-1.5 ${
                tab === 'setup'
                  ? 'bg-[#1A1E25] border-[#343C4A] text-white'
                  : 'bg-transparent border-transparent text-[#8B95A5] hover:text-white'
              }`}
            >
              <Settings2 className="w-3.5 h-3.5" />
              Nastavení (AutoRouter Setup)
            </button>
            <button
              onClick={() => setTab('variants')}
              className={`px-3 py-1.5 text-xs font-medium rounded-t border-t border-x transition-colors flex items-center gap-1.5 ${
                tab === 'variants'
                  ? 'bg-[#1A1E25] border-[#343C4A] text-white'
                  : 'bg-transparent border-transparent text-[#8B95A5] hover:text-white'
              }`}
            >
              <Trophy className="w-3.5 h-3.5 text-amber-400" />
              Varianty routování ({completedCount}/{variants.length})
            </button>
          </div>
          <div className="flex items-center gap-3 text-[11px] font-mono-cad text-[#94A3B8] pb-1.5">
            <span className="inline-flex items-center gap-1 text-emerald-300">
              <Zap className="w-3 h-3" />
              CPU: {detectedCores} jader
            </span>
            <span>
              Vrstvy: <strong className="text-sky-300">{activeCopperLayers.length}L</strong>
            </span>
            <span>
              Airwires:{' '}
              <strong className={currentAirwiresCount > 0 ? 'text-amber-400' : 'text-emerald-400'}>
                {currentAirwiresCount}
              </strong>
            </span>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {tab === 'setup' && (
            <>
              {/* Effort, CPU Threads & Outer Layer Directions */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-[#14171D] border border-[#2A303C] rounded p-3.5 space-y-3">
                  <h3 className="text-xs font-semibold text-emerald-300 uppercase tracking-wide flex items-center gap-1.5">
                    <Zap className="w-3.5 h-3.5" />
                    1. Multi-Core Výkon &amp; Effort
                  </h3>

                  <div>
                    <label className="block text-[11px] text-[#9AA5B4] mb-1.5">
                      Effort (počet paralelně soutěžících variant &amp; Rip-Up iterací)
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      {(
                        [
                          { id: 'low', label: 'Nízká', sub: '2 var · 6 pass' },
                          { id: 'medium', label: 'Střední', sub: '4 var · 14 pass' },
                          { id: 'high', label: 'Vysoká', sub: '6 var · 20 pass' },
                          { id: 'ultra', label: 'Ultra', sub: '12 var · 26 pass' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onChangeRouteConfig({ effort: opt.id })}
                          className={`px-2 py-2 rounded border text-center transition-colors ${
                            effort === opt.id
                              ? opt.id === 'ultra'
                                ? 'bg-amber-900/50 border-amber-400 text-white'
                                : 'bg-emerald-900/50 border-emerald-500 text-white'
                              : 'bg-[#1C212A] border-[#2E3542] text-[#A5AEBD] hover:border-[#475569]'
                          }`}
                        >
                          <div className="font-semibold text-xs">{opt.label}</div>
                          <div className="text-[10px] text-[#8B95A5] font-mono-cad">{opt.sub}</div>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] text-[#9AA5B4] mb-1">
                      Paralelní CPU vlákna (Web Workers — detekováno {detectedCores} jader)
                    </label>
                    <select
                      value={configuredThreads}
                      onChange={(e) =>
                        onChangeRouteConfig({ maxThreads: parseInt(e.target.value, 10) || 0 })
                      }
                      className="w-full bg-[#1C212A] border border-[#343C4A] rounded px-2 py-1.5 text-emerald-300 font-mono-cad text-xs"
                    >
                      <option value={0}>Auto — využít všechna dostupná jádra ({detectedCores} vláken)</option>
                      {threadOptions.map((n) => (
                        <option key={n} value={n}>
                          {n} {n === 1 ? 'vlákno (single-core)' : n < 5 ? 'vlákna paralelně' : 'vláken paralelně'}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] text-[#9AA5B4] mb-1">1 Top (Horní měď)</label>
                      <select
                        value={routeConfig.topDirection}
                        onChange={(e) =>
                          onChangeRouteConfig({ topDirection: e.target.value as EagleRouteConfig['topDirection'] })
                        }
                        className="w-full bg-[#1C212A] border border-[#343C4A] rounded px-2 py-1.5 text-white font-mono-cad text-xs"
                      >
                        <option value="-">- Horizontálně</option>
                        <option value="|">| Vertikálně</option>
                        <option value="*">* Všechny směry (45°)</option>
                        <option value="off">N/A (Vypnuto)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#9AA5B4] mb-1">16 Bottom (Spodní měď)</label>
                      <select
                        value={routeConfig.bottomDirection}
                        onChange={(e) =>
                          onChangeRouteConfig({
                            bottomDirection: e.target.value as EagleRouteConfig['bottomDirection'],
                          })
                        }
                        className="w-full bg-[#1C212A] border border-[#343C4A] rounded px-2 py-1.5 text-white font-mono-cad text-xs"
                      >
                        <option value="|">| Vertikálně</option>
                        <option value="-">- Horizontálně</option>
                        <option value="*">* Všechny směry (45°)</option>
                        <option value="off">N/A (Vypnuto)</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* Net Classes, Clearance, Grid, Vias */}
                <div className="bg-[#14171D] border border-[#2A303C] rounded p-3.5 space-y-3">
                  <h3 className="text-xs font-semibold text-sky-300 uppercase tracking-wide">
                    2. Trasy, Net Classes &amp; Prokovy
                  </h3>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] text-[#9AA5B4] mb-1">Šířka signálů (mm)</label>
                      <input
                        type="number"
                        step="0.05"
                        min="0.1"
                        max="3.0"
                        value={routeConfig.traceWidthMm}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (Number.isFinite(v) && v >= 0.1) onChangeRouteConfig({ traceWidthMm: v });
                        }}
                        className="w-full bg-[#1C212A] border border-[#343C4A] rounded px-2 py-1.5 text-white font-mono-cad text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#9AA5B4] mb-1">
                        Napájení GND/VCC (mm)
                      </label>
                      <input
                        type="number"
                        step="0.05"
                        min="0.15"
                        max="4.0"
                        value={powerWidth}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (Number.isFinite(v) && v >= 0.15) onChangeRouteConfig({ powerTraceWidthMm: v });
                        }}
                        className="w-full bg-[#1C212A] border border-[#343C4A] rounded px-2 py-1.5 text-amber-300 font-mono-cad text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#9AA5B4] mb-1">Izolační mezera (Clearance)</label>
                      <select
                        value={routeConfig.clearanceMm}
                        onChange={(e) => onChangeRouteConfig({ clearanceMm: parseFloat(e.target.value) })}
                        className="w-full bg-[#1C212A] border border-[#343C4A] rounded px-2 py-1.5 text-white font-mono-cad text-xs"
                      >
                        <option value={0.15}>0.15 mm (6 mil — jemné IC)</option>
                        <option value={0.2}>0.20 mm (8 mil — standard)</option>
                        <option value={0.254}>0.254 mm (10 mil)</option>
                        <option value={0.3}>0.30 mm (12 mil)</option>
                        <option value={0.4}>0.40 mm (16 mil)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#9AA5B4] mb-1">Routovací mřížka (Grid)</label>
                      <select
                        value={routeConfig.routingGridMm}
                        onChange={(e) => onChangeRouteConfig({ routingGridMm: parseFloat(e.target.value) })}
                        className="w-full bg-[#1C212A] border border-[#343C4A] rounded px-2 py-1.5 text-white font-mono-cad text-xs"
                      >
                        <option value={0.2}>0.20 mm (Ultra-jemná)</option>
                        <option value={0.25}>0.25 mm (Jemná SMD)</option>
                        <option value={0.35}>0.35 mm (Standard)</option>
                        <option value={0.5}>0.50 mm (Rychlá)</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[11px] text-[#9AA5B4] mb-1">Via Drill</label>
                      <select
                        value={routeConfig.viaDrillMm}
                        onChange={(e) => onChangeRouteConfig({ viaDrillMm: parseFloat(e.target.value) })}
                        className="w-full bg-[#1C212A] border border-[#343C4A] rounded px-2 py-1 text-white font-mono-cad text-[11px]"
                      >
                        <option value={0.25}>0.25 mm</option>
                        <option value={0.3}>0.30 mm</option>
                        <option value={0.35}>0.35 mm</option>
                        <option value={0.4}>0.40 mm</option>
                        <option value={0.5}>0.50 mm</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#9AA5B4] mb-1">Via Dia</label>
                      <select
                        value={routeConfig.viaDiameterMm}
                        onChange={(e) => onChangeRouteConfig({ viaDiameterMm: parseFloat(e.target.value) })}
                        className="w-full bg-[#1C212A] border border-[#343C4A] rounded px-2 py-1 text-white font-mono-cad text-[11px]"
                      >
                        <option value={0.55}>0.55 mm</option>
                        <option value={0.65}>0.65 mm</option>
                        <option value={0.7}>0.70 mm</option>
                        <option value={0.8}>0.80 mm</option>
                        <option value={0.9}>0.90 mm</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#9AA5B4] mb-1">Cena Via</label>
                      <select
                        value={routeConfig.viaCost}
                        onChange={(e) => onChangeRouteConfig({ viaCost: parseInt(e.target.value, 10) })}
                        className="w-full bg-[#1C212A] border border-[#343C4A] rounded px-2 py-1 text-white font-mono-cad text-[11px]"
                      >
                        <option value={8}>Nízká (8)</option>
                        <option value={14}>Střední (14)</option>
                        <option value={24}>Vysoká (24)</option>
                      </select>
                    </div>
                  </div>
                </div>
              </div>

              {/* 3. Multi-Layer Stackup (1-16) & Per-Signal Layer Assignment */}
              <div className="bg-[#14171D] border border-[#2A303C] rounded p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-violet-300 uppercase tracking-wide flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5" />
                    3. Aktivní vrstvy mědi (1–16) &amp; Přiřazení signálů do vrstev
                  </h3>
                  <div className="flex items-center gap-1 flex-wrap">
                    {STACKUP_PRESETS.map((preset) => {
                      const isMatch =
                        preset.layers.length === activeCopperLayers.length &&
                        preset.layers.every((l) => activeCopperLayers.includes(l));
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => applyStackupPreset(preset.layers)}
                          className={`px-2 py-0.5 rounded text-[11px] font-mono-cad border transition-colors ${
                            isMatch
                              ? 'bg-violet-900/60 border-violet-400 text-white'
                              : 'bg-[#1C212A] border-[#303846] text-[#9AA5B4] hover:text-white'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 16 copper layer toggle chips */}
                <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
                  {ALL_COPPER_LAYERS.map((lNum) => {
                    const active = activeCopperLayers.includes(lNum);
                    const color = COPPER_COLOR_MAP.get(lNum) || '#94A3B8';
                    return (
                      <button
                        key={lNum}
                        type="button"
                        onClick={() => toggleCopperLayer(lNum)}
                        title={getCopperLayerName(lNum)}
                        className={`px-2 py-1 rounded border text-[11px] font-mono-cad flex items-center gap-1.5 transition-colors ${
                          active
                            ? 'bg-[#202735] border-[#4B5870] text-white'
                            : 'bg-[#12151B] border-[#252B36] text-[#64748B] hover:text-[#94A3B8]'
                        }`}
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-sm shrink-0"
                          style={{ backgroundColor: color, opacity: active ? 1 : 0.3 }}
                        />
                        <span className="truncate">{getCopperLayerShortLabel(lNum)}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Per-Signal Layer Routing Rules (e.g. GND -> Layer 2, +5V -> Layer 3) */}
                {onUpdateNetRuleOverride && (
                  <div className="pt-2.5 border-t border-[#252B36] space-y-2">
                    <div className="text-[11px] text-[#B8C0CC]">
                      Přiřazení konkrétních signálů do vrstev (např. <strong className="text-amber-300">GND → 2 Route2</strong>,{' '}
                      <strong className="text-emerald-300">+5V → 3 Route3</strong>): SMD piny automaticky udělají krátký escape + prokov do zvolené vrstvy.
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={assignSignal}
                        onChange={(e) => setAssignSignal(e.target.value)}
                        className="bg-[#1C212A] border border-[#343C4A] rounded px-2.5 py-1.5 text-white font-mono-cad text-xs min-w-[160px]"
                      >
                        {allSignalNames.length === 0 ? (
                          <option value="">Žádné signály</option>
                        ) : (
                          allSignalNames.map((name) => (
                            <option key={name} value={name}>
                              {name}
                            </option>
                          ))
                        )}
                      </select>

                      <span className="text-[#8B95A5]">→</span>

                      <select
                        value={assignLayer}
                        onChange={(e) => setAssignLayer(parseInt(e.target.value, 10))}
                        className="bg-[#1C212A] border border-[#343C4A] rounded px-2.5 py-1.5 text-white font-mono-cad text-xs min-w-[140px]"
                      >
                        {ALL_COPPER_LAYERS.map((lNum) => (
                          <option key={lNum} value={lNum}>
                            {getCopperLayerName(lNum)}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={handleAssignSignalToLayer}
                        disabled={!assignSignal}
                        className="inline-flex items-center gap-1 px-3 py-1.5 bg-violet-700 hover:bg-violet-600 disabled:opacity-40 text-white rounded text-xs font-medium"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Přiřadit vrstvu
                      </button>
                    </div>

                    {signalLayerAssignments.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {signalLayerAssignments.map((ov) => (
                          <div
                            key={ov.signalName}
                            className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-[#1D2330] border border-[#354055] text-[11px] font-mono-cad"
                          >
                            <span className="font-semibold text-amber-300">{ov.signalName}</span>
                            <span className="text-[#64748B]">→</span>
                            {(ov.routingLayers || []).map((lNum) => (
                              <span
                                key={lNum}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#141821] text-white"
                              >
                                <span
                                  className="w-2 h-2 rounded-full"
                                  style={{ backgroundColor: COPPER_COLOR_MAP.get(lNum) || '#94A3B8' }}
                                />
                                {getCopperLayerShortLabel(lNum)}
                                <button
                                  type="button"
                                  onClick={() => handleRemoveSignalLayerAssignment(ov.signalName, lNum)}
                                  className="text-[#8B95A5] hover:text-red-400 ml-0.5"
                                  title="Odebrat tuto vrstvu"
                                >
                                  ×
                                </button>
                              </span>
                            ))}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Active Net Classes, Per-Signal Overrides & Differential Pairs Summary */}
              {(() => {
                const classes = getProjectNetClasses(project);
                const diffPairs = getProjectDiffPairs(project);
                const customRulesCount = Object.keys(project.netRuleOverrides || {}).length;
                return (
                  <div className="bg-[#14171D] border border-sky-800/40 rounded px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
                    <div className="text-[11px] text-[#C5CCD6] space-y-0.5">
                      <div className="font-medium text-sky-300">
                        Aktivní pravidla sítí (CLASS): {classes.length} tříd · {customRulesCount} vlastních pravidel tras · {diffPairs.length} diferenciálních párů
                      </div>
                      <div className="text-[#8B95A5]">
                        AutoRouter respektuje šířky (např. VBUS_5V = 0.50 mm), přiřazení vrstev 1–16, zákaz 90° ohybů, min. prokovy i automatické srovnání délek meandry.
                      </div>
                    </div>
                    {onOpenNetClasses && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenNetClasses();
                        }}
                        className="px-3 py-1.5 rounded bg-sky-700/80 hover:bg-sky-600 text-white text-xs font-medium whitespace-nowrap transition-colors"
                      >
                        Upravit Net Classes &amp; Diff Páry...
                      </button>
                    )}
                  </div>
                );
              })()}

              {/* Smart Routing Options */}
              <div className="bg-[#14171D] border border-[#2A303C] rounded p-3.5 space-y-2.5">
                <h3 className="text-xs font-semibold text-amber-300 uppercase tracking-wide flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  4. Inteligentní pravidla &amp; Optimalizace
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="flex items-start gap-2 cursor-pointer text-[#C5CCD6] hover:text-white">
                    <input
                      type="checkbox"
                      checked={routeConfig.optimizeTraces !== false}
                      onChange={(e) => onChangeRouteConfig({ optimizeTraces: e.target.checked })}
                      className="mt-0.5 rounded border-[#343C4A]"
                    />
                    <div>
                      <div className="font-medium text-white">45° vyhlazení &amp; redukce prokovů</div>
                      <div className="text-[11px] text-[#8B95A5]">
                        Odstraní zubaté schodky z mřížky a zbytečné přechody mezi vrstvami
                      </div>
                    </div>
                  </label>

                  <label className="flex items-start gap-2 cursor-pointer text-[#C5CCD6] hover:text-white">
                    <input
                      type="checkbox"
                      checked={routeConfig.respectBoardOutline !== false}
                      onChange={(e) => onChangeRouteConfig({ respectBoardOutline: e.target.checked })}
                      className="mt-0.5 rounded border-[#343C4A]"
                    />
                    <div>
                      <div className="font-medium text-white">Respektovat obrys desky (Layer 20)</div>
                      <div className="text-[11px] text-[#8B95A5]">
                        Udrží spoje uvnitř tvaru DPS (včetně výřezů a okrajů desky)
                      </div>
                    </div>
                  </label>

                  <label className="flex items-start gap-2 cursor-pointer text-[#C5CCD6] hover:text-white">
                    <input
                      type="checkbox"
                      checked={Boolean(routeConfig.ripupExisting)}
                      onChange={(e) => onChangeRouteConfig({ ripupExisting: e.target.checked })}
                      className="mt-0.5 rounded border-[#343C4A]"
                    />
                    <div>
                      <div className="font-medium text-white">Přeroutovat vše od nuly (Ripup ;)</div>
                      <div className="text-[11px] text-[#8B95A5]">
                        Vypnuto = zachová stávající ručně položené trasy jako chráněné
                      </div>
                    </div>
                  </label>

                  <label className="flex items-start gap-2 cursor-pointer text-[#C5CCD6] hover:text-white">
                    <input
                      type="checkbox"
                      checked={Boolean(routeConfig.skipPolygonNets)}
                      onChange={(e) => onChangeRouteConfig({ skipPolygonNets: e.target.checked })}
                      className="mt-0.5 rounded border-[#343C4A]"
                    />
                    <div>
                      <div className="font-medium text-white">
                        Vynechat sítě s Ground Plane
                        {existingPolygonSignals.length > 0 && (
                          <span className="ml-1.5 text-sky-400 font-mono-cad">
                            ({existingPolygonSignals.join(', ')})
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#8B95A5]">
                        Signály rozlité měděnou plochou (např. GND) ponechá měděné ploše
                      </div>
                    </div>
                  </label>
                </div>
              </div>
            </>
          )}

          {tab === 'variants' && (
            <div className="space-y-3">
              {/* Live status bar */}
              <div className="bg-[#14171D] border border-[#2A303C] rounded px-3.5 py-2 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs text-[#E6E9EF]">
                  {isRunning ? (
                    <Loader2 className="w-4 h-4 text-emerald-400 animate-spin shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  )}
                  <span>{statusText || 'Připraveno ke spuštění routovacích variant.'}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {isRunning && activeThreads > 0 && (
                    <span className="px-2 py-0.5 rounded bg-emerald-950/70 border border-emerald-600/50 text-emerald-300 font-mono-cad text-[11px] inline-flex items-center gap-1">
                      <Zap className="w-3 h-3" />
                      {activeThreads}/{maxThreadsUsed} vláken
                    </span>
                  )}
                  {!isRunning && completedCount > 1 && (
                    <span className="hidden md:inline text-[11px] text-[#8B95A5]">
                      Tip: přepínejte varianty šipkami ↑ / ↓ při zachování zoomu
                    </span>
                  )}
                  {isRunning && (
                    <button
                      onClick={handleStop}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-red-900/60 hover:bg-red-800 text-red-200 rounded text-xs font-medium shrink-0"
                    >
                      <Square className="w-3 h-3" />
                      Zastavit
                    </button>
                  )}
                </div>
              </div>

              {/* Side-by-side Variants List (Left) + Live Interactive PCB Preview (Right) */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-stretch">
                {/* Left: Variants comparison list */}
                <div className="lg:col-span-5 border border-[#2A303C] rounded overflow-hidden flex flex-col bg-[#181C24] max-h-[500px]">
                  <div className="overflow-auto flex-1">
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-[#14171D] text-[10px] text-[#8B95A5] uppercase sticky top-0 z-10">
                        <tr>
                          <th className="py-2 px-2.5">Varianta</th>
                          <th className="py-2 px-1.5 text-right">Hotovo</th>
                          <th className="py-2 px-1.5 text-right">Vias</th>
                          <th className="py-2 px-1.5 text-right">Délka</th>
                          <th className="py-2 px-2 text-right">Čas</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#252B36]">
                        {variants.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="py-10 px-4 text-center text-[#8B95A5]">
                              Klikněte na „Spustit AutoRouter“ pro paralelní vyhodnocení variant routování.
                            </td>
                          </tr>
                        ) : (
                          variants.map((v, idx) => {
                            const isSelected = selectedVariantId === v.id;
                            const isBest = idx === 0 && v.status === 'done' && !isRunning;
                            return (
                              <tr
                                key={v.id}
                                onClick={() => {
                                  if (v.status === 'done' && v.project) setSelectedVariantId(v.id);
                                }}
                                className={`transition-colors ${
                                  v.status === 'done' && v.project ? 'cursor-pointer' : ''
                                } ${
                                  isSelected
                                    ? 'bg-emerald-950/60 ring-1 ring-inset ring-emerald-500/80'
                                    : 'hover:bg-[#202632]'
                                }`}
                              >
                                <td className="py-2 px-2.5">
                                  <div className="flex items-center gap-1.5">
                                    {isBest && <Trophy className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                                    <span className="font-medium text-white text-[11px]">{v.label}</span>
                                  </div>
                                  <div className="text-[10px] text-[#8B95A5] flex items-center gap-1.5">
                                    <span>{v.strategy}</span>
                                    <span className="font-mono-cad text-[#64748B]">
                                      ({v.topDirection}/{v.bottomDirection})
                                    </span>
                                  </div>
                                </td>
                                <td className="py-2 px-1.5 text-right font-mono-cad font-semibold text-[11px]">
                                  {v.status === 'done' ? (
                                    <div>
                                      <span
                                        className={
                                          v.completionPct >= 100
                                            ? 'text-emerald-400'
                                            : v.completionPct >= 80
                                              ? 'text-amber-300'
                                              : 'text-orange-400'
                                        }
                                      >
                                        {v.completionPct.toFixed(0)}%
                                      </span>
                                      <div className="text-[10px] font-normal text-[#8B95A5]">
                                        {v.routedCount}/{v.totalAirwires}
                                      </div>
                                    </div>
                                  ) : (
                                    <span className="text-[#64748B]">—</span>
                                  )}
                                </td>
                                <td className="py-2 px-1.5 text-right font-mono-cad text-emerald-300 text-[11px]">
                                  {v.status === 'done' ? v.viaCount : '—'}
                                </td>
                                <td className="py-2 px-1.5 text-right font-mono-cad text-[#94A3B8] text-[11px] whitespace-nowrap">
                                  {v.status === 'done' ? `${v.totalLengthMm.toFixed(0)} mm` : '—'}
                                </td>
                                <td className="py-2 px-2 text-right text-[10px] whitespace-nowrap">
                                  {v.status === 'running' && (
                                    <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                      CPU
                                    </span>
                                  )}
                                  {v.status === 'queued' && <span className="text-[#64748B]">Čeká</span>}
                                  {v.status === 'stopped' && <span className="text-amber-400">Stop</span>}
                                  {v.status === 'done' && (
                                    <span className="text-[#94A3B8] font-mono-cad">{v.elapsedMs} ms</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Right: Live Interactive PCB Preview of Selected Variant */}
                <div className="lg:col-span-7 min-h-[420px] flex flex-col">
                  {selectedVariant?.project ? (
                    <VariantBoardPreview
                      project={selectedVariant.project}
                      libraries={libraries}
                      variantLabel={selectedVariant.label}
                      variantStrategy={selectedVariant.strategy}
                    />
                  ) : (
                    <EmptyVariantPreview isRunning={isRunning} />
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-[#14171D] border-t border-[#2A303C] flex items-center justify-between gap-3">
          <div className="text-[11px] text-[#8B95A5]">
            Multi-core Web Workers (0 zamrznutí UI) · 1–16 měděných vrstev · Garantováno 0 křížení · Undo (Ctrl+Z)
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-3.5 py-1.5 bg-[#252A34] hover:bg-[#313846] text-[#C5CCD6] text-xs rounded"
            >
              Zavřít
            </button>
            {tab === 'setup' ? (
              <button
                onClick={() => void handleStartRouting()}
                disabled={isRunning || (currentAirwiresCount === 0 && !routeConfig.ripupExisting)}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-semibold rounded shadow"
              >
                <Play className="w-3.5 h-3.5" />
                Spustit Multi-Core AutoRouter
              </button>
            ) : (
              <>
                <button
                  onClick={() => void handleStartRouting()}
                  disabled={isRunning}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#252A34] hover:bg-[#313846] disabled:opacity-40 text-emerald-300 text-xs font-medium rounded border border-emerald-600/40"
                >
                  <Play className="w-3.5 h-3.5" />
                  Spustit znovu
                </button>
                <button
                  onClick={handleApplySelected}
                  disabled={isRunning || !selectedVariant}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-semibold rounded shadow"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Použít variantu (End Job)
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
