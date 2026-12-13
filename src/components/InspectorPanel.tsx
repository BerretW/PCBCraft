import React, { useEffect, useMemo, useState } from 'react';
import { getDeviceVariants, resolveDeviceVariant } from '../engine/deviceVariants';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Cpu,
  Eye,
  EyeOff,
  Focus,
  Layers,
  Lock,
  PlusCircle,
  Search,
  Settings2,
  Sliders,
  Tag,
  Trash2,
  Unlink2,
  Unlock,
  Upload,
  Waypoints,
} from 'lucide-react';
import { formatByteSize, getAttachmentKindBadge } from './PartAttachmentModal';
import type {
  AllowedRoutingLayer,
  EagleLayer,
  EagleLibrary,
  EagleNetRuleOverride,
  EagleProject,
  EagleRouteConfig,
  EditorMode,
  RuleViolation,
  SelectedBoardTrace,
  SelectedSchematicWire,
} from '../types/eagle';
import {
  NET_CLASS_TYPE_META,
  computeClassCalculatedImpedanceOhm,
  computeSignalCopperLengthMm,
  getProjectNetClasses,
  resolveSignalRules,
} from '../engine/netRules';
import {
  ALL_COPPER_LAYERS,
  computeBoardLayerCounts,
  getCopperLayerName,
  getCopperLayerShortLabel,
  isBoardLayer,
} from '../engine/boardLayerOps';
import { findDeviceSet } from '../engine/eagleCadOps';

interface InspectorPanelProps {
  mode: EditorMode;
  project: EagleProject;
  libraries?: EagleLibrary[];
  layers: EagleLayer[];
  routingLayer?: number;
  onChangeRoutingLayer?: (layer: number) => void;
  soloLayerNum?: number | null;
  dimInactiveLayers?: boolean;
  onToggleSoloLayer?: (layerNum: number) => void;
  onToggleDimInactiveLayers?: () => void;
  onUpdateLayer?: (layerNum: number, patch: Partial<EagleLayer>) => void;
  onApplyLayerPreset?: (preset: 'all' | 'top' | 'bottom' | 'none' | 'copper' | 'assembly' | 'keepout') => void;
  onOpenLayerDialog?: () => void;
  onFlipSignalTracesLayer?: (signalName: string) => void;
  routeConfig?: EagleRouteConfig;
  selectedPartName: string | null;
  selectedBoardTrace: SelectedBoardTrace | null;
  selectedSchematicWire: SelectedSchematicWire | null;
  highlightedNetName: string | null;
  ercViolations: RuleViolation[];
  drcViolations: RuleViolation[];
  onSelectPart: (name: string | null) => void;
  onSelectNet: (name: string | null) => void;
  onUpdatePartProp: (
    partName: string,
    updates: { newName?: string; value?: string; x?: number; y?: number; rot?: number; mirrored?: boolean; locked?: boolean }
  ) => void;
  onChangePartPackage?: (partName: string, newPackageName: string) => void;
  onOpenFootprint?: (partName: string) => void;
  onSmashElement?: (elementName: string) => void;
  onInvokeGate?: (partName: string, gateName: string) => void;
  onOpenInvokeModal?: (partName: string) => void;
  onOpenPartAttachments?: (partName: string, attachmentId?: string) => void;
  onJumpToSheet?: (sheetNumber: number) => void;
  onUpdateBoardTrace: (
    signal: string,
    wireId: string,
    updates: { layer?: number; width?: number; x1?: number; y1?: number; x2?: number; y2?: number }
  ) => void;
  onApplySignalTraceWidth?: (signalName: string, width: number) => void;
  onUpdateSchematicWire?: (
    netName: string,
    wireId: string,
    updates: { width?: number; x1?: number; y1?: number; x2?: number; y2?: number }
  ) => void;
  onApplyNetWireWidth?: (netName: string, width: number) => void;
  onQuickAddNetLabel?: (netName: string, x: number, y: number) => void;
  onRipupBoardTrace: (signal: string, wireId: string) => void;
  onRipupSignal: (signal: string) => void;
  onRenameNet: (oldName: string, newName: string) => void;
  onDeleteSchematicWire: (netName: string, wireId: string) => void;
  onToggleLayer: (layerNum: number) => void;
  onUpdateNetRuleOverride?: (signalName: string, patch: Partial<EagleNetRuleOverride>) => void;
  onOpenNetClasses?: (focusSignal?: string | null) => void;
  isolatedSignals?: string[];
  isolateModeActive?: boolean;
  onToggleIsolateMode?: () => void;
  onToggleIsolatedSignal?: (signalName: string, mode?: 'toggle' | 'only' | 'remove') => void;
  onClearIsolatedSignals?: () => void;
}

const TRACE_WIDTH_PRESETS = [0.15, 0.2, 0.254, 0.3, 0.4, 0.5, 0.8, 1.0, 1.5];
const ISOLATION_DOT_COLORS = ['#FACC15', '#22D3EE', '#4ADE80', '#F472B6', '#FB923C', '#C084FC'];

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  mode,
  project,
  libraries = [],
  layers,
  routingLayer = 1,
  onChangeRoutingLayer,
  soloLayerNum = null,
  dimInactiveLayers = false,
  onToggleSoloLayer,
  onToggleDimInactiveLayers,
  onUpdateLayer,
  onApplyLayerPreset,
  onOpenLayerDialog,
  onFlipSignalTracesLayer,
  routeConfig,
  selectedPartName,
  selectedBoardTrace,
  selectedSchematicWire,
  highlightedNetName,
  ercViolations,
  drcViolations,
  onSelectPart,
  onSelectNet,
  onUpdatePartProp,
  onChangePartPackage,
  onOpenFootprint,
  onSmashElement,
  onInvokeGate,
  onOpenInvokeModal,
  onOpenPartAttachments,
  onJumpToSheet,
  onUpdateBoardTrace,
  onApplySignalTraceWidth,
  onUpdateSchematicWire,
  onApplyNetWireWidth,
  onQuickAddNetLabel,
  onRipupBoardTrace,
  onRipupSignal,
  onRenameNet,
  onDeleteSchematicWire,
  onToggleLayer,
  onUpdateNetRuleOverride,
  onOpenNetClasses,
  isolatedSignals = [],
  isolateModeActive = false,
  onToggleIsolateMode,
  onToggleIsolatedSignal,
  onClearIsolatedSignals,
}) => {
  const [tab, setTab] = useState<'inspector' | 'nets' | 'layers' | 'checks'>('inspector');
  const [layerSearch, setLayerSearch] = useState('');
  const [partSearch, setPartSearch] = useState('');
  const [signalSearch, setSignalSearch] = useState('');
  const [onlyUsedLayers, setOnlyUsedLayers] = useState(false);
  const netClasses = getProjectNetClasses(project);

  // Auto-focus Inspector tab whenever user selects a part, trace, or schematic wire
  useEffect(() => {
    if (selectedPartName || selectedBoardTrace || selectedSchematicWire) {
      setTab('inspector');
    }
  }, [selectedPartName, selectedBoardTrace, selectedSchematicWire]);

  const boardLayerCounts = useMemo(
    () => (mode === 'board' ? computeBoardLayerCounts(project.board, libraries) : new Map<number, number>()),
    [mode, project.board, libraries]
  );

  const filteredDockLayers = useMemo(() => {
    const q = layerSearch.trim().toLowerCase();
    return [...layers]
      .sort((a, b) => a.number - b.number)
      .filter((l) => {
        if (mode === 'board' && !isBoardLayer(l.number)) return false;
        if (mode === 'schematic' && l.number < 91) return false;
        if (onlyUsedLayers && mode === 'board' && (boardLayerCounts.get(l.number) || 0) === 0) return false;
        if (q) {
          return String(l.number).includes(q) || l.name.toLowerCase().includes(q);
        }
        return true;
      });
  }, [layers, mode, onlyUsedLayers, boardLayerCounts, layerSearch]);

  const rawPart = selectedPartName ? project.schematic.parts.find((p) => p.name === selectedPartName) : null;
  const schInst = selectedPartName ? project.schematic.instances.find((i) => i.part === selectedPartName) : null;
  const brdEl = selectedPartName ? project.board.elements.find((e) => e.name === selectedPartName) : null;
  const part =
    rawPart ||
    (brdEl
      ? {
          name: brdEl.name,
          library: brdEl.library,
          deviceset: brdEl.packageName,
          device: brdEl.packageName,
          value: brdEl.value,
          attachments: undefined,
        }
      : null);

  // Locate selected PCB trace
  const boardTraceWire =
    mode === 'board' && selectedBoardTrace
      ? project.board.signals
          .find((s) => s.name === selectedBoardTrace.signal)
          ?.wires.find((w) => w.id === selectedBoardTrace.wireId) ?? null
      : null;

  // Locate selected Schematic net wire
  const schNetWire =
    mode === 'schematic' && selectedSchematicWire
      ? (() => {
          const net = project.schematic.nets.find((n) => n.name === selectedSchematicWire.netName);
          if (!net) return null;
          for (const seg of net.segments) {
            const w = seg.wires.find((x) => x.id === selectedSchematicWire.wireId);
            if (w) return w;
          }
          return null;
        })()
      : null;

  const violations = mode === 'board' ? drcViolations : ercViolations;

  return (
    <aside className="w-[276px] bg-[#1D2128] border-l border-[#2E3440] flex flex-col min-h-0 shrink-0 select-none">
      {/* Dock Tabs */}
      <div className="grid grid-cols-4 border-b border-[#2E3440] bg-[#171A20] text-[11px] font-medium">
        <button
          onClick={() => setTab('inspector')}
          className={`py-2 text-center border-b-2 transition-colors ${
            tab === 'inspector' ? 'border-[#2E7DDF] text-white bg-[#1D2128]' : 'border-transparent text-[#8B95A5] hover:text-white'
          }`}
        >
          Inspector
        </button>
        <button
          onClick={() => setTab('nets')}
          className={`py-2 text-center border-b-2 transition-colors ${
            tab === 'nets' ? 'border-[#2E7DDF] text-white bg-[#1D2128]' : 'border-transparent text-[#8B95A5] hover:text-white'
          }`}
        >
          Signals
        </button>
        <button
          onClick={() => setTab('layers')}
          className={`py-2 text-center border-b-2 transition-colors ${
            tab === 'layers' ? 'border-[#2E7DDF] text-white bg-[#1D2128]' : 'border-transparent text-[#8B95A5] hover:text-white'
          }`}
        >
          Layers
        </button>
        <button
          onClick={() => setTab('checks')}
          className={`py-2 text-center border-b-2 transition-colors ${
            tab === 'checks' ? 'border-[#2E7DDF] text-white bg-[#1D2128]' : 'border-transparent text-[#8B95A5] hover:text-white'
          }`}
        >
          {mode === 'board' ? 'DRC' : 'ERC'} ({violations.length})
        </button>
      </div>

      {/* Tab Body — Split into pinned Parameter Panel (top) + independent Scrollable List (bottom) */}
      <div className="flex-1 min-h-0 flex flex-col text-xs overflow-hidden">
        {tab === 'inspector' && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {/* Pinned Top Panel: Selected Item Parameters (always visible, never scrolled away by long part lists) */}
            <div className="shrink-0 max-h-[60%] overflow-y-auto border-b-2 border-[#2E3440] bg-[#161A21] p-3">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[#58A6FF]">
                  Parametry vybraného prvku
                </span>
                {(selectedPartName || selectedBoardTrace || selectedSchematicWire) && (
                  <button
                    type="button"
                    onClick={() => {
                      onSelectPart(null);
                    }}
                    className="text-[10px] text-[#8B95A5] hover:text-white underline"
                  >
                    Zrušit výběr
                  </button>
                )}
              </div>
              {mode === 'board' && selectedBoardTrace && boardTraceWire ? (
                <div className="space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-[#2B313C]">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{
                        backgroundColor:
                          layers.find((l) => l.number === boardTraceWire.layer)?.color || '#CC2929',
                      }}
                    />
                    <span className="font-mono-cad font-semibold text-white text-sm truncate">
                      Trasa: {selectedBoardTrace.signal}
                    </span>
                  </div>
                  <span className="text-[10px] font-mono-cad text-[#8B95A5] shrink-0">
                    {getCopperLayerShortLabel(boardTraceWire.layer)}
                  </span>
                </div>

                <div className="space-y-2.5">
                  <div>
                    <label className="block text-[11px] text-[#8B95A5] mb-1">Název signálu (NAME)</label>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        defaultValue={selectedBoardTrace.signal}
                        key={`brdsig_${selectedBoardTrace.signal}_${boardTraceWire.id}`}
                        onBlur={(e) => {
                          const next = e.target.value.trim();
                          if (next && next !== selectedBoardTrace.signal) {
                            onRenameNet(selectedBoardTrace.signal, next);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                        }}
                        className="flex-1 min-w-0 bg-[#14171D] border border-[#343B47] rounded px-2 py-1 text-amber-300 font-mono-cad focus:outline-none focus:border-[#2E7DDF]"
                      />
                      {onToggleIsolatedSignal && (
                        <button
                          onClick={() => onToggleIsolatedSignal(selectedBoardTrace.signal, 'toggle')}
                          title="Izolovat tento signál na desce (Ctrl+klik přidá další)"
                          className={`px-2 py-1 border rounded text-[11px] inline-flex items-center gap-1 shrink-0 transition-colors ${
                            isolateModeActive && isolatedSignals.includes(selectedBoardTrace.signal)
                              ? 'bg-amber-500/25 border-amber-400 text-amber-200 font-medium'
                              : 'bg-[#242B36] hover:bg-[#313B4B] border-[#384152] text-[#C5CCD6]'
                          }`}
                        >
                          <Focus className="w-3 h-3" />
                        </button>
                      )}
                      {onOpenNetClasses && (
                        <button
                          onClick={() => onOpenNetClasses(selectedBoardTrace.signal)}
                          title="Pravidla sítě (Net Classes / Diff Pair)"
                          className="px-2 py-1 bg-[#242B36] hover:bg-[#313B4B] border border-[#384152] text-[#58A6FF] rounded text-[11px] inline-flex items-center gap-1 shrink-0"
                        >
                          <Sliders className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                    {(() => {
                      const r = resolveSignalRules(project, selectedBoardTrace.signal, routeConfig);
                      const sigObj = project.board.signals.find((s) => s.name === selectedBoardTrace.signal);
                      const totalLenMm = computeSignalCopperLengthMm(sigObj);
                      return (
                        <div className="mt-1.5 space-y-1.5">
                          {onUpdateNetRuleOverride && (
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px] text-[#8B95A5] shrink-0">Class:</span>
                              <select
                                value={r.netClassId}
                                onChange={(e) =>
                                  onUpdateNetRuleOverride(selectedBoardTrace.signal, {
                                    netClassId: parseInt(e.target.value, 10),
                                  })
                                }
                                className="flex-1 bg-[#14171D] border border-[#343B47] rounded px-1.5 py-0.5 text-white font-mono-cad text-[10px]"
                              >
                                {netClasses.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.id}: {c.name} ({c.widthMm} mm)
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                          <div className="flex flex-wrap gap-1 text-[10px] font-mono-cad">
                            <span className="px-1.5 py-0.5 rounded bg-[#161920] border border-[#2C3442] text-[#C5CCD6]">
                              Celkem: {totalLenMm.toFixed(1)} mm · {sigObj?.wires.length || 0} seg · {sigObj?.vias.length || 0} via
                            </span>
                            {r.classType !== 'standard' && (
                              <span className={`px-1.5 py-0.5 rounded border ${NET_CLASS_TYPE_META[r.classType].badgeColor}`}>
                                {NET_CLASS_TYPE_META[r.classType].shortBadge}
                                {(() => {
                                  const z0 = computeClassCalculatedImpedanceOhm({
                                    classType: r.classType,
                                    widthMm: boardTraceWire.width,
                                    substrateHeightMm: r.substrateHeightMm,
                                    substrateEr: r.substrateEr,
                                    copperThicknessMm: r.copperThicknessMm,
                                    coplanarGapMm: r.coplanarGapMm,
                                  });
                                  return z0 !== null ? ` · Z₀≈${z0.toFixed(1)}Ω` : '';
                                })()}
                              </span>
                            )}
                            {r.viaFenceEnabled && (
                              <span className="px-1.5 py-0.5 rounded bg-rose-950/60 border border-rose-600/50 text-rose-200">
                                ViaFence: {r.viaFenceNet}
                              </span>
                            )}
                            {r.guardTraceEnabled && (
                              <span className="px-1.5 py-0.5 rounded bg-violet-950/60 border border-violet-600/50 text-violet-200">
                                Guard: {r.guardTraceNet}
                              </span>
                            )}
                            {r.maxVias !== undefined && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-950/60 border border-amber-600/50 text-amber-200">
                                MaxVia: {r.maxVias}
                              </span>
                            )}
                            {r.maxLengthMm && (
                              <span className="px-1.5 py-0.5 rounded bg-sky-950/60 border border-sky-600/50 text-sky-200">
                                MaxL: {r.maxLengthMm}mm
                              </span>
                            )}
                            {r.routingLayers && r.routingLayers.length > 0 && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-950/60 border border-amber-600/50 text-amber-200">
                                AutoRouter: {r.routingLayers.map((l) => `L${l}`).join(',')}
                              </span>
                            )}
                            {r.noRightAngles && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-950/50 border border-emerald-700/50 text-emerald-300">
                                Bez 90°
                              </span>
                            )}
                            {r.diffPair && (
                              <span className="px-1.5 py-0.5 rounded bg-sky-950/60 border border-sky-600/50 text-sky-300">
                                Diff: {r.diffPair.name}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })()}
                  </div>

                  <div>
                    <label className="block text-[11px] text-[#8B95A5] mb-1">Vrstva mědi (LAYER 1–16)</label>
                    <select
                      value={boardTraceWire.layer}
                      onChange={(e) =>
                        onUpdateBoardTrace(selectedBoardTrace.signal, boardTraceWire.id, {
                          layer: parseInt(e.target.value, 10),
                        })
                      }
                      className="w-full bg-[#14171D] border border-[#343B47] rounded px-2 py-1.5 text-white font-mono-cad text-[11px] focus:outline-none focus:border-[#2E7DDF]"
                    >
                      {ALL_COPPER_LAYERS.map((ln) => (
                        <option key={ln} value={ln}>
                          {ln} {getCopperLayerName(ln)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] text-[#8B95A5] mb-1">Šířka trasy (WIDTH mm)</label>
                    <div className="flex gap-1.5">
                      <input
                        type="number"
                        step="0.05"
                        min="0.1"
                        max="10"
                        value={Number(boardTraceWire.width.toFixed(3))}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (Number.isFinite(v) && v >= 0.08 && v <= 10) {
                            onUpdateBoardTrace(selectedBoardTrace.signal, boardTraceWire.id, { width: v });
                          }
                        }}
                        className="w-24 bg-[#14171D] border border-[#343B47] rounded px-2 py-1 text-white font-mono-cad"
                      />
                      <select
                        value={TRACE_WIDTH_PRESETS.includes(boardTraceWire.width) ? boardTraceWire.width : ''}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (Number.isFinite(v)) {
                            onUpdateBoardTrace(selectedBoardTrace.signal, boardTraceWire.id, { width: v });
                          }
                        }}
                        className="flex-1 bg-[#14171D] border border-[#343B47] rounded px-2 py-1 text-white font-mono-cad"
                      >
                        <option value="">Předvolba...</option>
                        {TRACE_WIDTH_PRESETS.map((w) => (
                          <option key={w} value={w}>
                            {w} mm ({Math.round(w / 0.0254)} mil)
                          </option>
                        ))}
                      </select>
                    </div>
                    {onApplySignalTraceWidth && (
                      <button
                        type="button"
                        onClick={() => onApplySignalTraceWidth(selectedBoardTrace.signal, boardTraceWire.width)}
                        className="mt-1.5 w-full px-2 py-1 bg-[#222834] hover:bg-[#2C3545] border border-[#364054] text-[#93C5FD] rounded text-[10px] font-medium transition-colors"
                      >
                        Aplikovat šířku {Number(boardTraceWire.width.toFixed(3))} mm na celý signál
                      </button>
                    )}
                  </div>

                  <div className="pt-2 border-t border-[#2B313C] space-y-2">
                    <div className="text-[11px] font-semibold text-[#C5CCD6]">Souřadnice segmentu (mm)</div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] text-[#8B95A5]">X1</label>
                        <input
                          type="number"
                          step="0.25"
                          value={Number(boardTraceWire.x1.toFixed(2))}
                          onChange={(e) =>
                            onUpdateBoardTrace(selectedBoardTrace.signal, boardTraceWire.id, {
                              x1: parseFloat(e.target.value) || 0,
                            })
                          }
                          className="w-full bg-[#14171D] border border-[#343B47] rounded px-2 py-1 text-white font-mono-cad"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-[#8B95A5]">Y1</label>
                        <input
                          type="number"
                          step="0.25"
                          value={Number(boardTraceWire.y1.toFixed(2))}
                          onChange={(e) =>
                            onUpdateBoardTrace(selectedBoardTrace.signal, boardTraceWire.id, {
                              y1: parseFloat(e.target.value) || 0,
                            })
                          }
                          className="w-full bg-[#14171D] border border-[#343B47] rounded px-2 py-1 text-white font-mono-cad"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-[#8B95A5]">X2</label>
                        <input
                          type="number"
                          step="0.25"
                          value={Number(boardTraceWire.x2.toFixed(2))}
                          onChange={(e) =>
                            onUpdateBoardTrace(selectedBoardTrace.signal, boardTraceWire.id, {
                              x2: parseFloat(e.target.value) || 0,
                            })
                          }
                          className="w-full bg-[#14171D] border border-[#343B47] rounded px-2 py-1 text-white font-mono-cad"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-[#8B95A5]">Y2</label>
                        <input
                          type="number"
                          step="0.25"
                          value={Number(boardTraceWire.y2.toFixed(2))}
                          onChange={(e) =>
                            onUpdateBoardTrace(selectedBoardTrace.signal, boardTraceWire.id, {
                              y2: parseFloat(e.target.value) || 0,
                            })
                          }
                          className="w-full bg-[#14171D] border border-[#343B47] rounded px-2 py-1 text-white font-mono-cad"
                        />
                      </div>
                    </div>
                    {(() => {
                      const lenMm = Math.hypot(
                        boardTraceWire.x2 - boardTraceWire.x1,
                        boardTraceWire.y2 - boardTraceWire.y1
                      );
                      return (
                        <div className="bg-[#161920] border border-[#2B313C] rounded px-2.5 py-1.5 text-[11px] font-mono-cad text-[#C5CCD6] flex justify-between">
                          <span>Délka segmentu:</span>
                          <span className="text-white">
                            {lenMm.toFixed(2)} mm ({(lenMm / 0.0254).toFixed(1)} mil)
                          </span>
                        </div>
                      );
                    })()}
                  </div>

                  <div className="pt-2 border-t border-[#2B313C] flex flex-col gap-1.5">
                    <button
                      onClick={() => onRipupBoardTrace(selectedBoardTrace.signal, boardTraceWire.id)}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 bg-amber-900/40 hover:bg-amber-800/50 border border-amber-700/60 text-amber-200 rounded transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Ripup tento segment (Del)
                    </button>
                    <button
                      onClick={() => onRipupSignal(selectedBoardTrace.signal)}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 bg-red-950/50 hover:bg-red-900/50 border border-red-800/60 text-red-300 rounded transition-colors"
                    >
                      Ripup celý signál {selectedBoardTrace.signal}
                    </button>
                  </div>
                </div>
              </div>
            ) : mode === 'schematic' && selectedSchematicWire && schNetWire ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-[#2B313C]">
                  <div className="flex items-center gap-2 min-w-0">
                    <Waypoints className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span className="font-mono-cad font-semibold text-white text-sm truncate">
                      Spoj: {selectedSchematicWire.netName}
                    </span>
                  </div>
                  <span className="text-[10px] font-mono-cad text-[#8B95A5] shrink-0">L91 Nets</span>
                </div>

                <div className="space-y-2.5">
                  <div>
                    <label className="block text-[11px] text-[#8B95A5] mb-1">Název sítě (NET NAME)</label>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        defaultValue={selectedSchematicWire.netName}
                        key={`netname_${selectedSchematicWire.netName}_${schNetWire.id}`}
                        onBlur={(e) => {
                          const next = e.target.value.trim();
                          if (next && next !== selectedSchematicWire.netName) {
                            onRenameNet(selectedSchematicWire.netName, next);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            (e.target as HTMLInputElement).blur();
                          }
                        }}
                        className="flex-1 min-w-0 bg-[#14171D] border border-[#343B47] rounded px-2.5 py-1.5 text-emerald-300 font-mono-cad focus:outline-none focus:border-[#2E7DDF]"
                      />
                      {onOpenNetClasses && (
                        <button
                          onClick={() => onOpenNetClasses(selectedSchematicWire.netName)}
                          title="Pravidla sítě (Net Classes)"
                          className="px-2 py-1.5 bg-[#242B36] hover:bg-[#313B4B] border border-[#384152] text-[#58A6FF] rounded shrink-0"
                        >
                          <Sliders className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {onUpdateNetRuleOverride && (() => {
                    const r = resolveSignalRules(project, selectedSchematicWire.netName, routeConfig);
                    return (
                      <div>
                        <label className="block text-[11px] text-[#8B95A5] mb-1">Třída sítě (NET CLASS)</label>
                        <select
                          value={r.netClassId}
                          onChange={(e) =>
                            onUpdateNetRuleOverride(selectedSchematicWire.netName, {
                              netClassId: parseInt(e.target.value, 10),
                            })
                          }
                          className="w-full bg-[#14171D] border border-[#343B47] rounded px-2 py-1.5 text-white font-mono-cad text-[11px]"
                        >
                          {netClasses.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.id}: {c.name} ({c.widthMm} mm)
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })()}

                  {onUpdateSchematicWire && (
                    <div>
                      <label className="block text-[11px] text-[#8B95A5] mb-1">Tloušťka vodiče (WIDTH mm)</label>
                      <div className="flex gap-1.5">
                        <input
                          type="number"
                          step="0.05"
                          min="0.1"
                          max="2"
                          value={Number((schNetWire.width || 0.1524).toFixed(4))}
                          onChange={(e) => {
                            const v = parseFloat(e.target.value);
                            if (Number.isFinite(v) && v >= 0.08 && v <= 5) {
                              onUpdateSchematicWire(selectedSchematicWire.netName, schNetWire.id, { width: v });
                            }
                          }}
                          className="w-24 bg-[#14171D] border border-[#343B47] rounded px-2 py-1 text-white font-mono-cad"
                        />
                        {onApplyNetWireWidth && (
                          <button
                            type="button"
                            onClick={() =>
                              onApplyNetWireWidth(selectedSchematicWire.netName, schNetWire.width || 0.1524)
                            }
                            className="flex-1 px-2 py-1 bg-[#222834] hover:bg-[#2C3545] border border-[#364054] text-[#93C5FD] rounded text-[10px]"
                          >
                            Na celou síť
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="bg-[#161920] border border-[#2B313C] rounded p-2.5 space-y-1 font-mono-cad text-[11px]">
                    <div className="flex justify-between text-[#9AA5B4]">
                      <span>Start:</span>
                      <span className="text-white">
                        ({schNetWire.x1.toFixed(2)}, {schNetWire.y1.toFixed(2)}) mm
                      </span>
                    </div>
                    <div className="flex justify-between text-[#9AA5B4]">
                      <span>Konec:</span>
                      <span className="text-white">
                        ({schNetWire.x2.toFixed(2)}, {schNetWire.y2.toFixed(2)}) mm
                      </span>
                    </div>
                    <div className="flex justify-between text-[#9AA5B4]">
                      <span>Délka:</span>
                      <span className="text-white">
                        {Math.hypot(schNetWire.x2 - schNetWire.x1, schNetWire.y2 - schNetWire.y1).toFixed(2)} mm
                      </span>
                    </div>
                  </div>

                  {/* Connected pins */}
                  {(() => {
                    const net = project.schematic.nets.find((n) => n.name === selectedSchematicWire.netName);
                    const pins = net ? net.segments.flatMap((s) => s.pinrefs) : [];
                    if (pins.length === 0) return null;
                    return (
                      <div className="bg-[#161920] border border-[#2B313C] rounded p-2 space-y-1">
                        <div className="text-[10px] font-semibold text-[#8B95A5] uppercase">
                          Připojené piny ({pins.length})
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {pins.slice(0, 14).map((pr, idx) => (
                            <button
                              key={`${pr.part}_${pr.pin}_${idx}`}
                              type="button"
                              onClick={() => onSelectPart(pr.part)}
                              className="px-1.5 py-0.5 bg-[#202632] hover:bg-[#2B3445] border border-[#343E52] rounded text-[10px] font-mono-cad text-[#E2E8F0]"
                            >
                              {pr.part}.{pr.pin}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })()}

                  {onQuickAddNetLabel && (
                    <button
                      type="button"
                      onClick={() =>
                        onQuickAddNetLabel(
                          selectedSchematicWire.netName,
                          Number(((schNetWire.x1 + schNetWire.x2) / 2).toFixed(3)),
                          Number(((schNetWire.y1 + schNetWire.y2) / 2 + 1.27).toFixed(3))
                        )
                      }
                      className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 bg-[#222834] hover:bg-[#2E3748] border border-[#384357] text-[#93C5FD] rounded transition-colors"
                    >
                      <Tag className="w-3.5 h-3.5" />
                      Přidat štítek sítě (LABEL)
                    </button>
                  )}

                  <button
                    onClick={() => onDeleteSchematicWire(selectedSchematicWire.netName, schNetWire.id)}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 bg-red-950/50 hover:bg-red-900/50 border border-red-800/60 text-red-300 rounded transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Smazat segment spoje (Del)
                  </button>
                </div>
              </div>
            ) : part ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-[#2B313C]">
                  <div className="flex items-center gap-2 min-w-0">
                    <Cpu className="w-4 h-4 text-[#58A6FF] shrink-0" />
                    <span className="font-mono-cad font-semibold text-white text-sm truncate">{part.name}</span>
                  </div>
                  <span className="text-[11px] font-mono-cad text-[#8B95A5] truncate ml-2">{part.device}</span>
                </div>

                <div className="space-y-2.5">
                  <div>
                    <label className="block text-[11px] text-[#8B95A5] mb-1">Označení (NAME)</label>
                    <input
                      type="text"
                      defaultValue={part.name}
                      key={`name_${part.name}`}
                      onBlur={(e) => {
                        const v = e.target.value.trim();
                        if (v && v !== part.name) onUpdatePartProp(part.name, { newName: v });
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                      }}
                      className="w-full bg-[#14171D] border border-[#343B47] rounded px-2.5 py-1.5 text-white font-mono-cad focus:outline-none focus:border-[#2E7DDF]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#8B95A5] mb-1">Hodnota (VALUE)</label>
                    <input
                      type="text"
                      value={part.value}
                      onChange={(e) => onUpdatePartProp(part.name, { value: e.target.value })}
                      className="w-full bg-[#14171D] border border-[#343B47] rounded px-2.5 py-1.5 text-white font-mono-cad focus:outline-none focus:border-[#2E7DDF]"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] text-[#8B95A5] mb-1">Knihovna</label>
                      <div className="bg-[#161920] border border-[#2B313C] rounded px-2 py-1.5 text-[#C5CCD6] font-mono-cad truncate">
                        {part.library}.lbr
                      </div>
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#8B95A5] mb-1">Pouzdro (PKG)</label>
                      {(() => {
                        const foundDs = findDeviceSet(libraries, part.library, part.deviceset, undefined, part.device);
                        if (foundDs && project.hasSchematic !== false) {
                          const variants = getDeviceVariants(foundDs.deviceset);
                          const variant = resolveDeviceVariant(foundDs.deviceset, part.device);
                          return (
                            <select
                              aria-label="Varianta součástky"
                              value={variant.name}
                              disabled={!onChangePartPackage || variants.length < 2}
                              onChange={(e) => onChangePartPackage?.(part.name, e.target.value)}
                              className="w-full bg-[#14171D] border border-[#343B47] rounded px-1.5 py-1.5 text-white font-mono-cad text-[11px]"
                            >
                              {variants.map((option) => (
                                <option key={option.name} value={option.name}>{option.name || '(výchozí)'} — {option.packageName || 'Bez pouzdra'}</option>
                              ))}
                            </select>
                          );
                        }
                        const pkgOptions = new Set<string>();
                        if (part.device) pkgOptions.add(part.device);
                        if (foundDs?.deviceset.packageName) pkgOptions.add(foundDs.deviceset.packageName);
                        if (foundDs?.deviceset.variants) {
                          for (const dev of foundDs.deviceset.variants) {
                            if (dev.packageName) pkgOptions.add(dev.packageName);
                          }
                        }
                        if (foundDs?.library) {
                          for (const pName of Object.keys(foundDs.library.packages)) {
                            pkgOptions.add(pName);
                          }
                        }
                        const list = Array.from(pkgOptions);
                        if (onChangePartPackage && list.length > 1) {
                          return (
                            <select
                              value={part.device}
                              onChange={(e) => onChangePartPackage(part.name, e.target.value)}
                              className="w-full bg-[#14171D] border border-[#343B47] rounded px-1.5 py-1.5 text-white font-mono-cad text-[11px]"
                            >
                              {list.map((pk) => (
                                <option key={pk} value={pk}>
                                  {pk}
                                </option>
                              ))}
                            </select>
                          );
                        }
                        return (
                          <div className="bg-[#161920] border border-[#2B313C] rounded px-2 py-1.5 text-[#C5CCD6] font-mono-cad truncate">
                            {part.device}
                          </div>
                        );
                      })()}
                      {onOpenFootprint && <button onClick={() => onOpenFootprint(part.name)} className="w-full mt-2 py-1.5 px-2 text-[11px] text-[#A6CFFF] border border-[#425875] rounded hover:bg-[#26384F]">Změnit / vlastní footprint…</button>}
                    </div>
                  </div>

                  {/* Multi-gate / INVOKE section whenever part has multiple gates (e.g. 74HC139 A, B, PWR) */}
                  {(() => {
                    const foundDs = findDeviceSet(libraries, part.library, part.deviceset, undefined, part.device);
                    const gates = foundDs?.deviceset.gates;
                    if (!gates || gates.length <= 1) return null;
                    return (
                      <div className="pt-2 border-t border-[#2B313C] space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-semibold text-amber-300">
                            Bloky / Hradla (INVOKE)
                          </span>
                          {onOpenInvokeModal && (
                            <button
                              type="button"
                              onClick={() => onOpenInvokeModal(part.name)}
                              className="text-[10px] text-[#58A6FF] hover:underline"
                            >
                              Otevřít vše...
                            </button>
                          )}
                        </div>
                        <div className="space-y-1">
                          {gates.map((g) => {
                            const inst = project.schematic.instances.find(
                              (i) => i.part === part.name && i.gate === g.name
                            );
                            const isPwr = g.addlevel === 'request' || /^(PWR|P|VCC|SUP)/i.test(g.name);
                            return (
                              <div
                                key={g.name}
                                className="flex items-center justify-between gap-1.5 px-2 py-1 rounded bg-[#161920] border border-[#2B313C] text-[10px] font-mono-cad"
                              >
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="text-white font-semibold">
                                    {part.name}
                                    {g.name}
                                  </span>
                                  {isPwr && (
                                    <span className="px-1 rounded bg-amber-950/70 text-amber-300 text-[9px]">
                                      NAPÁJENÍ
                                    </span>
                                  )}
                                </div>
                                {inst ? (
                                  <button
                                    type="button"
                                    onClick={() => onJumpToSheet?.(inst.sheet || 1)}
                                    className="text-emerald-300 hover:underline shrink-0"
                                    title={`Vloženo na Listu ${inst.sheet || 1}`}
                                  >
                                    List {inst.sheet || 1} ✓
                                  </button>
                                ) : (
                                  onInvokeGate && (
                                    <button
                                      type="button"
                                      onClick={() => onInvokeGate(part.name, g.name)}
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-[#2E7DDF] hover:bg-[#3A8BEE] text-white rounded shrink-0"
                                    >
                                      <PlusCircle className="w-2.5 h-2.5" />
                                      Vytáhnout
                                    </button>
                                  )
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Attached ROM .bin / GAL .jed / Firmware Files Section */}
                  {onOpenPartAttachments && (
                    <div className="pt-2 border-t border-[#2B313C] space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-cyan-300 flex items-center gap-1">
                          <Cpu className="w-3 h-3" />
                          Soubory součástky ({part.attachments?.length || 0})
                        </span>
                        <button
                          type="button"
                          onClick={() => onOpenPartAttachments(part.name)}
                          className="text-[10px] text-[#58A6FF] hover:underline font-medium"
                        >
                          {part.attachments && part.attachments.length > 0 ? 'HEX / GAL Editor…' : '+ Připojit (.bin/.jed)'}
                        </button>
                      </div>

                      {part.attachments && part.attachments.length > 0 ? (
                        <div className="space-y-1">
                          {part.attachments.map((att) => {
                            const badge = getAttachmentKindBadge(att.kind);
                            return (
                              <button
                                key={att.id}
                                type="button"
                                onClick={() => onOpenPartAttachments(part.name, att.id)}
                                className="w-full text-left px-2 py-1.5 rounded bg-[#161920] hover:bg-[#1E2430] border border-[#2B313C] transition-colors space-y-0.5"
                                title="Otevřít HEX prohlížeč / GAL editor a kontrolní součty"
                              >
                                <div className="flex items-center justify-between gap-1.5">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <span
                                      className={`px-1 py-0.2 rounded border text-[9px] font-mono-cad font-semibold shrink-0 ${badge.colorClass}`}
                                    >
                                      {badge.shortTag}
                                    </span>
                                    <span className="text-white font-mono-cad text-[11px] font-medium truncate">
                                      {att.fileName}
                                    </span>
                                  </div>
                                  <span className="text-[10px] font-mono-cad text-amber-300 shrink-0">
                                    {att.checksum16}
                                  </span>
                                </div>
                                <div className="flex items-center justify-between text-[10px] text-[#8B95A5] font-mono-cad">
                                  <span className="truncate">{att.targetNote || badge.label}</span>
                                  <span className="shrink-0 ml-1">{formatByteSize(att.sizeBytes)}</span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onOpenPartAttachments(part.name)}
                          className="w-full py-1.5 px-2.5 rounded bg-[#161A22] hover:bg-[#1F2531] border border-dashed border-[#343D4E] text-[#9AA5B4] hover:text-white text-[11px] flex items-center justify-center gap-1.5 transition-colors"
                        >
                          <Upload className="w-3 h-3 text-cyan-400" />
                          <span>Připojit ROM .bin / GAL .jed / .pld…</span>
                        </button>
                      )}
                    </div>
                  )}

                  {/* Position & Angle based on current view */}
                  {(mode === 'board' ? brdEl : schInst) && (
                    <div className="pt-2 border-t border-[#2B313C] space-y-2">
                      <div className="text-[11px] font-semibold text-[#C5CCD6]">
                        {mode === 'board' ? 'Pozice na desce (mm)' : 'Pozice ve schématu (mm)'}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] text-[#8B95A5] mb-0.5">X</label>
                          <input
                            type="number"
                            step="0.5"
                            value={Number(((mode === 'board' ? brdEl?.x : schInst?.x) ?? 0).toFixed(2))}
                            onChange={(e) => onUpdatePartProp(part.name, { x: parseFloat(e.target.value) || 0 })}
                            className="w-full bg-[#14171D] border border-[#343B47] rounded px-2 py-1 text-white font-mono-cad"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#8B95A5] mb-0.5">Y</label>
                          <input
                            type="number"
                            step="0.5"
                            value={Number(((mode === 'board' ? brdEl?.y : schInst?.y) ?? 0).toFixed(2))}
                            onChange={(e) => onUpdatePartProp(part.name, { y: parseFloat(e.target.value) || 0 })}
                            className="w-full bg-[#14171D] border border-[#343B47] rounded px-2 py-1 text-white font-mono-cad"
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] text-[#8B95A5] mb-0.5">Úhel (Rot)</label>
                          <select
                            value={(mode === 'board' ? brdEl?.rot : schInst?.rot) ?? 0}
                            onChange={(e) => onUpdatePartProp(part.name, { rot: parseInt(e.target.value, 10) })}
                            className="w-full bg-[#14171D] border border-[#343B47] rounded px-2 py-1 text-white font-mono-cad"
                          >
                            <option value={0}>0°</option>
                            <option value={90}>90°</option>
                            <option value={180}>180°</option>
                            <option value={270}>270°</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#8B95A5] mb-0.5">Strana</label>
                          <button
                            onClick={() =>
                              onUpdatePartProp(part.name, {
                                mirrored: !(mode === 'board' ? brdEl?.mirrored : schInst?.mirrored),
                              })
                            }
                            className="w-full bg-[#262C36] hover:bg-[#323A47] border border-[#384152] rounded px-2 py-1 text-white font-mono-cad text-left"
                          >
                            {(mode === 'board' ? brdEl?.mirrored : schInst?.mirrored) ? 'Bottom (M)' : 'Top'}
                          </button>
                        </div>
                      </div>
                      {mode === 'board' && brdEl && (
                        <div className="space-y-1.5 pt-1">
                          <label className="flex items-center gap-2 text-[#C5CCD6] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(brdEl.locked)}
                              onChange={(e) => onUpdatePartProp(part.name, { locked: e.target.checked })}
                              className="accent-amber-500"
                            />
                            <span>Zamknout pozici na DPS (LOCK)</span>
                          </label>
                          {onSmashElement && (
                            <button
                              type="button"
                              onClick={() => onSmashElement(part.name)}
                              className="w-full inline-flex items-center justify-center gap-1.5 px-2 py-1 bg-[#222834] hover:bg-[#2E3748] border border-[#384357] text-[#C5CCD6] rounded text-[11px]"
                            >
                              <Unlink2 className="w-3 h-3" />
                              {brdEl.smashed ? 'Popisky oddělené (SMASHED)' : 'Oddělit popisky >NAME / >VALUE (SMASH)'}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Connected Signals / Nets */}
                  {(() => {
                    const connected: Array<{ pin: string; net: string }> = [];
                    if (mode === 'board') {
                      for (const sig of project.board.signals) {
                        for (const c of sig.contactrefs) {
                          if (c.element === part.name) {
                            connected.push({ pin: c.pad, net: sig.name });
                          }
                        }
                      }
                    } else {
                      for (const net of project.schematic.nets) {
                        for (const seg of net.segments) {
                          for (const pr of seg.pinrefs) {
                            if (pr.part === part.name) {
                              connected.push({ pin: pr.pin, net: net.name });
                            }
                          }
                        }
                      }
                    }
                    if (connected.length === 0) return null;
                    return (
                      <div className="pt-2 border-t border-[#2B313C] space-y-1.5">
                        <div className="text-[11px] font-semibold text-[#C5CCD6]">
                          Připojené signály ({connected.length})
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {connected.slice(0, 16).map((item, idx) => (
                            <button
                              key={`${item.pin}_${item.net}_${idx}`}
                              type="button"
                              onClick={() => onSelectNet(item.net)}
                              className="px-1.5 py-0.5 rounded bg-[#161920] hover:bg-[#232A38] border border-[#2C3442] text-[10px] font-mono-cad text-[#C5CCD6]"
                              title={`Zvýraznit signál ${item.net}`}
                            >
                              <span className="text-[#8B95A5]">{item.pin}:</span>{' '}
                              <span className="text-amber-300">{item.net}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>
            ) : (
              <div className="rounded bg-[#1B2029] border border-[#2B313C] px-2.5 py-2 text-[11px] text-[#8B95A5] leading-relaxed">
                Klikněte na součástku nebo trasu/spoj na plátně či v seznamu níže — její parametry zůstávají trvale zobrazené v tomto horním panelu.
              </div>
            )}
            </div>

            {/* Bottom Independently Scrollable Component List Panel */}
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <div className="shrink-0 px-3 pt-2.5 pb-1.5 bg-[#1A1E25] border-b border-[#282E3A] space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-[#C5CCD6]">
                    {project.hasSchematic === false
                      ? `Součástky na desce (${project.board.elements.length})`
                      : `Součástky v projektu (${project.schematic.parts.length})`}
                  </span>
                </div>
                <div className="relative">
                  <Search className="w-3 h-3 text-[#8B95A5] absolute left-2 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={partSearch}
                    onChange={(e) => setPartSearch(e.target.value)}
                    placeholder="Hledat součástku (IC1, 10k, 6502)..."
                    className="w-full bg-[#13161C] border border-[#313846] rounded pl-6 pr-2 py-1 text-[11px] text-white font-mono-cad focus:outline-none focus:border-[#58A6FF]"
                  />
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-0.5">
                {project.hasSchematic === false ? (
                  <>
                    {project.board.elements
                      .filter((el) => {
                        const q = partSearch.trim().toLowerCase();
                        if (!q) return true;
                        return (
                          el.name.toLowerCase().includes(q) ||
                          (el.value || '').toLowerCase().includes(q) ||
                          (el.packageName || '').toLowerCase().includes(q)
                        );
                      })
                      .map((el) => {
                        const isSel = selectedPartName === el.name;
                        return (
                          <button
                            key={el.name}
                            onClick={() => onSelectPart(el.name)}
                            className={`w-full flex items-center justify-between px-2 py-1.5 rounded text-left font-mono-cad transition-colors ${
                              isSel
                                ? 'bg-[#2E7DDF]/25 border border-[#58A6FF]/60 text-white'
                                : 'border border-transparent hover:bg-[#262C36]'
                            }`}
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className={isSel ? 'text-sky-200 font-semibold' : 'text-white font-medium'}>
                                {el.name}
                              </span>
                              <span className="text-[10px] text-[#64748B] truncate">{el.packageName}</span>
                            </div>
                            <span className="text-[#8B95A5] truncate ml-2">{el.value}</span>
                          </button>
                        );
                      })}
                    {project.board.elements.length === 0 && (
                      <div className="text-[11px] text-[#64748B] py-1">
                        Deska je zatím prázdná — použijte nástroj ADD (A) pro vložení pouzdra přímo na DPS.
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    {project.schematic.parts
                      .filter((p) => {
                        const q = partSearch.trim().toLowerCase();
                        if (!q) return true;
                        return (
                          p.name.toLowerCase().includes(q) ||
                          (p.value || '').toLowerCase().includes(q) ||
                          (p.device || '').toLowerCase().includes(q)
                        );
                      })
                      .map((p) => {
                        const isSel = selectedPartName === p.name;
                        return (
                          <button
                            key={p.name}
                            onClick={() => onSelectPart(p.name)}
                            className={`w-full flex items-center justify-between px-2 py-1.5 rounded text-left font-mono-cad transition-colors ${
                              isSel
                                ? 'bg-[#2E7DDF]/25 border border-[#58A6FF]/60 text-white'
                                : 'border border-transparent hover:bg-[#262C36]'
                            }`}
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className={isSel ? 'text-sky-200 font-semibold' : 'text-white font-medium'}>
                                {p.name}
                              </span>
                              {p.attachments && p.attachments.length > 0 && (
                                <span
                                  className="px-1 py-0.2 rounded bg-amber-500/20 border border-amber-500/40 text-amber-300 text-[9px]"
                                  title={`Připojené soubory: ${p.attachments.map((a) => a.fileName).join(', ')}`}
                                >
                                  {p.attachments[0].kind === 'rom_bin'
                                    ? 'BIN'
                                    : p.attachments[0].kind === 'gal_jed'
                                    ? 'JED'
                                    : p.attachments[0].kind === 'pld_logic'
                                    ? 'PLD'
                                    : 'HEX'}
                                </span>
                              )}
                            </div>
                            <span className="text-[#8B95A5] truncate ml-2">{p.value}</span>
                          </button>
                        );
                      })}
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {tab === 'nets' && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {/* Pinned Top Panel: Selected Signal Parameters & Isolation Controls (never scrolls away!) */}
            <div className="shrink-0 max-h-[58%] overflow-y-auto border-b-2 border-[#2E3440] bg-[#161A21] p-3 space-y-2">
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[#58A6FF]">
                  Parametry vybraného signálu
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  {mode === 'board' && onToggleIsolateMode && (
                    <button
                      onClick={onToggleIsolateMode}
                      title="Zapnout/vypnout režim izolace signálů na desce"
                      className={`inline-flex items-center gap-1 px-2 py-0.5 border rounded text-[10px] font-medium transition-colors ${
                        isolateModeActive
                          ? 'bg-amber-500/25 border-amber-400 text-amber-200'
                          : 'bg-[#252C38] hover:bg-[#323B4B] border-[#3A4456] text-[#C5CCD6]'
                      }`}
                    >
                      <Focus className="w-3 h-3" />
                      Izolovat{isolateModeActive && isolatedSignals.length > 0 ? ` (${isolatedSignals.length})` : ''}
                    </button>
                  )}
                  {onOpenNetClasses && (
                    <button
                      onClick={() => onOpenNetClasses(highlightedNetName)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 bg-[#252C38] hover:bg-[#323B4B] border border-[#3A4456] text-[#58A6FF] rounded text-[10px] font-medium shrink-0"
                    >
                      <Sliders className="w-3 h-3" />
                      Třídy
                    </button>
                  )}
                </div>
              </div>

              {mode === 'board' && isolateModeActive && (
                <div className="bg-amber-950/30 border border-amber-500/40 rounded px-2 py-1.5 space-y-1.5">
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="text-amber-300 font-semibold uppercase tracking-wide flex items-center gap-1">
                      <Focus className="w-3 h-3" />
                      Izolovaný režim ({isolatedSignals.length})
                    </span>
                    {onClearIsolatedSignals && (
                      <button
                        onClick={onClearIsolatedSignals}
                        className="text-amber-200 hover:text-white underline"
                      >
                        Zobrazit vše
                      </button>
                    )}
                  </div>
                  {isolatedSignals.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {isolatedSignals.map((sigName, idx) => {
                        const dotColor = ISOLATION_DOT_COLORS[idx % ISOLATION_DOT_COLORS.length];
                        return (
                          <button
                            key={sigName}
                            onClick={() => onToggleIsolatedSignal?.(sigName, 'remove')}
                            title="Odebrat z izolace"
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#141820] border border-[#3B4454] text-[10px] font-mono-cad text-white hover:border-red-400/70"
                          >
                            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: dotColor }} />
                            <span>{sigName}</span>
                            <span className="text-[#8B95A5] ml-0.5">×</span>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="text-[10px] text-amber-200/80">
                      Klikněte nebo Ctrl+klikněte na signály níže či na desce.
                    </div>
                  )}
                </div>
              )}

              {highlightedNetName && onUpdateNetRuleOverride ? (() => {
                const r = resolveSignalRules(project, highlightedNetName, routeConfig);
                const sig = project.board.signals.find((s) => s.name === highlightedNetName);
                const lenMm = computeSignalCopperLengthMm(sig);
                const isHighlightedIsolated = isolateModeActive && isolatedSignals.includes(highlightedNetName);
                return (
                  <div className="bg-[#151820] border border-[#344054] rounded p-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="font-mono-cad font-semibold text-amber-300 text-xs truncate">
                      {highlightedNetName}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="font-mono-cad text-[10px] text-[#8B95A5]">
                        {lenMm > 0 ? `${lenMm.toFixed(1)} mm` : 'neroutováno'}
                      </span>
                      {mode === 'board' && onToggleIsolatedSignal && (
                        <button
                          onClick={() => onToggleIsolatedSignal(highlightedNetName, 'toggle')}
                          title={isHighlightedIsolated ? 'Odebrat z izolace' : 'Izolovat tento signál na desce'}
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] border transition-colors ${
                            isHighlightedIsolated
                              ? 'bg-amber-500/25 border-amber-400 text-amber-200'
                              : 'bg-[#222834] border-[#384152] text-[#C5CCD6] hover:text-white'
                          }`}
                        >
                          <Focus className="w-2.5 h-2.5" />
                          {isHighlightedIsolated ? 'Izolováno' : 'Izolovat'}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    <div>
                      <label className="block text-[10px] text-[#8B95A5] mb-0.5">Třída (Class)</label>
                      <select
                        value={r.netClassId}
                        onChange={(e) =>
                          onUpdateNetRuleOverride(highlightedNetName, {
                            netClassId: parseInt(e.target.value, 10),
                          })
                        }
                        className="w-full bg-[#1C212B] border border-[#343C4A] rounded px-1.5 py-1 text-white font-mono-cad text-[11px]"
                      >
                        {netClasses.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.id}: {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] text-[#8B95A5] mb-0.5">Šířka (mm)</label>
                      <input
                        type="number"
                        step="0.05"
                        min="0.1"
                        max="5"
                        value={r.widthMm}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (Number.isFinite(v) && v >= 0.08 && v <= 10) {
                            onUpdateNetRuleOverride(highlightedNetName, { widthMm: v });
                          }
                        }}
                        className="w-full bg-[#1C212B] border border-amber-500/60 rounded px-1.5 py-1 text-amber-200 font-mono-cad text-[11px]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    <div>
                      <label className="block text-[10px] text-[#8B95A5] mb-0.5">Vrstva (1–16)</label>
                      <select
                        value={
                          r.routingLayers && r.routingLayers.length === 1
                            ? `L${r.routingLayers[0]}`
                            : r.allowedLayers === 'top'
                              ? 'L1'
                              : r.allowedLayers === 'bottom'
                                ? 'L16'
                                : 'all'
                        }
                        onChange={(e) => {
                          const v = e.target.value;
                          if (v === 'all') {
                            onUpdateNetRuleOverride(highlightedNetName, {
                              allowedLayers: 'both',
                              routingLayers: undefined,
                            });
                          } else {
                            const ln = parseInt(v.replace(/^L/, ''), 10);
                            onUpdateNetRuleOverride(highlightedNetName, {
                              allowedLayers: (ln === 1 ? 'top' : ln === 16 ? 'bottom' : 'both') as AllowedRoutingLayer,
                              routingLayers: [ln],
                            });
                          }
                        }}
                        className="w-full bg-[#1C212B] border border-[#343C4A] rounded px-1.5 py-1 text-white font-mono-cad text-[11px]"
                      >
                        <option value="all">Vše aktivní</option>
                        {ALL_COPPER_LAYERS.map((ln) => (
                          <option key={ln} value={`L${ln}`}>
                            L{ln} {getCopperLayerName(ln)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] text-[#8B95A5] mb-0.5">Min Via (mm)</label>
                      <input
                        type="number"
                        step="0.05"
                        min="0.15"
                        max="2"
                        value={r.viaDrillMm}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (Number.isFinite(v) && v >= 0.15 && v <= 3) {
                            onUpdateNetRuleOverride(highlightedNetName, {
                              viaDrillMm: v,
                              viaDiameterMm: Number(Math.max(v * 1.85, v + 0.3).toFixed(2)),
                            });
                          }
                        }}
                        className="w-full bg-[#1C212B] border border-[#343C4A] rounded px-1.5 py-1 text-white font-mono-cad text-[11px]"
                      />
                    </div>
                  </div>

                  <label className="flex items-center gap-2 text-[11px] text-[#C5CCD6] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={r.noRightAngles}
                      onChange={(e) =>
                        onUpdateNetRuleOverride(highlightedNetName, { noRightAngles: e.target.checked })
                      }
                      className="accent-emerald-500"
                    />
                    <span>Zakázat pravé 90° úhly (pouze 45°)</span>
                  </label>

                  {r.diffPair && (
                    <div className="text-[10px] font-mono-cad bg-emerald-950/50 border border-emerald-700/50 text-emerald-300 rounded px-2 py-1">
                      Diff Pár {r.diffPair.name}: {r.diffPair.posSignal} / {r.diffPair.negSignal} (Gap {r.diffPair.gapMm} mm, ΔL ≤ {r.diffPair.maxSkewMm} mm)
                    </div>
                  )}
                </div>
              );
              })() : (
                <div className="rounded bg-[#1B2029] border border-[#2B313C] px-2.5 py-2 text-[11px] text-[#8B95A5]">
                  Vyberte signál v seznamu níže nebo na plátně — okno jeho parametrů zůstane trvale připnuté zde nahoře.
                </div>
              )}
            </div>

            {/* Bottom Independently Scrollable Signal List Panel */}
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <div className="shrink-0 px-3 pt-2.5 pb-1.5 bg-[#1A1E25] border-b border-[#282E3A] space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-[#C5CCD6]">
                    Seznam signálů (
                    {project.hasSchematic === false
                      ? project.board.signals.length
                      : project.schematic.nets.length}
                    )
                  </span>
                  <span className="text-[10px] text-[#8B95A5]">
                    {mode === 'board' ? 'Ctrl+klik = izolovat více' : 'Klik = zvýraznit'}
                  </span>
                </div>
                <div className="relative">
                  <Search className="w-3 h-3 text-[#8B95A5] absolute left-2 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={signalSearch}
                    onChange={(e) => setSignalSearch(e.target.value)}
                    placeholder="Filtrovat signál (GND, +5V, A0, CLK)..."
                    className="w-full bg-[#13161C] border border-[#313846] rounded pl-6 pr-2 py-1 text-[11px] text-white font-mono-cad focus:outline-none focus:border-[#58A6FF]"
                  />
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-0.5">
                {(project.hasSchematic === false
                  ? project.board.signals.map((s) => ({ name: s.name }))
                  : project.schematic.nets
                )
                  .filter((net) => {
                    const q = signalSearch.trim().toLowerCase();
                    if (!q) return true;
                    return net.name.toLowerCase().includes(q);
                  })
                  .map((net) => {
                    const sig = project.board.signals.find((s) => s.name === net.name);
                    const isHi = highlightedNetName === net.name;
                    const isoIdx = isolateModeActive ? isolatedSignals.indexOf(net.name) : -1;
                    const isIso = isoIdx >= 0;
                    const isoColor = isIso ? ISOLATION_DOT_COLORS[isoIdx % ISOLATION_DOT_COLORS.length] : undefined;
                    const r = resolveSignalRules(project, net.name, routeConfig);
                    return (
                      <div
                        key={net.name}
                        className={`flex items-center gap-1 rounded transition-colors ${
                          isIso
                            ? 'bg-amber-500/15 border border-amber-400/50'
                            : isHi
                            ? 'bg-amber-500/20 border border-amber-500/40'
                            : 'border border-transparent hover:bg-[#262C36]'
                        }`}
                      >
                        <button
                          onClick={(e) => {
                            if (mode === 'board' && (e.ctrlKey || e.metaKey) && onToggleIsolatedSignal) {
                              e.preventDefault();
                              onToggleIsolatedSignal(net.name, 'toggle');
                              onSelectNet(net.name);
                              return;
                            }
                            if (mode === 'board' && isolateModeActive && onToggleIsolatedSignal) {
                              onToggleIsolatedSignal(net.name, 'only');
                              onSelectNet(net.name);
                              return;
                            }
                            onSelectNet(isHi ? null : net.name);
                          }}
                          title={
                            mode === 'board'
                              ? 'Klik = zvýraznit signál · Ctrl+klik = přidat/odebrat v izolovaném režimu'
                              : 'Klik = zvýraznit síť'
                          }
                          className={`flex-1 flex items-center justify-between px-2 py-1.5 text-left font-mono-cad min-w-0 ${
                            isIso || isHi ? 'text-amber-300' : 'text-[#C5CCD6]'
                          }`}
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            {isIso ? (
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0 ring-1 ring-white/40"
                                style={{ backgroundColor: isoColor }}
                              />
                            ) : (
                              <Waypoints className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
                            )}
                            <span className="truncate">{net.name}</span>
                            {r.diffPair && (
                              <span className="px-1 bg-emerald-900/70 text-emerald-300 rounded text-[9px] shrink-0">
                                DP
                              </span>
                            )}
                            {r.allowedLayers !== 'both' && (
                              <span className="px-1 bg-red-900/60 text-red-300 rounded text-[9px] shrink-0">
                                {r.allowedLayers === 'top' ? 'L1' : 'L16'}
                              </span>
                            )}
                          </span>
                          <span className="text-[10px] text-[#8B95A5] shrink-0 ml-1">
                            {r.widthMm}mm · {sig?.wires.length ?? 0}tr
                          </span>
                        </button>
                        {mode === 'board' && onToggleIsolatedSignal && (
                          <button
                            type="button"
                            onClick={() => {
                              onToggleIsolatedSignal(net.name, 'toggle');
                              onSelectNet(net.name);
                            }}
                            title={
                              isIso
                                ? `Odebrat ${net.name} z izolace`
                                : `Přidat ${net.name} do izolovaného režimu (stejné jako Ctrl+klik)`
                            }
                            className={`p-1 mr-1 rounded shrink-0 transition-colors ${
                              isIso
                                ? 'text-amber-300 bg-amber-500/20 hover:bg-amber-500/35'
                                : 'text-[#64748B] hover:text-amber-300 hover:bg-[#313949]'
                            }`}
                          >
                            <Focus className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    );
                  })}
              </div>
            </div>
          </div>
        )}

        {tab === 'layers' && (
          <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5 text-[11px] text-[#8B95A5]">
                <Layers className="w-3.5 h-3.5 text-[#58A6FF]" />
                <span>Vrstvy ({mode === 'board' ? 'DPS' : 'Schéma'})</span>
              </div>
              {onOpenLayerDialog && (
                <button
                  onClick={onOpenLayerDialog}
                  className="inline-flex items-center gap-1 px-2 py-0.5 bg-[#252C38] hover:bg-[#323B4B] border border-[#3A4456] text-[#58A6FF] rounded text-[10px] font-medium"
                  title="Otevřít kompletní správce vrstev (vlastní vrstvy, presety, přesun objektů)"
                >
                  <Settings2 className="w-3 h-3" />
                  Správce
                </button>
              )}
            </div>

            {mode === 'board' && (
              <>
                {/* Quick Preset Chips */}
                {onApplyLayerPreset && (
                  <div className="grid grid-cols-5 gap-1">
                    {(
                      [
                        { id: 'all', label: 'Vše' },
                        { id: 'top', label: 'Top' },
                        { id: 'bottom', label: 'Bot' },
                        { id: 'copper', label: 'Měď' },
                        { id: 'keepout', label: 'Keep' },
                      ] as const
                    ).map((p) => (
                      <button
                        key={p.id}
                        onClick={() => onApplyLayerPreset(p.id)}
                        className="py-1 rounded bg-[#232833] hover:bg-[#303747] border border-[#323A4A] text-[10px] text-[#D4DBE6] transition-colors"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                )}

                {/* Single-Layer Dim Mode & Used-Only Filter */}
                <div className="flex items-center justify-between gap-1.5 bg-[#161920] border border-[#2B313D] rounded px-2 py-1.5">
                  {onToggleDimInactiveLayers && (
                    <label
                      className="inline-flex items-center gap-1.5 text-[10px] text-[#C5CCD6] cursor-pointer"
                      title="Ztlumit neaktivní vrstvy pro přehlednější routování"
                    >
                      <input
                        type="checkbox"
                        checked={dimInactiveLayers}
                        onChange={onToggleDimInactiveLayers}
                        className="accent-[#2E7DDF]"
                      />
                      <span>Single-Layer Dim</span>
                    </label>
                  )}
                  <label className="inline-flex items-center gap-1 text-[10px] text-[#9AA5B4] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={onlyUsedLayers}
                      onChange={(e) => setOnlyUsedLayers(e.target.checked)}
                      className="accent-emerald-500"
                    />
                    <span>Použité</span>
                  </label>
                </div>

                {/* Search Input */}
                <div className="relative">
                  <Search className="w-3 h-3 text-[#8B95A5] absolute left-2 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={layerSearch}
                    onChange={(e) => setLayerSearch(e.target.value)}
                    placeholder="Filtrovat vrstvy..."
                    className="w-full bg-[#14171D] border border-[#313846] rounded pl-6 pr-2 py-1 text-[11px] text-white focus:outline-none focus:border-[#58A6FF]"
                  />
                </div>
              </>
            )}

            {/* Layer Rows */}
            <div className="space-y-0.5">
              {filteredDockLayers.map((layer) => {
                const count = mode === 'board' ? boardLayerCounts.get(layer.number) || 0 : 0;
                const isSolo = soloLayerNum === layer.number;
                const isLocked = Boolean(layer.locked);
                const isCopperLayer = layer.number >= 1 && layer.number <= 16;
                const isActiveCopper = mode === 'board' && isCopperLayer && routingLayer === layer.number;

                return (
                  <div
                    key={layer.number}
                    className={`flex items-center justify-between gap-1 px-1.5 py-1 rounded transition-colors ${
                      isSolo
                        ? 'bg-amber-950/45 border border-amber-500/40'
                        : isActiveCopper
                        ? 'bg-[#252D3D] border border-[#3D5278]'
                        : 'hover:bg-[#262C36] border border-transparent'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                      <button
                        onClick={() => onToggleLayer(layer.number)}
                        title={layer.visible ? 'Skrýt vrstvu' : 'Zobrazit vrstvu'}
                        className={`p-0.5 rounded shrink-0 ${
                          layer.visible ? 'text-[#58A6FF]' : 'text-[#525E70] hover:text-[#94A3B8]'
                        }`}
                      >
                        {layer.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                      </button>

                      <label className="relative shrink-0 cursor-pointer" title="Změnit barvu vrstvy">
                        <span
                          className="w-3 h-3 rounded-xs block border border-white/25"
                          style={{ backgroundColor: layer.color }}
                        />
                        {onUpdateLayer && (
                          <input
                            type="color"
                            value={layer.color}
                            onChange={(e) => onUpdateLayer(layer.number, { color: e.target.value })}
                            className="sr-only"
                          />
                        )}
                      </label>

                      <button
                        type="button"
                        onClick={() => {
                          if (mode === 'board' && isCopperLayer && onChangeRoutingLayer) {
                            onChangeRoutingLayer(layer.number);
                          } else {
                            onToggleLayer(layer.number);
                          }
                        }}
                        title={
                          mode === 'board' && isCopperLayer
                            ? `Nastavit vrstvu ${layer.number} ${layer.name} jako aktivní pro routování`
                            : `Přepnout viditelnost vrstvy ${layer.number} ${layer.name}`
                        }
                        className="flex items-center gap-1.5 min-w-0 flex-1 text-left font-mono-cad"
                      >
                        <span className="text-[#8B95A5] w-5 text-right shrink-0 text-[10px]">{layer.number}</span>
                        <span className={`truncate text-[11px] ${layer.visible ? 'text-[#E6E9EF]' : 'text-[#64748B]'}`}>
                          {layer.name}
                        </span>
                      </button>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {mode === 'board' && count > 0 && (
                        <span className="font-mono-cad text-[9px] text-[#8B95A5] bg-[#14171D] px-1 rounded">
                          {count}
                        </span>
                      )}
                      {mode === 'board' && onToggleSoloLayer && (
                        <button
                          onClick={() => onToggleSoloLayer(layer.number)}
                          title={isSolo ? 'Ukončit Solo režim' : 'Solo: zobrazit pouze tuto vrstvu'}
                          className={`w-5 h-5 rounded flex items-center justify-center transition-colors ${
                            isSolo
                              ? 'bg-amber-500 text-black'
                              : 'text-[#6E7A8C] hover:text-amber-300 hover:bg-[#1A1F28]'
                          }`}
                        >
                          <Focus className="w-3 h-3" />
                        </button>
                      )}
                      {mode === 'board' && onUpdateLayer && (
                        <button
                          onClick={() => onUpdateLayer(layer.number, { locked: !isLocked })}
                          title={isLocked ? 'Odemknout vrstvu' : 'Zamknout vrstvu proti úpravám'}
                          className={`w-5 h-5 rounded flex items-center justify-center transition-colors ${
                            isLocked
                              ? 'bg-amber-900/60 text-amber-300'
                              : 'text-[#6E7A8C] hover:text-white hover:bg-[#1A1F28]'
                          }`}
                        >
                          {isLocked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Quick Layer Actions */}
            {mode === 'board' && highlightedNetName && onFlipSignalTracesLayer && (
              <div className="pt-2 border-t border-[#2B313C] space-y-1.5">
                <div className="text-[10px] text-[#8B95A5]">
                  Akce pro zvýrazněný signál <span className="text-amber-300 font-mono-cad">{highlightedNetName}</span>:
                </div>
                <button
                  onClick={() => onFlipSignalTracesLayer(highlightedNetName)}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 bg-[#242B38] hover:bg-[#313B4D] border border-[#3A465C] rounded text-[11px] text-sky-200 font-medium transition-colors"
                >
                  <ArrowRightLeft className="w-3.5 h-3.5" />
                  Přehodit trasy {highlightedNetName} (Top ↔ Bottom)
                </button>
              </div>
            )}
          </div>
        )}

        {tab === 'checks' && (
          <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
            {violations.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-8 text-center text-[#94A3B8] space-y-2">
                <CheckCircle2 className="w-7 h-7 text-emerald-400" />
                <div className="font-medium text-white">Žádné chyby nenalezeny</div>
                <div className="text-[11px]">
                  Spusťte {mode === 'board' ? 'DRC' : 'ERC'} z levé lišty nástrojů nebo příkazem v CMD řádku.
                </div>
              </div>
            ) : (
              violations.map((v) => (
                <button
                  key={v.id}
                  onClick={() => {
                    if (v.targetName) {
                      if (
                        project.schematic.parts.some((p) => p.name === v.targetName) ||
                        project.board.elements.some((el) => el.name === v.targetName)
                      ) {
                        onSelectPart(v.targetName);
                      } else {
                        onSelectNet(v.targetName);
                      }
                    }
                  }}
                  className="w-full text-left p-2.5 rounded bg-[#161920] border border-[#2C3340] hover:border-[#475569] space-y-1 transition-colors"
                >
                  <div className="flex items-center gap-1.5 font-mono-cad text-[11px]">
                    {v.severity === 'error' ? (
                      <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    )}
                    <span className={v.severity === 'error' ? 'text-red-300 font-semibold' : 'text-amber-300 font-semibold'}>
                      {v.code}
                    </span>
                  </div>
                  <div className="text-[#C5CCD6] leading-snug">{v.message}</div>
                </button>
              ))
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
