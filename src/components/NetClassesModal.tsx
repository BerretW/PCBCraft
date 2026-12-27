import { DEFAULT_PAD_TRANSITION } from '../engine/padTransitionRules';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Calculator,
  Copy,
  GitFork,
  Grid3X3,
  Layers,
  Plus,
  Radio,
  RotateCcw,
  Search,
  Shield,
  Sliders,
  Sparkles,
  Trash2,
  Waves,
  X,
  Zap,
} from 'lucide-react';
import type {
  AllowedRoutingLayer,
  EagleDifferentialPair,
  EagleNetClass,
  EagleNetRuleOverride,
  EagleProject,
  EagleRouteConfig,
  NetClassType,
} from '../types/eagle';
import {
  NET_CLASS_TYPE_META,
  SUBSTRATE_PRESETS,
  autoDetectDifferentialPairs,
  computeClassCalculatedImpedanceOhm,
  computeCpwgWidthMm,
  computeIpc2221MaxCurrentA,
  computeIpc2221WidthMm,
  computeMicrostripWidthMm,
  computeSignalCopperLengthMm,
  createPresetNetClass,
  getProjectDiffPairs,
  getProjectNetClasses,
  inferNetClassType,
  makeClassPairKey,
  resolveDrcClearanceMatrix,
  resolveSignalRules,
} from '../engine/netRules';
import { ALL_COPPER_LAYERS, getCopperLayerName } from '../engine/boardLayerOps';

function encodeLayerSelect(routingLayers?: number[], allowedLayers?: AllowedRoutingLayer): string {
  if (routingLayers && routingLayers.length === 1) {
    return `L${routingLayers[0]}`;
  }
  if (allowedLayers === 'top') return 'L1';
  if (allowedLayers === 'bottom') return 'L16';
  return 'all';
}

function decodeLayerSelect(val: string): { allowedLayers: AllowedRoutingLayer; routingLayers?: number[] } {
  if (val === 'all') return { allowedLayers: 'both', routingLayers: undefined };
  if (val === 'L1') return { allowedLayers: 'top', routingLayers: [1] };
  if (val === 'L16') return { allowedLayers: 'bottom', routingLayers: [16] };
  const num = parseInt(val.replace(/^L/, ''), 10);
  if (Number.isFinite(num) && num >= 1 && num <= 16) {
    return { allowedLayers: 'both', routingLayers: [num] };
  }
  return { allowedLayers: 'both', routingLayers: undefined };
}

interface NetClassesModalProps {
  open: boolean;
  initialTab?: 'classes' | 'nets' | 'diffpairs' | 'matrix';
  focusSignal?: string | null;
  project: EagleProject;
  routeConfig: EagleRouteConfig;
  onSaveRules: (payload: {
    netClasses: EagleNetClass[];
    classClearanceMatrix: Record<string, number>;
    netRuleOverrides: Record<string, EagleNetRuleOverride>;
    diffPairs: EagleDifferentialPair[];
  }) => void;
  onOpenDrcClearance?: () => void;
  onClose: () => void;
}

const ALL_CLASS_TYPES: NetClassType[] = [
  'standard',
  'power',
  'high-speed',
  'rf-microstrip',
  'rf-cpwg',
  'analog-sensitive',
  'analog-power',
];

export const NetClassesModal: React.FC<NetClassesModalProps> = ({
  open,
  initialTab = 'nets',
  focusSignal = null,
  project,
  routeConfig,
  onSaveRules,
  onOpenDrcClearance,
  onClose,
}) => {
  const [tab, setTab] = useState<'classes' | 'nets' | 'diffpairs' | 'matrix'>(initialTab);
  const [classes, setClasses] = useState<EagleNetClass[]>([]);
  const [classClearanceMatrix, setClassClearanceMatrix] = useState<Record<string, number>>({});
  const [selectedClassId, setSelectedClassId] = useState<number>(0);
  const [overrides, setOverrides] = useState<Record<string, EagleNetRuleOverride>>({});
  const [diffPairs, setDiffPairs] = useState<EagleDifferentialPair[]>([]);
  const [netSearch, setNetSearch] = useState('');

  // New Differential Pair form state
  const [newDpName, setNewDpName] = useState('');
  const [newDpPos, setNewDpPos] = useState('');
  const [newDpNeg, setNewDpNeg] = useState('');

  // "Kopírovat DO..." (Copy class VIA / Clearance / Matrix settings from one class to another or all)
  const [copyFromClassId, setCopyFromClassId] = useState<number>(0);
  const [copyToTarget, setCopyToTarget] = useState<string>('all');
  const [copyScope, setCopyScope] = useState<'via_and_rules' | 'via_only' | 'matrix_only'>('via_and_rules');
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const loadedClasses = getProjectNetClasses(project).map((c) => ({
      ...c,
      classType: inferNetClassType(c),
    }));
    setClasses(loadedClasses);
    // Focus first RF/Analog class if present when opening Classes tab
    const firstSpecialty = loadedClasses.find((c) => {
      const t = inferNetClassType(c);
      return t === 'rf-cpwg' || t === 'rf-microstrip' || t === 'analog-sensitive' || t === 'analog-power';
    });
    setSelectedClassId(firstSpecialty ? firstSpecialty.id : loadedClasses[0]?.id ?? 0);

    const clonedOverrides: Record<string, EagleNetRuleOverride> = {};
    for (const [k, v] of Object.entries(project.netRuleOverrides || {})) {
      if (v) clonedOverrides[k] = { ...v, signalName: v.signalName || k };
    }
    setOverrides(clonedOverrides);
    setClassClearanceMatrix({ ...(project.classClearanceMatrix || {}) });
    setDiffPairs(getProjectDiffPairs(project).map((dp) => ({ ...dp })));
    setTab(focusSignal ? 'nets' : initialTab);
    setNetSearch(focusSignal || '');
  }, [open, project, initialTab, focusSignal]);

  const allSignalNames = useMemo(() => {
    const set = new Set<string>();
    for (const s of project.board.signals) if (s.name) set.add(s.name);
    for (const n of project.schematic.nets) if (n.name) set.add(n.name);
    return Array.from(set).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }, [project.board.signals, project.schematic.nets]);

  const signalLengthMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const sig of project.board.signals) {
      map.set(sig.name, computeSignalCopperLengthMm(sig));
    }
    return map;
  }, [project.board.signals]);

  const previewProject = useMemo<EagleProject>(
    () => ({
      ...project,
      netClasses: classes,
      classClearanceMatrix,
      netRuleOverrides: overrides,
      diffPairs,
    }),
    [project, classes, classClearanceMatrix, overrides, diffPairs]
  );

  // Compute High-Speed length match groups summary
  const lengthGroups = useMemo(() => {
    const map = new Map<
      string,
      Array<{ signal: string; lengthMm: number; targetMm?: number; tolMm: number }>
    >();
    for (const sigName of allSignalNames) {
      const r = resolveSignalRules(previewProject, sigName, routeConfig);
      if (!r.lengthGroup && r.targetLengthMm === undefined) continue;
      const gName = r.lengthGroup || `Cíl: ${sigName}`;
      const list = map.get(gName) || [];
      list.push({
        signal: sigName,
        lengthMm: signalLengthMap.get(sigName) || 0,
        targetMm: r.targetLengthMm,
        tolMm: r.lengthToleranceMm,
      });
      map.set(gName, list);
    }
    return Array.from(map.entries());
  }, [allSignalNames, previewProject, routeConfig, signalLengthMap]);

  if (!open) return null;

  const filteredSignals = allSignalNames.filter((name) =>
    netSearch.trim() ? name.toLowerCase().includes(netSearch.trim().toLowerCase()) : true
  );

  const selectedClass = classes.find((c) => c.id === selectedClassId) || classes[0] || null;
  const selectedClassType: NetClassType = selectedClass ? inferNetClassType(selectedClass) : 'standard';

  const updateClass = (id: number, patch: Partial<EagleNetClass>) => {
    setClasses((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  };

  const changeClassType = (id: number, nextType: NetClassType) => {
    setClasses((prev) =>
      prev.map((c) => {
        if (c.id !== id) return c;
        const preset = createPresetNetClass(nextType, id);
        return {
          ...c,
          classType: nextType,
          // Hydrate sensible defaults when switching into RF or Analog so calculator & DRC work right away
          ...(nextType === 'rf-microstrip' || nextType === 'rf-cpwg'
            ? {
                noRightAngles: true,
                highSpeed: true,
                targetImpedanceOhm: c.targetImpedanceOhm ?? preset.targetImpedanceOhm,
                substrateEr: c.substrateEr ?? preset.substrateEr,
                substrateHeightMm: c.substrateHeightMm ?? preset.substrateHeightMm,
                copperThicknessMm: c.copperThicknessMm ?? preset.copperThicknessMm,
                maxVias: c.maxVias ?? 0,
                rfKeepoutClearanceMm: c.rfKeepoutClearanceMm ?? preset.rfKeepoutClearanceMm,
                referenceLayer: c.referenceLayer ?? preset.referenceLayer,
                ...(nextType === 'rf-cpwg'
                  ? {
                      coplanarGapMm: c.coplanarGapMm ?? preset.coplanarGapMm,
                      viaFenceEnabled: c.viaFenceEnabled ?? true,
                      viaFencePitchMm: c.viaFencePitchMm ?? preset.viaFencePitchMm,
                      viaFenceOffsetMm: c.viaFenceOffsetMm ?? preset.viaFenceOffsetMm,
                      viaFenceNet: c.viaFenceNet ?? 'GND',
                    }
                  : {}),
              }
            : {}),
          ...(nextType === 'analog-sensitive'
            ? {
                noRightAngles: true,
                maxVias: c.maxVias ?? 0,
                analogIsolationMm: c.analogIsolationMm ?? preset.analogIsolationMm,
                maxLengthMm: c.maxLengthMm ?? preset.maxLengthMm,
                guardTraceEnabled: c.guardTraceEnabled ?? true,
                guardTraceNet: c.guardTraceNet ?? 'AGND',
                guardTraceGapMm: c.guardTraceGapMm ?? preset.guardTraceGapMm,
                guardTraceWidthMm: c.guardTraceWidthMm ?? preset.guardTraceWidthMm,
              }
            : {}),
          ...(nextType === 'analog-power'
            ? {
                starGround: c.starGround ?? true,
                analogIsolationMm: c.analogIsolationMm ?? preset.analogIsolationMm,
                currentCapacityA: c.currentCapacityA ?? preset.currentCapacityA,
              }
            : {}),
          ...(nextType === 'power'
            ? {
                currentCapacityA: c.currentCapacityA ?? 1.0,
              }
            : {}),
        };
      })
    );
    setSelectedClassId(id);
  };

  const addPresetClass = (type: NetClassType) => {
    const nextId = classes.reduce((m, c) => Math.max(m, c.id), 0) + 1;
    const base = createPresetNetClass(type, nextId);
    const existingNames = new Set(classes.map((c) => c.name));
    let finalName = base.name;
    let suffix = 2;
    while (existingNames.has(finalName)) {
      finalName = `${base.name}_${suffix++}`;
    }
    const created: EagleNetClass = { ...base, id: nextId, name: finalName };
    setClasses((prev) => [...prev, created]);
    setSelectedClassId(nextId);
  };

  const deleteClass = (id: number) => {
    if (id === 0) return;
    setClasses((prev) => prev.filter((c) => c.id !== id));
    if (selectedClassId === id) setSelectedClassId(0);
    setClassClearanceMatrix((prev) => {
      const next: Record<string, number> = {};
      for (const [k, v] of Object.entries(prev)) {
        const [a, b] = k.split(':').map((n) => parseInt(n, 10));
        if (a !== id && b !== id) next[k] = v;
      }
      return next;
    });
    setOverrides((prev) => {
      const next = { ...prev };
      for (const key of Object.keys(next)) {
        if (next[key].netClassId === id) {
          next[key] = { ...next[key], netClassId: 0 };
        }
      }
      return next;
    });
  };

  const setClassPairClearance = (idA: number, idB: number, valueMm: number | null) => {
    if (idA === idB) {
      if (valueMm !== null && Number.isFinite(valueMm) && valueMm >= 0) {
        updateClass(idA, { clearanceMm: Number(valueMm.toFixed(4)) });
      }
      return;
    }
    const key = makeClassPairKey(idA, idB);
    setClassClearanceMatrix((prev) => {
      const next = { ...prev };
      if (valueMm === null || !Number.isFinite(valueMm) || valueMm <= 0) {
        delete next[key];
      } else {
        next[key] = Number(valueMm.toFixed(4));
      }
      return next;
    });
  };

  const handleCopyClassSettingsTo = (
    sourceId: number,
    targetSpec: string,
    scope: 'via_and_rules' | 'via_only' | 'matrix_only'
  ) => {
    const src = classes.find((c) => c.id === sourceId);
    if (!src) return;
    const targetIds =
      targetSpec === 'all'
        ? classes.filter((c) => c.id !== sourceId).map((c) => c.id)
        : [parseInt(targetSpec, 10)].filter((id) => Number.isFinite(id) && id !== sourceId);
    if (targetIds.length === 0) return;

    if (scope === 'via_only' || scope === 'via_and_rules') {
      setClasses((prev) =>
        prev.map((c) => {
          if (!targetIds.includes(c.id)) return c;
          if (scope === 'via_only') {
            return {
              ...c,
              viaDrillMm: src.viaDrillMm,
              viaDiameterMm: src.viaDiameterMm,
              maxVias: src.maxVias,
            };
          }
          return {
            ...c,
            viaDrillMm: src.viaDrillMm,
            viaDiameterMm: src.viaDiameterMm,
            maxVias: src.maxVias,
            widthMm: src.widthMm,
            padTransition: src.padTransition ? { ...src.padTransition } : undefined,
            clearanceMm: src.clearanceMm,
            allowedLayers: src.allowedLayers,
            routingLayers: src.routingLayers ? [...src.routingLayers] : undefined,
            noRightAngles: src.noRightAngles,
          };
        })
      );
    }

    if (scope === 'matrix_only' || scope === 'via_and_rules') {
      setClassClearanceMatrix((prev) => {
        const next = { ...prev };
        for (const tId of targetIds) {
          for (const other of classes) {
            if (other.id === tId) continue;
            const srcOtherId = other.id === sourceId ? sourceId : other.id;
            const srcVal =
              srcOtherId === sourceId
                ? src.clearanceMm
                : prev[makeClassPairKey(sourceId, srcOtherId)];
            const dstKey = makeClassPairKey(tId, other.id);
            if (srcVal !== undefined && Number.isFinite(srcVal) && srcVal > 0) {
              next[dstKey] = Number(srcVal.toFixed(4));
            } else if (scope === 'matrix_only') {
              delete next[dstKey];
            }
          }
        }
        return next;
      });
    }

    const targetLabel =
      targetSpec === 'all'
        ? `všech ${targetIds.length} ostatních tříd`
        : `${targetIds[0]}: ${classes.find((c) => c.id === targetIds[0])?.name || ''}`;
    setCopyFeedback(`Zkopírováno z "${src.id}: ${src.name}" do ${targetLabel}`);
    window.setTimeout(() => setCopyFeedback(null), 3200);
  };

  const updateNetOverride = (signalName: string, patch: Partial<EagleNetRuleOverride>) => {
    setOverrides((prev) => {
      const existing = prev[signalName] || { signalName };
      const merged: EagleNetRuleOverride = { ...existing, ...patch, signalName };
      (Object.keys(merged) as Array<keyof EagleNetRuleOverride>).forEach((k) => {
        if (merged[k] === undefined || merged[k] === '') {
          delete merged[k];
        }
      });
      return { ...prev, [signalName]: merged };
    });
  };

  const resetNetOverride = (signalName: string) => {
    setOverrides((prev) => {
      const next = { ...prev };
      delete next[signalName];
      return next;
    });
  };

  const handleAddDiffPair = () => {
    if (!newDpPos || !newDpNeg || newDpPos === newDpNeg) return;
    const baseName =
      newDpName.trim() ||
      newDpPos.replace(/(_DP|_P|_POS|\+|P)$/i, '') ||
      `${newDpPos}_${newDpNeg}`;
    const dp: EagleDifferentialPair = {
      id: `dp_${Date.now().toString(36)}`,
      name: baseName,
      posSignal: newDpPos,
      negSignal: newDpNeg,
      widthMm: 0.254,
      gapMm: 0.2,
      maxSkewMm: 0.5,
      allowedLayers: 'both',
      noRightAngles: true,
      viaDrillMm: 0.3,
      viaDiameterMm: 0.65,
    };
    setDiffPairs((prev) => [...prev, dp]);
    setNewDpName('');
    setNewDpPos('');
    setNewDpNeg('');
  };

  const handleAutoDetectPairs = () => {
    const detected = autoDetectDifferentialPairs(allSignalNames, diffPairs);
    if (detected.length > 0) {
      setDiffPairs((prev) => [...prev, ...detected]);
    }
  };

  const updateDiffPair = (id: string, patch: Partial<EagleDifferentialPair>) => {
    setDiffPairs((prev) => prev.map((dp) => (dp.id === id ? { ...dp, ...patch } : dp)));
  };

  const deleteDiffPair = (id: string) => {
    setDiffPairs((prev) => prev.filter((dp) => dp.id !== id));
  };

  const handleSave = () => {
    onSaveRules({
      netClasses: classes,
      classClearanceMatrix,
      netRuleOverrides: overrides,
      diffPairs,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
      <div className="w-full max-w-6xl bg-[#1A1E25] border border-[#343C4A] rounded-lg shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#14171D] border-b border-[#2A303C] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Sliders className="w-4 h-4 text-[#58A6FF]" />
            <div>
              <h2 className="font-display text-sm font-semibold text-white">
                EAGLE Net Classes &amp; Pravidla tras — RF (50Ω / CPWG), Analog (Guard / Star-GND) &amp; Diff Pairs
              </h2>
              <p className="text-[11px] text-[#8B95A5]">
                Definujte VF impedanční vedení s Via Fence, citlivý nízkošumový analog s Guard Trace, hvězdicové napájení, vrstvy i diferenciální páry pro AutoRouter a DRC
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1 text-[#8B95A5] hover:text-white rounded hover:bg-[#252A34]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-2.5 bg-[#171B22] border-b border-[#2A303C] flex items-center gap-1">
          <button
            onClick={() => setTab('nets')}
            className={`px-3 py-1.5 text-xs font-medium rounded-t border-t border-x transition-colors flex items-center gap-1.5 ${
              tab === 'nets'
                ? 'bg-[#1A1E25] border-[#343C4A] text-white'
                : 'bg-transparent border-transparent text-[#8B95A5] hover:text-white'
            }`}
          >
            <Zap className="w-3.5 h-3.5 text-amber-400" />
            Pravidla pro sítě / trasy ({allSignalNames.length})
          </button>
          <button
            onClick={() => setTab('classes')}
            className={`px-3 py-1.5 text-xs font-medium rounded-t border-t border-x transition-colors flex items-center gap-1.5 ${
              tab === 'classes'
                ? 'bg-[#1A1E25] border-[#343C4A] text-white'
                : 'bg-transparent border-transparent text-[#8B95A5] hover:text-white'
            }`}
          >
            <Radio className="w-3.5 h-3.5 text-fuchsia-400" />
            Třídy sítí — RF / Analog / Power ({classes.length})
          </button>
          <button
            onClick={() => setTab('matrix')}
            className={`px-3 py-1.5 text-xs font-medium rounded-t border-t border-x transition-colors flex items-center gap-1.5 ${
              tab === 'matrix'
                ? 'bg-[#1A1E25] border-[#343C4A] text-white'
                : 'bg-transparent border-transparent text-[#8B95A5] hover:text-white'
            }`}
          >
            <Grid3X3 className="w-3.5 h-3.5 text-amber-400" />
            Matice rozestupů (CLASS × CLASS)
            {Object.keys(classClearanceMatrix).length > 0 && (
              <span className="ml-0.5 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 font-mono-cad text-[10px]">
                {Object.keys(classClearanceMatrix).length}
              </span>
            )}
          </button>
          <button
            onClick={() => setTab('diffpairs')}
            className={`px-3 py-1.5 text-xs font-medium rounded-t border-t border-x transition-colors flex items-center gap-1.5 ${
              tab === 'diffpairs'
                ? 'bg-[#1A1E25] border-[#343C4A] text-white'
                : 'bg-transparent border-transparent text-[#8B95A5] hover:text-white'
            }`}
          >
            <GitFork className="w-3.5 h-3.5 text-emerald-400" />
            Diferenciální páry &amp; High-Speed ({diffPairs.length})
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-4 text-xs">
          {/* TAB 1: PER-SIGNAL RULES */}
          {tab === 'nets' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="relative flex-1 min-w-[220px] max-w-sm">
                  <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={netSearch}
                    onChange={(e) => setNetSearch(e.target.value)}
                    placeholder="Filtrovat signál (např. RF_ANT, IN_L, AGND, VBUS_5V)..."
                    className="w-full bg-[#14171D] border border-[#343B47] rounded pl-8 pr-3 py-1.5 text-xs text-white font-mono-cad focus:outline-none focus:border-[#2E7DDF]"
                  />
                </div>
                <div className="text-[11px] text-[#8B95A5]">
                  Přiřaďte signálu <strong className="text-fuchsia-300">RF</strong> nebo <strong className="text-violet-300">Analog</strong> třídu, nebo upravte šířku, vrstvu a limity přímo v tabulce.
                </div>
              </div>

              <p className="text-[11px] text-[#9AA5B4]">Přechody rozšiřují měď na koncích přímých tras u padů a prokovů. Při kolizi zůstane přímé napojení (DRC upozornění). Výrobní geometrii exportujte jako Gerber; externí EAGLE vlastní přechody nevykreslí.</p>
              <div className="border border-[#2E3542] rounded overflow-x-auto bg-[#14171D]">
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead>
                    <tr className="bg-[#1C212A] border-b border-[#2E3542] text-[#9AA5B4] uppercase tracking-wider text-[10px]">
                      <th className="px-2.5 py-2">Signál</th>
                      <th className="px-2 py-2">Třída (Class)</th>
                      <th className="px-2 py-2">Šířka (mm)</th>
                      <th className="px-2 py-2">Vrstva</th>
                      <th className="px-2 py-2 text-center">Bez 90°</th>
                      <th className="px-2 py-2">Max Via</th>
                      <th className="px-2 py-2">Max / HS Délka</th>
                      <th className="px-2 py-2 text-right">Aktuálně</th>
                      <th className="px-2 py-2"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#252B36]">
                    {filteredSignals.map((sigName) => {
                      const resolved = resolveSignalRules(previewProject, sigName, routeConfig);
                      const ov = overrides[sigName];
                      const curLen = signalLengthMap.get(sigName) || 0;
                      const typeMeta = NET_CLASS_TYPE_META[resolved.classType];
                      const isSpecialty = resolved.classType !== 'standard';
                      const calcZ0 = computeClassCalculatedImpedanceOhm({
                        classType: resolved.classType,
                        widthMm: resolved.widthMm,
                        substrateHeightMm: resolved.substrateHeightMm,
                        substrateEr: resolved.substrateEr,
                        copperThicknessMm: resolved.copperThicknessMm,
                        coplanarGapMm: resolved.coplanarGapMm,
                      });
                      return (
                        <tr
                          key={sigName}
                          className={`hover:bg-[#1D232E] ${
                            focusSignal === sigName ? 'bg-[#1D2D44]/60' : ''
                          }`}
                        >
                          <td className="px-2.5 py-1.5 font-mono-cad font-semibold text-white whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <span>{sigName}</span>
                              {isSpecialty && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedClassId(resolved.netClassId);
                                    setTab('classes');
                                  }}
                                  title={`${typeMeta.label}${calcZ0 ? ` — Z₀ ≈ ${calcZ0.toFixed(1)} Ω` : ''} (kliknutím upravíte parametry třídy)`}
                                  className={`px-1 py-0.2 border rounded text-[9px] hover:brightness-125 ${typeMeta.badgeColor}`}
                                >
                                  {typeMeta.shortBadge}
                                  {calcZ0 ? ` ${Math.round(calcZ0)}Ω` : ''}
                                </button>
                              )}
                              {resolved.diffPair && (
                                <span
                                  title={`Diferenciální pár: ${resolved.diffPair.name}`}
                                  className="px-1 py-0.2 bg-emerald-900/60 border border-emerald-600/50 text-emerald-300 rounded text-[9px]"
                                >
                                  DIFF {resolved.diffPairRole === 'pos' ? '+' : '-'}
                                </span>
                              )}
                            </div>
                          </td>

                          <td className="px-2 py-1.5">
                            <select
                              value={resolved.netClassId}
                              onChange={(e) =>
                                updateNetOverride(sigName, { netClassId: parseInt(e.target.value, 10) })
                              }
                              className="bg-[#181D26] border border-[#343C4A] rounded px-1.5 py-1 text-white font-mono-cad text-[11px]"
                            >
                              {classes.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.id}: {c.name}
                                </option>
                              ))}
                            </select>
                          </td>

                          <td className="px-2 py-1.5">
                            <input
                              type="number"
                              step="0.02"
                              min="0.1"
                              max="10"
                              value={ov?.widthMm ?? resolved.widthMm}
                              onChange={(e) => {
                                const v = parseFloat(e.target.value);
                                if (Number.isFinite(v) && v >= 0.08 && v <= 10) {
                                  updateNetOverride(sigName, { widthMm: v });
                                }
                              }}
                              className={`w-16 bg-[#181D26] border rounded px-1.5 py-1 font-mono-cad text-[11px] ${
                                ov?.widthMm !== undefined
                                  ? 'border-amber-500/80 text-amber-200 font-semibold'
                                  : 'border-[#343C4A] text-white'
                              }`}
                            />
                          </td>

                          <td className="px-2 py-1.5">
                            {(() => {
                              const layerVal = encodeLayerSelect(
                                ov?.routingLayers ?? resolved.routingLayers,
                                ov?.allowedLayers ?? resolved.allowedLayers
                              );
                              return (
                                <select
                                  value={layerVal}
                                  onChange={(e) => {
                                    const dec = decodeLayerSelect(e.target.value);
                                    updateNetOverride(sigName, {
                                      allowedLayers: dec.allowedLayers,
                                      routingLayers: dec.routingLayers,
                                    });
                                  }}
                                  className={`bg-[#181D26] border rounded px-1.5 py-1 font-mono-cad text-[11px] ${
                                    layerVal === 'L1'
                                      ? 'border-red-500/70 text-red-300'
                                      : layerVal === 'L16'
                                        ? 'border-blue-500/70 text-blue-300'
                                        : layerVal !== 'all'
                                          ? 'border-amber-500/70 text-amber-200'
                                          : 'border-[#343C4A] text-[#C5CCD6]'
                                  }`}
                                >
                                  <option value="all">Vše aktivní</option>
                                  {ALL_COPPER_LAYERS.map((ln) => (
                                    <option key={ln} value={`L${ln}`}>
                                      Pouze {ln} {getCopperLayerName(ln)}
                                    </option>
                                  ))}
                                </select>
                              );
                            })()}
                          </td>

                          <td className="px-2 py-1.5 text-center">
                            <input
                              type="checkbox"
                              checked={resolved.noRightAngles}
                              onChange={(e) =>
                                updateNetOverride(sigName, { noRightAngles: e.target.checked })
                              }
                              title="Zakázat pravé 90° úhly — povolit jen 45° / 135° zkosení"
                              className="accent-emerald-500 cursor-pointer"
                            />
                          </td>

                          <td className="px-2 py-1.5">
                            <input
                              type="number"
                              step="1"
                              min="0"
                              max="50"
                              placeholder="∞"
                              value={ov?.maxVias ?? resolved.maxVias ?? ''}
                              onChange={(e) => {
                                const raw = e.target.value;
                                updateNetOverride(sigName, {
                                  maxVias: raw === '' ? undefined : Math.max(0, parseInt(raw, 10) || 0),
                                });
                              }}
                              title="Maximální povolený počet prokovů (0 = zakázány prokovy pro RF / Hi-Z)"
                              className="w-12 bg-[#181D26] border border-[#343C4A] rounded px-1.5 py-1 text-white font-mono-cad text-[11px]"
                            />
                          </td>

                          <td className="px-2 py-1.5">
                            <div className="flex items-center gap-1">
                              <input
                                type="number"
                                step="1"
                                min="1"
                                value={ov?.maxLengthMm ?? resolved.maxLengthMm ?? ''}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  updateNetOverride(sigName, {
                                    maxLengthMm: raw ? Math.max(1, parseFloat(raw)) : undefined,
                                  });
                                }}
                                placeholder="Max mm"
                                title="Maximální povolená délka trasy (např. citlivý vstup, XTAL, zpětná vazba)"
                                className="w-16 bg-[#181D26] border border-[#343C4A] rounded px-1.5 py-1 text-white font-mono-cad text-[10px]"
                              />
                              <input
                                type="text"
                                value={ov?.lengthGroup || ''}
                                onChange={(e) =>
                                  updateNetOverride(sigName, {
                                    lengthGroup: e.target.value.trim() || undefined,
                                    highSpeed: e.target.value.trim() ? true : ov?.highSpeed,
                                  })
                                }
                                placeholder="HS skup."
                                title="Sítě ve stejné HS skupině se automaticky délkově dorovnají meandry"
                                className="w-20 bg-[#181D26] border border-[#343C4A] rounded px-1.5 py-1 text-white font-mono-cad text-[10px]"
                              />
                            </div>
                          </td>

                          <td className="px-2 py-1.5 text-right font-mono-cad text-[#94A3B8] whitespace-nowrap">
                            {curLen > 0 ? `${curLen.toFixed(1)} mm` : '—'}
                          </td>

                          <td className="px-2 py-1.5 text-right">
                            {resolved.hasOverride && (
                              <button
                                onClick={() => resetNetOverride(sigName)}
                                title="Obnovit výchozí pravidla třídy"
                                className="p-1 text-[#8B95A5] hover:text-amber-300 rounded hover:bg-[#252B36]"
                              >
                                <RotateCcw className="w-3 h-3" />
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 2: NET CLASSES + RF & ANALOG PARAMETER INSPECTOR */}
          {tab === 'classes' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-[#9AA5B4]">
                  Kliknutím na řádek třídy otevřete níže detailní <strong className="text-white">RF / Analog kalkulátor &amp; parametry</strong> (impedance Z₀, Via Fence, Guard Trace, izolace, IPC-2221).
                </p>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    onClick={() => addPresetClass('rf-microstrip')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-fuchsia-950/70 hover:bg-fuchsia-900/70 border border-fuchsia-600/60 text-fuchsia-200 rounded text-[11px] font-medium"
                  >
                    <Radio className="w-3 h-3" />
                    + RF 50Ω μStrip
                  </button>
                  <button
                    onClick={() => addPresetClass('rf-cpwg')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-rose-950/70 hover:bg-rose-900/70 border border-rose-600/60 text-rose-200 rounded text-[11px] font-medium"
                  >
                    <Waves className="w-3 h-3" />
                    + RF 50Ω CPWG
                  </button>
                  <button
                    onClick={() => addPresetClass('analog-sensitive')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-violet-950/70 hover:bg-violet-900/70 border border-violet-600/60 text-violet-200 rounded text-[11px] font-medium"
                  >
                    <Shield className="w-3 h-3" />
                    + Analog Low-Noise
                  </button>
                  <button
                    onClick={() => addPresetClass('analog-power')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-teal-950/70 hover:bg-teal-900/70 border border-teal-600/60 text-teal-200 rounded text-[11px] font-medium"
                  >
                    <Zap className="w-3 h-3" />
                    + Star-GND / PA
                  </button>
                  <button
                    onClick={() => addPresetClass('standard')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#2E7DDF] hover:bg-[#3A8BEE] text-white rounded text-[11px] font-medium"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Standard
                  </button>
                </div>
              </div>

              <div className="border border-[#2E3542] rounded overflow-x-auto bg-[#14171D]">
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead>
                    <tr className="bg-[#1C212A] border-b border-[#2E3542] text-[#9AA5B4] uppercase tracking-wider text-[10px]">
                      <th className="px-2 py-2">#</th>
                      <th className="px-2 py-2">Název třídy</th>
                      <th className="px-2 py-2">Typ (Profil)</th>
                      <th className="px-2 py-2">Width (mm)</th>
                      <th className="px-2 py-2">Přechod na pad/via</th>
                      <th className="px-2 py-2">Clearance</th>
                      <th className="px-2 py-2">Vrstva</th>
                      <th className="px-2 py-2 text-center">Bez 90°</th>
                      <th className="px-2 py-2">RF / Analog Souhrn</th>
                      <th className="px-2 py-2"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#252B36]">
                    {classes.map((cls) => {
                      const cType = inferNetClassType(cls);
                      const meta = NET_CLASS_TYPE_META[cType];
                      const isSelected = selectedClass?.id === cls.id;
                      const calcZ0 = computeClassCalculatedImpedanceOhm({ ...cls, classType: cType });
                      return (
                        <tr
                          key={cls.id}
                          onClick={() => setSelectedClassId(cls.id)}
                          className={`cursor-pointer transition-colors ${
                            isSelected ? 'bg-[#1D2D44]/70' : 'hover:bg-[#1D232E]'
                          }`}
                        >
                          <td className="px-2 py-2 font-mono-cad text-[#8B95A5]">{cls.id}</td>
                          <td className="px-2 py-2">
                            <input
                              type="text"
                              value={cls.name}
                              disabled={cls.id === 0}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => updateClass(cls.id, { name: e.target.value })}
                              className="w-32 bg-[#181D26] border border-[#343C4A] disabled:opacity-60 rounded px-2 py-1 text-white font-mono-cad"
                            />
                          </td>
                          <td className="px-2 py-2">
                            <select
                              value={cType}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => changeClassType(cls.id, e.target.value as NetClassType)}
                              className="bg-[#181D26] border border-[#343C4A] rounded px-1.5 py-1 text-white text-[11px]"
                            >
                              {ALL_CLASS_TYPES.map((t) => (
                                <option key={t} value={t}>
                                  {NET_CLASS_TYPE_META[t].shortBadge} — {NET_CLASS_TYPE_META[t].label.split(' (')[0]}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-2 py-2">
                            <input
                              type="number"
                              step="0.02"
                              min="0.1"
                              max="10"
                              value={cls.widthMm}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) =>
                                updateClass(cls.id, { widthMm: Math.max(0.08, parseFloat(e.target.value) || 0.254) })
                              }
                              className="w-16 bg-[#181D26] border border-[#343C4A] rounded px-1.5 py-1 text-white font-mono-cad"
                            />
                          </td>
                          <td className="px-2 py-2">
                            <div className="flex flex-col gap-1 min-w-32" onClick={e => e.stopPropagation()}>
                              <select aria-label={`Přechod na pad/via – ${cls.name}`}
                                value={cls.padTransition?.style ?? 'direct'}
                                onChange={e => {
                                  const style = e.target.value;
                                  if (style === 'direct' || style === 'teardrop' || style === 'rounded' || style === 'taper')
                                    updateClass(cls.id, { padTransition: { ...(cls.padTransition ?? DEFAULT_PAD_TRANSITION), style } });
                                }}
                                className="bg-[#181D26] border border-[#343C4A] rounded px-1.5 py-1 text-white text-[11px]">
                                <option value="direct">Přímý</option>
                                <option value="teardrop">Kapkový (teardrop)</option>
                                <option value="rounded">Zaoblený</option>
                                <option value="taper">Lineární</option>
                              </select>
                              {cls.padTransition && cls.padTransition.style !== 'direct' && <label className="flex items-center gap-1 text-[#9AA5B4]">
                                Délka (mm)
                                <input aria-label={`Délka přechodu – ${cls.name}`} type="number" min="0.05" max="5" step="0.05"
                                  value={cls.padTransition.lengthMm}
                                  onChange={e => { const lengthMm = Number(e.target.value); if (lengthMm >= 0.05 && lengthMm <= 5 && cls.padTransition) updateClass(cls.id, { padTransition: { ...cls.padTransition, lengthMm } }); }}
                                  className="w-16 bg-[#181D26] border border-[#343C4A] rounded px-1 py-1 text-white" />
                              </label>}
                            </div>
                          </td>
                          <td className="px-2 py-2">
                            <input
                              type="number"
                              step="0.05"
                              min="0.1"
                              max="5"
                              value={cls.clearanceMm}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) =>
                                updateClass(cls.id, { clearanceMm: Math.max(0.1, parseFloat(e.target.value) || 0.2) })
                              }
                              className="w-14 bg-[#181D26] border border-[#343C4A] rounded px-1.5 py-1 text-white font-mono-cad"
                            />
                          </td>
                          <td className="px-2 py-2">
                            <select
                              value={encodeLayerSelect(cls.routingLayers, cls.allowedLayers)}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => {
                                const dec = decodeLayerSelect(e.target.value);
                                updateClass(cls.id, {
                                  allowedLayers: dec.allowedLayers,
                                  routingLayers: dec.routingLayers,
                                });
                              }}
                              className="bg-[#181D26] border border-[#343C4A] rounded px-1.5 py-1 text-white font-mono-cad"
                            >
                              <option value="all">Vše aktivní</option>
                              {ALL_COPPER_LAYERS.map((ln) => (
                                <option key={ln} value={`L${ln}`}>
                                  L{ln} {getCopperLayerName(ln)}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-2 py-2 text-center">
                            <input
                              type="checkbox"
                              checked={cls.noRightAngles}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => updateClass(cls.id, { noRightAngles: e.target.checked })}
                              className="accent-emerald-500 cursor-pointer"
                            />
                          </td>
                          <td className="px-2 py-2 font-mono-cad text-[10px]">
                            <div className="flex flex-wrap items-center gap-1">
                              <span className={`px-1.5 py-0.5 rounded border ${meta.badgeColor}`}>
                                {meta.shortBadge}
                              </span>
                              {calcZ0 !== null && (
                                <span className="text-fuchsia-200">
                                  Z₀≈{calcZ0.toFixed(1)}Ω{cls.targetImpedanceOhm ? `/${cls.targetImpedanceOhm}Ω` : ''}
                                </span>
                              )}
                              {cls.viaFenceEnabled && (
                                <span className="text-rose-300">ViaFence:{cls.viaFenceNet || 'GND'}</span>
                              )}
                              {cls.guardTraceEnabled && (
                                <span className="text-violet-300">Guard:{cls.guardTraceNet || 'AGND'}</span>
                              )}
                              {cls.starGround && <span className="text-teal-300">Star-GND</span>}
                              {cls.maxVias !== undefined && (
                                <span className="text-amber-300">MaxVia:{cls.maxVias}</span>
                              )}
                              {cls.maxLengthMm && (
                                <span className="text-sky-300">≤{cls.maxLengthMm}mm</span>
                              )}
                              {cls.currentCapacityA && (
                                <span className="text-amber-200">{cls.currentCapacityA}A</span>
                              )}
                            </div>
                          </td>
                          <td className="px-2 py-2 text-right">
                            {cls.id !== 0 && (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  deleteClass(cls.id);
                                }}
                                className="p-1 text-red-400 hover:bg-red-950/60 rounded"
                                title="Smazat třídu"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* SELECTED CLASS RF / ANALOG / IPC-2221 PARAMETER EDITOR & LIVE CALCULATOR */}
              {selectedClass && (
                <div className="bg-[#14171D] border border-[#343C4A] rounded-lg p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#252B36]">
                    <div className="flex items-center gap-2">
                      <Calculator className="w-4 h-4 text-[#58A6FF]" />
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono-cad font-semibold text-white text-xs">
                            Parametry třídy #{selectedClass.id}: {selectedClass.name}
                          </span>
                          <span className={`px-1.5 py-0.5 rounded border text-[10px] font-mono-cad ${NET_CLASS_TYPE_META[selectedClassType].badgeColor}`}>
                            {NET_CLASS_TYPE_META[selectedClassType].label}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#8B95A5] mt-0.5">
                          {NET_CLASS_TYPE_META[selectedClassType].description}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-3 text-[11px] font-mono-cad text-[#9AA5B4]">
                      <label className="flex items-center gap-1.5">
                        Via Drill:
                        <input
                          type="number"
                          step="0.05"
                          min="0.15"
                          max="2"
                          value={selectedClass.viaDrillMm}
                          onChange={(e) => {
                            const drill = Math.max(0.15, parseFloat(e.target.value) || 0.35);
                            updateClass(selectedClass.id, {
                              viaDrillMm: drill,
                              viaDiameterMm: Math.max(selectedClass.viaDiameterMm, Number((drill + 0.3).toFixed(2))),
                            });
                          }}
                          className="w-14 bg-[#181D26] border border-[#343C4A] rounded px-1.5 py-0.5 text-white"
                        />
                      </label>
                      <label className="flex items-center gap-1.5">
                        Via Dia:
                        <input
                          type="number"
                          step="0.05"
                          min="0.3"
                          max="3"
                          value={selectedClass.viaDiameterMm}
                          onChange={(e) =>
                            updateClass(selectedClass.id, {
                              viaDiameterMm: Math.max(selectedClass.viaDrillMm + 0.2, parseFloat(e.target.value) || 0.7),
                            })
                          }
                          className="w-14 bg-[#181D26] border border-[#343C4A] rounded px-1.5 py-0.5 text-white"
                        />
                      </label>
                    </div>
                  </div>

                  {/* RF MICROSTRIP / RF CPWG CALCULATOR & CONTROLS */}
                  {(selectedClassType === 'rf-microstrip' || selectedClassType === 'rf-cpwg') && (() => {
                    const targetZ0 = selectedClass.targetImpedanceOhm ?? 50;
                    const er = selectedClass.substrateEr ?? 4.4;
                    const h = selectedClass.substrateHeightMm ?? 0.21;
                    const t = selectedClass.copperThicknessMm ?? 0.035;
                    const gap = selectedClass.coplanarGapMm ?? 0.25;
                    const calcZ0 =
                      computeClassCalculatedImpedanceOhm({
                        classType: selectedClassType,
                        widthMm: selectedClass.widthMm,
                        substrateHeightMm: h,
                        substrateEr: er,
                        copperThicknessMm: t,
                        coplanarGapMm: gap,
                      }) ?? 50;
                    const idealWidth =
                      selectedClassType === 'rf-cpwg'
                        ? computeCpwgWidthMm(targetZ0, gap, h, er, t)
                        : computeMicrostripWidthMm(targetZ0, h, er, t);
                    const zErrPct = Math.abs((calcZ0 - targetZ0) / Math.max(1, targetZ0)) * 100;
                    const zOk = zErrPct <= 10;

                    return (
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        {/* Left: Live Impedance Calculator */}
                        <div className="bg-[#1A1F29] border border-fuchsia-800/40 rounded p-3 space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-semibold text-fuchsia-300 uppercase tracking-wide flex items-center gap-1.5">
                              <Radio className="w-3.5 h-3.5" />
                              Kalkulátor impedance ({selectedClassType === 'rf-cpwg' ? 'CPWG vlnovod' : 'Microstrip'})
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded font-mono-cad text-[11px] font-semibold border ${
                                zOk
                                  ? 'bg-emerald-950/70 border-emerald-600/60 text-emerald-300'
                                  : 'bg-amber-950/70 border-amber-600/60 text-amber-300'
                              }`}
                            >
                              Z₀ = {calcZ0.toFixed(1)} Ω {zOk ? '✓' : `(Δ ${zErrPct.toFixed(0)}%)`}
                            </span>
                          </div>

                          <div>
                            <label className="block text-[10px] text-[#8B95A5] mb-1">
                              Předvolba substrátu PCB (Stackup)
                            </label>
                            <select
                              value=""
                              onChange={(e) => {
                                const p = SUBSTRATE_PRESETS.find((x) => x.id === e.target.value);
                                if (!p) return;
                                const nextW =
                                  selectedClassType === 'rf-cpwg'
                                    ? computeCpwgWidthMm(targetZ0, gap, p.heightMm, p.er, p.copperThicknessMm)
                                    : computeMicrostripWidthMm(targetZ0, p.heightMm, p.er, p.copperThicknessMm);
                                updateClass(selectedClass.id, {
                                  substrateEr: p.er,
                                  substrateHeightMm: p.heightMm,
                                  copperThicknessMm: p.copperThicknessMm,
                                  widthMm: Number(nextW.toFixed(2)),
                                  referenceLayer: p.heightMm >= 0.7 ? 16 : 2,
                                });
                              }}
                              className="w-full bg-[#14171D] border border-[#343C4A] rounded px-2 py-1 text-white text-[11px]"
                            >
                              <option value="">Vybrat předvolbu substrátu (přepočítá šířku)...</option>
                              {SUBSTRATE_PRESETS.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.label}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                            <div>
                              <label className="block text-[10px] text-[#8B95A5] mb-0.5">Cílová Z₀ (Ω)</label>
                              <input
                                type="number"
                                step="5"
                                min="20"
                                max="150"
                                value={targetZ0}
                                onChange={(e) =>
                                  updateClass(selectedClass.id, {
                                    targetImpedanceOhm: Math.max(15, parseFloat(e.target.value) || 50),
                                  })
                                }
                                className="w-full bg-[#14171D] border border-[#343C4A] rounded px-2 py-1 text-white font-mono-cad"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] text-[#8B95A5] mb-0.5">Dielektrikum εr</label>
                              <input
                                type="number"
                                step="0.05"
                                min="1.5"
                                max="12"
                                value={er}
                                onChange={(e) =>
                                  updateClass(selectedClass.id, {
                                    substrateEr: Math.max(1.1, parseFloat(e.target.value) || 4.4),
                                  })
                                }
                                className="w-full bg-[#14171D] border border-[#343C4A] rounded px-2 py-1 text-white font-mono-cad"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] text-[#8B95A5] mb-0.5">Výška H (mm)</label>
                              <input
                                type="number"
                                step="0.05"
                                min="0.05"
                                max="3.2"
                                value={h}
                                onChange={(e) =>
                                  updateClass(selectedClass.id, {
                                    substrateHeightMm: Math.max(0.05, parseFloat(e.target.value) || 0.21),
                                  })
                                }
                                className="w-full bg-[#14171D] border border-[#343C4A] rounded px-2 py-1 text-white font-mono-cad"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] text-[#8B95A5] mb-0.5">Měď t (mm)</label>
                              <select
                                value={t}
                                onChange={(e) =>
                                  updateClass(selectedClass.id, {
                                    copperThicknessMm: parseFloat(e.target.value) || 0.035,
                                  })
                                }
                                className="w-full bg-[#14171D] border border-[#343C4A] rounded px-2 py-1 text-white font-mono-cad"
                              >
                                <option value={0.0175}>0.5 oz (0.018)</option>
                                <option value={0.035}>1 oz (0.035)</option>
                                <option value={0.07}>2 oz (0.070)</option>
                              </select>
                            </div>
                            {selectedClassType === 'rf-cpwg' && (
                              <div>
                                <label className="block text-[10px] text-[#8B95A5] mb-0.5">CPWG Mezera g (mm)</label>
                                <input
                                  type="number"
                                  step="0.02"
                                  min="0.1"
                                  max="2"
                                  value={gap}
                                  onChange={(e) =>
                                    updateClass(selectedClass.id, {
                                      coplanarGapMm: Math.max(0.08, parseFloat(e.target.value) || 0.25),
                                    })
                                  }
                                  className="w-full bg-[#14171D] border border-[#343C4A] rounded px-2 py-1 text-white font-mono-cad"
                                />
                              </div>
                            )}
                            <div>
                              <label className="block text-[10px] text-[#8B95A5] mb-0.5">Ref. GND vrstva</label>
                              <select
                                value={selectedClass.referenceLayer ?? 2}
                                onChange={(e) =>
                                  updateClass(selectedClass.id, {
                                    referenceLayer: parseInt(e.target.value, 10),
                                  })
                                }
                                className="w-full bg-[#14171D] border border-[#343C4A] rounded px-2 py-1 text-white font-mono-cad"
                              >
                                {ALL_COPPER_LAYERS.map((ln) => (
                                  <option key={ln} value={ln}>
                                    L{ln} {getCopperLayerName(ln)}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-1">
                            <span className="text-[11px] text-[#9AA5B4]">
                              Optimální šířka pro <strong className="text-white">{targetZ0} Ω</strong>:{' '}
                              <span className="font-mono-cad text-fuchsia-300 font-semibold">{idealWidth.toFixed(2)} mm</span>
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                updateClass(selectedClass.id, { widthMm: Number(idealWidth.toFixed(2)) })
                              }
                              className="px-2.5 py-1 bg-fuchsia-700 hover:bg-fuchsia-600 text-white rounded text-[11px] font-medium"
                            >
                              Aplikovat šířku ({idealWidth.toFixed(2)} mm)
                            </button>
                          </div>
                        </div>

                        {/* Right: RF Via Fence & Keepout Rules */}
                        <div className="bg-[#1A1F29] border border-rose-800/40 rounded p-3 space-y-3">
                          <span className="text-[11px] font-semibold text-rose-300 uppercase tracking-wide flex items-center gap-1.5">
                            <Waves className="w-3.5 h-3.5" />
                            AutoRouter &amp; DRC pravidla pro RF vedení
                          </span>

                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                            <div>
                              <label className="block text-[10px] text-[#8B95A5] mb-0.5">Max prokovů (Via)</label>
                              <input
                                type="number"
                                step="1"
                                min="0"
                                max="20"
                                value={selectedClass.maxVias ?? 0}
                                onChange={(e) =>
                                  updateClass(selectedClass.id, {
                                    maxVias: Math.max(0, parseInt(e.target.value, 10) || 0),
                                  })
                                }
                                className="w-full bg-[#14171D] border border-[#343C4A] rounded px-2 py-1 text-white font-mono-cad"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] text-[#8B95A5] mb-0.5">RF Keepout / 3W (mm)</label>
                              <input
                                type="number"
                                step="0.1"
                                min="0.2"
                                max="5"
                                value={selectedClass.rfKeepoutClearanceMm ?? 0.8}
                                onChange={(e) =>
                                  updateClass(selectedClass.id, {
                                    rfKeepoutClearanceMm: Math.max(0.15, parseFloat(e.target.value) || 0.8),
                                  })
                                }
                                className="w-full bg-[#14171D] border border-[#343C4A] rounded px-2 py-1 text-white font-mono-cad"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] text-[#8B95A5] mb-0.5">Max délka (mm)</label>
                              <input
                                type="number"
                                step="1"
                                min="1"
                                placeholder="Bez limitu"
                                value={selectedClass.maxLengthMm ?? ''}
                                onChange={(e) =>
                                  updateClass(selectedClass.id, {
                                    maxLengthMm: e.target.value ? Math.max(1, parseFloat(e.target.value)) : undefined,
                                  })
                                }
                                className="w-full bg-[#14171D] border border-[#343C4A] rounded px-2 py-1 text-white font-mono-cad"
                              />
                            </div>
                          </div>

                          <div className="pt-2 border-t border-[#2C3442] space-y-2">
                            <label className="flex items-center gap-2 text-xs text-white cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean(selectedClass.viaFenceEnabled)}
                                onChange={(e) =>
                                  updateClass(selectedClass.id, {
                                    viaFenceEnabled: e.target.checked,
                                    viaFencePitchMm: selectedClass.viaFencePitchMm ?? 2.5,
                                    viaFenceOffsetMm: selectedClass.viaFenceOffsetMm ?? 0.85,
                                    viaFenceNet: selectedClass.viaFenceNet ?? 'GND',
                                  })
                                }
                                className="accent-rose-500"
                              />
                              <span>Generovat automatický <strong>RF Via Fence</strong> (stínicí prokovy podél vedení)</span>
                            </label>

                            {selectedClass.viaFenceEnabled && (
                              <div className="grid grid-cols-3 gap-2 pl-5">
                                <div>
                                  <label className="block text-[10px] text-[#8B95A5] mb-0.5">Rozteč Pitch (mm)</label>
                                  <input
                                    type="number"
                                    step="0.25"
                                    min="1.0"
                                    max="10"
                                    value={selectedClass.viaFencePitchMm ?? 2.5}
                                    onChange={(e) =>
                                      updateClass(selectedClass.id, {
                                        viaFencePitchMm: Math.max(1.0, parseFloat(e.target.value) || 2.5),
                                      })
                                    }
                                    className="w-full bg-[#14171D] border border-[#343C4A] rounded px-2 py-1 text-white font-mono-cad"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[10px] text-[#8B95A5] mb-0.5">Odsazení (mm)</label>
                                  <input
                                    type="number"
                                    step="0.05"
                                    min="0.4"
                                    max="3"
                                    value={selectedClass.viaFenceOffsetMm ?? 0.85}
                                    onChange={(e) =>
                                      updateClass(selectedClass.id, {
                                        viaFenceOffsetMm: Math.max(0.4, parseFloat(e.target.value) || 0.85),
                                      })
                                    }
                                    className="w-full bg-[#14171D] border border-[#343C4A] rounded px-2 py-1 text-white font-mono-cad"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[10px] text-[#8B95A5] mb-0.5">Stínicí síť</label>
                                  <input
                                    type="text"
                                    value={selectedClass.viaFenceNet ?? 'GND'}
                                    onChange={(e) =>
                                      updateClass(selectedClass.id, { viaFenceNet: e.target.value.trim() || 'GND' })
                                    }
                                    className="w-full bg-[#14171D] border border-[#343C4A] rounded px-2 py-1 text-white font-mono-cad"
                                  />
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* ANALOG LOW-NOISE / HI-Z CONTROLS */}
                  {selectedClassType === 'analog-sensitive' && (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      <div className="bg-[#1A1F29] border border-violet-800/40 rounded p-3 space-y-3">
                        <span className="text-[11px] font-semibold text-violet-300 uppercase tracking-wide flex items-center gap-1.5">
                          <Shield className="w-3.5 h-3.5" />
                          Stínění citlivých signálů (Guard Trace)
                        </span>
                        <label className="flex items-center gap-2 text-xs text-white cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(selectedClass.guardTraceEnabled)}
                            onChange={(e) =>
                              updateClass(selectedClass.id, {
                                guardTraceEnabled: e.target.checked,
                                guardTraceNet: selectedClass.guardTraceNet ?? 'AGND',
                                guardTraceGapMm: selectedClass.guardTraceGapMm ?? 0.25,
                                guardTraceWidthMm: selectedClass.guardTraceWidthMm ?? 0.25,
                              })
                            }
                            className="accent-violet-500"
                          />
                          <span>AutoRouter automaticky obklopí trasu <strong>Guard Trace</strong> vodiči</span>
                        </label>
                        {selectedClass.guardTraceEnabled && (
                          <div className="grid grid-cols-3 gap-2 pl-5">
                            <div>
                              <label className="block text-[10px] text-[#8B95A5] mb-0.5">Guard síť</label>
                              <input
                                type="text"
                                value={selectedClass.guardTraceNet ?? 'AGND'}
                                onChange={(e) =>
                                  updateClass(selectedClass.id, { guardTraceNet: e.target.value.trim() || 'AGND' })
                                }
                                className="w-full bg-[#14171D] border border-[#343C4A] rounded px-2 py-1 text-white font-mono-cad"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] text-[#8B95A5] mb-0.5">Mezera Gap (mm)</label>
                              <input
                                type="number"
                                step="0.05"
                                min="0.15"
                                max="2"
                                value={selectedClass.guardTraceGapMm ?? 0.25}
                                onChange={(e) =>
                                  updateClass(selectedClass.id, {
                                    guardTraceGapMm: Math.max(0.15, parseFloat(e.target.value) || 0.25),
                                  })
                                }
                                className="w-full bg-[#14171D] border border-[#343C4A] rounded px-2 py-1 text-white font-mono-cad"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] text-[#8B95A5] mb-0.5">Šířka Guard (mm)</label>
                              <input
                                type="number"
                                step="0.05"
                                min="0.15"
                                max="1"
                                value={selectedClass.guardTraceWidthMm ?? 0.25}
                                onChange={(e) =>
                                  updateClass(selectedClass.id, {
                                    guardTraceWidthMm: Math.max(0.15, parseFloat(e.target.value) || 0.25),
                                  })
                                }
                                className="w-full bg-[#14171D] border border-[#343C4A] rounded px-2 py-1 text-white font-mono-cad"
                              />
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="bg-[#1A1F29] border border-[#2C3442] rounded p-3 space-y-3">
                        <span className="text-[11px] font-semibold text-sky-300 uppercase tracking-wide flex items-center gap-1.5">
                          <Activity className="w-3.5 h-3.5" />
                          Izolace &amp; omezení pro Hi-Z / Audio / XTAL
                        </span>
                        <div className="grid grid-cols-3 gap-2">
                          <div>
                            <label className="block text-[10px] text-[#8B95A5] mb-0.5">Izolace (mm)</label>
                            <input
                              type="number"
                              step="0.1"
                              min="0.2"
                              max="5"
                              value={selectedClass.analogIsolationMm ?? 0.85}
                              onChange={(e) =>
                                updateClass(selectedClass.id, {
                                  analogIsolationMm: Math.max(0.2, parseFloat(e.target.value) || 0.85),
                                })
                              }
                              className="w-full bg-[#14171D] border border-[#343C4A] rounded px-2 py-1 text-white font-mono-cad"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-[#8B95A5] mb-0.5">Max délka (mm)</label>
                            <input
                              type="number"
                              step="2"
                              min="2"
                              max="500"
                              value={selectedClass.maxLengthMm ?? 30}
                              onChange={(e) =>
                                updateClass(selectedClass.id, {
                                  maxLengthMm: e.target.value ? Math.max(2, parseFloat(e.target.value)) : undefined,
                                })
                              }
                              className="w-full bg-[#14171D] border border-[#343C4A] rounded px-2 py-1 text-white font-mono-cad"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-[#8B95A5] mb-0.5">Max prokovů</label>
                            <input
                              type="number"
                              step="1"
                              min="0"
                              max="20"
                              value={selectedClass.maxVias ?? 0}
                              onChange={(e) =>
                                updateClass(selectedClass.id, {
                                  maxVias: Math.max(0, parseInt(e.target.value, 10) || 0),
                                })
                              }
                              className="w-full bg-[#14171D] border border-[#343C4A] rounded px-2 py-1 text-white font-mono-cad"
                            />
                          </div>
                        </div>
                        <p className="text-[10px] text-[#8B95A5]">
                          AutoRouter vede citlivý analog před digitálními spoji, udrží digitální vodiče v odstupu ≥{' '}
                          <span className="font-mono-cad text-white">{selectedClass.analogIsolationMm ?? 0.85} mm</span> a DRC hlídá maximální délku i počet prokovů.
                        </p>
                      </div>
                    </div>
                  )}

                  {/* POWER / ANALOG-POWER IPC-2221 & STAR-GROUND CONTROLS */}
                  {(selectedClassType === 'power' || selectedClassType === 'analog-power') && (() => {
                    const currA = selectedClass.currentCapacityA ?? 1.0;
                    const t = selectedClass.copperThicknessMm ?? 0.035;
                    const reqExtW = computeIpc2221WidthMm(currA, 10, t, false);
                    const reqIntW = computeIpc2221WidthMm(currA, 10, t, true);
                    const curMaxExtA = computeIpc2221MaxCurrentA(selectedClass.widthMm, 10, t, false);
                    const widthOk = selectedClass.widthMm + 0.01 >= reqExtW;

                    return (
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        <div className="bg-[#1A1F29] border border-amber-800/40 rounded p-3 space-y-2.5">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-semibold text-amber-300 uppercase tracking-wide flex items-center gap-1.5">
                              <Zap className="w-3.5 h-3.5" />
                              IPC-2221 Proudová zatížitelnost (ΔT = 10°C)
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded font-mono-cad text-[10px] border ${
                                widthOk
                                  ? 'bg-emerald-950/70 border-emerald-600/60 text-emerald-300'
                                  : 'bg-amber-950/70 border-amber-600/60 text-amber-300'
                              }`}
                            >
                              Kapacita {selectedClass.widthMm}mm ≈ {curMaxExtA} A
                            </span>
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="block text-[10px] text-[#8B95A5] mb-0.5">Cílový proud (A)</label>
                              <input
                                type="number"
                                step="0.2"
                                min="0.1"
                                max="20"
                                value={currA}
                                onChange={(e) =>
                                  updateClass(selectedClass.id, {
                                    currentCapacityA: Math.max(0.05, parseFloat(e.target.value) || 1.0),
                                  })
                                }
                                className="w-full bg-[#14171D] border border-[#343C4A] rounded px-2 py-1 text-white font-mono-cad"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] text-[#8B95A5] mb-0.5">Tloušťka mědi</label>
                              <select
                                value={t}
                                onChange={(e) =>
                                  updateClass(selectedClass.id, {
                                    copperThicknessMm: parseFloat(e.target.value) || 0.035,
                                  })
                                }
                                className="w-full bg-[#14171D] border border-[#343C4A] rounded px-2 py-1 text-white font-mono-cad"
                              >
                                <option value={0.035}>1 oz (35 μm)</option>
                                <option value={0.07}>2 oz (70 μm)</option>
                              </select>
                            </div>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[11px] pt-1">
                            <span className="text-[#9AA5B4] font-mono-cad">
                              Min: vnější <strong className="text-white">{reqExtW.toFixed(2)} mm</strong> · vnitřní{' '}
                              <strong className="text-amber-200">{reqIntW.toFixed(2)} mm</strong>
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                updateClass(selectedClass.id, { widthMm: Number(reqExtW.toFixed(2)) })
                              }
                              className="px-2.5 py-1 bg-amber-700 hover:bg-amber-600 text-white rounded text-[11px] font-medium shrink-0"
                            >
                              Nastavit {reqExtW.toFixed(2)} mm
                            </button>
                          </div>
                        </div>

                        {selectedClassType === 'analog-power' && (
                          <div className="bg-[#1A1F29] border border-teal-800/40 rounded p-3 space-y-2.5">
                            <span className="text-[11px] font-semibold text-teal-300 uppercase tracking-wide flex items-center gap-1.5">
                              <Layers className="w-3.5 h-3.5" />
                              Analogové napájení &amp; Star-Ground
                            </span>
                            <label className="flex items-center gap-2 text-xs text-white cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean(selectedClass.starGround)}
                                onChange={(e) => updateClass(selectedClass.id, { starGround: e.target.checked })}
                                className="accent-teal-500"
                              />
                              <span>Hvězdicová topologie (Star-Ground / oddělený analogový return)</span>
                            </label>
                            <div className="max-w-[200px]">
                              <label className="block text-[10px] text-[#8B95A5] mb-0.5">
                                Izolace od digitálních tras (mm)
                              </label>
                              <input
                                type="number"
                                step="0.1"
                                min="0.2"
                                max="4"
                                value={selectedClass.analogIsolationMm ?? 0.6}
                                onChange={(e) =>
                                  updateClass(selectedClass.id, {
                                    analogIsolationMm: Math.max(0.2, parseFloat(e.target.value) || 0.6),
                                  })
                                }
                                className="w-full bg-[#14171D] border border-[#343C4A] rounded px-2 py-1 text-white font-mono-cad"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* STANDARD / HIGH-SPEED SIMPLE SUMMARY */}
                  {(selectedClassType === 'standard' || selectedClassType === 'high-speed') && (
                    <div className="flex flex-wrap items-center gap-4 text-[11px] text-[#9AA5B4]">
                      <label className="flex items-center gap-2 text-white cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(selectedClass.highSpeed)}
                          onChange={(e) => updateClass(selectedClass.id, { highSpeed: e.target.checked })}
                          className="accent-sky-500"
                        />
                        Prioritní High-Speed routování
                      </label>
                      <label className="flex items-center gap-1.5">
                        Tolerance srovnání délek (±mm):
                        <input
                          type="number"
                          step="0.1"
                          min="0.05"
                          max="10"
                          value={selectedClass.lengthToleranceMm ?? 0.5}
                          onChange={(e) =>
                            updateClass(selectedClass.id, {
                              lengthToleranceMm: Math.max(0.05, parseFloat(e.target.value) || 0.5),
                            })
                          }
                          className="w-16 bg-[#181D26] border border-[#343C4A] rounded px-1.5 py-0.5 text-white font-mono-cad"
                        />
                      </label>
                      <span className="text-[#64748B]">
                        Tip: Pro VF vysílače nebo audio předzesilovače přepněte <strong>Typ (Profil)</strong> výše na RF Microstrip, RF CPWG nebo Analog Low-Noise.
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: DIFFERENTIAL PAIRS & HIGH-SPEED LENGTH MATCHING */}
          {tab === 'diffpairs' && (
            <div className="space-y-4">
              {/* Differential Pairs Section */}
              <div className="bg-[#14171D] border border-[#2A303C] rounded p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-emerald-300 uppercase tracking-wide flex items-center gap-1.5">
                      <GitFork className="w-3.5 h-3.5" />
                      Diferenciální páry (Coupled Routing + Auto Length Matching)
                    </h3>
                    <p className="text-[11px] text-[#8B95A5] mt-0.5">
                      AutoRouter táhne oba vodiče těsně paralelně vedle sebe s přesnou mezerou (Gap), bez 90° rohů, a kratší trasu automaticky dorovná 45° meandry do povolené tolerance ΔL.
                    </p>
                  </div>
                  <button
                    onClick={handleAutoDetectPairs}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#1E2A3A] hover:bg-[#27384E] border border-[#3B5980] text-sky-200 rounded text-xs font-medium shrink-0"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                    Auto-detekce (_P/_N, _DP/_DM)
                  </button>
                </div>

                {/* Add new pair bar */}
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 bg-[#1A1F29] border border-[#2C3442] rounded p-2.5">
                  <input
                    type="text"
                    value={newDpName}
                    onChange={(e) => setNewDpName(e.target.value)}
                    placeholder="Název páru (např. USB_90R)"
                    className="bg-[#14171D] border border-[#343C4A] rounded px-2 py-1 text-white font-mono-cad text-xs"
                  />
                  <select
                    value={newDpPos}
                    onChange={(e) => setNewDpPos(e.target.value)}
                    className="bg-[#14171D] border border-[#343C4A] rounded px-2 py-1 text-white font-mono-cad text-xs"
                  >
                    <option value="">Signál + (P)...</option>
                    {allSignalNames.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                  <select
                    value={newDpNeg}
                    onChange={(e) => setNewDpNeg(e.target.value)}
                    className="bg-[#14171D] border border-[#343C4A] rounded px-2 py-1 text-white font-mono-cad text-xs"
                  >
                    <option value="">Signál - (N)...</option>
                    {allSignalNames
                      .filter((s) => s !== newDpPos)
                      .map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                  </select>
                  <button
                    onClick={handleAddDiffPair}
                    disabled={!newDpPos || !newDpNeg || newDpPos === newDpNeg}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-1 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white rounded font-medium text-xs"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Přidat pár
                  </button>
                </div>

                {/* Existing Differential Pairs table */}
                {diffPairs.length === 0 ? (
                  <div className="text-center py-6 text-[#8B95A5]">
                    Zatím není definován žádný diferenciální pár. Použijte tlačítko <strong>Auto-detekce</strong> nebo vyberte dva signály výše.
                  </div>
                ) : (
                  <div className="border border-[#2E3542] rounded overflow-x-auto">
                    <table className="w-full text-left border-collapse text-[11px]">
                      <thead>
                        <tr className="bg-[#1C212A] border-b border-[#2E3542] text-[#9AA5B4] uppercase text-[10px]">
                          <th className="px-2.5 py-2">Pár</th>
                          <th className="px-2 py-2">Signály (P / N)</th>
                          <th className="px-2 py-2">Width (mm)</th>
                          <th className="px-2 py-2">Gap (mm)</th>
                          <th className="px-2 py-2">Max ΔL (mm)</th>
                          <th className="px-2 py-2">Vrstva</th>
                          <th className="px-2 py-2 text-center">Bez 90°</th>
                          <th className="px-2 py-2 text-right">Měření (P / N / ΔL)</th>
                          <th className="px-2 py-2"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#252B36]">
                        {diffPairs.map((dp) => {
                          const lenP = signalLengthMap.get(dp.posSignal) || 0;
                          const lenN = signalLengthMap.get(dp.negSignal) || 0;
                          const skew = Math.abs(lenP - lenN);
                          const hasBoth = lenP > 0 && lenN > 0;
                          const skewOk = !hasBoth || skew <= dp.maxSkewMm + 0.05;
                          return (
                            <tr key={dp.id} className="hover:bg-[#1D232E]">
                              <td className="px-2.5 py-2 font-mono-cad font-semibold text-emerald-300">
                                {dp.name}
                              </td>
                              <td className="px-2 py-2 font-mono-cad text-white whitespace-nowrap">
                                <span className="text-sky-300">{dp.posSignal}</span>
                                <span className="text-[#64748B] mx-1">/</span>
                                <span className="text-amber-300">{dp.negSignal}</span>
                              </td>
                              <td className="px-2 py-2">
                                <input
                                  type="number"
                                  step="0.02"
                                  min="0.1"
                                  max="2"
                                  value={dp.widthMm}
                                  onChange={(e) =>
                                    updateDiffPair(dp.id, {
                                      widthMm: Math.max(0.1, parseFloat(e.target.value) || 0.254),
                                    })
                                  }
                                  className="w-16 bg-[#181D26] border border-[#343C4A] rounded px-1.5 py-1 text-white font-mono-cad"
                                />
                              </td>
                              <td className="px-2 py-2">
                                <input
                                  type="number"
                                  step="0.02"
                                  min="0.1"
                                  max="2"
                                  value={dp.gapMm}
                                  onChange={(e) =>
                                    updateDiffPair(dp.id, {
                                      gapMm: Math.max(0.1, parseFloat(e.target.value) || 0.2),
                                    })
                                  }
                                  className="w-16 bg-[#181D26] border border-[#343C4A] rounded px-1.5 py-1 text-white font-mono-cad"
                                />
                              </td>
                              <td className="px-2 py-2">
                                <input
                                  type="number"
                                  step="0.1"
                                  min="0.05"
                                  max="10"
                                  value={dp.maxSkewMm}
                                  onChange={(e) =>
                                    updateDiffPair(dp.id, {
                                      maxSkewMm: Math.max(0.05, parseFloat(e.target.value) || 0.5),
                                    })
                                  }
                                  className="w-16 bg-[#181D26] border border-[#343C4A] rounded px-1.5 py-1 text-white font-mono-cad"
                                />
                              </td>
                              <td className="px-2 py-2">
                                <select
                                  value={encodeLayerSelect(dp.routingLayers, dp.allowedLayers)}
                                  onChange={(e) => {
                                    const dec = decodeLayerSelect(e.target.value);
                                    updateDiffPair(dp.id, {
                                      allowedLayers: dec.allowedLayers,
                                      routingLayers: dec.routingLayers,
                                    });
                                  }}
                                  className="bg-[#181D26] border border-[#343C4A] rounded px-1.5 py-1 text-white font-mono-cad"
                                >
                                  <option value="all">Vše aktivní</option>
                                  {ALL_COPPER_LAYERS.map((ln) => (
                                    <option key={ln} value={`L${ln}`}>
                                      Pouze {ln} {getCopperLayerName(ln)}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td className="px-2 py-2 text-center">
                                <input
                                  type="checkbox"
                                  checked={dp.noRightAngles}
                                  onChange={(e) =>
                                    updateDiffPair(dp.id, { noRightAngles: e.target.checked })
                                  }
                                  className="accent-emerald-500 cursor-pointer"
                                />
                              </td>
                              <td className="px-2 py-2 text-right font-mono-cad whitespace-nowrap">
                                {hasBoth ? (
                                  <span className={skewOk ? 'text-emerald-300' : 'text-amber-300'}>
                                    {lenP.toFixed(1)} / {lenN.toFixed(1)} mm (Δ{skew.toFixed(2)})
                                  </span>
                                ) : (
                                  <span className="text-[#64748B]">nenaroutováno</span>
                                )}
                              </td>
                              <td className="px-2 py-2 text-right">
                                <button
                                  onClick={() => deleteDiffPair(dp.id)}
                                  className="p-1 text-red-400 hover:bg-red-950/60 rounded"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* High-Speed Length Match Groups Summary */}
              <div className="bg-[#14171D] border border-[#2A303C] rounded p-4 space-y-2.5">
                <h3 className="text-xs font-semibold text-sky-300 uppercase tracking-wide flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5" />
                  Vysokorychlostní skupiny — Srovnání délek (Length Match Groups)
                </h3>
                {lengthGroups.length === 0 ? (
                  <p className="text-[11px] text-[#8B95A5]">
                    Pro srovnání délek sběrnice (např. SPI, SDIO, D0–D7) zadejte v záložce{' '}
                    <strong className="text-white">Pravidla pro sítě / trasy</strong> stejný název do sloupce{' '}
                    <span className="font-mono-cad text-sky-300">HS skup.</span>
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {lengthGroups.map(([groupName, members]) => {
                      const maxLen = Math.max(...members.map((m) => m.targetMm ?? m.lengthMm));
                      return (
                        <div key={groupName} className="bg-[#1A1F29] border border-[#2C3442] rounded p-2.5 space-y-1.5">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-mono-cad font-semibold text-sky-300">{groupName}</span>
                            <span className="font-mono-cad text-[#94A3B8]">
                              Cíl: {maxLen.toFixed(1)} mm
                            </span>
                          </div>
                          <div className="space-y-1">
                            {members.map((m) => {
                              const diff = Math.abs(maxLen - m.lengthMm);
                              const ok = m.lengthMm > 0 && diff <= m.tolMm + 0.05;
                              return (
                                <div key={m.signal} className="flex items-center justify-between font-mono-cad text-[11px]">
                                  <span className="text-white">{m.signal}</span>
                                  <span className={m.lengthMm === 0 ? 'text-[#64748B]' : ok ? 'text-emerald-300' : 'text-amber-300'}>
                                    {m.lengthMm > 0 ? `${m.lengthMm.toFixed(2)} mm (Δ${diff.toFixed(2)})` : 'nenaroutováno'}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 4: CLASS × CLASS CLEARANCE MATRIX */}
          {tab === 'matrix' && (() => {
            const drcClr = resolveDrcClearanceMatrix(project.board.drc);
            const customPairCount = Object.keys(classClearanceMatrix).length;
            return (
              <div className="space-y-4">
                <div className="p-3.5 rounded-lg bg-[#14171D] border border-[#2B3340] flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="font-semibold text-white flex items-center gap-2">
                      <Grid3X3 className="w-4 h-4 text-amber-400" />
                      Matice minimálních rozestupů mezi třídami vodičů (Autodesk EAGLE CLASS × CLASS)
                    </div>
                    <div className="text-[11px] text-[#8B95A5]">
                      Diagonála = rozestup uvnitř stejné třídy. Mimo diagonálu = rozestup mezi dvěma různými třídami (např. <span className="text-amber-300">Power ↔ RF</span>).
                      DRC i AutoRouter vždy použijí <code className="text-sky-300">max(DRC Wire/Pad/Via matice, CLASS × CLASS matice)</code>.
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {onOpenDrcClearance && (
                      <button
                        type="button"
                        onClick={() => {
                          onSaveRules({
                            netClasses: classes,
                            classClearanceMatrix,
                            netRuleOverrides: overrides,
                            diffPairs,
                          });
                          onOpenDrcClearance();
                        }}
                        className="px-3 py-1.5 rounded bg-[#232A36] hover:bg-[#2F394A] border border-[#364052] text-sky-200 text-xs font-medium transition-colors"
                      >
                        DRC matice Wire/Pad/Via/SMD…
                      </button>
                    )}
                    {customPairCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setClassClearanceMatrix({})}
                        className="px-2.5 py-1.5 rounded bg-rose-950/60 hover:bg-rose-900/70 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-1 transition-colors"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Resetovat vlastní páry ({customPairCount})
                      </button>
                    )}
                  </div>
                </div>

                {/* Active DRC Base Clearance Summary */}
                <div className="px-3 py-2 rounded-lg bg-[#12161E] border border-[#262E3C] flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono-cad text-[#9AA5B4]">
                  <span className="text-[#CBD5E1] font-semibold">Aktivní DRC minimum (Wire/Pad/Via/SMD):</span>
                  <span>Wire–Wire: <b className="text-white">{drcClr.wireWireMm} mm</b></span>
                  <span>Wire–Pad: <b className="text-white">{drcClr.wirePadMm} mm</b></span>
                  <span>Wire–Via: <b className="text-white">{drcClr.wireViaMm} mm</b></span>
                  <span>Via–Via: <b className="text-white">{drcClr.viaViaMm} mm</b></span>
                  <span>SMD–SMD: <b className="text-white">{drcClr.smdSmdMm} mm</b></span>
                </div>

                {/* Toolbar: "Kopírovat DO..." (Copy VIA & Clearance Rules from one class to another or all) */}
                <div className="p-3 rounded-lg bg-[#161B24] border border-[#2E3848] flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-sky-300">
                      <Copy className="w-3.5 h-3.5" />
                      Kopírovat parametry třídy:
                    </span>
                    <span className="text-[#94A3B8]">Z třídy</span>
                    <select
                      value={copyFromClassId}
                      onChange={(e) => {
                        const nextSrc = parseInt(e.target.value, 10);
                        setCopyFromClassId(nextSrc);
                        if (copyToTarget === String(nextSrc)) {
                          setCopyToTarget('all');
                        }
                      }}
                      className="bg-[#11151D] border border-[#343E50] rounded px-2 py-1 text-white font-mono-cad text-xs"
                    >
                      {classes.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.id}: {c.name} (Via {c.viaDiameterMm}/{c.viaDrillMm} mm, Clr {c.clearanceMm} mm)
                        </option>
                      ))}
                    </select>

                    <span className="text-[#94A3B8]">→ DO:</span>
                    <select
                      value={copyToTarget}
                      onChange={(e) => setCopyToTarget(e.target.value)}
                      className="bg-[#11151D] border border-[#343E50] rounded px-2 py-1 text-amber-200 font-mono-cad text-xs"
                    >
                      <option value="all">Všechny ostatní třídy ({Math.max(0, classes.length - 1)})</option>
                      {classes
                        .filter((c) => c.id !== copyFromClassId)
                        .map((c) => (
                          <option key={c.id} value={String(c.id)}>
                            {c.id}: {c.name}
                          </option>
                        ))}
                    </select>

                    <select
                      value={copyScope}
                      onChange={(e) =>
                        setCopyScope(e.target.value as 'via_and_rules' | 'via_only' | 'matrix_only')
                      }
                      className="bg-[#11151D] border border-[#343E50] rounded px-2 py-1 text-[#CBD5E1] text-xs"
                    >
                      <option value="via_and_rules">VIA + Šířka + Clearance + Matice</option>
                      <option value="via_only">Pouze VIA parametry (Drill, Průměr, Max Via)</option>
                      <option value="matrix_only">Pouze řádek matice rozestupů (CLASS × CLASS)</option>
                    </select>

                    <button
                      type="button"
                      onClick={() => handleCopyClassSettingsTo(copyFromClassId, copyToTarget, copyScope)}
                      disabled={classes.length <= 1}
                      className="inline-flex items-center gap-1.5 px-3 py-1 bg-[#2E7DDF] hover:bg-[#3A8BEE] disabled:opacity-40 text-white rounded text-xs font-semibold transition-colors shadow-sm"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      Kopírovat DO
                    </button>
                  </div>

                  {copyFeedback && (
                    <span className="text-[11px] font-mono-cad text-emerald-300 bg-emerald-950/60 border border-emerald-600/50 px-2.5 py-1 rounded">
                      ✓ {copyFeedback}
                    </span>
                  )}
                </div>

                {/* Per-Class VIA & Trace Parameters Table directly inside the Matrix tab */}
                <div className="rounded-lg border border-[#2C3442] bg-[#131720] overflow-hidden">
                  <div className="px-3.5 py-2 bg-[#181D27] border-b border-[#2C3442] flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-white text-xs flex items-center gap-2">
                      <Layers className="w-3.5 h-3.5 text-emerald-400" />
                      Nastavení VIA (prokovů) a základních rozměrů pro jednotlivé třídy
                    </div>
                    <span className="text-[11px] text-[#8B95A5]">
                      AutoRouter i ruční kladení prokovů automaticky přebírá vrtání (Drill), průměr (Dia) a mezikruží podle třídy signálu
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-[11px]">
                      <thead>
                        <tr className="bg-[#151A23] border-b border-[#262E3B] text-[#9AA5B4] uppercase text-[10px]">
                          <th className="px-3 py-2">Třída (Class)</th>
                          <th className="px-2.5 py-2">Šířka trasy (mm)</th>
                          <th className="px-2.5 py-2">Vlastní Clearance (mm)</th>
                          <th className="px-2.5 py-2">VIA Vrtání Drill (mm)</th>
                          <th className="px-2.5 py-2">VIA Průměr Dia (mm)</th>
                          <th className="px-2.5 py-2">Mezikruží (Annular)</th>
                          <th className="px-2.5 py-2">Max VIA</th>
                          <th className="px-2.5 py-2 text-right">Rychlé kopírování</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#222936]">
                        {classes.map((cls) => {
                          const meta = NET_CLASS_TYPE_META[inferNetClassType(cls)];
                          const annularMm = Math.max(0, (cls.viaDiameterMm - cls.viaDrillMm) / 2);
                          const annularOk = annularMm >= 0.125;
                          return (
                            <tr key={cls.id} className="hover:bg-[#19202C]">
                              <td className="px-3 py-1.5 font-mono-cad">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-semibold text-white">
                                    {cls.id}: {cls.name}
                                  </span>
                                  <span className={`px-1.5 py-0.2 rounded border text-[9px] ${meta.badgeColor}`}>
                                    {meta.shortBadge}
                                  </span>
                                </div>
                              </td>
                              <td className="px-2.5 py-1.5">
                                <input
                                  type="number"
                                  step="0.02"
                                  min="0.08"
                                  max="10"
                                  value={cls.widthMm}
                                  onChange={(e) =>
                                    updateClass(cls.id, {
                                      widthMm: Math.max(0.08, parseFloat(e.target.value) || 0.254),
                                    })
                                  }
                                  className="w-18 bg-[#0F131A] border border-[#343E50] rounded px-1.5 py-1 text-white font-mono-cad"
                                />
                              </td>
                              <td className="px-2.5 py-1.5">
                                <input
                                  type="number"
                                  step="0.02"
                                  min="0.05"
                                  max="5"
                                  value={cls.clearanceMm}
                                  onChange={(e) =>
                                    updateClass(cls.id, {
                                      clearanceMm: Math.max(0.05, parseFloat(e.target.value) || 0.2),
                                    })
                                  }
                                  className="w-18 bg-[#0F131A] border border-sky-500/40 rounded px-1.5 py-1 text-sky-200 font-mono-cad"
                                />
                              </td>
                              <td className="px-2.5 py-1.5">
                                <input
                                  type="number"
                                  step="0.05"
                                  min="0.15"
                                  max="3"
                                  value={cls.viaDrillMm}
                                  onChange={(e) => {
                                    const drill = Math.max(0.15, parseFloat(e.target.value) || 0.35);
                                    updateClass(cls.id, {
                                      viaDrillMm: drill,
                                      viaDiameterMm: Math.max(cls.viaDiameterMm, Number((drill + 0.25).toFixed(2))),
                                    });
                                  }}
                                  className="w-18 bg-[#0F131A] border border-emerald-500/50 rounded px-1.5 py-1 text-emerald-200 font-mono-cad"
                                />
                              </td>
                              <td className="px-2.5 py-1.5">
                                <input
                                  type="number"
                                  step="0.05"
                                  min="0.3"
                                  max="5"
                                  value={cls.viaDiameterMm}
                                  onChange={(e) => {
                                    const dia = Math.max(cls.viaDrillMm + 0.15, parseFloat(e.target.value) || 0.7);
                                    updateClass(cls.id, { viaDiameterMm: dia });
                                  }}
                                  className="w-18 bg-[#0F131A] border border-emerald-500/50 rounded px-1.5 py-1 text-emerald-200 font-mono-cad"
                                />
                              </td>
                              <td className="px-2.5 py-1.5 font-mono-cad">
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] border ${
                                    annularOk
                                      ? 'bg-emerald-950/50 border-emerald-700/50 text-emerald-300'
                                      : 'bg-amber-950/60 border-amber-600/60 text-amber-300'
                                  }`}
                                >
                                  {annularMm.toFixed(3)} mm ({(annularMm / 0.0254).toFixed(1)} mil)
                                </span>
                              </td>
                              <td className="px-2.5 py-1.5">
                                <input
                                  type="number"
                                  step="1"
                                  min="0"
                                  max="100"
                                  placeholder="∞"
                                  value={cls.maxVias ?? ''}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    updateClass(cls.id, {
                                      maxVias: raw === '' ? undefined : Math.max(0, parseInt(raw, 10) || 0),
                                    });
                                  }}
                                  className="w-14 bg-[#0F131A] border border-[#343E50] rounded px-1.5 py-1 text-white font-mono-cad"
                                />
                              </td>
                              <td className="px-2.5 py-1.5 text-right">
                                <div className="inline-flex items-center gap-1">
                                  <select
                                    value=""
                                    onChange={(e) => {
                                      const target = e.target.value;
                                      if (!target) return;
                                      setCopyFromClassId(cls.id);
                                      setCopyToTarget(target);
                                      handleCopyClassSettingsTo(cls.id, target, copyScope);
                                    }}
                                    className="bg-[#1A212D] hover:bg-[#232C3C] border border-[#38455A] rounded px-2 py-1 text-[11px] text-sky-200 font-medium cursor-pointer"
                                  >
                                    <option value="">Kopírovat DO…</option>
                                    <option value="all">→ Do všech ostatních tříd</option>
                                    {classes
                                      .filter((other) => other.id !== cls.id)
                                      .map((other) => (
                                        <option key={other.id} value={String(other.id)}>
                                          → Do {other.id}: {other.name}
                                        </option>
                                      ))}
                                  </select>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Symmetric N×N Matrix Table */}
                <div className="overflow-x-auto rounded-lg border border-[#2C3442] bg-[#131720]">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#181D27] border-b border-[#2C3442]">
                        <th className="p-2.5 text-left text-[#8B95A5] font-medium sticky left-0 bg-[#181D27] z-10 min-w-[175px] border-r border-[#2C3442]">
                          Třída (Class) ↔ Třída
                        </th>
                        {classes.map((col) => {
                          const meta = NET_CLASS_TYPE_META[inferNetClassType(col)];
                          return (
                            <th
                              key={col.id}
                              className="p-2 text-center font-semibold text-white min-w-[118px] border-r border-[#242B37] last:border-r-0"
                            >
                              <div className="flex flex-col items-center gap-0.5">
                                <span className="font-mono-cad text-[11px] text-white truncate max-w-[112px]">
                                  {col.id}: {col.name}
                                </span>
                                <span className={`text-[9px] font-normal px-1.5 py-0.5 rounded border ${meta.badgeColor}`}>
                                  {meta.shortBadge}
                                </span>
                                <span className="text-[9px] font-mono-cad text-emerald-300/90 font-normal">
                                  Via {col.viaDiameterMm}/{col.viaDrillMm}
                                </span>
                              </div>
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {classes.map((row, rIdx) => {
                        const rowMeta = NET_CLASS_TYPE_META[inferNetClassType(row)];
                        return (
                          <tr key={row.id} className="border-b border-[#242B37] last:border-b-0">
                            <td className="p-2.5 bg-[#171B24] sticky left-0 z-10 border-r border-[#2C3442]">
                              <div className="font-mono-cad font-semibold text-white">
                                {row.id}: {row.name}
                              </div>
                              <div className="text-[10px] text-[#94A3B8] mt-0.5 flex flex-wrap items-center gap-1.5">
                                <span className={`px-1 rounded border text-[9px] ${rowMeta.badgeColor}`}>
                                  {rowMeta.shortBadge}
                                </span>
                                <span>W {row.widthMm}</span>
                                <span className="text-emerald-300 font-mono-cad">
                                  Via {row.viaDiameterMm}/{row.viaDrillMm}mm
                                </span>
                              </div>
                            </td>
                            {classes.map((col, cIdx) => {
                              const isDiag = rIdx === cIdx;
                              const isLower = cIdx < rIdx;
                              const key = makeClassPairKey(row.id, col.id);
                              const explicitVal = isDiag ? undefined : classClearanceMatrix[key];
                              const inheritedVal = Math.max(row.clearanceMm, col.clearanceMm);
                              const effectiveVal = isDiag
                                ? row.clearanceMm
                                : explicitVal !== undefined
                                  ? explicitVal
                                  : inheritedVal;
                              const isCustom = !isDiag && explicitVal !== undefined;

                              if (isLower) {
                                return (
                                  <td
                                    key={col.id}
                                    className="p-2 text-center bg-[#11151D]/75 border-r border-[#242B37] last:border-r-0"
                                  >
                                    <div className="flex flex-col items-center opacity-55">
                                      <span
                                        className={`font-mono-cad text-xs ${
                                          isCustom ? 'text-amber-300 font-semibold' : 'text-[#8B95A5]'
                                        }`}
                                      >
                                        {effectiveVal.toFixed(3)} mm
                                      </span>
                                      <span className="text-[10px] text-[#64748B] font-mono-cad">
                                        {(effectiveVal / 0.0254).toFixed(1)} mil
                                      </span>
                                    </div>
                                  </td>
                                );
                              }

                              return (
                                <td
                                  key={col.id}
                                  className={`p-2 text-center border-r border-[#242B37] last:border-r-0 ${
                                    isDiag
                                      ? 'bg-sky-950/25'
                                      : isCustom
                                        ? 'bg-amber-950/25'
                                        : 'bg-[#151A24]'
                                  }`}
                                >
                                  <div className="flex flex-col items-center gap-1">
                                    <div className="flex items-center gap-1">
                                      <input
                                        type="number"
                                        step="0.02"
                                        min="0.05"
                                        value={effectiveVal}
                                        onChange={(e) => {
                                          const v = parseFloat(e.target.value);
                                          if (Number.isFinite(v) && v >= 0) {
                                            setClassPairClearance(row.id, col.id, v);
                                          }
                                        }}
                                        className={`w-[72px] bg-[#0F131A] border rounded px-1.5 py-1 font-mono-cad text-right outline-none ${
                                          isDiag
                                            ? 'border-sky-500/50 text-sky-200 focus:border-sky-400'
                                            : isCustom
                                              ? 'border-amber-400/70 text-amber-200 focus:border-amber-300'
                                              : 'border-[#343E50] text-[#CBD5E1] focus:border-[#2E7DDF]'
                                        }`}
                                      />
                                      {isCustom && (
                                        <button
                                          type="button"
                                          onClick={() => setClassPairClearance(row.id, col.id, null)}
                                          className="text-amber-400/75 hover:text-rose-300 p-0.5 rounded"
                                          title={`Vrátit na výchozí max(${row.clearanceMm}, ${col.clearanceMm}) = ${inheritedVal} mm`}
                                        >
                                          <X className="w-3 h-3" />
                                        </button>
                                      )}
                                    </div>
                                    <div className="text-[10px] font-mono-cad text-[#64748B]">
                                      {(effectiveVal / 0.0254).toFixed(1)} mil
                                      {isDiag ? ' · vlastní' : isCustom ? ' · pravidlo' : ' · auto'}
                                    </div>
                                  </div>
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="text-[11px] text-[#8B95A5] flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span>
                    <span className="inline-block w-2.5 h-2.5 rounded-xs bg-sky-500/40 border border-sky-400/60 mr-1 align-middle" />
                    Modré buňky (diagonála): rozestup mezi dvěma signály stejné třídy (<code>&lt;clearance class="N"/&gt;</code>)
                  </span>
                  <span>
                    <span className="inline-block w-2.5 h-2.5 rounded-xs bg-amber-500/40 border border-amber-400/60 mr-1 align-middle" />
                    Oranžové buňky: vlastní pravidlo rozestupu mezi dvěma třídami (ukládá se do EAGLE XML <code>.sch/.brd</code>)
                  </span>
                </div>
              </div>
            );
          })()}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-[#14171D] border-t border-[#2A303C] flex items-center justify-between gap-3">
          <div className="text-[11px] text-[#8B95A5]">
            Tip: Změny se uloží přímo do projektu a okamžitě je využije <strong className="text-white">AutoRouter</strong> (vč. Via Fence &amp; Guard Trace), ruční <strong className="text-white">ROUTE</strong> i <strong className="text-white">DRC</strong>.
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-3.5 py-1.5 bg-[#252A34] hover:bg-[#313846] text-[#C5CCD6] rounded text-xs"
            >
              Zrušit
            </button>
            <button
              onClick={handleSave}
              className="px-4 py-1.5 bg-[#2E7DDF] hover:bg-[#3A8BEE] text-white rounded text-xs font-semibold"
            >
              Uložit pravidla (OK)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
