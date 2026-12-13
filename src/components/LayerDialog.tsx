import React, { useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  Eye,
  EyeOff,
  Focus,
  Layers,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Search,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import type { BoardLayerPreset, EagleBoard, EagleLayer, EagleLibrary } from '../types/eagle';
import {
  BUILTIN_BOARD_LAYER_PRESETS,
  computeBoardLayerCounts,
  getLayerCategory,
  type LayerCategory,
} from '../engine/boardLayerOps';

interface LayerDialogProps {
  open: boolean;
  layers: EagleLayer[];
  board: EagleBoard;
  libraries: EagleLibrary[];
  soloLayerNum: number | null;
  dimInactiveLayers: boolean;
  customPresets: BoardLayerPreset[];
  onClose: () => void;
  onToggleLayer: (num: number) => void;
  onUpdateLayer: (num: number, patch: Partial<EagleLayer>) => void;
  onToggleSoloLayer: (num: number) => void;
  onToggleDimInactiveLayers: () => void;
  onApplyPreset: (preset: 'all' | 'top' | 'bottom' | 'none' | 'copper' | 'assembly' | 'keepout') => void;
  onApplyVisibleLayerSet: (visibleNums: number[], label?: string) => void;
  onSaveCustomPreset: (name: string) => void;
  onDeleteCustomPreset: (id: string) => void;
  onAddCustomLayer: (number: number, name: string, color: string) => void;
  onDeleteCustomLayer: (number: number) => void;
  onResetLayerColors: () => void;
  onUnlockAllLayers: () => void;
  onMoveBoardLayerObjects: (fromLayer: number, toLayer: number) => void;
  onClearBoardLayerObjects: (layerNum: number) => void;
}

const CATEGORY_TABS: { id: LayerCategory; label: string }[] = [
  { id: 'all', label: 'Vše' },
  { id: 'used', label: 'Pouze použité' },
  { id: 'copper', label: 'Měď' },
  { id: 'silkscreen', label: 'Potisk & Text' },
  { id: 'keepout', label: 'Keepout / Restrict' },
  { id: 'mechanical', label: 'Mechanické & Ostatní' },
  { id: 'schematic', label: 'Schéma' },
];

export const LayerDialog: React.FC<LayerDialogProps> = ({
  open,
  layers,
  board,
  libraries,
  soloLayerNum,
  dimInactiveLayers,
  customPresets,
  onClose,
  onToggleLayer,
  onUpdateLayer,
  onToggleSoloLayer,
  onToggleDimInactiveLayers,
  onApplyPreset,
  onApplyVisibleLayerSet,
  onSaveCustomPreset,
  onDeleteCustomPreset,
  onAddCustomLayer,
  onDeleteCustomLayer,
  onResetLayerColors,
  onUnlockAllLayers,
  onMoveBoardLayerObjects,
  onClearBoardLayerObjects,
}) => {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<LayerCategory>('all');
  const [showAddLayerForm, setShowAddLayerForm] = useState(false);
  const [newLayerNum, setNewLayerNum] = useState('100');
  const [newLayerName, setNewLayerName] = useState('CustomDoc');
  const [newLayerColor, setNewLayerColor] = useState('#38BDF8');

  const [showSavePreset, setShowSavePreset] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');

  const [showMoveTool, setShowMoveTool] = useState(false);
  const [moveFromLayer, setMoveFromLayer] = useState<number>(21);
  const [moveToLayer, setMoveToLayer] = useState<number>(22);
  const [confirmClearLayer, setConfirmClearLayer] = useState<number | null>(null);

  const layerCounts = useMemo(() => open ? computeBoardLayerCounts(board, libraries) : new Map<number, number>(), [open, board, libraries]);

  const filteredLayers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...layers]
      .sort((a, b) => a.number - b.number)
      .filter((l) => {
        if (q) {
          const matches = String(l.number).includes(q) || l.name.toLowerCase().includes(q);
          if (!matches) return false;
        }
        if (category === 'all') return true;
        if (category === 'used') return (layerCounts.get(l.number) || 0) > 0;
        return getLayerCategory(l.number) === category;
      });
  }, [layers, search, category, layerCounts]);

  const usedLayersCount = useMemo(
    () => layers.filter((l) => (layerCounts.get(l.number) || 0) > 0).length,
    [layers, layerCounts]
  );

  const lockedCount = useMemo(() => layers.filter((l) => l.locked).length, [layers]);
  const visibleCount = useMemo(() => layers.filter((l) => l.visible).length, [layers]);

  if (!open) return null;

  const handleCreateCustomLayer = (e: React.FormEvent) => {
    e.preventDefault();
    const num = parseInt(newLayerNum, 10);
    const trimmed = newLayerName.trim();
    if (!Number.isFinite(num) || num < 2 || num > 255 || !trimmed) return;
    if (layers.some((l) => l.number === num)) return;
    onAddCustomLayer(num, trimmed, newLayerColor);
    setNewLayerNum(String(Math.min(255, num + 1)));
    setNewLayerName(`UserLayer${num + 1}`);
    setShowAddLayerForm(false);
  };

  const handleCreatePreset = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newPresetName.trim();
    if (!trimmed) return;
    onSaveCustomPreset(trimmed);
    setNewPresetName('');
    setShowSavePreset(false);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
      <div role="dialog" aria-modal="true" aria-label="Správce vrstev" onKeyDown={(event) => { event.stopPropagation(); if (event.key === 'Escape') onClose(); }} className="w-full max-w-3xl bg-[#1E2229] border border-[#343B47] rounded-lg shadow-2xl overflow-hidden flex flex-col max-h-[86vh]">
        {/* Header */}
        <div className="px-4 py-3 bg-[#15181E] border-b border-[#2E3440] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Layers className="w-4 h-4 text-[#58A6FF]" />
            <div>
              <h2 className="font-display text-sm font-semibold text-white">
                Správce vrstev DPS (DISPLAY / Layer Manager)
              </h2>
              <p className="text-[11px] text-[#8B95A5]">
                Viditelnost, Solo režim, zamykání vrstev, barvy, presety a hromadné operace s vrstvami
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded bg-[#242A34] border border-[#323A47] font-mono-cad text-[11px] text-[#C5CCD6]">
              Viditelné: {visibleCount}/{layers.length}
            </span>
            {lockedCount > 0 && (
              <span className="px-2 py-0.5 rounded bg-amber-950/60 border border-amber-500/40 font-mono-cad text-[11px] text-amber-300">
                Zamčeno: {lockedCount}
              </span>
            )}
            <button onClick={onClose} className="text-[#8B95A5] hover:text-white p-1">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Presets & Display Mode Strip */}
        <div className="px-4 py-2.5 bg-[#191D24] border-b border-[#2E3440] space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-[#8B95A5] mr-1">Presety:</span>
              {BUILTIN_BOARD_LAYER_PRESETS.map((p) => (
                <button
                  key={p.id}
                  onClick={() =>
                    onApplyPreset(p.id as 'all' | 'top' | 'bottom' | 'none' | 'copper' | 'assembly' | 'keepout')
                  }
                  className="px-2 py-1 bg-[#252B36] hover:bg-[#323A49] border border-[#343C4A] rounded text-[#E6E9EF] text-[11px] transition-colors"
                >
                  {p.name}
                </button>
              ))}
              {customPresets.map((cp) => (
                <span
                  key={cp.id}
                  className="inline-flex items-center rounded overflow-hidden border border-sky-500/40 bg-sky-950/35"
                >
                  <button
                    onClick={() => onApplyVisibleLayerSet(cp.visibleLayers, cp.name)}
                    className="px-2 py-1 text-[11px] text-sky-200 hover:bg-sky-800/40 transition-colors"
                    title={`Použít vlastní preset "${cp.name}" (${cp.visibleLayers.length} vrstev)`}
                  >
                    {cp.name}
                  </button>
                  <button
                    onClick={() => onDeleteCustomPreset(cp.id)}
                    title="Smazat uložený preset"
                    className="px-1 py-1 text-sky-400 hover:text-red-300 hover:bg-red-900/30"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
              <button
                onClick={() => setShowSavePreset((v) => !v)}
                className="inline-flex items-center gap-1 px-2 py-1 bg-emerald-950/50 hover:bg-emerald-900/60 border border-emerald-600/40 text-emerald-300 rounded text-[11px] transition-colors"
              >
                <Save className="w-3 h-3" />
                Uložit preset
              </button>
            </div>

            <label
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-[#232833] border border-[#343C4A] text-[11px] text-[#E6E9EF] cursor-pointer"
              title="Ztlumí všechny ostatní vrstvy na 16% průhlednosti pro čisté routování aktivní vrstvy"
            >
              <input
                type="checkbox"
                checked={dimInactiveLayers}
                onChange={onToggleDimInactiveLayers}
                className="accent-[#2E7DDF]"
              />
              <span>Ztlumit neaktivní vrstvy (Single-Layer)</span>
            </label>
          </div>

          {showSavePreset && (
            <form onSubmit={handleCreatePreset} className="flex items-center gap-2 pt-1">
              <input
                type="text"
                autoFocus
                placeholder="Název vlastního presetu (např. Kontrola potisku, RF zóna)..."
                value={newPresetName}
                onChange={(e) => setNewPresetName(e.target.value)}
                className="flex-1 bg-[#12151B] border border-[#3B4454] rounded px-2.5 py-1 text-xs text-white focus:outline-none focus:border-[#58A6FF]"
              />
              <button
                type="submit"
                className="px-3 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded text-xs font-medium"
              >
                Uložit aktuální výběr ({visibleCount} vrstev)
              </button>
              <button
                type="button"
                onClick={() => setShowSavePreset(false)}
                className="px-2 py-1 bg-[#252A34] text-[#94A3B8] hover:text-white rounded text-xs"
              >
                Zrušit
              </button>
            </form>
          )}
        </div>

        {/* Search, Category Filter & Batch Tools */}
        <div className="px-4 py-2 flex flex-wrap items-center gap-3 text-[11px] border-b border-[#2E3440]">
          <span className="text-[#8B95A5]">Výsledek filtru: {filteredLayers.length} vrstev</span>
          <button className="text-[#A6CFFF] hover:text-white" onClick={() => onApplyVisibleLayerSet([...new Set([...layers.filter((layer) => layer.visible).map((layer) => layer.number), ...filteredLayers.map((layer) => layer.number)])], 'Zobrazit filtrované')}>Zobrazit filtrované</button>
          <button className="text-[#A6CFFF] hover:text-white" onClick={() => {
            const hidden = new Set(filteredLayers.map((layer) => layer.number));
            onApplyVisibleLayerSet(layers.filter((layer) => layer.visible && !hidden.has(layer.number)).map((layer) => layer.number), 'Skrýt filtrované');
          }}>Skrýt filtrované</button>
          <button className="text-[#A6CFFF] hover:text-white" onClick={() => onApplyVisibleLayerSet(filteredLayers.map((layer) => layer.number), 'Pouze filtrované')}>Pouze filtrované</button>
          <span className="text-amber-300/90">Skrytí ani zámek vrstvy nevypíná její Restrict / DRC pravidla.</span>
        </div>
        <div className="px-4 py-2 bg-[#161920] border-b border-[#2E3440] flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-1">
            {CATEGORY_TABS.map((t) => (
              <button
                key={t.id}
                onClick={() => setCategory(t.id)}
                className={`px-2 py-1 rounded text-[11px] transition-colors ${
                  category === t.id
                    ? 'bg-[#2E7DDF] text-white font-medium'
                    : 'bg-[#212630] text-[#9AA5B4] hover:text-white hover:bg-[#2B313E]'
                }`}
              >
                {t.label}
                {t.id === 'used' && <span className="ml-1 opacity-80">({usedLayersCount})</span>}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#8B95A5] absolute left-2 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                aria-label="Hledat vrstvu"
                autoFocus
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Hledat č. nebo název..."
                className="w-44 bg-[#12151B] border border-[#343B47] rounded pl-7 pr-2 py-1 text-xs text-white focus:outline-none focus:border-[#58A6FF]"
              />
            </div>
            <button
              onClick={() => {
                setShowMoveTool((v) => !v);
                setShowAddLayerForm(false);
              }}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] transition-colors ${
                showMoveTool
                  ? 'bg-sky-900/50 border-sky-500 text-sky-200'
                  : 'bg-[#242A34] border-[#343B47] text-[#C5CCD6] hover:text-white'
              }`}
              title="Přesunout všechny objekty z jedné vrstvy do jiné (CHANGE LAYER)"
            >
              <ArrowRightLeft className="w-3 h-3" />
              Přesunout objekty
            </button>
            <button
              onClick={() => {
                setShowAddLayerForm((v) => !v);
                setShowMoveTool(false);
              }}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] transition-colors ${
                showAddLayerForm
                  ? 'bg-emerald-900/50 border-emerald-500 text-emerald-200'
                  : 'bg-[#242A34] border-[#343B47] text-[#C5CCD6] hover:text-white'
              }`}
              title="Vytvořit vlastní vrstvu (např. vnitřní měď 2–15 nebo dokumentační 100–255)"
            >
              <Plus className="w-3 h-3" />
              Nová vrstva
            </button>
          </div>
        </div>

        {/* Optional Batch Move Layer Objects Panel */}
        {showMoveTool && (
          <div className="px-4 py-2.5 bg-[#151C28] border-b border-sky-500/40 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sky-300 font-medium">Přesunout trasy/čáry/zóny z vrstvy:</span>
              <select
                value={moveFromLayer}
                onChange={(e) => setMoveFromLayer(parseInt(e.target.value, 10))}
                className="bg-[#12151B] border border-[#3B4454] rounded px-2 py-1 text-white font-mono-cad text-[11px]"
              >
                {layers
                  .filter((l) => l.number < 91 || l.number >= 100)
                  .sort((a, b) => a.number - b.number)
                  .map((l) => (
                    <option key={l.number} value={l.number}>
                      {l.number} {l.name} ({layerCounts.get(l.number) || 0})
                    </option>
                  ))}
              </select>
              <span className="text-[#8B95A5]">→ do vrstvy:</span>
              <select
                value={moveToLayer}
                onChange={(e) => setMoveToLayer(parseInt(e.target.value, 10))}
                className="bg-[#12151B] border border-[#3B4454] rounded px-2 py-1 text-white font-mono-cad text-[11px]"
              >
                {layers
                  .filter((l) => l.number < 91 || l.number >= 100)
                  .sort((a, b) => a.number - b.number)
                  .map((l) => (
                    <option key={l.number} value={l.number}>
                      {l.number} {l.name}
                    </option>
                  ))}
              </select>
            </div>
            <button
              onClick={() => {
                if (moveFromLayer !== moveToLayer) {
                  onMoveBoardLayerObjects(moveFromLayer, moveToLayer);
                }
              }}
              disabled={moveFromLayer === moveToLayer}
              className="px-3 py-1 bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white rounded text-xs font-medium"
            >
              Přesunout (CHANGE LAYER)
            </button>
          </div>
        )}

        {/* Optional Add Custom Layer Panel */}
        {showAddLayerForm && (
          <form
            onSubmit={handleCreateCustomLayer}
            className="px-4 py-2.5 bg-[#14201B] border-b border-emerald-500/40 flex flex-wrap items-center justify-between gap-2 text-xs"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-emerald-300 font-medium">Nová vrstva:</span>
              <input
                type="number"
                min={2}
                max={255}
                value={newLayerNum}
                onChange={(e) => setNewLayerNum(e.target.value)}
                className="w-16 bg-[#12151B] border border-[#3B4454] rounded px-2 py-1 text-white font-mono-cad text-[11px]"
                title="Číslo vrstvy (2–15 pro vnitřní vrstvy, 100–255 pro uživatelské)"
              />
              <input
                type="text"
                value={newLayerName}
                onChange={(e) => setNewLayerName(e.target.value)}
                placeholder="Název vrstvy (např. Route2, Assembly, Notes)"
                className="w-48 bg-[#12151B] border border-[#3B4454] rounded px-2 py-1 text-white font-mono-cad text-[11px]"
              />
              <input
                type="color"
                value={newLayerColor}
                onChange={(e) => setNewLayerColor(e.target.value)}
                className="w-7 h-7 rounded bg-transparent border border-[#3B4454] cursor-pointer"
                title="Barva vrstvy"
              />
            </div>
            <div className="flex items-center gap-2">
              {layers.some((l) => l.number === parseInt(newLayerNum, 10)) && (
                <span className="text-red-300 text-[11px]">Číslo už existuje</span>
              )}
              <button
                type="submit"
                disabled={
                  !newLayerName.trim() || layers.some((l) => l.number === parseInt(newLayerNum, 10))
                }
                className="px-3 py-1 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white rounded text-xs font-medium"
              >
                Přidat vrstvu
              </button>
            </div>
          </form>
        )}

        {/* Layer Table Header */}
        <div className="px-4 py-1.5 bg-[#1A1E26] border-b border-[#2A303C] grid grid-cols-[36px_38px_46px_1fr_76px_146px] items-center text-[10px] uppercase tracking-wider text-[#8B95A5] font-semibold">
          <span>Vid.</span>
          <span>Barva</span>
          <span>Číslo</span>
          <span>Název vrstvy</span>
          <span className="text-right pr-2">Objektů</span>
          <span className="text-right">Akce (Solo / Zámek / Čištění)</span>
        </div>

        {/* Scrollable Layer List */}
        <div className="flex-1 overflow-y-auto px-2 py-1.5 space-y-0.5 text-xs">
          {filteredLayers.length === 0 ? (
            <div className="py-10 text-center text-[#8B95A5]">
              Žádná vrstva neodpovídá zadanému filtru.
            </div>
          ) : (
            filteredLayers.map((layer) => {
              const count = layerCounts.get(layer.number) || 0;
              const isSolo = soloLayerNum === layer.number;
              const isLocked = Boolean(layer.locked);
              const canClear = count > 0 && (layer.number < 91 || layer.number >= 100) && ![17, 23, 24, 25, 26].includes(layer.number);

              return (
                <div
                  key={layer.number}
                  className={`grid grid-cols-[36px_38px_46px_1fr_76px_146px] items-center px-2 py-1.5 rounded transition-colors ${
                    isSolo
                      ? 'bg-amber-950/40 border border-amber-500/45'
                      : isLocked
                      ? 'bg-amber-950/15 hover:bg-[#252B36]'
                      : 'hover:bg-[#252B36]'
                  }`}
                >
                  {/* Visibility Eye */}
                  <button
                    onClick={() => onToggleLayer(layer.number)}
                    title={layer.visible ? 'Skrýt vrstvu' : 'Zobrazit vrstvu'}
                    className={`w-6 h-6 rounded flex items-center justify-center transition-colors ${
                      layer.visible
                        ? 'text-[#58A6FF] hover:bg-[#2F3746]'
                        : 'text-[#556070] hover:text-[#94A3B8] hover:bg-[#2F3746]'
                    }`}
                  >
                    {layer.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  </button>

                  {/* Live Color Picker */}
                  <label className="relative inline-flex items-center cursor-pointer" title="Změnit barvu vrstvy">
                    <span
                      className="w-5 h-3.5 rounded-xs border border-white/25 block"
                      style={{ backgroundColor: layer.color }}
                    />
                    <input
                      type="color"
                      value={layer.color}
                      onChange={(e) => onUpdateLayer(layer.number, { color: e.target.value })}
                      className="sr-only"
                    />
                  </label>

                  {/* Layer Number */}
                  <span className="font-mono-cad text-[#94A3B8] text-right pr-3">{layer.number}</span>

                  {/* Name & Badges */}
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`font-mono-cad truncate ${layer.visible ? 'text-white' : 'text-[#64748B]'}`}>
                      {layer.name}
                    </span>
                    {layer.custom && (
                      <span className="px-1 py-0.2 rounded bg-emerald-950/70 border border-emerald-600/40 text-emerald-300 text-[9px] font-mono-cad">
                        CUSTOM
                      </span>
                    )}
                    {isSolo && (
                      <span className="px-1 py-0.2 rounded bg-amber-500/20 text-amber-300 text-[9px] font-mono-cad">
                        SOLO
                      </span>
                    )}
                  </div>

                  {/* Object Count */}
                  <div className="text-right pr-2 font-mono-cad text-[11px]">
                    {count > 0 ? (
                      <span className="px-1.5 py-0.5 rounded bg-[#15181F] text-[#C5CCD6] border border-[#2C3340]">
                        {count}
                      </span>
                    ) : (
                      <span className="text-[#4B5563]">—</span>
                    )}
                  </div>

                  {/* Row Actions */}
                  <div className="flex items-center justify-end gap-1">
                    <button
                      onClick={() => onToggleSoloLayer(layer.number)}
                      title={isSolo ? 'Ukončit Solo a obnovit vrstvy' : 'Solo: zobrazit pouze tuto vrstvu'}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono-cad border transition-colors inline-flex items-center gap-0.5 ${
                        isSolo
                          ? 'bg-amber-500 border-amber-400 text-black font-semibold'
                          : 'bg-[#1A1E26] border-[#313846] text-[#9AA5B4] hover:text-white hover:border-[#4B566A]'
                      }`}
                    >
                      <Focus className="w-2.5 h-2.5" />
                      Solo
                    </button>

                    <button
                      onClick={() => onUpdateLayer(layer.number, { locked: !isLocked })}
                      title={
                        isLocked
                          ? 'Odemknout vrstvu pro editaci'
                          : 'Zamknout vrstvu proti nechtěnému posunu nebo smazání'
                      }
                      className={`w-6 h-6 rounded flex items-center justify-center border transition-colors ${
                        isLocked
                          ? 'bg-amber-900/60 border-amber-500/60 text-amber-300'
                          : 'bg-[#1A1E26] border-[#313846] text-[#8B95A5] hover:text-white'
                      }`}
                    >
                      {isLocked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                    </button>

                    {canClear &&
                      (confirmClearLayer === layer.number ? (
                        <button
                          onClick={() => {
                            onClearBoardLayerObjects(layer.number);
                            setConfirmClearLayer(null);
                          }}
                          onMouseLeave={() => setConfirmClearLayer(null)}
                          className="px-1.5 py-0.5 rounded bg-red-600 hover:bg-red-500 text-white text-[10px] font-medium"
                          title="Potvrdit smazání objektů na této vrstvě (lze vrátit Ctrl+Z)"
                        >
                          Smazat?
                        </button>
                      ) : (
                        <button
                          onClick={() => setConfirmClearLayer(layer.number)}
                          title={`Vyčistit všechny objekty na vrstvě ${layer.number} ${layer.name} (lze vrátit Ctrl+Z)`}
                          className="w-6 h-6 rounded flex items-center justify-center bg-[#1A1E26] border border-[#313846] text-[#8B95A5] hover:text-red-300 hover:border-red-500/50 transition-colors"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      ))}

                    {layer.custom && (
                      <button
                        onClick={() => onDeleteCustomLayer(layer.number)}
                        title="Odstranit vlastní vrstvu ze seznamu"
                        className="w-6 h-6 rounded flex items-center justify-center bg-[#1A1E26] border border-[#313846] text-red-400 hover:bg-red-950/60"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 bg-[#15181E] border-t border-[#2E3440] flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <button
              onClick={onResetLayerColors}
              className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#252A34] hover:bg-[#313846] text-[#C5CCD6] hover:text-white rounded border border-[#343B47] transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
              Výchozí barvy EAGLE
            </button>
            {lockedCount > 0 && (
              <button
                onClick={onUnlockAllLayers}
                className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-950/50 hover:bg-amber-900/60 text-amber-200 rounded border border-amber-500/40 transition-colors"
              >
                <Unlock className="w-3 h-3" />
                Odemknout vše ({lockedCount})
              </button>
            )}
          </div>
          <button
            onClick={onClose}
            className="px-4 py-1.5 bg-[#2E7DDF] hover:bg-[#3A8BEE] text-white text-xs font-medium rounded"
          >
            Hotovo
          </button>
        </div>
      </div>
    </div>
  );
};
