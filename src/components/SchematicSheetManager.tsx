import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Copy,
  FilePlus2,
  Files,
  FolderKanban,
  GripVertical,
  LayoutGrid,
  List,
  PanelLeftClose,
  Pencil,
  Search,
  Trash2,
  Waypoints,
  X,
} from 'lucide-react';
import type { EagleProject, EagleSheetMeta } from '../types/eagle';

export const SHEET_COLOR_PALETTE = [
  { hex: '#38BDF8', label: 'Modrá' },
  { hex: '#10B981', label: 'Zelená' },
  { hex: '#F59E0B', label: 'Oranžová' },
  { hex: '#F43F5E', label: 'Červená' },
  { hex: '#A855F7', label: 'Fialová' },
  { hex: '#EC4899', label: 'Růžová' },
  { hex: '#94A3B8', label: 'Šedá' },
];

export const SHEET_GROUP_SUGGESTIONS = [
  'Napájení',
  'MCU / CPU',
  'Paměť',
  'Rozhraní & USB',
  'Analog / Audio',
  'Konektory',
  'Mechanika & Poznámky',
];

interface SheetStats {
  partNames: string[];
  netNames: string[];
  instanceCount: number;
  wireCount: number;
}

function buildSheetStatsMap(project: EagleProject, sheetList: EagleSheetMeta[]): Map<number, SheetStats> {
  const map = new Map<number, { parts: Set<string>; nets: Set<string>; instanceCount: number; wireCount: number }>();
  for (const s of sheetList) {
    map.set(s.number, { parts: new Set(), nets: new Set(), instanceCount: 0, wireCount: 0 });
  }
  const ensure = (num: number) => {
    let entry = map.get(num);
    if (!entry) {
      entry = { parts: new Set(), nets: new Set(), instanceCount: 0, wireCount: 0 };
      map.set(num, entry);
    }
    return entry;
  };

  for (const inst of project.schematic.instances) {
    const e = ensure(inst.sheet || 1);
    e.parts.add(inst.part);
    e.instanceCount += 1;
  }
  for (const net of project.schematic.nets) {
    for (const seg of net.segments) {
      const e = ensure(seg.sheet || 1);
      e.nets.add(net.name);
      e.wireCount += seg.wires.length;
    }
  }

  const out = new Map<number, SheetStats>();
  map.forEach((v, k) => {
    out.set(k, {
      partNames: Array.from(v.parts),
      netNames: Array.from(v.nets),
      instanceCount: v.instanceCount,
      wireCount: v.wireCount,
    });
  });
  return out;
}

// Fast miniature SVG schematic thumbnail for a specific sheet
const SheetMiniPreview: React.FC<{
  project: EagleProject;
  sheetNumber: number;
  compact?: boolean;
}> = React.memo(({ project, sheetNumber, compact = false }) => {
  const geometry = useMemo(() => {
    const plainWires = project.schematic.plainWires.filter((w) => (w.sheet || 1) === sheetNumber);
    const instances = project.schematic.instances.filter((i) => (i.sheet || 1) === sheetNumber);
    const netWires: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    for (const net of project.schematic.nets) {
      for (const seg of net.segments) {
        if ((seg.sheet || 1) !== sheetNumber) continue;
        for (const w of seg.wires) {
          netWires.push({ x1: w.x1, y1: w.y1, x2: w.x2, y2: w.y2 });
        }
      }
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    const expand = (x: number, y: number) => {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    };

    for (const w of plainWires) {
      expand(w.x1, w.y1);
      expand(w.x2, w.y2);
    }
    for (const w of netWires) {
      expand(w.x1, w.y1);
      expand(w.x2, w.y2);
    }
    for (const inst of instances) {
      expand(inst.x - 5, inst.y - 4);
      expand(inst.x + 5, inst.y + 4);
    }

    if (!Number.isFinite(minX)) {
      minX = -10;
      maxX = 145;
      minY = -50;
      maxY = 55;
    }

    const padX = Math.max(4, (maxX - minX) * 0.06);
    const padY = Math.max(4, (maxY - minY) * 0.08);
    const vbMinX = minX - padX;
    const vbWidth = Math.max(20, maxX - minX + padX * 2);
    const vbMinY = -(maxY + padY);
    const vbHeight = Math.max(14, maxY - minY + padY * 2);

    return {
      plainWires: plainWires.slice(0, 120),
      netWires: netWires.slice(0, 260),
      instances: instances.slice(0, 120),
      viewBox: `${vbMinX.toFixed(1)} ${vbMinY.toFixed(1)} ${vbWidth.toFixed(1)} ${vbHeight.toFixed(1)}`,
      strokeScale: Math.max(0.4, vbWidth / 150),
    };
  }, [project.schematic, sheetNumber]);

  return (
    <div
      className={`w-full rounded bg-[#0D1016] border border-[#2A313E] overflow-hidden ${
        compact ? 'h-16' : 'h-24'
      }`}
    >
      <svg viewBox={geometry.viewBox} className="w-full h-full block" preserveAspectRatio="xMidYMid meet">
        {/* Frame & Plain Wires */}
        {geometry.plainWires.map((w, idx) => (
          <line
            key={`pw_${idx}`}
            x1={w.x1}
            y1={-w.y1}
            x2={w.x2}
            y2={-w.y2}
            stroke="#475569"
            strokeWidth={geometry.strokeScale * 0.7}
          />
        ))}
        {/* Net Wires */}
        {geometry.netWires.map((w, idx) => (
          <line
            key={`nw_${idx}`}
            x1={w.x1}
            y1={-w.y1}
            x2={w.x2}
            y2={-w.y2}
            stroke="#22C55E"
            strokeWidth={geometry.strokeScale * 0.9}
          />
        ))}
        {/* Part Symbol Blocks */}
        {geometry.instances.map((inst) => (
          <rect
            key={inst.id}
            x={inst.x - geometry.strokeScale * 3.2}
            y={-inst.y - geometry.strokeScale * 2.2}
            width={geometry.strokeScale * 6.4}
            height={geometry.strokeScale * 4.4}
            fill="rgba(220, 38, 38, 0.25)"
            stroke="#EF4444"
            strokeWidth={geometry.strokeScale * 0.65}
          />
        ))}
      </svg>
    </div>
  );
});

SheetMiniPreview.displayName = 'SheetMiniPreview';

interface SheetMetaEditorPopoverProps {
  sheet: EagleSheetMeta;
  existingGroups: string[];
  onSave: (updates: { description: string; group: string; color: string; notes: string }) => void;
  onCancel: () => void;
}

const SheetMetaEditorForm: React.FC<SheetMetaEditorPopoverProps> = ({
  sheet,
  existingGroups,
  onSave,
  onCancel,
}) => {
  const [description, setDescription] = useState(sheet.description);
  const [group, setGroup] = useState(sheet.group || '');
  const [color, setColor] = useState(sheet.color || '#38BDF8');
  const [notes, setNotes] = useState(sheet.notes || '');

  const groupOptions = useMemo(
    () => Array.from(new Set([...existingGroups, ...SHEET_GROUP_SUGGESTIONS])).filter(Boolean),
    [existingGroups]
  );

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave({
          description: description.trim() || `List ${sheet.number}`,
          group: group.trim(),
          color,
          notes: notes.trim(),
        });
      }}
      onClick={(e) => e.stopPropagation()}
      className="p-2.5 bg-[#12161D] border border-[#3B82F6] rounded space-y-2 text-[11px]"
    >
      <div>
        <label className="block text-[10px] text-[#8B95A5] mb-0.5">Název listu #{sheet.number}</label>
        <input
          type="text"
          autoFocus
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className="w-full bg-[#1B202A] border border-[#343C4C] rounded px-2 py-1 text-white font-mono-cad focus:outline-none focus:border-[#58A6FF]"
        />
      </div>

      <div>
        <label className="block text-[10px] text-[#8B95A5] mb-0.5">Sekce / Skupina (pro 20+ listů)</label>
        <input
          type="text"
          list={`sheet_groups_${sheet.number}`}
          value={group}
          onChange={(e) => setGroup(e.target.value)}
          placeholder="např. Napájení, MCU, Rozhraní..."
          className="w-full bg-[#1B202A] border border-[#343C4C] rounded px-2 py-1 text-white focus:outline-none focus:border-[#58A6FF]"
        />
        <datalist id={`sheet_groups_${sheet.number}`}>
          {groupOptions.map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>
      </div>

      <div>
        <label className="block text-[10px] text-[#8B95A5] mb-1">Barevné označení</label>
        <div className="flex items-center gap-1.5">
          {SHEET_COLOR_PALETTE.map((c) => (
            <button
              key={c.hex}
              type="button"
              onClick={() => setColor(c.hex)}
              title={c.label}
              className={`w-4 h-4 rounded-full border transition-transform ${
                color === c.hex ? 'border-white scale-115 ring-1 ring-white/60' : 'border-white/20'
              }`}
              style={{ backgroundColor: c.hex }}
            />
          ))}
        </div>
      </div>

      <div>
        <label className="block text-[10px] text-[#8B95A5] mb-0.5">Poznámka (volitelné)</label>
        <input
          type="text"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Revize, popis bloku..."
          className="w-full bg-[#1B202A] border border-[#343C4C] rounded px-2 py-1 text-[#C5CCD6] focus:outline-none focus:border-[#58A6FF]"
        />
      </div>

      <div className="flex items-center justify-end gap-1.5 pt-1">
        <button
          type="button"
          onClick={onCancel}
          className="px-2 py-1 rounded bg-[#252B36] hover:bg-[#313847] text-[#94A3B8] hover:text-white"
        >
          Zrušit
        </button>
        <button
          type="submit"
          className="px-2.5 py-1 rounded bg-[#2E7DDF] hover:bg-[#3A8BEE] text-white font-medium"
        >
          Uložit
        </button>
      </div>
    </form>
  );
};

// ============================================================================
// 1. Collapsible Left Sheet Navigator Sidebar (Autodesk EAGLE Sheet Explorer)
// ============================================================================
export interface SchematicSheetSidebarProps {
  project: EagleProject;
  sheetList: EagleSheetMeta[];
  activeSheet: number;
  onSelectSheet: (sheetNum: number) => void;
  onAddSheet: (description?: string, group?: string, color?: string, insertAfter?: number) => void;
  onUpdateSheetMeta: (
    sheetNumber: number,
    updates: { description?: string; group?: string; color?: string; notes?: string }
  ) => void;
  onReorderSheet: (fromSheetNumber: number, toSheetNumber: number) => void;
  onDuplicateSheet: (sheetNumber: number) => void;
  onDeleteSheet: (sheetNumber: number) => void;
  onJumpToPart: (sheetNum: number, partName: string) => void;
  onJumpToNet: (sheetNum: number, netName: string) => void;
  onOpenOverviewModal: () => void;
  onCloseSidebar: () => void;
}

export const SchematicSheetSidebar: React.FC<SchematicSheetSidebarProps> = ({
  project,
  sheetList,
  activeSheet,
  onSelectSheet,
  onAddSheet,
  onUpdateSheetMeta,
  onReorderSheet,
  onDuplicateSheet,
  onDeleteSheet,
  onJumpToPart,
  onJumpToNet,
  onOpenOverviewModal,
  onCloseSidebar,
}) => {
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<'thumbnails' | 'compact'>(sheetList.length > 8 ? 'compact' : 'thumbnails');
  const [groupBySection, setGroupBySection] = useState(true);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [editingSheetNum, setEditingSheetNum] = useState<number | null>(null);
  const [dragFromSheet, setDragFromSheet] = useState<number | null>(null);
  const [dragOverSheet, setDragOverSheet] = useState<number | null>(null);
  const [showCrossSheetNets, setShowCrossSheetNets] = useState(true);

  const statsMap = useMemo(() => buildSheetStatsMap(project, sheetList), [project, sheetList]);

  const existingGroups = useMemo(
    () => Array.from(new Set(sheetList.map((s) => (s.group || '').trim()).filter(Boolean))),
    [sheetList]
  );

  // Filter sheets by title, number, group, notes, OR contained parts & nets!
  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sheetList
      .map((sheet) => {
        const stats = statsMap.get(sheet.number) || {
          partNames: [],
          netNames: [],
          instanceCount: 0,
          wireCount: 0,
        };
        if (!q) {
          return { sheet, stats, matchedParts: [] as string[], matchedNets: [] as string[] };
        }
        const metaMatch =
          String(sheet.number).includes(q) ||
          sheet.description.toLowerCase().includes(q) ||
          (sheet.group || '').toLowerCase().includes(q) ||
          (sheet.notes || '').toLowerCase().includes(q);
        const matchedParts = stats.partNames.filter((p) => p.toLowerCase().includes(q));
        const matchedNets = stats.netNames.filter((n) => n.toLowerCase().includes(q));
        if (!metaMatch && matchedParts.length === 0 && matchedNets.length === 0) return null;
        return { sheet, stats, matchedParts, matchedNets };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
  }, [sheetList, statsMap, search]);

  // Group entries by section if enabled and at least one group exists
  const groupedSections = useMemo(() => {
    const hasAnyGroup = sheetList.some((s) => Boolean(s.group?.trim()));
    if (!groupBySection || !hasAnyGroup) {
      return [{ groupName: '', items: filteredEntries }];
    }
    const order: string[] = [];
    const buckets = new Map<string, typeof filteredEntries>();
    for (const item of filteredEntries) {
      const g = item.sheet.group?.trim() || 'Bez skupiny';
      if (!buckets.has(g)) {
        order.push(g);
        buckets.set(g, []);
      }
      buckets.get(g)!.push(item);
    }
    return order.map((g) => ({ groupName: g, items: buckets.get(g)! }));
  }, [filteredEntries, groupBySection, sheetList]);

  // Cross-sheet nets linking the active sheet to other sheets
  const crossSheetNets = useMemo(() => {
    const activeStats = statsMap.get(activeSheet);
    if (!activeStats || sheetList.length <= 1) return [];
    const results: Array<{ netName: string; targetSheets: number[] }> = [];
    for (const netName of activeStats.netNames) {
      const others: number[] = [];
      for (const sh of sheetList) {
        if (sh.number === activeSheet) continue;
        const st = statsMap.get(sh.number);
        if (st && st.netNames.includes(netName)) {
          others.push(sh.number);
        }
      }
      if (others.length > 0) {
        results.push({ netName, targetSheets: others });
      }
    }
    return results.sort((a, b) => a.netName.localeCompare(b.netName));
  }, [activeSheet, sheetList, statsMap]);

  const toggleGroupCollapse = (g: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [g]: !prev[g] }));
  };

  return (
    <aside className="w-[248px] bg-[#1A1E25] border-r border-[#2E3440] flex flex-col min-h-0 shrink-0 select-none">
      {/* Sidebar Header */}
      <div className="px-2.5 py-2 bg-[#15181E] border-b border-[#2E3440] flex items-center justify-between gap-1">
        <div className="flex items-center gap-1.5 min-w-0">
          <Files className="w-3.5 h-3.5 text-[#58A6FF] shrink-0" />
          <span className="text-xs font-semibold text-white truncate">Listy ({sheetList.length})</span>
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            onClick={() => setViewMode((v) => (v === 'thumbnails' ? 'compact' : 'thumbnails'))}
            title={viewMode === 'thumbnails' ? 'Přepnout na kompaktní seznam (pro 20+ listů)' : 'Přepnout na náhledové miniatury'}
            className="p-1 rounded text-[#94A3B8] hover:text-white hover:bg-[#262C36]"
          >
            {viewMode === 'thumbnails' ? <List className="w-3.5 h-3.5" /> : <LayoutGrid className="w-3.5 h-3.5" />}
          </button>
          <button
            onClick={() => setGroupBySection((v) => !v)}
            title="Seskupit listy podle sekcí"
            className={`p-1 rounded transition-colors ${
              groupBySection ? 'text-sky-300 bg-sky-950/50' : 'text-[#94A3B8] hover:text-white hover:bg-[#262C36]'
            }`}
          >
            <FolderKanban className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onOpenOverviewModal}
            title="Otevřít celoobrazovkový přehled všech listů (Grid)"
            className="p-1 rounded text-[#94A3B8] hover:text-white hover:bg-[#262C36]"
          >
            <LayoutGrid className="w-3.5 h-3.5 text-amber-300" />
          </button>
          <button
            onClick={() => onAddSheet(undefined, sheetList.find((s) => s.number === activeSheet)?.group)}
            title="Přidat nový list schématu"
            className="p-1 rounded text-emerald-300 hover:text-emerald-200 hover:bg-emerald-950/50"
          >
            <FilePlus2 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onCloseSidebar}
            title="Skrýt panel listů"
            className="p-1 rounded text-[#8B95A5] hover:text-white hover:bg-[#262C36]"
          >
            <PanelLeftClose className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Multi-Search Bar (Sheets, Groups, Parts, Nets) */}
      <div className="p-2 border-b border-[#2A303C] bg-[#171B22]">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#8B95A5] absolute left-2 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Hledat list, sekci, U1, síť..."
            className="w-full bg-[#12151B] border border-[#313846] rounded pl-7 pr-6 py-1 text-[11px] text-white placeholder-[#64748B] focus:outline-none focus:border-[#58A6FF]"
          />
          {search && (
            <button
              onClick={() => setSearch('')}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#8B95A5] hover:text-white"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Sheet List */}
      <div className="flex-1 overflow-y-auto p-1.5 space-y-2">
        {filteredEntries.length === 0 ? (
          <div className="py-8 px-3 text-center text-[11px] text-[#8B95A5]">
            Žádný list, součástka ani síť neodpovídá hledání „{search}“.
          </div>
        ) : (
          groupedSections.map((section) => {
            const isCollapsed = Boolean(section.groupName && collapsedGroups[section.groupName]);
            return (
              <div key={section.groupName || '__ungrouped'} className="space-y-1">
                {section.groupName && (
                  <button
                    onClick={() => toggleGroupCollapse(section.groupName)}
                    className="w-full flex items-center justify-between px-1.5 py-1 rounded text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8] hover:text-white hover:bg-[#232833]"
                  >
                    <span className="flex items-center gap-1 min-w-0">
                      {isCollapsed ? (
                        <ChevronRight className="w-3 h-3 shrink-0" />
                      ) : (
                        <ChevronDown className="w-3 h-3 shrink-0" />
                      )}
                      <span className="truncate">{section.groupName}</span>
                    </span>
                    <span className="font-mono-cad text-[9px] px-1 rounded bg-[#14171D] text-[#8B95A5]">
                      {section.items.length}
                    </span>
                  </button>
                )}

                {!isCollapsed &&
                  section.items.map(({ sheet, stats, matchedParts, matchedNets }) => {
                    const isActive = sheet.number === activeSheet;
                    const isEditing = editingSheetNum === sheet.number;
                    const isDragTarget = dragOverSheet === sheet.number && dragFromSheet !== sheet.number;
                    const accentColor = sheet.color || (isActive ? '#38BDF8' : '#475569');

                    if (isEditing) {
                      return (
                        <SheetMetaEditorForm
                          key={sheet.number}
                          sheet={sheet}
                          existingGroups={existingGroups}
                          onSave={(updates) => {
                            onUpdateSheetMeta(sheet.number, updates);
                            setEditingSheetNum(null);
                          }}
                          onCancel={() => setEditingSheetNum(null)}
                        />
                      );
                    }

                    return (
                      <div
                        key={sheet.number}
                        draggable
                        onDragStart={(e) => {
                          setDragFromSheet(sheet.number);
                          e.dataTransfer.effectAllowed = 'move';
                        }}
                        onDragOver={(e) => {
                          e.preventDefault();
                          if (dragOverSheet !== sheet.number) setDragOverSheet(sheet.number);
                        }}
                        onDragLeave={() => {
                          if (dragOverSheet === sheet.number) setDragOverSheet(null);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (dragFromSheet !== null && dragFromSheet !== sheet.number) {
                            onReorderSheet(dragFromSheet, sheet.number);
                          }
                          setDragFromSheet(null);
                          setDragOverSheet(null);
                        }}
                        onDragEnd={() => {
                          setDragFromSheet(null);
                          setDragOverSheet(null);
                        }}
                        onClick={() => onSelectSheet(sheet.number)}
                        onDoubleClick={() => setEditingSheetNum(sheet.number)}
                        className={`group relative rounded border transition-colors cursor-pointer overflow-hidden ${
                          isDragTarget
                            ? 'border-sky-400 bg-sky-950/40'
                            : isActive
                            ? 'bg-[#222B3B] border-[#3B82F6]'
                            : 'bg-[#1F242D] border-[#2C3340] hover:border-[#424C5E] hover:bg-[#252B36]'
                        }`}
                      >
                        {/* Left color tag stripe */}
                        <div
                          className="absolute left-0 top-0 bottom-0 w-1"
                          style={{ backgroundColor: accentColor }}
                        />

                        <div className="pl-2.5 pr-1.5 py-1.5 space-y-1">
                          {/* Title Row */}
                          <div className="flex items-center justify-between gap-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <GripVertical className="w-3 h-3 text-[#4B5563] group-hover:text-[#94A3B8] shrink-0 cursor-grab" />
                              <span
                                className={`font-mono-cad text-[10px] px-1 rounded shrink-0 ${
                                  isActive ? 'bg-[#2E7DDF] text-white font-semibold' : 'bg-[#14171D] text-[#94A3B8]'
                                }`}
                              >
                                {String(sheet.number).padStart(2, '0')}
                              </span>
                              <span
                                className={`text-[11px] truncate ${
                                  isActive ? 'text-white font-semibold' : 'text-[#D6DCE5]'
                                }`}
                                title={`List ${sheet.number}: ${sheet.description}${sheet.notes ? ` — ${sheet.notes}` : ''}`}
                              >
                                {sheet.description}
                              </span>
                            </div>

                            <span className="font-mono-cad text-[9px] text-[#8B95A5] shrink-0">
                              {stats.instanceCount}p
                            </span>
                          </div>

                          {/* Miniature Schematic Preview (when in thumbnail mode) */}
                          {viewMode === 'thumbnails' && (
                            <SheetMiniPreview project={project} sheetNumber={sheet.number} compact />
                          )}

                          {/* Notes or Group Subline */}
                          {(sheet.notes || (!groupBySection && sheet.group)) && (
                            <div className="flex items-center gap-1.5 text-[10px] text-[#8B95A5] truncate">
                              {!groupBySection && sheet.group && (
                                <span className="px-1 rounded bg-[#14171D] text-sky-300 shrink-0">{sheet.group}</span>
                              )}
                              {sheet.notes && <span className="truncate">{sheet.notes}</span>}
                            </div>
                          )}

                          {/* Search Match Chips (Jump straight to part/net!) */}
                          {(matchedParts.length > 0 || matchedNets.length > 0) && (
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {matchedParts.slice(0, 4).map((p) => (
                                <button
                                  key={p}
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onJumpToPart(sheet.number, p);
                                  }}
                                  className="px-1.5 py-0.2 rounded bg-sky-900/60 border border-sky-500/40 text-[9px] font-mono-cad text-sky-200 hover:bg-sky-700"
                                >
                                  {p}
                                </button>
                              ))}
                              {matchedNets.slice(0, 3).map((n) => (
                                <button
                                  key={n}
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onJumpToNet(sheet.number, n);
                                  }}
                                  className="px-1.5 py-0.2 rounded bg-emerald-900/60 border border-emerald-500/40 text-[9px] font-mono-cad text-emerald-200 hover:bg-emerald-700"
                                >
                                  {n}
                                </button>
                              ))}
                            </div>
                          )}

                          {/* Hover / Active Action Strip */}
                          <div
                            className={`flex items-center justify-between pt-0.5 text-[10px] ${
                              isActive ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                            } transition-opacity`}
                          >
                            <div className="flex items-center gap-0.5">
                              <button
                                type="button"
                                disabled={sheet.number <= 1}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onReorderSheet(sheet.number, sheet.number - 1);
                                }}
                                title="Posunout list nahoru"
                                className="p-0.5 rounded text-[#94A3B8] hover:text-white hover:bg-[#313847] disabled:opacity-30"
                              >
                                <ArrowUp className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                disabled={sheet.number >= sheetList.length}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onReorderSheet(sheet.number, sheet.number + 1);
                                }}
                                title="Posunout list dolů"
                                className="p-0.5 rounded text-[#94A3B8] hover:text-white hover:bg-[#313847] disabled:opacity-30"
                              >
                                <ArrowDown className="w-3 h-3" />
                              </button>
                            </div>
                            <div className="flex items-center gap-0.5">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setEditingSheetNum(sheet.number);
                                }}
                                title="Upravit název, sekci, barvu a poznámku"
                                className="p-0.5 rounded text-[#94A3B8] hover:text-white hover:bg-[#313847]"
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onDuplicateSheet(sheet.number);
                                }}
                                title="Duplikovat rozvržení / rámeček listu"
                                className="p-0.5 rounded text-[#94A3B8] hover:text-sky-300 hover:bg-[#313847]"
                              >
                                <Copy className="w-3 h-3" />
                              </button>
                              {sheetList.length > 1 && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onDeleteSheet(sheet.number);
                                  }}
                                  title={`Smazat list ${sheet.number}`}
                                  className="p-0.5 rounded text-[#94A3B8] hover:text-red-300 hover:bg-red-950/60"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
              </div>
            );
          })
        )}
      </div>

      {/* Cross-Sheet Nets Inspector Footer */}
      {sheetList.length > 1 && (
        <div className="border-t border-[#2E3440] bg-[#15181E] shrink-0">
          <button
            onClick={() => setShowCrossSheetNets((v) => !v)}
            className="w-full px-2.5 py-1.5 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-[#9AA5B4] hover:text-white"
          >
            <span className="flex items-center gap-1.5">
              <Waypoints className="w-3 h-3 text-emerald-400" />
              Mezilistové sítě ({crossSheetNets.length})
            </span>
            {showCrossSheetNets ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
          </button>
          {showCrossSheetNets && (
            <div className="max-h-36 overflow-y-auto px-2 pb-2 space-y-1 text-[10px]">
              {crossSheetNets.length === 0 ? (
                <div className="text-[#64748B] px-1 py-1">
                  Žádné společné sítě s jinými listy.
                </div>
              ) : (
                crossSheetNets.map((item) => (
                  <div
                    key={item.netName}
                    className="flex items-center justify-between gap-1 px-1.5 py-1 rounded bg-[#1C212A] border border-[#2A313E]"
                  >
                    <span className="font-mono-cad text-emerald-300 truncate" title={item.netName}>
                      {item.netName}
                    </span>
                    <div className="flex items-center gap-1 shrink-0 flex-wrap justify-end">
                      {item.targetSheets.slice(0, 4).map((shNum) => (
                        <button
                          key={shNum}
                          onClick={() => onJumpToNet(shNum, item.netName)}
                          title={`Přejít na List ${shNum} a zvýraznit síť ${item.netName}`}
                          className="px-1 py-0.2 rounded bg-[#2A3242] hover:bg-[#2E7DDF] text-sky-200 hover:text-white font-mono-cad text-[9px] transition-colors"
                        >
                          L{shNum}
                        </button>
                      ))}
                      {item.targetSheets.length > 4 && (
                        <span className="text-[#8B95A5] text-[9px]">+{item.targetSheets.length - 4}</span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </aside>
  );
};

// ============================================================================
// 2. Bird's-Eye Sheet Overview Grid Modal (For 20+ Sheet Schematics)
// ============================================================================
export interface SchematicSheetOverviewModalProps {
  open: boolean;
  project: EagleProject;
  sheetList: EagleSheetMeta[];
  activeSheet: number;
  onClose: () => void;
  onSelectSheet: (sheetNum: number) => void;
  onAddSheet: (description?: string, group?: string, color?: string, insertAfter?: number) => void;
  onUpdateSheetMeta: (
    sheetNumber: number,
    updates: { description?: string; group?: string; color?: string; notes?: string }
  ) => void;
  onReorderSheet: (fromSheetNumber: number, toSheetNumber: number) => void;
  onDuplicateSheet: (sheetNumber: number) => void;
  onDeleteSheet: (sheetNumber: number) => void;
  onJumpToPart: (sheetNum: number, partName: string) => void;
  onJumpToNet: (sheetNum: number, netName: string) => void;
}

export const SchematicSheetOverviewModal: React.FC<SchematicSheetOverviewModalProps> = ({
  open,
  project,
  sheetList,
  activeSheet,
  onClose,
  onSelectSheet,
  onAddSheet,
  onUpdateSheetMeta,
  onReorderSheet,
  onDuplicateSheet,
  onDeleteSheet,
  onJumpToPart,
  onJumpToNet,
}) => {
  const [search, setSearch] = useState('');
  const [selectedGroup, setSelectedGroup] = useState<string>('__all');
  const [editingSheetNum, setEditingSheetNum] = useState<number | null>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const [newSheetTitle, setNewSheetTitle] = useState('');
  const [newSheetGroup, setNewSheetGroup] = useState('');

  const statsMap = useMemo(() => buildSheetStatsMap(project, sheetList), [project, sheetList]);

  const existingGroups = useMemo(
    () => Array.from(new Set(sheetList.map((s) => (s.group || '').trim()).filter(Boolean))),
    [sheetList]
  );

  const filteredSheets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sheetList
      .map((sheet) => {
        const stats = statsMap.get(sheet.number) || {
          partNames: [],
          netNames: [],
          instanceCount: 0,
          wireCount: 0,
        };
        if (selectedGroup !== '__all') {
          const g = (sheet.group || '').trim() || '__none';
          if (g !== selectedGroup) return null;
        }
        if (!q) return { sheet, stats, matchedParts: [] as string[], matchedNets: [] as string[] };
        const metaMatch =
          String(sheet.number).includes(q) ||
          sheet.description.toLowerCase().includes(q) ||
          (sheet.group || '').toLowerCase().includes(q) ||
          (sheet.notes || '').toLowerCase().includes(q);
        const matchedParts = stats.partNames.filter((p) => p.toLowerCase().includes(q));
        const matchedNets = stats.netNames.filter((n) => n.toLowerCase().includes(q));
        if (!metaMatch && matchedParts.length === 0 && matchedNets.length === 0) return null;
        return { sheet, stats, matchedParts, matchedNets };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
  }, [sheetList, statsMap, selectedGroup, search]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <div className="w-full max-w-6xl h-[86vh] bg-[#1B1F26] border border-[#343C4B] rounded-lg shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#14171D] border-b border-[#2E3440] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <LayoutGrid className="w-4 h-4 text-[#58A6FF]" />
            <div>
              <h2 className="font-display text-sm font-semibold text-white">
                Organizátor listů schématu ({sheetList.length} listů · {project.schematic.parts.length} součástek)
              </h2>
              <p className="text-[11px] text-[#8B95A5]">
                Přetahováním měňte pořadí listů, filtrujte podle sekcí, součástek nebo sítí a jedním kliknutím přeskakujte.
              </p>
            </div>
          </div>
          <button onClick={onClose} className="text-[#8B95A5] hover:text-white p-1">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Search, Group Filter & Quick Create Bar */}
        <div className="px-5 py-2.5 bg-[#171B22] border-b border-[#2E3440] flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#8B95A5] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Hledat list, sekci, součástku (U1) nebo síť (I2C)..."
                className="w-72 bg-[#111419] border border-[#343C4B] rounded pl-8 pr-3 py-1.5 text-xs text-white focus:outline-none focus:border-[#58A6FF]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1">
              <button
                onClick={() => setSelectedGroup('__all')}
                className={`px-2.5 py-1 rounded text-[11px] transition-colors ${
                  selectedGroup === '__all'
                    ? 'bg-[#2E7DDF] text-white font-medium'
                    : 'bg-[#232833] text-[#9AA5B4] hover:text-white'
                }`}
              >
                Vše ({sheetList.length})
              </button>
              {existingGroups.map((g) => (
                <button
                  key={g}
                  onClick={() => setSelectedGroup(g)}
                  className={`px-2.5 py-1 rounded text-[11px] transition-colors ${
                    selectedGroup === g
                      ? 'bg-[#2E7DDF] text-white font-medium'
                      : 'bg-[#232833] text-[#9AA5B4] hover:text-white'
                  }`}
                >
                  {g} ({sheetList.filter((s) => (s.group || '').trim() === g).length})
                </button>
              ))}
              {existingGroups.length > 0 && sheetList.some((s) => !s.group?.trim()) && (
                <button
                  onClick={() => setSelectedGroup('__none')}
                  className={`px-2.5 py-1 rounded text-[11px] transition-colors ${
                    selectedGroup === '__none'
                      ? 'bg-[#2E7DDF] text-white font-medium'
                      : 'bg-[#232833] text-[#9AA5B4] hover:text-white'
                  }`}
                >
                  Bez skupiny
                </button>
              )}
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              onAddSheet(newSheetTitle.trim() || undefined, newSheetGroup.trim() || undefined);
              setNewSheetTitle('');
            }}
            className="flex items-center gap-1.5"
          >
            <input
              type="text"
              value={newSheetTitle}
              onChange={(e) => setNewSheetTitle(e.target.value)}
              placeholder="Název nového listu..."
              className="w-40 bg-[#111419] border border-[#343C4B] rounded px-2.5 py-1 text-xs text-white focus:outline-none focus:border-emerald-500"
            />
            <input
              type="text"
              list="modal_sheet_groups"
              value={newSheetGroup}
              onChange={(e) => setNewSheetGroup(e.target.value)}
              placeholder="Sekce..."
              className="w-28 bg-[#111419] border border-[#343C4B] rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-emerald-500"
            />
            <datalist id="modal_sheet_groups">
              {Array.from(new Set([...existingGroups, ...SHEET_GROUP_SUGGESTIONS])).map((g) => (
                <option key={g} value={g} />
              ))}
            </datalist>
            <button
              type="submit"
              className="inline-flex items-center gap-1 px-3 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded text-xs font-medium whitespace-nowrap"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              Přidat list
            </button>
          </form>
        </div>

        {/* Grid of Sheet Preview Cards */}
        <div className="flex-1 overflow-y-auto p-5">
          {filteredSheets.length === 0 ? (
            <div className="py-16 text-center text-sm text-[#8B95A5]">
              Žádný list neodpovídá filtru.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
              {filteredSheets.map(({ sheet, stats, matchedParts, matchedNets }) => {
                const isActive = sheet.number === activeSheet;
                const isEditing = editingSheetNum === sheet.number;
                const isDropTarget = dragOver === sheet.number && dragFrom !== sheet.number;
                const accent = sheet.color || (isActive ? '#38BDF8' : '#475569');

                if (isEditing) {
                  return (
                    <SheetMetaEditorForm
                      key={sheet.number}
                      sheet={sheet}
                      existingGroups={existingGroups}
                      onSave={(updates) => {
                        onUpdateSheetMeta(sheet.number, updates);
                        setEditingSheetNum(null);
                      }}
                      onCancel={() => setEditingSheetNum(null)}
                    />
                  );
                }

                return (
                  <div
                    key={sheet.number}
                    draggable
                    onDragStart={() => setDragFrom(sheet.number)}
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (dragOver !== sheet.number) setDragOver(sheet.number);
                    }}
                    onDragLeave={() => {
                      if (dragOver === sheet.number) setDragOver(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (dragFrom !== null && dragFrom !== sheet.number) {
                        onReorderSheet(dragFrom, sheet.number);
                      }
                      setDragFrom(null);
                      setDragOver(null);
                    }}
                    onDragEnd={() => {
                      setDragFrom(null);
                      setDragOver(null);
                    }}
                    onClick={() => {
                      onSelectSheet(sheet.number);
                      onClose();
                    }}
                    className={`group rounded-lg border overflow-hidden transition-all cursor-pointer flex flex-col ${
                      isDropTarget
                        ? 'border-sky-400 ring-2 ring-sky-400/50 bg-sky-950/30'
                        : isActive
                        ? 'border-[#3B82F6] bg-[#212A3A] ring-1 ring-[#3B82F6]/40'
                        : 'border-[#2E3543] bg-[#20252F] hover:border-[#4B566C] hover:bg-[#252B37]'
                    }`}
                  >
                    {/* Top Color Bar */}
                    <div className="h-1 w-full" style={{ backgroundColor: accent }} />

                    <div className="p-2.5 space-y-2 flex-1 flex flex-col">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <GripVertical className="w-3.5 h-3.5 text-[#556070] cursor-grab shrink-0" />
                          <span
                            className={`font-mono-cad text-[11px] px-1.5 py-0.2 rounded shrink-0 ${
                              isActive ? 'bg-[#2E7DDF] text-white font-semibold' : 'bg-[#13161C] text-[#94A3B8]'
                            }`}
                          >
                            {String(sheet.number).padStart(2, '0')}
                          </span>
                          <span className="text-xs font-semibold text-white truncate" title={sheet.description}>
                            {sheet.description}
                          </span>
                        </div>
                        {sheet.group && (
                          <span className="px-1.5 py-0.5 rounded bg-[#141820] border border-[#2C3442] text-[10px] text-sky-300 shrink-0 max-w-[96px] truncate">
                            {sheet.group}
                          </span>
                        )}
                      </div>

                      <SheetMiniPreview project={project} sheetNumber={sheet.number} />

                      {sheet.notes && (
                        <p className="text-[11px] text-[#9AA5B4] line-clamp-1">{sheet.notes}</p>
                      )}

                      {(matchedParts.length > 0 || matchedNets.length > 0) && (
                        <div className="flex flex-wrap gap-1">
                          {matchedParts.slice(0, 5).map((p) => (
                            <button
                              key={p}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onJumpToPart(sheet.number, p);
                                onClose();
                              }}
                              className="px-1.5 py-0.5 rounded bg-sky-900/60 border border-sky-500/40 text-[10px] font-mono-cad text-sky-200 hover:bg-sky-700"
                            >
                              {p}
                            </button>
                          ))}
                          {matchedNets.slice(0, 4).map((n) => (
                            <button
                              key={n}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onJumpToNet(sheet.number, n);
                                onClose();
                              }}
                              className="px-1.5 py-0.5 rounded bg-emerald-900/60 border border-emerald-500/40 text-[10px] font-mono-cad text-emerald-200 hover:bg-emerald-700"
                            >
                              {n}
                            </button>
                          ))}
                        </div>
                      )}

                      <div className="mt-auto pt-1.5 border-t border-[#2C3340] flex items-center justify-between text-[11px] text-[#8B95A5]">
                        <span className="font-mono-cad">
                          {stats.instanceCount} souč. · {stats.netNames.length} sítí
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingSheetNum(sheet.number);
                            }}
                            title="Upravit název, sekci, barvu"
                            className="p-1 rounded hover:bg-[#313847] hover:text-white"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDuplicateSheet(sheet.number);
                            }}
                            title="Duplikovat list"
                            className="p-1 rounded hover:bg-[#313847] hover:text-sky-300"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          {sheetList.length > 1 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onDeleteSheet(sheet.number);
                              }}
                              title="Smazat list"
                              className="p-1 rounded hover:bg-red-950/70 hover:text-red-300"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
