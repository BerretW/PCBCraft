import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  FileText,
  Layers,
  Lightbulb,
  Loader2,
  PenTool,
  Play,
  Plus,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Square,
  Trophy,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import {
  STANDARD_EAGLE_LAYERS,
  type AutorouterEffort,
  type AutorouterRecommendation,
  type AutorouterTraceStyle,
  type AutorouterVariantResult,
  type EagleDrcSettings,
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
import { analyzeDrc } from '../engine/eagleCadOps';
import { getProjectDiffPairs, getProjectNetClasses } from '../engine/netRules';
import { getDetectedCpuCores, isAutorouterVariantApplicable, runSmartAutorouterAsync } from '../engine/smartAutorouter';
import { DrcDialog } from './DrcDialog';
import { EmptyVariantPreview, VariantBoardPreview } from './VariantBoardPreview';

interface AutorouterModalProps {
  open: boolean;
  project: EagleProject;
  libraries: EagleLibrary[];
  routeConfig: EagleRouteConfig;
  onChangeRouteConfig: (updates: Partial<EagleRouteConfig>) => void;
  onUpdateNetRuleOverride?: (signalName: string, patch: Partial<EagleNetRuleOverride>) => void;
  onSaveDru: (rules: EagleDrcSettings) => void;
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
  onSaveDru,
  onOpenNetClasses,
  onClose,
}) => {
  const [tab, setTab] = useState<'setup' | 'variants' | 'report'>('setup');
  const [editingDru, setEditingDru] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [activeThreads, setActiveThreads] = useState(0);
  const [maxThreadsUsed, setMaxThreadsUsed] = useState(0);
  const [variants, setVariants] = useState<AutorouterVariantResult[]>([]);
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(null);
  const [assignSignal, setAssignSignal] = useState('');
  const [assignLayer, setAssignLayer] = useState<number>(2);
  const [showPreFlightDetails, setShowPreFlightDetails] = useState(false);
  const [reportFilter, setReportFilter] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  const detectedCores = useMemo(() => getDetectedCpuCores(), []);

  const { currentAirwiresCount, preFlightViolations } = useMemo(() => {
    if (!open) return { currentAirwiresCount: 0, preFlightViolations: [] };
    const { airwires, violations } = analyzeDrc(project, libraries);
    return {
      currentAirwiresCount: airwires.length,
      preFlightViolations: violations.filter(v => v.code !== 'DRC-AIRWIRE'),
    };
  }, [open, project, libraries]);

  const hasRoutes = project.board.signals.some(s => s.wires.length || s.vias.length);

  const existingPolygonSignals = useMemo(
    () => project.board.signals.filter((s) => s.polygons.length > 0).map((s) => s.name),
    [project.board.signals]
  );

  const allSignalNames = useMemo(
    () =>
      Array.from(
        new Set(
          project.board.signals
            .map((s) => s.name)
            .filter((n): n is string => typeof n === 'string' && n.length > 0)
        )
      ).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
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

  const [displayUnit, setDisplayUnit] = useState<'mm' | 'mil'>(
    project.board.grid.unit === 'mil' ? 'mil' : 'mm'
  );
  const fmtMmMil = (mm: number) =>
    displayUnit === 'mil'
      ? `${Number((mm / 0.0254).toFixed(1))} mil (${Number(mm.toFixed(4))} mm)`
      : `${Number(mm.toFixed(4))} mm (${Number((mm / 0.0254).toFixed(1))} mil)`;

  const activeCopperLayers = useMemo(() => {
    const raw = routeConfig.activeCopperLayers;
    if (raw && raw.length > 0) {
      return Array.from(new Set(raw.filter((l) => l >= 1 && l <= 16))).sort((a, b) => a - b);
    }
    return [1, 16];
  }, [routeConfig.activeCopperLayers]);

  const signalLayerAssignments = useMemo(() => {
    const overrides = project.netRuleOverrides || {};
    return Object.entries(overrides)
      .filter(([, ov]) => Boolean(ov && ov.routingLayers && ov.routingLayers.length > 0))
      .map(([key, ov]) => ({
        ...ov,
        signalName: ov.signalName || key,
      }))
      .filter((ov) => typeof ov.signalName === 'string' && ov.signalName.length > 0)
      .sort((a, b) => a.signalName.localeCompare(b.signalName, undefined, { numeric: true }));
  }, [project.netRuleOverrides]);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      setEditingDru(false);
      setIsRunning(false);
      setActiveThreads(0);
    }
  }, [open]);

  // A variant contains a whole board snapshot. Applying it under different
  // rules would put back the old DRU and bypass the new preflight.
  useEffect(() => {
    setVariants([]);
    setSelectedVariantId(null);
    setStatusText('');
    setShowPreFlightDetails(false);
    setTab('setup');
  }, [project.id, project.board.drc]);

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
  const rules = project.board.drc;
  if (editingDru) {
    return (
      <DrcDialog
        open
        rulesOnly
        drc={rules}
        boardWidthMm={project.board.widthMm}
        boardHeightMm={project.board.heightMm}
        routeConfig={routeConfig}
        onChangeRouteConfig={onChangeRouteConfig}
        onClose={() => setEditingDru(false)}
        onSaveAndCheck={onSaveDru}
      />
    );
  }

  const effort: AutorouterEffort = routeConfig.effort || 'medium';
  const traceStyle: AutorouterTraceStyle = routeConfig.traceStyle || 'standard';
  const handDrawnCurvature = routeConfig.handDrawnCurvature ?? 0.78;
  const powerWidth = routeConfig.powerTraceWidthMm ?? Math.max(routeConfig.traceWidthMm, 0.4);
  const supportsRecovery = activeCopperLayers.length === 2 && activeCopperLayers.includes(1) &&
    activeCopperLayers.includes(16) && routeConfig.topDirection !== 'off' && routeConfig.bottomDirection !== 'off';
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

  const handleStartRouting = async (configOverride?: Partial<EagleRouteConfig>) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const effectiveConfig: EagleRouteConfig = {
      ...routeConfig,
      ...configOverride,
    };
    const effectiveLayers =
      effectiveConfig.activeCopperLayers && effectiveConfig.activeCopperLayers.length > 0
        ? Array.from(new Set(effectiveConfig.activeCopperLayers.filter((l) => l >= 1 && l <= 16))).sort(
            (a, b) => a - b
          )
        : activeCopperLayers;
    const effectiveEffort: AutorouterEffort = effectiveConfig.effort || effort;

    setTab('variants');
    setIsRunning(true);
    setVariants([]);
    setSelectedVariantId(null);
    setStatusText(effectiveConfig.wholeBoardRecovery
      ? 'Spouštím jemné doroutování se zachováním stávajících tras…'
      : `Spouštím paralelní multi-core AutoRouter (${configuredThreads || detectedCores} CPU vláken)...`);

    try {
      const sortedResults = await runSmartAutorouterAsync(
        project,
        libraries,
        {
          ...effectiveConfig,
          activeCopperLayers: effectiveLayers,
          effort: effectiveEffort,
          maxThreads: effectiveConfig.wholeBoardRecovery ? 1 : configuredThreads || detectedCores,
          powerTraceWidthMm: effectiveConfig.powerTraceWidthMm ?? powerWidth,
          respectBoardOutline: effectiveConfig.respectBoardOutline !== false,
          optimizeTraces: effectiveConfig.optimizeTraces !== false,
        },
        {
          signal: controller.signal,
          onVariantsInit: (initList) => {
            setVariants(initList);
          },
          onVariantUpdate: (updated) => {
            setVariants((prev) => prev.map((v) => (v.id === updated.id ? updated : v)));
            if (updated.project) {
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
      const bestDone = sortedResults.find(isAutorouterVariantApplicable);
      if (bestDone) {
        setSelectedVariantId(bestDone.id);
        setStatusText(
          `Dokončeno! Nejlepší: ${bestDone.label} — ${bestDone.completionPct}% (${bestDone.routedCount} spojů, ${bestDone.viaCount} prokovů, nové DRC nálezy: ${bestDone.drcCopperViolations ?? 0})`
        );
      } else {
        const rejected = sortedResults.find((v) => v.status === 'done' && v.project);
        if (rejected) {
          setSelectedVariantId(rejected.id);
          setStatusText('Žádná varianta neprošla závěrečnou DRC bez nových nálezů. Deska zůstala beze změny.');
        } else {
          const failure = sortedResults.find((variant) => variant.error);
          setStatusText(failure ? `Routování selhalo: ${failure.error}` : 'Routování ukončeno.');
        }
      }
    } catch (error) {
      setStatusText(`Routování selhalo: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setIsRunning(false);
      setActiveThreads(0);
    }
  };

  const handleApplyRecommendation = (rec: AutorouterRecommendation, autoReroute: boolean) => {
    const patch: Partial<EagleRouteConfig> = {};
    if (rec.actionPayload) {
      if (rec.actionPayload.routingGridMm !== undefined) patch.routingGridMm = rec.actionPayload.routingGridMm;
      if (rec.actionPayload.clearanceMm !== undefined) patch.clearanceMm = rec.actionPayload.clearanceMm;
      if (rec.actionPayload.traceWidthMm !== undefined) patch.traceWidthMm = rec.actionPayload.traceWidthMm;
      if (rec.actionPayload.viaDrillMm !== undefined) patch.viaDrillMm = rec.actionPayload.viaDrillMm;
      if (rec.actionPayload.viaDiameterMm !== undefined) patch.viaDiameterMm = rec.actionPayload.viaDiameterMm;
      if (rec.actionPayload.effort !== undefined) patch.effort = rec.actionPayload.effort;
      if (rec.actionPayload.activeCopperLayers !== undefined) {
        patch.activeCopperLayers = rec.actionPayload.activeCopperLayers;
        if (rec.actionPayload.activeCopperLayers.includes(1) && routeConfig.topDirection === 'off') {
          patch.topDirection = '-';
        }
        if (rec.actionPayload.activeCopperLayers.includes(16) && routeConfig.bottomDirection === 'off') {
          patch.bottomDirection = '|';
        }
      }
      if (rec.actionPayload.ripupExisting !== undefined) patch.ripupExisting = rec.actionPayload.ripupExisting;
    }

    if (rec.action === 'unlock_signal_layers') {
      if (routeConfig.topDirection === 'off') patch.topDirection = '-';
      if (routeConfig.bottomDirection === 'off') patch.bottomDirection = '|';
      if (activeCopperLayers.length < 2) patch.activeCopperLayers = [1, 16];
      if (onUpdateNetRuleOverride && project.netRuleOverrides) {
        for (const [sigName, ov] of Object.entries(project.netRuleOverrides)) {
          if (ov.maxVias === 0 || ov.allowedLayers !== 'both' || (ov.routingLayers && ov.routingLayers.length === 1)) {
            onUpdateNetRuleOverride(sigName, {
              maxVias: undefined,
              allowedLayers: 'both',
              routingLayers: undefined,
            });
          }
        }
      }
    }

    if (Object.keys(patch).length > 0) {
      onChangeRouteConfig(patch);
    }

    if (autoReroute) {
      void handleStartRouting(patch);
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
    setStatusText('Okamžitě ukončuji všechny CPU worker vlákna...');
  };

  const selectedVariant = variants.find((v) => v.id === selectedVariantId && v.project) || null;
  const completedCount = variants.filter((v) => v.status === 'done').length;
  const bestApplicableId = variants.find(isAutorouterVariantApplicable)?.id;

  const handleApplySelected = () => {
    if (!selectedVariant?.project || !isAutorouterVariantApplicable(selectedVariant)) return;
    const newDrcViolations = selectedVariant.drcCopperViolations ?? 0;
    const summary =
      selectedVariant.unroutedCount === 0 && newDrcViolations === 0
        ? `AutoRouter (${selectedVariant.label}): všechny spoje naroutovány a 0 nových DRC kolizí (${selectedVariant.routedCount} spojů, ${selectedVariant.viaCount} prokovů, ${selectedVariant.totalLengthMm} mm)`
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
          tab === 'variants' || tab === 'report' ? 'max-w-6xl' : 'max-w-4xl'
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
                Paralelní výpočet přes Web Workers na všech jádrech CPU · Ověření DRC · Diagnostický report &amp; návrhy řešení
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
        <div className="px-5 pt-2.5 bg-[#171B22] border-b border-[#2A303C] flex items-center justify-between flex-wrap gap-2">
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
              {preFlightViolations.length > 0 && (
                <span className="ml-1 px-1.5 py-0.5 rounded bg-amber-900/70 text-amber-300 text-[10px] font-mono-cad">
                  {preFlightViolations.length} DRC
                </span>
              )}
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
            <button
              onClick={() => setTab('report')}
              className={`px-3 py-1.5 text-xs font-medium rounded-t border-t border-x transition-colors flex items-center gap-1.5 ${
                tab === 'report'
                  ? 'bg-[#1A1E25] border-[#343C4A] text-white'
                  : 'bg-transparent border-transparent text-[#8B95A5] hover:text-white'
              }`}
            >
              <FileText className="w-3.5 h-3.5 text-sky-400" />
              Report &amp; Návrhy řešení
              {selectedVariant?.report && (
                <span
                  className={`ml-1 px-1.5 py-0.5 rounded text-[10px] font-mono-cad ${
                    selectedVariant.unroutedCount === 0
                      ? 'bg-emerald-950/80 text-emerald-300 border border-emerald-500/40'
                      : 'bg-amber-950/80 text-amber-300 border border-amber-500/40'
                  }`}
                >
                  {selectedVariant.unroutedCount === 0
                    ? 'Spoje dokončeny'
                    : `${selectedVariant.unroutedCount} příčin`}
                </span>
              )}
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
            {traceStyle !== 'standard' && (
              <span className="px-1.5 py-0.5 rounded bg-amber-950/70 border border-amber-500/40 text-amber-300">
                {traceStyle === 'hand_drawn' ? 'Hand-Drawn' : 'Zaoblené'}
              </span>
            )}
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
              <section aria-label="Pravidla desky" className="flex flex-wrap items-center justify-between gap-3 rounded border border-[#344255] bg-[#141B25] px-3.5 py-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 font-semibold text-sky-200">
                    <FileText className="h-4 w-4 shrink-0" />
                    <span className="truncate">{rules.druName || 'Pravidla desky'}</span>
                    <code className="text-[11px] text-slate-400">{rules.layerSetup || '(1*16)'}</code>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-300">
                    <span>Min. šířka {fmtMmMil(rules.minTraceWidthMm)}</span>
                    <span>Min. mezera {fmtMmMil(rules.minClearanceMm)}</span>
                    <span>Min. vrtání {fmtMmMil(rules.minDrillMm)}</span>
                  </div>
                  {variants.length > 0 && (
                    <p className="mt-1 text-[11px] text-amber-300">Uložením pravidel se zruší vypočtené varianty.</p>
                  )}
                </div>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => setEditingDru(true)}
                  className="rounded border border-sky-500/40 bg-sky-500/10 px-3 py-2 font-semibold text-sky-200 hover:bg-sky-500/20 disabled:opacity-40"
                >
                  Správa DRU
                </button>
              </section>
              {/* Pre-Flight Board DRC Check Banner (before running AutoRouter) */}
              {preFlightViolations.length === 0 ? (
                <div className="bg-emerald-950/35 border border-emerald-600/40 rounded px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-emerald-200">
                    <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                    <div>
                      <span className="font-semibold">Předběžná DRC kontrola desky: 0 konfliktů před spuštěním</span>
                      <span className="text-[11px] text-emerald-300/80 ml-2">
                        Rozmístění součástek, obrys Layer 20 i plošky neobsahují výchozí DRC konflikty.
                      </span>
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-emerald-900/60 border border-emerald-500/40 text-[10px] font-mono-cad text-emerald-300">
                    PŘEDBĚŽNÁ DRC KONTROLA
                  </span>
                </div>
              ) : (
                <div className="bg-amber-950/40 border border-amber-500/50 rounded p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5">
                      <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-semibold text-amber-200">
                          Upozornění před spuštěním: Na desce bylo nalezeno {preFlightViolations.length} stávajících DRC konfliktů
                        </div>
                        <div className="text-[11px] text-amber-200/80 mt-0.5">
                          Deska již před spuštěním AutoRouteru obsahuje kolize (např. překrývající se součástky, součástky mimo obrys Layer 20 nebo předchozí ruční trasy porušující DRC rozestupy). AutoRouter samotný žádné nové DRC chyby nevytvoří.
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {!routeConfig.ripupExisting &&
                        preFlightViolations.some((v) => v.code.startsWith('DRC-CLR-W') || v.code === 'DRC-WIDTH') && (
                          <button
                            type="button"
                            onClick={() => onChangeRouteConfig({ ripupExisting: true })}
                            className="px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-medium"
                          >
                            Zapnout Ripup ; (přeroutovat kolidující trasy)
                          </button>
                        )}
                      <button
                        type="button"
                        onClick={() => setShowPreFlightDetails((s) => !s)}
                        className="px-2.5 py-1 rounded bg-[#1C212A] hover:bg-[#262D3A] border border-amber-500/40 text-amber-200 text-[11px]"
                      >
                        {showPreFlightDetails ? 'Skrýt detaily' : `Zobrazit konflikty (${preFlightViolations.length})`}
                      </button>
                    </div>
                  </div>

                  {showPreFlightDetails && (
                    <div className="max-h-40 overflow-y-auto bg-[#12151B] border border-[#2A303C] rounded divide-y divide-[#1E2430] text-[11px]">
                      {preFlightViolations.map((v) => (
                        <div key={v.id} className="px-3 py-1.5 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="px-1.5 py-0.5 rounded bg-amber-900/60 text-amber-300 font-mono-cad text-[10px] shrink-0">
                              {v.code}
                            </span>
                            <span className="text-[#E2E8F0] truncate" title={v.message}>
                              {v.message}
                            </span>
                          </div>
                          {v.x !== undefined && v.y !== undefined && (
                            <span className="text-[10px] font-mono-cad text-[#8B95A5] shrink-0">
                              ({v.x.toFixed(1)}, {v.y.toFixed(1)}) mm
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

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
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-sky-300 uppercase tracking-wide">
                      2. Trasy, Net Classes, Mřížka &amp; Prokovy
                    </h3>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          onChangeRouteConfig({
                            routingGridMm: 0.1,
                            clearanceMm: 0.1,
                            traceWidthMm: 0.127,
                            viaDrillMm: 0.2,
                            viaDiameterMm: 0.45,
                            effort: 'high',
                          })
                        }
                        title="Nastaví mřížku 0.10 mm (4 mil), izolační mezeru 0.10 mm (4 mil), šířku signálů 0.127 mm (5 mil) a mikro-vias 0.20/0.45 mm pro 16-pin USB-C (rozteč plošek 0.50 mm)"
                        className="px-2 py-0.5 rounded bg-cyan-900/50 hover:bg-cyan-800/70 border border-cyan-500/50 text-cyan-200 text-[10px] font-mono-cad font-semibold transition-colors"
                      >
                        Preset: USB-C / Fine-Pitch (0.5mm)
                      </button>
                      <div className="inline-flex rounded border border-[#343C4A] overflow-hidden text-[10px] font-mono-cad">
                        <button
                          type="button"
                          onClick={() => setDisplayUnit('mm')}
                          className={`px-2 py-0.5 ${
                            displayUnit === 'mm'
                              ? 'bg-[#2E7DDF] text-white font-semibold'
                              : 'bg-[#1C212A] text-[#9AA5B4] hover:text-white'
                          }`}
                        >
                          mm
                        </button>
                        <button
                          type="button"
                          onClick={() => setDisplayUnit('mil')}
                          className={`px-2 py-0.5 ${
                            displayUnit === 'mil'
                              ? 'bg-[#2E7DDF] text-white font-semibold'
                              : 'bg-[#1C212A] text-[#9AA5B4] hover:text-white'
                          }`}
                        >
                          mil
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] text-[#9AA5B4] mb-1">
                        Šířka signálů ({displayUnit}) · <span className="text-sky-300 font-mono-cad">{fmtMmMil(routeConfig.traceWidthMm)}</span>
                      </label>
                      <input
                        type="number"
                        step={displayUnit === 'mil' ? '0.5' : '0.01'}
                        min={displayUnit === 'mil' ? '3' : '0.08'}
                        max={displayUnit === 'mil' ? '120' : '3.0'}
                        value={
                          displayUnit === 'mil'
                            ? Number((routeConfig.traceWidthMm / 0.0254).toFixed(2))
                            : Number(routeConfig.traceWidthMm.toFixed(4))
                        }
                        onChange={(e) => {
                          const raw = parseFloat(e.target.value);
                          if (!Number.isFinite(raw)) return;
                          const mmVal = displayUnit === 'mil' ? Number((raw * 0.0254).toFixed(4)) : raw;
                          if (mmVal >= 0.08) onChangeRouteConfig({ traceWidthMm: mmVal });
                        }}
                        className="w-full bg-[#1C212A] border border-[#343C4A] rounded px-2 py-1.5 text-white font-mono-cad text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#9AA5B4] mb-1">
                        Napájení GND/VCC ({displayUnit}) · <span className="text-amber-300 font-mono-cad">{fmtMmMil(powerWidth)}</span>
                      </label>
                      <input
                        type="number"
                        step={displayUnit === 'mil' ? '1' : '0.05'}
                        min={displayUnit === 'mil' ? '5' : '0.12'}
                        max={displayUnit === 'mil' ? '160' : '4.0'}
                        value={
                          displayUnit === 'mil'
                            ? Number((powerWidth / 0.0254).toFixed(1))
                            : Number(powerWidth.toFixed(3))
                        }
                        onChange={(e) => {
                          const raw = parseFloat(e.target.value);
                          if (!Number.isFinite(raw)) return;
                          const mmVal = displayUnit === 'mil' ? Number((raw * 0.0254).toFixed(4)) : raw;
                          if (mmVal >= 0.12) onChangeRouteConfig({ powerTraceWidthMm: mmVal });
                        }}
                        className="w-full bg-[#1C212A] border border-[#343C4A] rounded px-2 py-1.5 text-amber-300 font-mono-cad text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#9AA5B4] mb-1">Izolační mezera (Clearance)</label>
                      <select
                        value={Number(routeConfig.clearanceMm.toFixed(4))}
                        onChange={(e) => onChangeRouteConfig({ clearanceMm: parseFloat(e.target.value) })}
                        className="w-full bg-[#1C212A] border border-[#343C4A] rounded px-2 py-1.5 text-white font-mono-cad text-xs"
                      >
                        {![0.08, 0.1, 0.127, 0.15, 0.1524, 0.2, 0.254, 0.3, 0.4].includes(
                          Number(routeConfig.clearanceMm.toFixed(4))
                        ) && (
                          <option value={Number(routeConfig.clearanceMm.toFixed(4))}>
                            {routeConfig.clearanceMm.toFixed(4)} mm ({(routeConfig.clearanceMm / 0.0254).toFixed(1)} mil — z DRC/třídy)
                          </option>
                        )}
                        <option value={0.08}>0.08 mm (3.15 mil — HDI / USB-C)</option>
                        <option value={0.1}>0.10 mm (4 mil — USB-C 0.5mm pitch)</option>
                        <option value={0.127}>0.127 mm (5 mil — Fine-Pitch SMD)</option>
                        <option value={0.15}>0.15 mm (5.9 mil — jemné IC)</option>
                        <option value={0.1524}>0.1524 mm (6 mil — EAGLE standard)</option>
                        <option value={0.2}>0.20 mm (8 mil — standard)</option>
                        <option value={0.254}>0.254 mm (10 mil)</option>
                        <option value={0.3}>0.30 mm (12 mil)</option>
                        <option value={0.4}>0.40 mm (16 mil)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#9AA5B4] mb-1">
                        Routovací mřížka (Grid: {fmtMmMil(routeConfig.routingGridMm)})
                      </label>
                      <div className="flex items-center gap-1.5">
                        <select
                          value={
                            [0.05, 0.0635, 0.08, 0.1, 0.127, 0.15, 0.2, 0.25, 0.254, 0.35, 0.5].includes(
                              Number(routeConfig.routingGridMm.toFixed(4))
                            )
                              ? Number(routeConfig.routingGridMm.toFixed(4))
                              : routeConfig.routingGridMm
                          }
                          onChange={(e) => onChangeRouteConfig({ routingGridMm: parseFloat(e.target.value) })}
                          className="flex-1 bg-[#1C212A] border border-[#343C4A] rounded px-2 py-1.5 text-white font-mono-cad text-xs"
                        >
                          <option value={0.05}>0.05 mm (2 mil — HDI / BGA)</option>
                          <option value={0.0635}>0.0635 mm (2.5 mil — Ultra-Fine)</option>
                          <option value={0.08}>0.08 mm (3.15 mil — USB-C Fine)</option>
                          <option value={0.1}>0.10 mm (4 mil — USB-C 0.5mm pitch)</option>
                          <option value={0.127}>0.127 mm (5 mil — Fine SMD)</option>
                          <option value={0.15}>0.15 mm (6 mil — Jemná)</option>
                          <option value={0.2}>0.20 mm (8 mil — Standard jemná)</option>
                          <option value={0.25}>0.25 mm (9.8 mil — SMD)</option>
                          <option value={0.254}>0.254 mm (10 mil — 1/100 in)</option>
                          <option value={0.35}>0.35 mm (13.8 mil — Standard)</option>
                          <option value={0.5}>0.50 mm (19.7 mil — Rychlá)</option>
                        </select>
                        <input
                          type="number"
                          step={displayUnit === 'mil' ? '0.5' : '0.01'}
                          min={displayUnit === 'mil' ? '2' : '0.05'}
                          max={displayUnit === 'mil' ? '50' : '1.27'}
                          title={`Vlastní hodnota routovací mřížky v ${displayUnit}`}
                          value={
                            displayUnit === 'mil'
                              ? Number((routeConfig.routingGridMm / 0.0254).toFixed(2))
                              : Number(routeConfig.routingGridMm.toFixed(4))
                          }
                          onChange={(e) => {
                            const raw = parseFloat(e.target.value);
                            if (!Number.isFinite(raw)) return;
                            const mmVal = displayUnit === 'mil' ? Number((raw * 0.0254).toFixed(4)) : raw;
                            if (mmVal >= 0.05 && mmVal <= 2.54) {
                              onChangeRouteConfig({ routingGridMm: mmVal });
                            }
                          }}
                          className="w-20 bg-[#1C212A] border border-[#343C4A] rounded px-1.5 py-1.5 text-cyan-300 font-mono-cad text-xs"
                        />
                      </div>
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
                        {![0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.5].includes(routeConfig.viaDrillMm) && (
                          <option value={routeConfig.viaDrillMm}>{fmtMmMil(routeConfig.viaDrillMm)}</option>
                        )}
                        <option value={0.15}>0.15 mm (6 mil)</option>
                        <option value={0.2}>0.20 mm (8 mil — USB-C)</option>
                        <option value={0.25}>0.25 mm (10 mil)</option>
                        <option value={0.3}>0.30 mm (12 mil)</option>
                        <option value={0.35}>0.35 mm (14 mil)</option>
                        <option value={0.4}>0.40 mm (16 mil)</option>
                        <option value={0.5}>0.50 mm (20 mil)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#9AA5B4] mb-1">Via Dia</label>
                      <select
                        value={routeConfig.viaDiameterMm}
                        onChange={(e) => onChangeRouteConfig({ viaDiameterMm: parseFloat(e.target.value) })}
                        className="w-full bg-[#1C212A] border border-[#343C4A] rounded px-2 py-1 text-white font-mono-cad text-[11px]"
                      >
                        {![0.35, 0.45, 0.55, 0.65, 0.7, 0.8, 0.9].includes(routeConfig.viaDiameterMm) && (
                          <option value={routeConfig.viaDiameterMm}>{fmtMmMil(routeConfig.viaDiameterMm)}</option>
                        )}
                        <option value={0.35}>0.35 mm (14 mil)</option>
                        <option value={0.45}>0.45 mm (18 mil — USB-C)</option>
                        <option value={0.55}>0.55 mm (22 mil)</option>
                        <option value={0.65}>0.65 mm (26 mil)</option>
                        <option value={0.7}>0.70 mm (28 mil)</option>
                        <option value={0.8}>0.80 mm (31 mil)</option>
                        <option value={0.9}>0.90 mm (35 mil)</option>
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
                        <option value={51}>Velmi vysoká (51)</option>
                        <option value={120}>Úspora prokovů (120)</option>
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

              {/* 4. Trace Geometry Style: Standard / Rounded / Hand-Drawn */}
              <div className="bg-[#14171D] border border-[#2A303C] rounded p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-amber-300 uppercase tracking-wide flex items-center gap-1.5">
                    <PenTool className="w-3.5 h-3.5" />
                    4. Styl geometrie tras (Standard · Zaoblené · Hand-Drawn)
                  </h3>
                  {traceStyle !== 'standard' && (
                    <span className="text-[11px] font-mono-cad text-amber-200/90">
                      Intenzita oblouků: {Math.round(handDrawnCurvature * 100)}%
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {(
                    [
                      {
                        id: 'standard' as AutorouterTraceStyle,
                        title: 'Standardní (45° / 90°)',
                        desc: 'Klasické rovné měděné segmenty a 45° zkosené rohy',
                        svg: 'M3 16 H11 L17 10 V4 H25',
                      },
                      {
                        id: 'rounded' as AutorouterTraceStyle,
                        title: 'Zaoblené oblouky',
                        desc: 'Plynulé kruhové oblouky ve všech ohybech tras (bez ostrých hran)',
                        svg: 'M3 16 H9 Q15 16 15 10 Q15 4 21 4 H25',
                      },
                      {
                        id: 'hand_drawn' as AutorouterTraceStyle,
                        title: 'Hand-Drawn (Ručně kreslené)',
                        desc: 'Retro organické zaoblené spoje s přirozeným prohnutím a plynulými zatáčkami',
                        svg: 'M3 16 C8 17 11 12 14 9 C17 6 20 3 25 5',
                      },
                    ] as const
                  ).map((opt) => {
                    const active = traceStyle === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onChangeRouteConfig({ traceStyle: opt.id })}
                        className={`p-2.5 rounded border text-left transition-colors flex flex-col gap-1.5 ${
                          active
                            ? opt.id === 'hand_drawn'
                              ? 'bg-amber-950/50 border-amber-400 text-white shadow-inner'
                              : 'bg-emerald-950/45 border-emerald-500 text-white'
                            : 'bg-[#1C212A] border-[#2E3542] text-[#A5AEBD] hover:border-[#475569] hover:text-white'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-xs">{opt.title}</span>
                          <svg
                            viewBox="0 0 28 20"
                            className={`w-7 h-5 shrink-0 ${
                              active ? (opt.id === 'hand_drawn' ? 'text-amber-300' : 'text-emerald-300') : 'text-[#7A8496]'
                            }`}
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.1"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <path d={opt.svg} />
                          </svg>
                        </div>
                        <div className="text-[11px] text-[#8B95A5] leading-snug">{opt.desc}</div>
                      </button>
                    );
                  })}
                </div>

                {traceStyle !== 'standard' && (
                  <div className="pt-1 flex flex-wrap items-center gap-3 text-[11px] text-[#B8C0CC]">
                    <label className="flex items-center gap-2.5 flex-1 min-w-[220px]">
                      <span className="whitespace-nowrap text-[#9AA5B4]">Zaoblení / organičnost:</span>
                      <input
                        type="range"
                        min={25}
                        max={100}
                        step={5}
                        value={Math.round(handDrawnCurvature * 100)}
                        onChange={(e) =>
                          onChangeRouteConfig({ handDrawnCurvature: parseInt(e.target.value, 10) / 100 })
                        }
                        className="flex-1 accent-amber-400"
                      />
                      <span className="font-mono-cad text-amber-300 w-9 text-right">
                        {Math.round(handDrawnCurvature * 100)}%
                      </span>
                    </label>
                    <span className="text-[10px] text-[#8B95A5]">
                      Každý oblouk je geometricky kontrolován proti padům, viám a cizím trasám (0 zkratů).
                    </span>
                  </div>
                )}
              </div>

              {/* Smart Routing Options */}
              <div className="bg-[#14171D] border border-[#2A303C] rounded p-3.5 space-y-2.5">
                <h3 className="text-xs font-semibold text-emerald-300 uppercase tracking-wide flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  5. Inteligentní pravidla &amp; Optimalizace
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
                        Signály s polygony (např. GND) ponechá měděné ploše. Nepřipojené vývody po rozlití nahlásí.
                      </div>
                    </div>
                  </label>
                  <p className="text-[11px] text-[#8B95A5]">
                    Měděné plochy se rozlijí a zkontrolují na závěr.
                  </p>
                </div>
                <div className="border-t border-[#343C4A] pt-3 flex flex-wrap items-center gap-3">
                  {!hasRoutes && supportsRecovery && (
                    <button
                      type="button"
                      disabled={isRunning}
                      title="Top svisle, Bottom vodorovně, mřížka 10 mil, cena prokovu 120. Zachová šířky a odstupy."
                      onClick={() => onChangeRouteConfig({
                        topDirection: '|', bottomDirection: '-', routingGridMm: 0.254, viaCost: 120,
                        optimizeTraces: true, skipPolygonNets: false, viaShape: 'round', traceStyle: 'standard',
                      })}
                      className="px-3 py-2 rounded text-xs border border-[#34535B] text-sky-300 disabled:opacity-40"
                    >
                      Předvolba pro sběrnice
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isRunning || !supportsRecovery || !currentAirwiresCount}
                    aria-describedby="recovery-description"
                    onClick={() => void handleStartRouting({
                      wholeBoardRecovery: true, effort: 'low', ripupExisting: false, respectBoardOutline: true,
                    })}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded text-xs font-semibold bg-[#203C39] text-emerald-200 hover:bg-[#28504A] disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {hasRoutes ? 'Jemné doroutování' : 'Jemné trasování'}
                  </button>
                  <p id="recovery-description" className="flex-1 min-w-52 text-[11px] text-[#B5BECA]">
                    {!supportsRecovery ? 'Zapni pouze vrstvy Top a Bottom.' :
                      !currentAirwiresCount ? 'Deska už nemá otevřené spoje.' :
                      hasRoutes ? 'Zachová trasy i při zapnutém Ripup. Pro posledních 12 spojů může prohledat celý obrys v kroku 0,05 mm.' :
                      'Na obdélníkové dvouvrstvé desce vyhradí místo pro vývody SMD a přeloží překážející trasy. Jedna varianta, výpočet může trvat několik minut.'}
                  </p>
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
                  {!isRunning && selectedVariant?.report && (
                    <button
                      type="button"
                      onClick={() => setTab('report')}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-sky-900/60 hover:bg-sky-800 border border-sky-500/50 text-sky-200 text-[11px] font-medium"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      Otevřít Report &amp; Návrhy řešení ({selectedVariant.unroutedCount} zbývá)
                    </button>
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
                          variants.map((v) => {
                            const isSelected = selectedVariantId === v.id;
                            const isBest = v.id === bestApplicableId && !isRunning;
                            const hasLiveData = Boolean(v.project) || v.status === 'done' || v.routedCount > 0;
                            return (
                              <tr
                                key={v.id}
                                onClick={() => {
                                  if (v.project) setSelectedVariantId(v.id);
                                }}
                                className={`transition-colors ${
                                  v.project ? 'cursor-pointer' : ''
                                } ${
                                  isSelected
                                    ? 'bg-emerald-950/60 ring-1 ring-inset ring-emerald-500/80'
                                    : 'hover:bg-[#202632]'
                                }`}
                              >
                                <td className="py-2 px-2.5">
                                  <div className="flex items-center gap-1.5">
                                    {isBest && <Trophy className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                                    {v.status === 'running' && (
                                      <Loader2 className="w-3 h-3 text-emerald-400 animate-spin shrink-0" />
                                    )}
                                    <span className="font-medium text-white text-[11px]">{v.label}</span>
                                  </div>
                                  <div className="text-[10px] text-[#8B95A5] flex items-center gap-1.5">
                                    <span>{v.status === 'running' && v.phaseLabel ? v.phaseLabel : v.strategy}</span>
                                    <span className="font-mono-cad text-[#64748B]">
                                      ({v.topDirection}/{v.bottomDirection})
                                    </span>
                                  </div>
                                  {v.error && <div role="alert" className="text-[10px] text-red-300">{v.error}</div>}
                                  {v.status === 'done' && !isAutorouterVariantApplicable(v) && (
                                    <div className="text-[10px] text-red-300">Nelze použít: {v.drcCopperViolations ?? 'neověřeno'} nových DRC nálezů</div>
                                  )}
                                  {v.status === 'running' && v.totalAirwires > 0 && (
                                    <div className="mt-1 w-full h-1 bg-[#11141A] rounded-full overflow-hidden">
                                      <div
                                        className="h-full bg-emerald-400 transition-all duration-100"
                                        style={{ width: `${Math.max(4, Math.min(100, v.completionPct))}%` }}
                                      />
                                    </div>
                                  )}
                                </td>
                                <td className="py-2 px-1.5 text-right font-mono-cad font-semibold text-[11px]">
                                  {hasLiveData ? (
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
                                  {hasLiveData ? v.viaCount : '—'}
                                </td>
                                <td className="py-2 px-1.5 text-right font-mono-cad text-[#94A3B8] text-[11px] whitespace-nowrap">
                                  {hasLiveData ? `${v.totalLengthMm.toFixed(0)} mm` : '—'}
                                </td>
                                <td className="py-2 px-2 text-right text-[10px] whitespace-nowrap">
                                  {v.status === 'running' && (
                                    <span className="inline-flex flex-col items-end text-emerald-400 font-medium">
                                      <span className="inline-flex items-center gap-1">
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                        Živě
                                      </span>
                                      {v.elapsedMs > 0 && (
                                        <span className="text-[9px] text-[#8B95A5] font-mono-cad">
                                          {v.elapsedMs} ms
                                        </span>
                                      )}
                                    </span>
                                  )}
                                  {v.status === 'queued' && <span className="text-[#64748B]">Čeká</span>}
                                  {v.status === 'stopped' && <span className={v.error ? 'text-red-400' : 'text-amber-400'}>{v.error ? 'Chyba' : 'Stop'}</span>}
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
                <div className="lg:col-span-7 min-h-[420px] flex flex-col relative">
                  {selectedVariant?.project ? (
                    <>
                      {selectedVariant.status === 'running' && (
                        <div className="mb-1.5 px-3 py-1.5 rounded bg-emerald-950/80 border border-emerald-500/60 flex items-center justify-between text-[11px] text-emerald-200 font-mono-cad">
                          <span className="inline-flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                            <span>
                              ŽIVÝ NÁHLED ROUTOVÁNÍ: <strong>{selectedVariant.label}</strong> —{' '}
                              {selectedVariant.phaseLabel || 'PathFinder'}
                            </span>
                          </span>
                          <span>
                            {selectedVariant.routedCount}/{selectedVariant.totalAirwires} spojů (
                            {selectedVariant.completionPct.toFixed(0)}%) · {selectedVariant.viaCount} vias
                          </span>
                        </div>
                      )}
                      <VariantBoardPreview
                        project={selectedVariant.project}
                        libraries={libraries}
                        variantLabel={selectedVariant.label}
                        live={selectedVariant.status !== 'done'}
                        report={selectedVariant.report}
                        variantStrategy={
                          selectedVariant.status === 'running' && selectedVariant.phaseLabel
                            ? `${selectedVariant.phaseLabel} · ${selectedVariant.strategy}`
                            : selectedVariant.strategy
                        }
                      />
                    </>
                  ) : (
                    <EmptyVariantPreview isRunning={isRunning} />
                  )}
                </div>
              </div>
            </div>
          )}

          {tab === 'report' && (
            <div className="space-y-4">
              {!selectedVariant?.report ? (
                <div className="bg-[#14171D] border border-[#2A303C] rounded p-8 text-center space-y-3">
                  <FileText className="w-8 h-8 text-sky-400 mx-auto" />
                  <div className="text-sm font-semibold text-white">
                    Diagnostický report AutoRouteru se vygeneruje po dokončení routování
                  </div>
                  <p className="text-xs text-[#8B95A5] max-w-md mx-auto">
                    Spusťte AutoRouter pro analýzu výsledku, ověření nových DRC kolizí, diagnostiku nenaroutovaných spojů a návrhy řešení.
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleStartRouting()}
                    disabled={isRunning}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold rounded shadow"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Spustit AutoRouter a vygenerovat report
                  </button>
                </div>
              ) : (
                (() => {
                  const rep = selectedVariant.report;
                  const newConflictCount = selectedVariant.drcCopperViolations ?? 0;
                  const filteredDiagnostics = rep.unroutedDiagnostics.filter((d) => {
                    if (!reportFilter.trim()) return true;
                    const q = reportFilter.trim().toLowerCase();
                    return (
                      d.signal.toLowerCase().includes(q) ||
                      d.fromPin.toLowerCase().includes(q) ||
                      d.toPin.toLowerCase().includes(q) ||
                      d.causeTitle.toLowerCase().includes(q) ||
                      d.netClassName.toLowerCase().includes(q)
                    );
                  });

                  return (
                    <>
                      {/* Variant selector + report summary header */}
                      <div className="bg-[#14171D] border border-[#2A303C] rounded p-3.5 flex flex-wrap items-center justify-between gap-3">
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold text-white">
                              Report varianty: {selectedVariant.label}
                            </span>
                            <span className={`px-2 py-0.5 rounded font-mono-cad text-[10px] ${newConflictCount === 0 ? 'bg-emerald-950/70 border border-emerald-500/40 text-emerald-300' : 'bg-red-950/70 border border-red-500/40 text-red-300'}`}>
                              {newConflictCount === 0 ? 'Nových DRC kolizí: 0' : `${newConflictCount} nových DRC kolizí`}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#94A3B8]">{rep.summaryText}</div>
                          {selectedVariant.passLabels && selectedVariant.passLabels.length > 0 && (
                            <div className="flex flex-wrap gap-1 mt-1">
                              {selectedVariant.passLabels.map((label, index) => (
                                <span
                                  key={`${label}-${index}`}
                                  className="px-1.5 py-0.5 rounded border border-sky-700/50 bg-sky-950/40 text-[10px] text-sky-300"
                                >
                                  {index + 1}. {label}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          <label className="text-[11px] text-[#8B95A5]">Varianta:</label>
                          <select
                            value={selectedVariant.id}
                            onChange={(e) => setSelectedVariantId(e.target.value)}
                            className="bg-[#1C212A] border border-[#343C4A] rounded px-2.5 py-1 text-white font-mono-cad text-xs"
                          >
                            {variants
                              .filter((v) => v.status === 'done' && v.project)
                              .map((v) => (
                                <option key={v.id} value={v.id}>
                                  {v.label} — {v.completionPct.toFixed(0)}% ({v.routedCount}/{v.totalAirwires})
                                </option>
                              ))}
                          </select>
                        </div>
                      </div>

                      {/* 4 KPI Summary Cards */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                        <div className="bg-[#14171D] border border-[#2A303C] rounded p-3 space-y-1">
                          <div className="text-[10px] uppercase tracking-wider text-[#8B95A5]">
                            Výsledek routování
                          </div>
                          <div className="text-lg font-mono-cad font-bold text-white flex items-baseline gap-2">
                            <span
                              className={
                                selectedVariant.unroutedCount === 0 ? 'text-emerald-400' : 'text-amber-300'
                              }
                            >
                              {selectedVariant.completionPct.toFixed(1)}%
                            </span>
                            <span className="text-xs font-normal text-[#94A3B8]">
                              ({selectedVariant.routedCount}/{selectedVariant.totalAirwires} spojů)
                            </span>
                          </div>
                          <div className="text-[11px] text-[#8B95A5]">
                            Zbývá nenaroutováno:{' '}
                            <strong
                              className={
                                selectedVariant.unroutedCount === 0 ? 'text-emerald-400' : 'text-amber-300'
                              }
                            >
                              {selectedVariant.unroutedCount}
                            </strong>
                          </div>
                        </div>

                        <div className="bg-[#14171D] border border-[#2A303C] rounded p-3 space-y-1">
                          <div className="text-[10px] uppercase tracking-wider text-[#8B95A5]">
                            Shoda položených tras s DRC
                          </div>
                          <div className={`text-lg font-mono-cad font-bold flex items-center gap-1.5 ${newConflictCount === 0 ? 'text-emerald-400' : 'text-red-300'}`}>
                            {newConflictCount === 0
                              ? <CheckCircle2 className="w-4 h-4 shrink-0" />
                              : <AlertTriangle className="w-4 h-4 shrink-0" />}
                            {newConflictCount === 0 ? '0 nových kolizí' : `${newConflictCount} nových kolizí`}
                          </div>
                          <div className="text-[11px] text-[#8B95A5]">
                            {rep.drcNeckdownCount} lokálních zúžení · {rep.drcSanitizedCount} DRC korekcí
                          </div>
                        </div>

                        <div className="bg-[#14171D] border border-[#2A303C] rounded p-3 space-y-1">
                          <div className="text-[10px] uppercase tracking-wider text-[#8B95A5]">
                            Předběžná kontrola desky (Pre-Flight)
                          </div>
                          <div
                            className={`text-lg font-mono-cad font-bold ${
                              rep.preFlightConflicts.length === 0 ? 'text-emerald-400' : 'text-amber-300'
                            }`}
                          >
                            {rep.preFlightConflicts.length === 0
                              ? '0 konfliktů DPS'
                              : `${rep.preFlightConflicts.length} konfliktů DPS`}
                          </div>
                          <div className="text-[11px] text-[#8B95A5]">
                            {rep.preFlightConflicts.length === 0
                              ? 'Součástky i obrys Layer 20 v pořádku'
                              : 'Konflikty existovaly před spuštěním'}
                          </div>
                        </div>

                        <div className="bg-[#14171D] border border-[#2A303C] rounded p-3 space-y-1">
                          <div className="text-[10px] uppercase tracking-wider text-[#8B95A5]">
                            Prokovy, délka &amp; Rip-Up
                          </div>
                          <div className="text-lg font-mono-cad font-bold text-sky-300">
                            {selectedVariant.viaCount} Vias · {selectedVariant.totalLengthMm.toFixed(0)} mm
                          </div>
                          <div className="text-[11px] text-[#8B95A5]">
                            {selectedVariant.ripupIterations} PathFinder Rip-Up iterací ({selectedVariant.elapsedMs} ms)
                          </div>
                        </div>
                      </div>

                      {/* Actionable Recommendations Section */}
                      {rep.recommendations.length > 0 && (
                        <div className="bg-[#14171D] border border-sky-700/40 rounded p-3.5 space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <h3 className="text-xs font-semibold text-sky-300 uppercase tracking-wide flex items-center gap-1.5">
                              <Lightbulb className="w-3.5 h-3.5 text-amber-300" />
                              Návrhy řešení pro zvýšení úspěšnosti routování ({rep.recommendations.length})
                            </h3>
                            <span className="text-[11px] text-[#8B95A5]">
                              Kliknutím rovnou upravíte parametry a přeroutujete desku
                            </span>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                            {rep.recommendations.map((rec) => (
                              <div
                                key={rec.id}
                                className="bg-[#181D26] border border-[#2D3646] rounded p-3 flex flex-col justify-between gap-2.5"
                              >
                                <div className="space-y-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-semibold text-white text-xs flex items-center gap-1.5">
                                      <Wrench className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                                      {rec.title}
                                    </span>
                                    <span
                                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono-cad shrink-0 ${
                                        rec.priority === 'high'
                                          ? 'bg-amber-950/80 text-amber-300 border border-amber-500/40'
                                          : 'bg-sky-950/80 text-sky-300 border border-sky-500/40'
                                      }`}
                                    >
                                      {rec.priority === 'high' ? 'Doporučeno' : 'Možnost'}
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-[#9AA5B4] leading-snug">{rec.description}</p>
                                  <div className="text-[10px] font-mono-cad text-emerald-300">
                                    Přínos: {rec.impactLabel}
                                  </div>
                                </div>

                                {rec.action && (
                                  <div className="flex items-center gap-2 pt-1">
                                    <button
                                      type="button"
                                      onClick={() => handleApplyRecommendation(rec, false)}
                                      className="px-2.5 py-1 rounded bg-[#252C39] hover:bg-[#30394A] text-[#D0D7E2] text-[11px] font-medium"
                                    >
                                      Použít nastavení
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleApplyRecommendation(rec, true)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold"
                                    >
                                      <Play className="w-3 h-3" />
                                      Použít &amp; Přeroutovat
                                    </button>
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Unrouted Airwires Root-Cause Breakdown */}
                      <div className="bg-[#14171D] border border-[#2A303C] rounded p-3.5 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-xs font-semibold text-amber-300 uppercase tracking-wide flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            Analýza nenaroutovaných spojů — proč nešlo naroutovat ({rep.unroutedDiagnostics.length})
                          </h3>
                          {rep.unroutedDiagnostics.length > 0 && (
                            <div className="relative w-64">
                              <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
                              <input
                                type="text"
                                value={reportFilter}
                                onChange={(e) => setReportFilter(e.target.value)}
                                placeholder="Hledat signál, pin nebo příčinu..."
                                className="w-full bg-[#1C212A] border border-[#343C4A] rounded pl-8 pr-2.5 py-1 text-[11px] text-white placeholder-[#64748B]"
                              />
                            </div>
                          )}
                        </div>

                        {rep.unroutedDiagnostics.length === 0 ? (
                          <div className="py-6 text-center text-emerald-300 text-xs flex items-center justify-center gap-2">
                            <CheckCircle2 className="w-4 h-4" />
                            Všechny požadované spoje byly naroutovány bez zbývajícího airwire. Případné DRC nálezy jsou uvedeny níže.
                          </div>
                        ) : (
                          <div className="max-h-72 overflow-y-auto border border-[#252B36] rounded">
                            <table className="w-full text-left border-collapse text-[11px]">
                              <thead className="bg-[#181C24] text-[10px] text-[#8B95A5] uppercase sticky top-0 z-10">
                                <tr>
                                  <th className="py-2 px-2.5">Signál &amp; Třída</th>
                                  <th className="py-2 px-2.5">Spoj (Pin → Pin)</th>
                                  <th className="py-2 px-2.5">Diagnostikovaná příčina &amp; blokující okolí</th>
                                  <th className="py-2 px-2.5">Doporučené řešení</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#222834] bg-[#12151B]">
                                {filteredDiagnostics.map((diag, i) => (
                                  <tr key={`${diag.signal}_${diag.fromPin}_${diag.toPin}_${i}`} className="hover:bg-[#191E27]">
                                    <td className="py-2 px-2.5 align-top whitespace-nowrap">
                                      <div className="font-mono-cad font-semibold text-amber-300">{diag.signal}</div>
                                      <div className="text-[10px] text-[#8B95A5]">
                                        CLASS {diag.netClassId}: {diag.netClassName}
                                      </div>
                                    </td>
                                    <td className="py-2 px-2.5 align-top font-mono-cad whitespace-nowrap">
                                      <div className="text-white">
                                        {diag.fromPin} <span className="text-[#64748B]">→</span> {diag.toPin}
                                      </div>
                                      <div className="text-[10px] text-[#8B95A5]">
                                        Vzdálenost: {diag.lengthMm} mm
                                      </div>
                                    </td>
                                    <td className="py-2 px-2.5 align-top">
                                      <div className="font-medium text-white">{diag.causeTitle}</div>
                                      <div className="text-[10px] text-[#9AA5B4] leading-snug mt-0.5">
                                        {diag.causeDetail}
                                      </div>
                                      {diag.blockerSignals.length > 0 && (
                                        <div className="flex flex-wrap items-center gap-1 mt-1">
                                          <span className="text-[10px] text-[#64748B]">Blokující sítě:</span>
                                          {diag.blockerSignals.map((bs) => (
                                            <span
                                              key={bs}
                                              className="px-1.5 py-0.5 rounded bg-[#1E2430] border border-[#30394B] text-[10px] font-mono-cad text-sky-300"
                                            >
                                              {bs}
                                            </span>
                                          ))}
                                        </div>
                                      )}
                                    </td>
                                    <td className="py-2 px-2.5 align-top text-emerald-300/90 leading-snug">
                                      {diag.suggestedFix}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>

                      {/* Pre-Flight & Post-Route DRC Conflict Breakdown */}
                      <div className="bg-[#14171D] border border-[#2A303C] rounded p-3.5 space-y-2.5">
                        <h3 className="text-xs font-semibold text-emerald-300 uppercase tracking-wide flex items-center gap-1.5">
                          <ShieldCheck className="w-3.5 h-3.5" />
                          Audit DRC pravidel (Před spuštěním vs. Po dokončení AutoRouteru)
                        </h3>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          <div className="bg-[#181C24] border border-[#262D3A] rounded p-3 space-y-1.5">
                            <div className="font-semibold text-white flex items-center justify-between">
                              <span>Nové DRC konflikty vytvořené AutoRouterem</span>
                              <span className="px-2 py-0.5 rounded bg-emerald-950/80 border border-emerald-500/40 text-emerald-300 font-mono-cad text-[10px]">
                                {newConflictCount === 0 ? '0 nových chyb' : `${newConflictCount} nových chyb`}
                              </span>
                            </div>
                            <p className="text-[11px] text-[#9AA5B4]">
                              Nové měděné trasy a prokovy jsou ověřeny proti dostupným DRC pravidlům a zakázaným zónám; uvedený počet jsou pouze nové konflikty.
                            </p>
                          </div>

                          <div className="bg-[#181C24] border border-[#262D3A] rounded p-3 space-y-1.5">
                            <div className="font-semibold text-white flex items-center justify-between">
                              <span>Pre-existující DRC konflikty samotné desky</span>
                              <span
                                className={`px-2 py-0.5 rounded font-mono-cad text-[10px] ${
                                  rep.preFlightConflicts.length === 0
                                    ? 'bg-emerald-950/80 border border-emerald-500/40 text-emerald-300'
                                    : 'bg-amber-950/80 border border-amber-500/40 text-amber-300'
                                }`}
                              >
                                {rep.preFlightConflicts.length} nálezů
                              </span>
                            </div>
                            {rep.preFlightConflicts.length === 0 ? (
                              <p className="text-[11px] text-[#9AA5B4]">
                                Na vstupní desce nebyly před spuštěním AutoRouteru zjištěny žádné kolize součástek ani obrysu.
                              </p>
                            ) : (
                              <div className="max-h-28 overflow-y-auto space-y-1 pt-1">
                                {rep.preFlightConflicts.map((v) => (
                                  <div key={v.id} className="text-[11px] text-amber-200/90 flex items-start gap-1.5">
                                    <span className="font-mono-cad text-[10px] text-amber-400 shrink-0">[{v.code}]</span>
                                    <span>{v.message}</span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </>
                  );
                })()
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-[#14171D] border-t border-[#2A303C] flex items-center justify-between gap-3">
          <div className="text-[11px] text-[#8B95A5]">
            Multi-core Web Workers · Použít lze pouze dokončenou variantu bez nových DRC nálezů · Undo (Ctrl+Z)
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
                {tab === 'variants' && selectedVariant?.report && (
                  <button
                    onClick={() => setTab('report')}
                    disabled={isRunning}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#1E2636] hover:bg-[#273247] disabled:opacity-40 text-sky-300 text-xs font-medium rounded border border-sky-500/40"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    Report &amp; Návrhy řešení
                  </button>
                )}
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
                  disabled={isRunning || !isAutorouterVariantApplicable(selectedVariant)}
                  title={!isAutorouterVariantApplicable(selectedVariant) ? 'Použít lze pouze dokončenou variantu s nulou nových DRC nálezů.' : undefined}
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
