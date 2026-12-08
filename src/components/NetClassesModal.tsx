import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  GitFork,
  Layers,
  Plus,
  RotateCcw,
  Search,
  Sliders,
  Sparkles,
  Trash2,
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
} from '../types/eagle';
import {
  autoDetectDifferentialPairs,
  computeSignalCopperLengthMm,
  getProjectDiffPairs,
  getProjectNetClasses,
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
  initialTab?: 'classes' | 'nets' | 'diffpairs';
  focusSignal?: string | null;
  project: EagleProject;
  routeConfig: EagleRouteConfig;
  onSaveRules: (payload: {
    netClasses: EagleNetClass[];
    netRuleOverrides: Record<string, EagleNetRuleOverride>;
    diffPairs: EagleDifferentialPair[];
  }) => void;
  onClose: () => void;
}

export const NetClassesModal: React.FC<NetClassesModalProps> = ({
  open,
  initialTab = 'nets',
  focusSignal = null,
  project,
  routeConfig,
  onSaveRules,
  onClose,
}) => {
  const [tab, setTab] = useState<'classes' | 'nets' | 'diffpairs'>(initialTab);
  const [classes, setClasses] = useState<EagleNetClass[]>([]);
  const [overrides, setOverrides] = useState<Record<string, EagleNetRuleOverride>>({});
  const [diffPairs, setDiffPairs] = useState<EagleDifferentialPair[]>([]);
  const [netSearch, setNetSearch] = useState('');

  // New Differential Pair form state
  const [newDpName, setNewDpName] = useState('');
  const [newDpPos, setNewDpPos] = useState('');
  const [newDpNeg, setNewDpNeg] = useState('');

  useEffect(() => {
    if (!open) return;
    setClasses(getProjectNetClasses(project).map((c) => ({ ...c })));
    const clonedOverrides: Record<string, EagleNetRuleOverride> = {};
    for (const [k, v] of Object.entries(project.netRuleOverrides || {})) {
      clonedOverrides[k] = { ...v };
    }
    setOverrides(clonedOverrides);
    setDiffPairs(getProjectDiffPairs(project).map((dp) => ({ ...dp })));
    setTab(focusSignal ? 'nets' : initialTab);
    setNetSearch(focusSignal || '');
  }, [open, project, initialTab, focusSignal]);

  const allSignalNames = useMemo(() => {
    const set = new Set<string>();
    for (const s of project.board.signals) set.add(s.name);
    for (const n of project.schematic.nets) set.add(n.name);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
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
      netRuleOverrides: overrides,
      diffPairs,
    }),
    [project, classes, overrides, diffPairs]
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

  const updateClass = (id: number, patch: Partial<EagleNetClass>) => {
    setClasses((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  };

  const addClass = () => {
    const nextId = classes.reduce((m, c) => Math.max(m, c.id), 0) + 1;
    setClasses((prev) => [
      ...prev,
      {
        id: nextId,
        name: `Class_${nextId}`,
        widthMm: 0.3,
        clearanceMm: 0.2,
        viaDrillMm: 0.35,
        viaDiameterMm: 0.7,
        allowedLayers: 'both',
        noRightAngles: false,
        highSpeed: false,
        lengthToleranceMm: 0.5,
      },
    ]);
  };

  const deleteClass = (id: number) => {
    if (id === 0) return;
    setClasses((prev) => prev.filter((c) => c.id !== id));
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

  const updateNetOverride = (signalName: string, patch: Partial<EagleNetRuleOverride>) => {
    setOverrides((prev) => {
      const existing = prev[signalName] || { signalName };
      const merged: EagleNetRuleOverride = { ...existing, ...patch, signalName };
      // Clean up undefined keys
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
      netRuleOverrides: overrides,
      diffPairs,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
      <div className="w-full max-w-5xl bg-[#1A1E25] border border-[#343C4A] rounded-lg shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#14171D] border-b border-[#2A303C] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Sliders className="w-4 h-4 text-[#58A6FF]" />
            <div>
              <h2 className="font-display text-sm font-semibold text-white">
                EAGLE Net Classes &amp; Pravidla tras (CLASS / Diff Pairs / High-Speed)
              </h2>
              <p className="text-[11px] text-[#8B95A5]">
                Nastavte šířku, zákaz 90° úhlů, vrstvu, min. prokovy, diferenciální páry a srovnání délek pro AutoRouter, ruční routování i DRC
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
            <Layers className="w-3.5 h-3.5 text-[#58A6FF]" />
            Třídy sítí — Net Classes ({classes.length})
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
                    placeholder="Filtrovat signál (např. VBUS_5V, USB_DP, +3V3)..."
                    className="w-full bg-[#14171D] border border-[#343B47] rounded pl-8 pr-3 py-1.5 text-xs text-white font-mono-cad focus:outline-none focus:border-[#2E7DDF]"
                  />
                </div>
                <div className="text-[11px] text-[#8B95A5]">
                  Každá síť dědí pravidla své <strong className="text-white">Třídy (Net Class)</strong>, nebo si ji můžete níže přepsat přímo (např. <span className="font-mono-cad text-amber-300">VBUS_5V = 0.50 mm</span>).
                </div>
              </div>

              <div className="border border-[#2E3542] rounded overflow-x-auto bg-[#14171D]">
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead>
                    <tr className="bg-[#1C212A] border-b border-[#2E3542] text-[#9AA5B4] uppercase tracking-wider text-[10px]">
                      <th className="px-2.5 py-2">Signál</th>
                      <th className="px-2 py-2">Třída (Class)</th>
                      <th className="px-2 py-2">Šířka (mm)</th>
                      <th className="px-2 py-2">Vrstva</th>
                      <th className="px-2 py-2 text-center">Bez 90°</th>
                      <th className="px-2 py-2">Min Via (mm)</th>
                      <th className="px-2 py-2">HS Skupina / Délka</th>
                      <th className="px-2 py-2 text-right">Aktuálně</th>
                      <th className="px-2 py-2"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#252B36]">
                    {filteredSignals.map((sigName) => {
                      const resolved = resolveSignalRules(previewProject, sigName, routeConfig);
                      const ov = overrides[sigName];
                      const curLen = signalLengthMap.get(sigName) || 0;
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
                              {resolved.diffPair && (
                                <span
                                  title={`Diferenciální pár: ${resolved.diffPair.name} (${resolved.diffPair.posSignal} / ${resolved.diffPair.negSignal})`}
                                  className="px-1 py-0.2 bg-emerald-900/60 border border-emerald-600/50 text-emerald-300 rounded text-[9px]"
                                >
                                  DIFF {resolved.diffPairRole === 'pos' ? '+' : '-'}
                                </span>
                              )}
                              {resolved.highSpeed && !resolved.diffPair && (
                                <span className="px-1 py-0.2 bg-sky-900/60 border border-sky-600/50 text-sky-300 rounded text-[9px]">
                                  HS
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
                              step="0.05"
                              min="0.1"
                              max="5"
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
                              step="0.05"
                              min="0.15"
                              max="2"
                              value={ov?.viaDrillMm ?? resolved.viaDrillMm}
                              onChange={(e) => {
                                const v = parseFloat(e.target.value);
                                if (Number.isFinite(v) && v >= 0.15 && v <= 3) {
                                  updateNetOverride(sigName, {
                                    viaDrillMm: v,
                                    viaDiameterMm: Number(Math.max(v * 1.85, v + 0.3).toFixed(2)),
                                  });
                                }
                              }}
                              title="Minimální vrtání prokovu (Via Drill mm)"
                              className="w-14 bg-[#181D26] border border-[#343C4A] rounded px-1.5 py-1 text-white font-mono-cad text-[11px]"
                            />
                          </td>

                          <td className="px-2 py-1.5">
                            <div className="flex items-center gap-1">
                              <input
                                type="text"
                                value={ov?.lengthGroup || ''}
                                onChange={(e) =>
                                  updateNetOverride(sigName, {
                                    lengthGroup: e.target.value.trim() || undefined,
                                    highSpeed: e.target.value.trim() ? true : ov?.highSpeed,
                                  })
                                }
                                placeholder="Skupina (např. BUS)"
                                title="Sítě ve stejné skupině se automaticky délkově dorovnají meandry"
                                className="w-24 bg-[#181D26] border border-[#343C4A] rounded px-1.5 py-1 text-white font-mono-cad text-[10px]"
                              />
                              <input
                                type="number"
                                step="1"
                                min="0"
                                value={ov?.targetLengthMm ?? ''}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  updateNetOverride(sigName, {
                                    targetLengthMm: raw ? parseFloat(raw) : undefined,
                                    highSpeed: raw ? true : ov?.highSpeed,
                                  });
                                }}
                                placeholder="Cíl mm"
                                title="Volitelná přesná cílová délka v mm"
                                className="w-16 bg-[#181D26] border border-[#343C4A] rounded px-1.5 py-1 text-white font-mono-cad text-[10px]"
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

          {/* TAB 2: NET CLASSES */}
          {tab === 'classes' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-[11px] text-[#9AA5B4]">
                  Třídy sítí odpovídají standardu Autodesk EAGLE (<span className="font-mono-cad text-white">Edit → Net Classes</span>). Přiřazením třídy síti se automaticky nastaví všechny parametry najednou.
                </p>
                <button
                  onClick={addClass}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#2E7DDF] hover:bg-[#3A8BEE] text-white rounded text-xs font-medium shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Nová třída (Class)
                </button>
              </div>

              <div className="border border-[#2E3542] rounded overflow-x-auto bg-[#14171D]">
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead>
                    <tr className="bg-[#1C212A] border-b border-[#2E3542] text-[#9AA5B4] uppercase tracking-wider text-[10px]">
                      <th className="px-2.5 py-2">#</th>
                      <th className="px-2.5 py-2">Název třídy</th>
                      <th className="px-2 py-2">Width (mm)</th>
                      <th className="px-2 py-2">Clearance (mm)</th>
                      <th className="px-2 py-2">Min Via Drill</th>
                      <th className="px-2 py-2">Via Dia</th>
                      <th className="px-2 py-2">Vrstva</th>
                      <th className="px-2 py-2 text-center">Bez 90°</th>
                      <th className="px-2 py-2 text-center">High-Speed</th>
                      <th className="px-2 py-2"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#252B36]">
                    {classes.map((cls) => (
                      <tr key={cls.id} className="hover:bg-[#1D232E]">
                        <td className="px-2.5 py-2 font-mono-cad text-[#8B95A5]">{cls.id}</td>
                        <td className="px-2.5 py-2">
                          <input
                            type="text"
                            value={cls.name}
                            disabled={cls.id === 0}
                            onChange={(e) => updateClass(cls.id, { name: e.target.value })}
                            className="w-28 bg-[#181D26] border border-[#343C4A] disabled:opacity-60 rounded px-2 py-1 text-white font-mono-cad"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            step="0.05"
                            min="0.1"
                            max="5"
                            value={cls.widthMm}
                            onChange={(e) =>
                              updateClass(cls.id, { widthMm: Math.max(0.08, parseFloat(e.target.value) || 0.254) })
                            }
                            className="w-16 bg-[#181D26] border border-[#343C4A] rounded px-1.5 py-1 text-white font-mono-cad"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            step="0.05"
                            min="0.1"
                            max="3"
                            value={cls.clearanceMm}
                            onChange={(e) =>
                              updateClass(cls.id, { clearanceMm: Math.max(0.1, parseFloat(e.target.value) || 0.2) })
                            }
                            className="w-16 bg-[#181D26] border border-[#343C4A] rounded px-1.5 py-1 text-white font-mono-cad"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            step="0.05"
                            min="0.15"
                            max="2"
                            value={cls.viaDrillMm}
                            onChange={(e) => {
                              const drill = Math.max(0.15, parseFloat(e.target.value) || 0.35);
                              updateClass(cls.id, {
                                viaDrillMm: drill,
                                viaDiameterMm: Math.max(cls.viaDiameterMm, Number((drill + 0.3).toFixed(2))),
                              });
                            }}
                            className="w-16 bg-[#181D26] border border-[#343C4A] rounded px-1.5 py-1 text-white font-mono-cad"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            step="0.05"
                            min="0.3"
                            max="3"
                            value={cls.viaDiameterMm}
                            onChange={(e) =>
                              updateClass(cls.id, {
                                viaDiameterMm: Math.max(cls.viaDrillMm + 0.2, parseFloat(e.target.value) || 0.7),
                              })
                            }
                            className="w-16 bg-[#181D26] border border-[#343C4A] rounded px-1.5 py-1 text-white font-mono-cad"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <select
                            value={encodeLayerSelect(cls.routingLayers, cls.allowedLayers)}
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
                                Pouze {ln} {getCopperLayerName(ln)}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-2 py-2 text-center">
                          <input
                            type="checkbox"
                            checked={cls.noRightAngles}
                            onChange={(e) => updateClass(cls.id, { noRightAngles: e.target.checked })}
                            className="accent-emerald-500 cursor-pointer"
                          />
                        </td>
                        <td className="px-2 py-2 text-center">
                          <input
                            type="checkbox"
                            checked={Boolean(cls.highSpeed)}
                            onChange={(e) => updateClass(cls.id, { highSpeed: e.target.checked })}
                            className="accent-sky-500 cursor-pointer"
                          />
                        </td>
                        <td className="px-2 py-2 text-right">
                          {cls.id !== 0 && (
                            <button
                              onClick={() => deleteClass(cls.id)}
                              className="p-1 text-red-400 hover:bg-red-950/60 rounded"
                              title="Smazat třídu"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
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
                    <span className="font-mono-cad text-sky-300">HS Skupina</span> nebo konkrétní cílovou délku v mm.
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
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-[#14171D] border-t border-[#2A303C] flex items-center justify-between gap-3">
          <div className="text-[11px] text-[#8B95A5]">
            Tip: Změny se uloží přímo do projektu a okamžitě je využije <strong className="text-white">AutoRouter</strong>, ruční <strong className="text-white">ROUTE</strong> i kontrola <strong className="text-white">DRC</strong>.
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
