import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Download,
  FileCheck2,
  FolderOpen,
  Grid3X3,
  Layers,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { EagleClearanceMatrix, EagleDrcSettings, EagleRouteConfig } from '../types/eagle';
import {
  EAGLE_DRU_PRESETS,
  parseDruLengthToMm,
  parseEagleDruFile,
  parseLayerSetupLayers,
  serializeEagleDruFile,
  type EagleDruPreset,
} from '../engine/eagleDru';
import { resolveDrcClearanceMatrix } from '../engine/netRules';

interface DrcDialogProps {
  open: boolean;
  rulesOnly?: boolean;
  drc: EagleDrcSettings;
  boardWidthMm: number;
  boardHeightMm: number;
  routeConfig?: EagleRouteConfig;
  onChangeRouteConfig?: (updates: Partial<EagleRouteConfig>) => void;
  onOpenClassMatrix?: () => void;
  onClose: () => void;
  onSaveAndCheck: (nextDrc: EagleDrcSettings, nextW: number, nextH: number) => void;
}

type MatrixObjType = 'wire' | 'pad' | 'via' | 'smd';

const MATRIX_OBJECTS: Array<{ id: MatrixObjType; label: string; short: string; color: string }> = [
  { id: 'wire', label: 'Vodič (Wire)', short: 'Wire', color: 'text-rose-300' },
  { id: 'pad', label: 'THT Pad', short: 'Pad', color: 'text-emerald-300' },
  { id: 'via', label: 'Prokov (Via)', short: 'Via', color: 'text-teal-300' },
  { id: 'smd', label: 'SMD Pad', short: 'SMD', color: 'text-sky-300' },
];

type MatrixCellMeta = {
  key: keyof EagleClearanceMatrix;
  druParam: string;
};

const MATRIX_CELL_MAP: Record<MatrixObjType, Record<MatrixObjType, MatrixCellMeta>> = {
  wire: {
    wire: { key: 'wireWireMm', druParam: 'mdWireWire' },
    pad: { key: 'wirePadMm', druParam: 'mdWirePad' },
    via: { key: 'wireViaMm', druParam: 'mdWireVia' },
    smd: { key: 'smdWireMm', druParam: 'mdWirePad' },
  },
  pad: {
    wire: { key: 'wirePadMm', druParam: 'mdWirePad' },
    pad: { key: 'padPadMm', druParam: 'mdPadPad' },
    via: { key: 'padViaMm', druParam: 'mdPadVia' },
    smd: { key: 'smdPadMm', druParam: 'mdSmdPad' },
  },
  via: {
    wire: { key: 'wireViaMm', druParam: 'mdWireVia' },
    pad: { key: 'padViaMm', druParam: 'mdPadVia' },
    via: { key: 'viaViaMm', druParam: 'mdViaVia' },
    smd: { key: 'smdViaMm', druParam: 'mdSmdVia' },
  },
  smd: {
    wire: { key: 'smdWireMm', druParam: 'mdWirePad' },
    pad: { key: 'smdPadMm', druParam: 'mdSmdPad' },
    via: { key: 'smdViaMm', druParam: 'mdSmdVia' },
    smd: { key: 'smdSmdMm', druParam: 'mdSmdSmd' },
  },
};

function computeMatrixMin(m: EagleClearanceMatrix): number {
  return Number(
    Math.min(
      m.wireWireMm,
      m.wirePadMm,
      m.wireViaMm,
      m.padPadMm,
      m.padViaMm,
      m.viaViaMm,
      m.smdWireMm,
      m.smdPadMm,
      m.smdViaMm,
      m.smdSmdMm
    ).toFixed(4)
  );
}

export const DrcDialog: React.FC<DrcDialogProps> = ({
  open,
  rulesOnly = false,
  drc,
  boardWidthMm,
  boardHeightMm,
  routeConfig,
  onChangeRouteConfig,
  onOpenClassMatrix,
  onClose,
  onSaveAndCheck,
}) => {
  const [activeTab, setActiveTab] = useState<'general' | 'clearance'>('general');
  const [draft, setDraft] = useState<EagleDrcSettings>(drc);
  const [matrix, setMatrix] = useState<EagleClearanceMatrix>(() => resolveDrcClearanceMatrix(drc));
  const [uniformClearanceMm, setUniformClearanceMm] = useState<number>(drc.minClearanceMm ?? 0.2);
  const [wMm, setWMm] = useState(boardWidthMm);
  const [hMm, setHMm] = useState(boardHeightMm);
  const [syncAutorouter, setSyncAutorouter] = useState(true);
  const [pendingRouteUpdates, setPendingRouteUpdates] = useState<Partial<EagleRouteConfig> | null>(null);
  const [loadedSummary, setLoadedSummary] = useState<string | null>(null);
  const [importError, setImportError] = useState('');
  const [reading, setReading] = useState(false);
  const importId = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      const resolved = resolveDrcClearanceMatrix(drc);
      setDraft({ ...drc, clearanceMatrix: resolved });
      setMatrix(resolved);
      setUniformClearanceMm(drc.minClearanceMm ?? 0.2);
      setWMm(boardWidthMm);
      setHMm(boardHeightMm);
      setPendingRouteUpdates(null);
      setLoadedSummary(null);
      setImportError('');
      setReading(false);
      setActiveTab('general');
    }
    return () => { importId.current++; };
  }, [open, drc, boardWidthMm, boardHeightMm]);

  if (!open) return null;

  const updateMatrixField = (key: keyof EagleClearanceMatrix, value: number) => {
    const clean = Number.isFinite(value) && value >= 0 ? Number(value.toFixed(4)) : 0;
    const nextMatrix: EagleClearanceMatrix = { ...matrix, [key]: clean };
    setMatrix(nextMatrix);
    setDraft((prev) => ({
      ...prev,
      minClearanceMm: computeMatrixMin(nextMatrix),
      clearanceMatrix: nextMatrix,
    }));
  };

  const applyUniformClearance = (val: number) => {
    const clean = Number.isFinite(val) && val >= 0.05 ? Number(val.toFixed(4)) : 0.15;
    const nextMatrix: EagleClearanceMatrix = {
      ...matrix,
      wireWireMm: clean,
      wirePadMm: clean,
      wireViaMm: clean,
      padPadMm: clean,
      padViaMm: clean,
      viaViaMm: clean,
      smdWireMm: clean,
      smdPadMm: clean,
      smdViaMm: clean,
      smdSmdMm: clean,
    };
    setUniformClearanceMm(clean);
    setMatrix(nextMatrix);
    setDraft((prev) => ({
      ...prev,
      minClearanceMm: clean,
      clearanceMatrix: nextMatrix,
    }));
  };

  const handleLoadDruFile = async (file: File | undefined) => {
    if (!file) return;
    const request = ++importId.current;
    setReading(true);
    setImportError('');
    try {
      const parsed = parseEagleDruFile(await file.text(), file.name);
      if (request !== importId.current) return;
      const keys = ['msWidth', 'msDrill', 'mdWireWire', 'mdWirePad', 'mdWireVia', 'mdCopperDimension',
        'mdViaVia', 'mdPadPad', 'mdPadVia', 'mdSmdPad', 'mdSmdVia', 'mdSmdSmd', 'mdDrill', 'rlMinViaOuter',
        'mdViaViaSameLayer', 'rlMinPadTop'];
      const present = keys.filter(key => key in parsed.rawParams);
      if (!present.length || present.some(key => !Number.isFinite(parseDruLengthToMm(parsed.rawParams[key], NaN)))) {
        setImportError('Soubor neobsahuje platná pravidla EAGLE DRU. Dosavadní nastavení zůstalo zachováno.');
        return;
      }
      const resolved = resolveDrcClearanceMatrix(parsed.drc);
      setDraft({ ...parsed.drc, clearanceMatrix: resolved });
      setMatrix(resolved);
      setUniformClearanceMm(parsed.drc.minClearanceMm);
      setPendingRouteUpdates(parsed.suggestedRouteConfig);
      setLoadedSummary(
        `Načten soubor ${file.name} (${Object.keys(parsed.rawParams).length} parametrů EAGLE DRU · vrstvy ${parsed.layerSetup} · Wire-Wire ${resolved.wireWireMm} mm, Wire-Pad ${resolved.wirePadMm} mm, Wire-Via ${resolved.wireViaMm} mm)`
      );
    } catch {
      if (request === importId.current) setImportError('Soubor DRU se nepodařilo načíst.');
    } finally {
      if (request === importId.current) setReading(false);
    }
  };

  const handleSelectPreset = (preset: EagleDruPreset) => {
    importId.current++;
    setReading(false);
    setImportError('');
    const resolved = resolveDrcClearanceMatrix(preset.drc);
    setDraft({ ...preset.drc, clearanceMatrix: resolved });
    setMatrix(resolved);
    setUniformClearanceMm(preset.drc.minClearanceMm);
    setPendingRouteUpdates(preset.suggestedRouteConfig);
    setLoadedSummary(`Vybrán profil ${preset.name}`);
  };

  const buildFinalDraft = (): EagleDrcSettings => ({
    ...draft,
    // Preserve unedited EAGLE tokens, including their original units. The
    // geometry engine uses the explicit outer ring before its fallback.
    ...(draft.eagleParams && draft.annularRingMm !== undefined &&
      parseDruLengthToMm(draft.eagleParams.rlMinViaOuter, NaN) !== draft.annularRingMm
      ? { eagleParams: { ...draft.eagleParams, rlMinViaOuter: draft.annularRingMm + 'mm' } } : {}),
    minClearanceMm: computeMatrixMin(matrix),
    clearanceMatrix: matrix,
  });

  const handleExportDruFile = () => {
    const finalDraft = buildFinalDraft();
    const content = serializeEagleDruFile(finalDraft, { ...routeConfig, ...pendingRouteUpdates }, finalDraft.druName || 'eagle-cloud-eda');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeName = (finalDraft.druName || 'eagle-rules').replace(/\.dru$/i, '') + '.dru';
    a.href = url;
    a.download = safeName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const commitSave = () => {
    const finalDraft = buildFinalDraft();
    if (syncAutorouter && onChangeRouteConfig) {
      const ring = finalDraft.annularRingMm ?? 0.15;
      const keepVia = !pendingRouteUpdates && finalDraft.minDrillMm === drc.minDrillMm &&
        finalDraft.annularRingMm === drc.annularRingMm;
      const viaDrillMm = keepVia ? Math.max(routeConfig?.viaDrillMm ?? 0, finalDraft.minDrillMm) : finalDraft.minDrillMm;
      const viaDia = Number(Math.max(viaDrillMm + 2 * ring, viaDrillMm + 0.25).toFixed(4));
      const traceWidthMm = pendingRouteUpdates || finalDraft.minTraceWidthMm !== drc.minTraceWidthMm
        ? finalDraft.minTraceWidthMm : Math.max(finalDraft.minTraceWidthMm, routeConfig?.traceWidthMm ?? 0);
      onChangeRouteConfig({
        ...pendingRouteUpdates,
        activeCopperLayers: parseLayerSetupLayers(finalDraft.layerSetup),
        clearanceMm: matrix.wireWireMm,
        traceWidthMm,
        powerTraceWidthMm: Math.max(traceWidthMm, pendingRouteUpdates?.powerTraceWidthMm ?? routeConfig?.powerTraceWidthMm ?? 0),
        viaDrillMm,
        viaDiameterMm: Math.max(viaDia, (keepVia ? routeConfig : pendingRouteUpdates)?.viaDiameterMm ?? 0),
      });
    }
    onSaveAndCheck(finalDraft, wMm, hMm);
  };

  const invalidDimensions = !(draft.minTraceWidthMm > 0 && draft.minDrillMm > 0 &&
    (draft.boardEdgeClearanceMm ?? 0) >= 0 && (draft.annularRingMm ?? 0.15) >= 0);
  const hasMixedMatrix =
    new Set([
      matrix.wireWireMm,
      matrix.wirePadMm,
      matrix.wireViaMm,
      matrix.padPadMm,
      matrix.padViaMm,
      matrix.viaViaMm,
      matrix.smdWireMm,
      matrix.smdPadMm,
      matrix.smdViaMm,
      matrix.smdSmdMm,
    ]).size > 1;

  return (
    <div role="dialog" aria-modal="true" aria-label={rulesOnly ? 'Správa DRU' : 'Pravidla DRC'} className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-3xl bg-[#1A1E25] border border-[#343B47] rounded-xl shadow-2xl overflow-hidden text-xs flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#13161C] border-b border-[#2A303C] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-4 h-4 text-amber-400" />
            <div>
              <h2 className="font-display text-sm font-semibold text-white">
                {rulesOnly ? 'Správa DRU · Autorouter' : 'DRC — Autodesk EAGLE Design Rules (.dru) & Matice rozestupů'}
              </h2>
              <p className="text-[11px] text-[#8B95A5]">
                {rulesOnly ? 'Pravidla platí pro celou desku. Po uložení se vrátíte do AUTO.' : 'Nastavení rozestupů Wire / Pad / Via / SMD, import .dru a rozměry desky'}
              </p>
            </div>
          </div>
          <button aria-label="Zavřít bez uložení" onClick={onClose} className="text-[#8B95A5] hover:text-white p-1 rounded hover:bg-[#232A35]">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-2.5 bg-[#151820] border-b border-[#2A303C] flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setActiveTab('general')}
              className={`px-3.5 py-2 text-xs font-medium rounded-t-lg border-b-2 transition-colors flex items-center gap-1.5 ${
                activeTab === 'general'
                  ? 'border-[#2E7DDF] text-white bg-[#1A1E25]'
                  : 'border-transparent text-[#8B95A5] hover:text-white'
              }`}
            >
              <FileCheck2 className="w-3.5 h-3.5" />
              Profily &amp; Základní (.dru)
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('clearance')}
              className={`px-3.5 py-2 text-xs font-medium rounded-t-lg border-b-2 transition-colors flex items-center gap-1.5 ${
                activeTab === 'clearance'
                  ? 'border-amber-400 text-white bg-[#1A1E25]'
                  : 'border-transparent text-[#8B95A5] hover:text-white'
              }`}
            >
              <Grid3X3 className="w-3.5 h-3.5 text-amber-400" />
              Rozestupy (Vodič / Pad / Via / SMD)
              {hasMixedMatrix && (
                <span className="ml-1 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-mono-cad">
                  vlastní
                </span>
              )}
            </button>
          </div>
          {onOpenClassMatrix && (
            <button
              type="button"
              disabled={reading || invalidDimensions}
              onClick={() => {
                commitSave();
                onClose();
                onOpenClassMatrix();
              }}
              className="mb-1.5 px-2.5 py-1 rounded-md bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-200 text-[11px] font-medium flex items-center gap-1 transition-colors"
              title="Nastavit rozestupy mezi jednotlivými třídami vodičů (např. Power ↔ RF ↔ Default)"
            >
              Matice tříd (CLASS × CLASS)
              <ArrowRight className="w-3 h-3" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {activeTab === 'general' ? (
            <>
              {/* Import / Export .dru Bar */}
              <div className="p-3.5 rounded-lg bg-[#14171E] border border-[#2B3340] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <FileCheck2 className="w-4 h-4 text-emerald-400" />
                    <div>
                      <div className="font-semibold text-white">
                        Soubor pravidel Autodesk EAGLE (.dru)
                        {draft.druName && (
                          <span className="ml-2 px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 font-mono-cad text-[11px]">
                            {draft.druName}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#8B95A5]">
                        Načte i celou matici <code>mdWireWire</code>, <code>mdWirePad</code>, <code>mdWireVia</code>,{' '}
                        <code>mdPadVia</code>, <code>mdViaVia</code>, <code>mdSmd*</code> a <code>mdDrill</code>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".dru,text/plain"
                      className="hidden"
                      onChange={(e) => {
                        void handleLoadDruFile(e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="px-3 py-1.5 bg-[#2E7DDF] hover:bg-[#3A8BEE] text-white font-medium rounded-lg flex items-center gap-1.5 transition-colors shadow-xs"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      Načíst .dru ze souboru…
                    </button>
                    <button
                      type="button"
                      disabled={reading || invalidDimensions}
                      onClick={handleExportDruFile}
                      className="px-3 py-1.5 bg-[#232A36] hover:bg-[#2E3746] border border-[#364052] text-[#D5DCE6] rounded-lg flex items-center gap-1.5 transition-colors"
                      title="Uložit aktuální pravidla včetně matice rozestupů jako soubor .dru pro Autodesk EAGLE"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Export .dru
                    </button>
                  </div>
                </div>

                {importError && <p role="alert" className="text-rose-300">{importError}</p>}
                {loadedSummary && (
                  <div className="px-2.5 py-1.5 rounded bg-emerald-950/60 border border-emerald-500/40 text-emerald-200 text-[11px] font-mono-cad">
                    {loadedSummary}
                  </div>
                )}
                {draft.druDescription && (
                  <div className="text-[11px] text-[#9AA5B4] italic line-clamp-2">{draft.druDescription}</div>
                )}
              </div>

              {/* Built-in Manufacturer DRU Presets */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9AA5B4] flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                    Předdefinované profily výrobců (1 kliknutí):
                  </span>
                  {draft.layerSetup && (
                    <span className="text-[11px] font-mono-cad text-sky-300 flex items-center gap-1">
                      <Layers className="w-3 h-3" />
                      Stackup: {draft.layerSetup}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {EAGLE_DRU_PRESETS.map((preset) => {
                    const isActive =
                      draft.druName === preset.drc.druName &&
                      (Math.abs(draft.minClearanceMm - preset.drc.minClearanceMm) < 0.002 &&
                        Math.abs(draft.minTraceWidthMm - preset.drc.minTraceWidthMm) < 0.002 &&
                        Math.abs(draft.minDrillMm - preset.drc.minDrillMm) < 0.002);
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => handleSelectPreset(preset)}
                        className={`p-2.5 rounded-lg border text-left transition-colors ${
                          isActive
                            ? 'bg-blue-950/50 border-blue-500/70 text-white'
                            : 'bg-[#151820] border-[#282F3D] hover:bg-[#1C212B] text-[#C5CCD6]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-white text-xs">{preset.manufacturer}</span>
                          <span className="px-1.5 py-0.5 rounded bg-[#232A36] text-amber-300 font-mono-cad text-[10px]">
                            {preset.badge}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#9AA5B4] mt-0.5 truncate">{preset.name}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Numeric DRC Parameters */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-1">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[#8B95A5]">
                      Globální mezera (mm)
                      <span className="ml-1 text-[10px] text-[#64748B] font-mono-cad">
                        ({(draft.minClearanceMm / 0.0254).toFixed(1)} mil)
                      </span>
                    </label>
                    <button
                      type="button"
                      onClick={() => setActiveTab('clearance')}
                      className="text-[10px] text-amber-400 hover:text-amber-300 underline"
                    >
                      Matice…
                    </button>
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    min="0.05"
                    value={draft.minClearanceMm}
                    onChange={(e) => applyUniformClearance(parseFloat(e.target.value) || 0.15)}
                    className="w-full bg-[#13161B] border border-[#343B47] rounded px-2.5 py-1.5 text-white font-mono-cad"
                  />
                </div>
                <div>
                  <label className="block text-[#8B95A5] mb-1">
                    Min. šířka spoje / msWidth (mm)
                    <span className="ml-1 text-[10px] text-[#64748B] font-mono-cad">
                      ({(draft.minTraceWidthMm / 0.0254).toFixed(1)} mil)
                    </span>
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.05"
                    aria-label="Minimální šířka spoje v mm"
                    value={draft.minTraceWidthMm}
                    onChange={(e) => setDraft({ ...draft, minTraceWidthMm: parseFloat(e.target.value) || 0.15 })}
                    className="w-full bg-[#13161B] border border-[#343B47] rounded px-2.5 py-1.5 text-white font-mono-cad"
                  />
                </div>
                <div>
                  <label className="block text-[#8B95A5] mb-1">
                    Min. vrtání / msDrill (mm)
                    <span className="ml-1 text-[10px] text-[#64748B] font-mono-cad">
                      ({(draft.minDrillMm / 0.0254).toFixed(1)} mil)
                    </span>
                  </label>
                  <input
                    type="number"
                    step="0.05"
                    min="0.1"
                    value={draft.minDrillMm}
                    onChange={(e) => setDraft({ ...draft, minDrillMm: parseFloat(e.target.value) || 0.3 })}
                    className="w-full bg-[#13161B] border border-[#343B47] rounded px-2.5 py-1.5 text-white font-mono-cad"
                  />
                </div>
                <div>
                  <label className="block text-[#8B95A5] mb-1">Odstup od hrany DPS (mm)</label>
                  <input
                    type="number"
                    step="0.05"
                    min="0"
                    value={draft.boardEdgeClearanceMm}
                    onChange={(e) => setDraft({ ...draft, boardEdgeClearanceMm: parseFloat(e.target.value) || 0.3 })}
                    className="w-full bg-[#13161B] border border-[#343B47] rounded px-2.5 py-1.5 text-white font-mono-cad"
                  />
                </div>
                <div>
                  <label className="block text-[#8B95A5] mb-1">Min. mezikruží Via (rlMinViaOuter)</label>
                  <input
                    type="number"
                    step="0.025"
                    min="0.05"
                    aria-label="Minimální mezikruží v mm"
                    value={draft.annularRingMm ?? 0.15}
                    onChange={(e) => setDraft({ ...draft, annularRingMm: parseFloat(e.target.value) || 0.15 })}
                    className="w-full bg-[#13161B] border border-[#343B47] rounded px-2.5 py-1.5 text-white font-mono-cad"
                  />
                </div>
                <div>
                  <label className="block text-[#8B95A5] mb-1">EAGLE layerSetup</label>
                  <input
                    type="text"
                    aria-label="EAGLE layerSetup"
                    value={draft.layerSetup || '(1*16)'}
                    onChange={(e) => setDraft({ ...draft, layerSetup: e.target.value })}
                    className="w-full bg-[#13161B] border border-[#343B47] rounded px-2.5 py-1.5 text-sky-300 font-mono-cad"
                  />
                </div>
              </div>

              {onChangeRouteConfig && (
                <label className="flex items-center gap-2.5 p-2.5 rounded-lg bg-[#141821] border border-[#2B3342] cursor-pointer text-[#D5DCE6]">
                  <input
                    type="checkbox"
                    checked={syncAutorouter}
                    onChange={(e) => setSyncAutorouter(e.target.checked)}
                    className="rounded border-[#343C4A]"
                  />
                  <span>
                    Převzít tato pravidla i jako výchozí parametry pro <b>AutoRouter</b> (rozestupy, min. šířka spoje,
                    průměr prokovů a vrstvy z <code>layerSetup</code>)
                  </span>
                </label>
              )}

              {!rulesOnly && (
                <div className="pt-3 border-t border-[#2E3440] space-y-2">
                  <div className="font-semibold text-[#E6E9EF]">Obrys desky (Layer 20 Dimension)</div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[#8B95A5] mb-1">Šířka desky X (mm)</label>
                      <input
                        type="number"
                        min="10"
                        max="500"
                        value={wMm}
                        onChange={(e) => setWMm(parseFloat(e.target.value) || 56)}
                        className="w-full bg-[#13161B] border border-[#343B47] rounded px-2.5 py-1.5 text-white font-mono-cad"
                      />
                    </div>
                    <div>
                      <label className="block text-[#8B95A5] mb-1">Výška desky Y (mm)</label>
                      <input
                        type="number"
                        min="10"
                        max="500"
                        value={hMm}
                        onChange={(e) => setHMm(parseFloat(e.target.value) || 36)}
                        className="w-full bg-[#13161B] border border-[#343B47] rounded px-2.5 py-1.5 text-white font-mono-cad"
                      />
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : (
            /* TAB 2: Autodesk EAGLE Clearance Matrix (Wire / Pad / Via / SMD) */
            <div className="space-y-4">
              <div className="p-3 rounded-lg bg-[#141821] border border-[#2B3342] flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-white">
                    Různé signály — Matice minimálních rozestupů (EAGLE Clearance)
                  </div>
                  <div className="text-[11px] text-[#8B95A5]">
                    Hodnoty v mm platí symetricky pro oba směry. AutoRouter i DRC hlídají maximum z této matice a matice tříd vodičů.
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-[#9AA5B4]">Sjednotit vše:</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0.05"
                    value={uniformClearanceMm}
                    onChange={(e) => setUniformClearanceMm(parseFloat(e.target.value) || 0.15)}
                    className="w-20 bg-[#13161B] border border-[#343B47] rounded px-2 py-1 text-white font-mono-cad text-right"
                  />
                  <span className="text-[11px] text-[#64748B]">mm</span>
                  <button
                    type="button"
                    onClick={() => applyUniformClearance(uniformClearanceMm)}
                    className="px-2.5 py-1 rounded bg-[#232B38] hover:bg-[#2F3A4B] border border-[#3B4659] text-white font-medium transition-colors"
                  >
                    Nastavit
                  </button>
                </div>
              </div>

              {/* 4×4 Symmetric Matrix */}
              <div className="overflow-x-auto rounded-lg border border-[#2D3544] bg-[#131720]">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#181D27] border-b border-[#2D3544]">
                      <th className="p-2.5 text-left text-[#8B95A5] font-medium w-32">Objekt ↔ Objekt</th>
                      {MATRIX_OBJECTS.map((col) => (
                        <th key={col.id} className={`p-2.5 text-center font-semibold ${col.color}`}>
                          {col.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {MATRIX_OBJECTS.map((row, rIdx) => (
                      <tr key={row.id} className="border-b border-[#242B37] last:border-b-0">
                        <td className={`p-2.5 font-semibold bg-[#171B24] border-r border-[#242B37] ${row.color}`}>
                          {row.label}
                        </td>
                        {MATRIX_OBJECTS.map((col, cIdx) => {
                          const meta = MATRIX_CELL_MAP[row.id][col.id];
                          const val = matrix[meta.key];
                          const isLower = cIdx < rIdx;
                          return (
                            <td
                              key={col.id}
                              className={`p-2 text-center border-r border-[#242B37] last:border-r-0 ${
                                isLower ? 'bg-[#12151C]/70' : 'bg-[#151A24]'
                              }`}
                            >
                              {isLower ? (
                                <div className="flex flex-col items-center justify-center opacity-55">
                                  <span className="font-mono-cad text-[#9AA5B4] text-xs">{val.toFixed(3)} mm</span>
                                  <span className="text-[10px] text-[#64748B] font-mono-cad">
                                    {(val / 0.0254).toFixed(1)} mil
                                  </span>
                                </div>
                              ) : (
                                <div className="flex flex-col items-center gap-1">
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="number"
                                      step="0.01"
                                      min="0"
                                      value={val}
                                      onChange={(e) => updateMatrixField(meta.key, parseFloat(e.target.value))}
                                      className="w-20 bg-[#0F131A] border border-[#343E50] focus:border-amber-400 rounded px-2 py-1 text-white font-mono-cad text-right outline-none"
                                    />
                                    <span className="text-[10px] text-[#64748B]">mm</span>
                                  </div>
                                  <div className="flex items-center gap-1.5 text-[10px] font-mono-cad text-[#7C8798]">
                                    <span>{(val / 0.0254).toFixed(1)} mil</span>
                                    <span className="text-[#4B5565]">·</span>
                                    <span className="text-[#6B7A90]">{meta.druParam}</span>
                                  </div>
                                </div>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Drill, Same-Signal Via-Via & Edge Clearances */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3 rounded-lg bg-[#141821] border border-[#2B3342]">
                  <label className="block text-[#C5CCD6] font-medium mb-1">
                    Měď ↔ Vrtaný otvor (<code>mdDrill</code>)
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      step="0.025"
                      min="0"
                      value={matrix.drillClearanceMm}
                      onChange={(e) => updateMatrixField('drillClearanceMm', parseFloat(e.target.value))}
                      className="w-full bg-[#0F131A] border border-[#343E50] rounded px-2.5 py-1.5 text-white font-mono-cad"
                    />
                    <span className="text-[#64748B] shrink-0">mm</span>
                  </div>
                  <div className="text-[10px] text-[#7C8798] mt-1 font-mono-cad">
                    {(matrix.drillClearanceMm / 0.0254).toFixed(1)} mil · odstup od nepokovených děr (Hole)
                  </div>
                </div>

                <div className="p-3 rounded-lg bg-[#141821] border border-[#2B3342]">
                  <label className="block text-[#C5CCD6] font-medium mb-1">
                    Stejný signál Via ↔ Via
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      step="0.025"
                      min="0"
                      value={matrix.sameSignalViaViaMm}
                      onChange={(e) => updateMatrixField('sameSignalViaViaMm', parseFloat(e.target.value))}
                      className="w-full bg-[#0F131A] border border-[#343E50] rounded px-2.5 py-1.5 text-white font-mono-cad"
                    />
                    <span className="text-[#64748B] shrink-0">mm</span>
                  </div>
                  <div className="text-[10px] text-[#7C8798] mt-1 font-mono-cad">
                    {(matrix.sameSignalViaViaMm / 0.0254).toFixed(1)} mil · <code>mdViaViaSameLayer</code>
                  </div>
                </div>

                <div className="p-3 rounded-lg bg-[#141821] border border-[#2B3342]">
                  <label className="block text-[#C5CCD6] font-medium mb-1">
                    Měď ↔ Hrana DPS (<code>mdCopperDimension</code>)
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      step="0.05"
                      min="0"
                      value={draft.boardEdgeClearanceMm}
                      onChange={(e) =>
                        setDraft({ ...draft, boardEdgeClearanceMm: parseFloat(e.target.value) || 0.3 })
                      }
                      className="w-full bg-[#0F131A] border border-[#343E50] rounded px-2.5 py-1.5 text-white font-mono-cad"
                    />
                    <span className="text-[#64748B] shrink-0">mm</span>
                  </div>
                  <div className="text-[10px] text-[#7C8798] mt-1 font-mono-cad">
                    {(draft.boardEdgeClearanceMm / 0.0254).toFixed(1)} mil · Layer 20 Dimension
                  </div>
                </div>
              </div>

              {/* Bridge to Net Class × Net Class Clearance Matrix */}
              {onOpenClassMatrix && (
                <div className="p-3.5 rounded-lg bg-sky-950/35 border border-sky-500/35 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-sky-200">
                      Potřebujete jiné rozestupy mezi třídami vodičů (např. Napájení ↔ RF, HV ↔ Signál)?
                    </div>
                    <div className="text-[11px] text-sky-200/75 mt-0.5">
                      V matici <b>CLASS × CLASS</b> nastavíte přesný minimální rozestup mezi každou dvojicí tříd sítí (ukládá se přímo do EAGLE <code>&lt;classes&gt;</code>).
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={reading || invalidDimensions}
                    onClick={() => {
                      commitSave();
                      onClose();
                      onOpenClassMatrix();
                    }}
                    className="px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-medium flex items-center gap-1.5 transition-colors shrink-0"
                  >
                    Uložit &amp; Otevřít matici tříd (CLASS × CLASS)
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-[#13161C] border-t border-[#2A303C] flex justify-end gap-2">
          <button onClick={onClose} className="px-3.5 py-1.5 bg-[#262C36] hover:bg-[#323A47] text-[#C5CCD6] rounded-lg">
            Zrušit
          </button>
          {invalidDimensions && <span role="alert" className="mr-auto text-rose-300 self-center">Zkontrolujte rozměry spojů, vrtání a odstup od hrany.</span>}
          <button
            disabled={reading || invalidDimensions}
            onClick={() => {
              commitSave();
              onClose();
            }}
            className="px-4 py-1.5 bg-[#2E7DDF] hover:bg-[#3A8BEE] text-white font-medium rounded-lg"
          >
            {rulesOnly ? 'Použít pravidla v AUTO' : 'Uložit pravidla & Spustit DRC'}
          </button>
        </div>
      </div>
    </div>
  );
};
