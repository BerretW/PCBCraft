import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRightLeft,
  BoxSelect,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crosshair,
  Eye,
  FilePlus2,
  FlipHorizontal2,
  GitCommitHorizontal,
  Hand,
  Info,
  Layers,
  LayoutGrid,
  Maximize2,
  Minus,
  Moon,
  Move,
  PanelLeft,
  Pencil,
  Plus,
  RotateCw,
  Ruler,
  ScanSearch,
  Search,
  Slash,
  Sun,
  Tag,
  Trash2,
  Type,
  Zap,
} from 'lucide-react';
import {
  SchematicSheetOverviewModal,
  SchematicSheetSidebar,
} from './SchematicSheetManager';
import type {
  EagleDeviceSet,
  EagleLibrary,
  EagleProject,
  EagleSheetMeta,
  RuleViolation,
  SchematicTool,
  SelectedSchematicWire,
  WireBendStyle,
} from '../types/eagle';
import {
  boxInsideRect,
  boxIntersectsRect,
  computeBendPoints,
  computeEagleArcPoints,
  findDeviceSet,
  getSchematicInstanceBBox,
  moveSchematicGroupContinuous,
  normalizeRect,
  segmentInsideRect,
  segmentIntersectsRect,
  snapToGrid,
  transformPoint,
  type SchematicExtraGroupMoves,
} from '../engine/eagleCadOps';
import { resolveSignalRules } from '../engine/netRules';
import { resolveDeviceVariant } from '../engine/deviceVariants';
import { estimateRichTextHitBoxMm, renderRichTextCanvas } from '../engine/richTextRender';
import { CanvasHoverCard, type HoverCardInfo, type HoverCardTag } from './CanvasHoverCard';

interface SchematicCanvasProps {
  readOnly?: boolean;
  project: EagleProject;
  libraries: EagleLibrary[];
  activeSheet: number;
  onSelectSheet: (sheetNumber: number) => void;
  onAddSheet: (description?: string, group?: string, color?: string, insertAfter?: number) => void;
  onRenameSheet: (sheetNumber: number, description: string) => void;
  onUpdateSheetMeta: (
    sheetNumber: number,
    updates: { description?: string; group?: string; color?: string; notes?: string }
  ) => void;
  onReorderSheet: (fromSheetNumber: number, toSheetNumber: number) => void;
  onDuplicateSheet: (sheetNumber: number) => void;
  onDeleteSheet: (sheetNumber: number) => void;
  onMovePartsToSheet: (partNames: string[], targetSheet: number) => void;
  activeTool: SchematicTool;
  onSelectTool: (tool: SchematicTool) => void;
  altPressed: boolean;
  selectedPartName: string | null;
  selectedNetWire: SelectedSchematicWire | null;
  highlightedNetName: string | null;
  onSelectPart: (partName: string | null) => void;
  onSelectNetWire: (wire: SelectedSchematicWire | null) => void;
  onSelectNet: (netName: string | null) => void;
  pendingAddPart: { library: EagleLibrary; deviceset: EagleDeviceSet; deviceName?: string; existingPartName?: string; gateName?: string } | null;
  onPlacePendingPart: (x: number, y: number, rot: number) => void;
  onCancelPendingPart: () => void;
  pendingInvokeGate?: {
    partName: string;
    gateName: string;
    libraryName: string;
    devicesetName: string;
    deviceName?: string;
    value: string;
  } | null;
  onInvokePart?: (partName: string) => void;
  onOpenPartAttachments?: (partName: string) => void;
  onPlaceInvokedGate?: (partName: string, gateName: string, x: number, y: number, rot: number) => void;
  onCancelInvokeGate?: () => void;
  onQuickAddSupply: (supplyName: '+3V3' | '+5V' | 'GND') => void;
  onMoveInstancesAndWiresGroup: (
    partMoves: { partName: string; gate?: string; dx: number; dy: number }[],
    wireMoves: { netName: string; wireId: string; dx: number; dy: number }[],
    extraMoves?: SchematicExtraGroupMoves
  ) => void;
  onRotateInstance: (partName: string) => void;
  onMirrorInstance: (partName: string) => void;
  onDeletePart: (partName: string) => void;
  onDeleteSelectionGroup: (
    partNames: string[],
    wires: SelectedSchematicWire[],
    extraDeletes?: {
      plainTexts?: string[];
      plainWires?: string[];
      netLabels?: { netName: string; segIdx: number; labelIdx: number }[];
    }
  ) => void;
  onCopyPart: (partName: string) => void;
  onRenamePartPrompt: (partName: string) => void;
  onEditValuePrompt: (partName: string) => void;
  onRenameNetPrompt?: (netName: string) => void;
  onEditNetWireWidthPrompt?: (netName: string, wireId: string, currentWidth: number) => void;
  onOpenNetClasses?: (focusSignal?: string | null) => void;
  onAddNetWire: (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    startPin?: { part: string; pin: string },
    endPin?: { part: string; pin: string }
  ) => void;
  onAddPlainWire: (x1: number, y1: number, x2: number, y2: number, layer?: number) => void;
  onDeleteNetWire: (netName: string, wireId: string) => void;
  onAddJunction: (x: number, y: number) => void;
  onAddNetLabel: (x: number, y: number, explicitNetName?: string) => void;
  onAddPlainText: (x: number, y: number) => void;
  onEditPlainText?: (textId: string) => void;
  onMovePlainText?: (textId: string, dx: number, dy: number) => void;
  onRotatePlainText?: (textId: string) => void;
  onDeletePlainText?: (textId: string) => void;
  onMoveNetLabel?: (netName: string, segIdx: number, labelIdx: number, dx: number, dy: number) => void;
  onRotateNetLabel?: (netName: string, segIdx: number, labelIdx: number) => void;
  onDeleteNetLabel?: (netName: string, segIdx: number, labelIdx: number) => void;
  onOpenAddDialog: () => void;
  onRunErc: () => void;
  ercViolations: RuleViolation[];
  onCursorMove: (x: number, y: number) => void;
  zoomCommand: { action: 'in' | 'out' | 'fit'; seq: number };
}

interface ContextMenuState {
  sx: number;
  sy: number;
  wx: number;
  wy: number;
  partName?: string;
  wire?: SelectedSchematicWire & { width: number };
  plainTextId?: string;
}

const SCHEMATIC_TOOLS: {
  id: SchematicTool;
  label: string;
  shortcut: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'info', label: 'Info / Výběr', shortcut: 'I', icon: Info },
  { id: 'pan', label: 'Ručička — Posun pohledu (Pan)', shortcut: 'Q', icon: Hand },
  { id: 'zoom', label: 'Lupa — Přiblížit vybranou oblast na celé okno (Zoom Window)', shortcut: 'Z', icon: ScanSearch },
  { id: 'show', label: 'Show', shortcut: 'S', icon: Eye },
  { id: 'group', label: 'Group (AutoCAD Window/Crossing)', shortcut: 'G', icon: BoxSelect },
  { id: 'move', label: 'Move', shortcut: 'M', icon: Move },
  { id: 'copy', label: 'Copy', shortcut: 'C', icon: Copy },
  { id: 'mirror', label: 'Mirror', shortcut: 'F', icon: FlipHorizontal2 },
  { id: 'rotate', label: 'Rotate', shortcut: 'R', icon: RotateCw },
  { id: 'delete', label: 'Delete', shortcut: 'D', icon: Trash2 },
  { id: 'add', label: 'Add Part', shortcut: 'A', icon: Plus },
  { id: 'invoke', label: 'Invoke — Vytáhnout bloky / napájení součástky (74139 A/B/PWR)', shortcut: 'K', icon: Layers },
  { id: 'net', label: 'Net (Elektrický spoj)', shortcut: 'N', icon: Minus },
  { id: 'wire', label: 'Line / Wire (Dokumentace)', shortcut: 'W', icon: Slash },
  { id: 'junction', label: 'Junction (Uzel)', shortcut: 'J', icon: GitCommitHorizontal },
  { id: 'label', label: 'Label (Název sítě)', shortcut: 'L', icon: Tag },
  { id: 'name', label: 'Name', shortcut: '', icon: Pencil },
  { id: 'value', label: 'Value', shortcut: '', icon: Crosshair },
  { id: 'text', label: 'Text', shortcut: 'T', icon: Type },
  { id: 'measure', label: 'Measure (Měření)', shortcut: 'E', icon: Ruler },
];

const BEND_STYLES: { style: WireBendStyle; title: string; path: string }[] = [
  { style: 0, title: 'Bend 0: 90° Vodorovně → Svisle', path: 'M2 12 H12 V2' },
  { style: 1, title: 'Bend 1: 45° Šikmo → Ortogonálně', path: 'M2 12 L8 6 H13' },
  { style: 2, title: 'Bend 2: Přímá čára', path: 'M2 12 L13 2' },
  { style: 3, title: 'Bend 3: Ortogonálně → 45° Šikmo', path: 'M2 12 H7 L13 6' },
  { style: 4, title: 'Bend 4: 90° Svisle → Vodorovně', path: 'M2 12 V2 H12' },
];

export const SchematicCanvas: React.FC<SchematicCanvasProps> = ({
  readOnly = false,
  project,
  libraries,
  activeSheet,
  onSelectSheet,
  onAddSheet,
  onRenameSheet: _onRenameSheet,
  onUpdateSheetMeta,
  onReorderSheet,
  onDuplicateSheet,
  onDeleteSheet,
  onMovePartsToSheet,
  activeTool,
  onSelectTool,
  altPressed,
  selectedPartName,
  selectedNetWire,
  highlightedNetName,
  onSelectPart,
  onSelectNetWire,
  onSelectNet,
  pendingAddPart,
  onPlacePendingPart,
  onCancelPendingPart,
  pendingInvokeGate,
  onInvokePart,
  onOpenPartAttachments,
  onPlaceInvokedGate,
  onCancelInvokeGate,
  onQuickAddSupply,
  onMoveInstancesAndWiresGroup,
  onRotateInstance,
  onMirrorInstance,
  onDeletePart,
  onDeleteSelectionGroup,
  onCopyPart,
  onRenamePartPrompt,
  onEditValuePrompt,
  onRenameNetPrompt,
  onEditNetWireWidthPrompt,
  onOpenNetClasses,
  onAddNetWire,
  onAddPlainWire,
  onDeleteNetWire,
  onAddJunction,
  onAddNetLabel,
  onAddPlainText,
  onEditPlainText,
  onMovePlainText,
  onRotatePlainText,
  onDeletePlainText,
  onMoveNetLabel,
  onRotateNetLabel,
  onDeleteNetLabel,
  onOpenAddDialog,
  onRunErc,
  ercViolations,
  onCursorMove,
  zoomCommand,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [darkCanvas, setDarkCanvas] = useState(false);
  const [camera, setCamera] = useState({ offsetX: 160, offsetY: 360, scale: 6.2 });
  const [mouseWorld, setMouseWorld] = useState({ x: 0, y: 0 });
  const [pendingRot, setPendingRot] = useState(0);
  const [bendStyle, setBendStyle] = useState<WireBendStyle>(0);

  // Scalable Sheet Navigator Sidebar, Quick-Jump Popover & Bird's-Eye Overview Modal
  const [showSheetSidebar, setShowSheetSidebar] = useState<boolean>(
    () => (project.schematic.sheets?.length || 1) > 1
  );
  const [showSheetOverviewModal, setShowSheetOverviewModal] = useState(false);
  const [sheetJumpOpen, setSheetJumpOpen] = useState(false);
  const [sheetJumpQuery, setSheetJumpQuery] = useState('');
  const sheetJumpRef = useRef<HTMLDivElement>(null);

  // Close Quick-Jump Sheet popover on outside click
  useEffect(() => {
    if (!sheetJumpOpen) return;
    const onDown = (e: MouseEvent) => {
      if (sheetJumpRef.current && !sheetJumpRef.current.contains(e.target as Node)) {
        setSheetJumpOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [sheetJumpOpen]);

  // Dragging gate instances, wires, plain texts & net labels
  const [draggingInstances, setDraggingInstances] = useState<{ partName: string; gate: string }[]>([]);
  const [draggingWires, setDraggingWires] = useState<SelectedSchematicWire[]>([]);
  const [draggingPlainTextId, setDraggingPlainTextId] = useState<string | null>(null);
  const [draggingNetLabel, setDraggingNetLabel] = useState<{ netName: string; segIdx: number; labelIdx: number } | null>(null);
  const [selectedPlainTextId, setSelectedPlainTextId] = useState<string | null>(null);
  const [selectedNetLabel, setSelectedNetLabel] = useState<{ netName: string; segIdx: number; labelIdx: number } | null>(null);
  const [dragOriginWorld, setDragOriginWorld] = useState<{ x: number; y: number } | null>(null);
  const [dragDelta, setDragDelta] = useState<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const [hoveredAnchor, setHoveredAnchor] = useState<{
    x: number;
    y: number;
    label: string;
    kind: 'part' | 'text' | 'label';
  } | null>(null);
  const [hoverCard, setHoverCard] = useState<HoverCardInfo | null>(null);

  // Group selection (supports gate instances, net wires, plain texts, plain wires, and net labels!)
  const [groupedInstances, setGroupedInstances] = useState<{ partName: string; gate: string }[]>([]);
  const [groupedWires, setGroupedWires] = useState<SelectedSchematicWire[]>([]);
  const [groupedExtra, setGroupedExtra] = useState<{
    plainTexts: string[];
    plainWires: string[];
    netLabels: { netName: string; segIdx: number; labelIdx: number }[];
  }>({ plainTexts: [], plainWires: [], netLabels: [] });
  const [draggingExtra, setDraggingExtra] = useState<{
    plainTexts: string[];
    plainWires: string[];
    netLabels: { netName: string; segIdx: number; labelIdx: number }[];
  }>({ plainTexts: [], plainWires: [], netLabels: [] });
  const justCommittedDragRef = useRef(false);
  const [groupBoxStart, setGroupBoxStart] = useState<{ x: number; y: number } | null>(null);
  const [groupBoxEnd, setGroupBoxEnd] = useState<{ x: number; y: number } | null>(null);

  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null);
  const [zoomBoxStart, setZoomBoxStart] = useState<{ x: number; y: number } | null>(null);
  const [zoomBoxEnd, setZoomBoxEnd] = useState<{ x: number; y: number } | null>(null);
  const [netStart, setNetStart] = useState<{ x: number; y: number; pin?: { part: string; pin: string } } | null>(null);
  const [wireStart, setWireStart] = useState<{ x: number; y: number } | null>(null);
  const [measurePts, setMeasurePts] = useState<{ start: { x: number; y: number }; end?: { x: number; y: number } } | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  const baseGrid = project.schematic.grid.distance || 2.54;
  const effectiveGrid = altPressed ? project.schematic.grid.altDistance || 0.635 : baseGrid;

  // Compute normalized list of sheets in this schematic (preserving group, color & notes metadata)
  const sheetList = useMemo<EagleSheetMeta[]>(() => {
    const maxSheet = Math.max(
      1,
      ...(project.schematic.sheets || []).map((s) => s.number),
      ...project.schematic.instances.map((i) => i.sheet || 1),
      ...project.schematic.plainWires.map((w) => w.sheet || 1),
      ...project.schematic.plainTexts.map((t) => t.sheet || 1),
      ...project.schematic.nets.flatMap((n) => n.segments.map((seg) => seg.sheet || 1))
    );
    const byNum = new Map<number, EagleSheetMeta>();
    for (const s of project.schematic.sheets || []) {
      byNum.set(s.number, s);
    }
    const list: EagleSheetMeta[] = [];
    for (let num = 1; num <= maxSheet; num++) {
      const existing = byNum.get(num);
      list.push({
        number: num,
        description: existing?.description || `List ${num}`,
        group: existing?.group,
        color: existing?.color,
        notes: existing?.notes,
      });
    }
    return list;
  }, [project.schematic]);

  // Count instances per sheet for the sheet tab badges
  const sheetInstanceCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const inst of project.schematic.instances) {
      const s = inst.sheet || 1;
      counts.set(s, (counts.get(s) || 0) + 1);
    }
    return counts;
  }, [project.schematic.instances]);

  // Map each net name -> sorted list of sheets on which that net appears (for cross-sheet XREF tags)
  const netSheetsMap = useMemo(() => {
    const map = new Map<string, number[]>();
    for (const net of project.schematic.nets) {
      const sheetSet = new Set<number>();
      for (const seg of net.segments) {
        if (seg.wires.length > 0 || seg.pinrefs.length > 0 || seg.labels.length > 0) {
          sheetSet.add(seg.sheet || 1);
        }
      }
      map.set(net.name, Array.from(sheetSet).sort((a, b) => a - b));
    }
    return map;
  }, [project.schematic.nets]);

  // Count gates per part so multi-gate symbols display authentic EAGLE gate names (e.g., U$2G$1)
  const partGateCountMap = useMemo(() => {
    const counts = new Map<string, number>();
    for (const inst of project.schematic.instances) {
      counts.set(inst.part, (counts.get(inst.part) || 0) + 1);
    }
    return counts;
  }, [project.schematic.instances]);

  // Pins on the currently active sheet
  const allPins = useMemo(() => {
    const pins: { part: string; pin: string; x: number; y: number }[] = [];
    for (const inst of project.schematic.instances) {
      if ((inst.sheet || 1) !== activeSheet) continue;
      const part = project.schematic.parts.find((p) => p.name === inst.part);
      if (!part) continue;
      const found = findDeviceSet(libraries, part.library, part.deviceset, inst.gate, part.device);
      if (!found?.symbol) continue;
      for (const p of found.symbol.pins) {
        const pt = transformPoint(p.x, p.y, inst.x, inst.y, inst.rot, inst.mirrored);
        pins.push({ part: part.name, pin: p.name, x: pt.x, y: pt.y });
      }
    }
    return pins;
  }, [project.schematic.instances, project.schematic.parts, libraries, activeSheet]);

  // Clear sheet-specific transient state when switching sheets
  useEffect(() => {
    setNetStart(null);
    setWireStart(null);
    setDraggingInstances([]);
    setDraggingWires([]);
    setDraggingPlainTextId(null);
    setDraggingNetLabel(null);
    setDragOriginWorld(null);
    setDragDelta({ dx: 0, dy: 0 });
    setHoveredAnchor(null);
    setGroupedInstances([]);
    setGroupedWires([]);
    setGroupedExtra({ plainTexts: [], plainWires: [], netLabels: [] });
    setDraggingExtra({ plainTexts: [], plainWires: [], netLabels: [] });
    setGroupBoxStart(null);
    setGroupBoxEnd(null);
    setZoomBoxStart(null);
    setZoomBoxEnd(null);
    setContextMenu(null);
  }, [activeSheet]);

  const hasDraggingExtra =
    draggingExtra.plainTexts.length > 0 ||
    draggingExtra.plainWires.length > 0 ||
    draggingExtra.netLabels.length > 0;
  const hasGroupedExtra =
    groupedExtra.plainTexts.length > 0 ||
    groupedExtra.plainWires.length > 0 ||
    groupedExtra.netLabels.length > 0;

  // Live continuous rubber-band schematic preview during part or wire drag (never detaches wires!)
  const liveProject = useMemo(() => {
    if (
      (draggingInstances.length === 0 && draggingWires.length === 0 && !hasDraggingExtra) ||
      (Math.abs(dragDelta.dx) < 0.001 && Math.abs(dragDelta.dy) < 0.001)
    ) {
      return project;
    }
    return moveSchematicGroupContinuous(
      project,
      libraries,
      draggingInstances.map((g) => ({ partName: g.partName, gate: g.gate, dx: dragDelta.dx, dy: dragDelta.dy })),
      draggingWires.map((w) => ({ netName: w.netName, wireId: w.wireId, dx: dragDelta.dx, dy: dragDelta.dy })),
      true,
      hasDraggingExtra
        ? {
            plainTexts: draggingExtra.plainTexts,
            plainWires: draggingExtra.plainWires,
            netLabels: draggingExtra.netLabels,
            dx: dragDelta.dx,
            dy: dragDelta.dy,
          }
        : undefined
    );
  }, [project, libraries, draggingInstances, draggingWires, draggingExtra, hasDraggingExtra, dragDelta]);

  const worldToScreen = (wx: number, wy: number) => ({
    sx: camera.offsetX + wx * camera.scale,
    sy: camera.offsetY - wy * camera.scale,
  });

  const screenToWorld = (sx: number, sy: number) => ({
    wx: (sx - camera.offsetX) / camera.scale,
    wy: (camera.offsetY - sy) / camera.scale,
  });

  const fitToView = () => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;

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

    for (const inst of project.schematic.instances) {
      if ((inst.sheet || 1) !== activeSheet) continue;
      const part = project.schematic.parts.find((p) => p.name === inst.part);
      const box = getSchematicInstanceBBox(inst, part, libraries);
      expand(box.minX, box.minY);
      expand(box.maxX, box.maxY);
    }
    for (const pw of project.schematic.plainWires) {
      if ((pw.sheet || 1) !== activeSheet) continue;
      expand(pw.x1, pw.y1);
      expand(pw.x2, pw.y2);
    }
    for (const net of project.schematic.nets) {
      for (const seg of net.segments) {
        if ((seg.sheet || 1) !== activeSheet) continue;
        for (const nw of seg.wires) {
          expand(nw.x1, nw.y1);
          expand(nw.x2, nw.y2);
        }
      }
    }

    if (!Number.isFinite(minX) || maxX - minX < 1) {
      minX = -14;
      maxX = 149;
      minY = -54;
      maxY = 59;
    }

    const padX = Math.max(8, (maxX - minX) * 0.05);
    const padY = Math.max(8, (maxY - minY) * 0.05);
    const spanX = Math.max(20, maxX - minX + padX * 2);
    const spanY = Math.max(20, maxY - minY + padY * 2);
    const scale = Math.max(0.6, Math.min(24, Math.min((rect.width - 36) / spanX, (rect.height - 36) / spanY)));
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    setCamera({
      scale,
      offsetX: rect.width / 2 - cx * scale,
      offsetY: rect.height / 2 + cy * scale,
    });
  };

  const lastAutoFitKeyRef = useRef<string>('');
  useEffect(() => {
    const key = `${project.id}:s${activeSheet}:${project.schematic.instances.length > 0 ? 'has' : 'empty'}:${libraries.length > 0 ? 'libs' : 'nolibs'}`;
    if (lastAutoFitKeyRef.current !== key) {
      lastAutoFitKeyRef.current = key;
      fitToView();
    }
  }, [project.id, activeSheet, project.schematic.instances.length, libraries.length]);

  const lastZoomSeqRef = useRef(0);
  useEffect(() => {
    if (zoomCommand.seq === lastZoomSeqRef.current) return;
    lastZoomSeqRef.current = zoomCommand.seq;
    if (zoomCommand.action === 'fit') {
      fitToView();
      return;
    }
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const factor = zoomCommand.action === 'in' ? 1.25 : 1 / 1.25;
    setCamera((prev) => {
      const beforeX = (cx - prev.offsetX) / prev.scale;
      const beforeY = (prev.offsetY - cy) / prev.scale;
      const nextScale = Math.max(0.6, Math.min(80, prev.scale * factor));
      return {
        scale: nextScale,
        offsetX: cx - beforeX * nextScale,
        offsetY: cy + beforeY * nextScale,
      };
    });
  }, [zoomCommand]);

  // Keyboard shortcuts inside Schematic Editor (Esc, R, Delete selected wires/parts)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (readOnly) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.closest('[role="dialog"]'))) return;
      if (e.key === 'Escape') {
        setNetStart(null);
        setWireStart(null);
        setDraggingInstances([]);
        setDraggingWires([]);
        setDraggingPlainTextId(null);
        setDraggingNetLabel(null);
        setDragOriginWorld(null);
        setDragDelta({ dx: 0, dy: 0 });
        setGroupBoxStart(null);
        setGroupBoxEnd(null);
        setZoomBoxStart(null);
        setZoomBoxEnd(null);
        setGroupedInstances([]);
        setGroupedWires([]);
        setGroupedExtra({ plainTexts: [], plainWires: [], netLabels: [] });
        setDraggingExtra({ plainTexts: [], plainWires: [], netLabels: [] });
        setMeasurePts(null);
        setContextMenu(null);
        setSelectedPlainTextId(null);
        setSelectedNetLabel(null);
        onSelectNetWire(null);
        onCancelPendingPart();
      } else if (e.key.toLowerCase() === 'r' && pendingAddPart) {
        e.preventDefault();
        setPendingRot((r) => (r + 90) % 360);
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (groupedInstances.length > 0 || groupedWires.length > 0 || hasGroupedExtra) {
          e.preventDefault();
          const uniquePartNames = Array.from(new Set(groupedInstances.map((g) => g.partName)));
          onDeleteSelectionGroup(uniquePartNames, groupedWires, groupedExtra);
          setGroupedInstances([]);
          setGroupedWires([]);
          setGroupedExtra({ plainTexts: [], plainWires: [], netLabels: [] });
        } else if (selectedPlainTextId || draggingPlainTextId) {
          e.preventDefault();
          const targetId = selectedPlainTextId || draggingPlainTextId!;
          onDeletePlainText?.(targetId);
          setSelectedPlainTextId(null);
          setDraggingPlainTextId(null);
        } else if (selectedNetLabel || draggingNetLabel) {
          e.preventDefault();
          const targetLbl = (selectedNetLabel || draggingNetLabel)!;
          onDeleteNetLabel?.(targetLbl.netName, targetLbl.segIdx, targetLbl.labelIdx);
          setSelectedNetLabel(null);
          setDraggingNetLabel(null);
        } else if (selectedNetWire) {
          e.preventDefault();
          onDeleteNetWire(selectedNetWire.netName, selectedNetWire.wireId);
          onSelectNetWire(null);
        } else if (selectedPartName) {
          e.preventDefault();
          onDeletePart(selectedPartName);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    readOnly,
    pendingAddPart,
    onCancelPendingPart,
    groupedInstances,
    groupedWires,
    groupedExtra,
    hasGroupedExtra,
    selectedPlainTextId,
    draggingPlainTextId,
    selectedNetLabel,
    draggingNetLabel,
    selectedNetWire,
    selectedPartName,
    onDeleteSelectionGroup,
    onDeletePlainText,
    onDeleteNetLabel,
    onDeleteNetWire,
    onDeletePart,
    onSelectNetWire,
  ]);

  // High-DPI Render Loop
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

    // 1. Background
    ctx.fillStyle = darkCanvas ? '#11161D' : '#F8FAFC';
    ctx.fillRect(0, 0, w, h);

    // 2. Grid
    if (project.schematic.grid.display) {
      const displayStep = baseGrid * Math.max(1, project.schematic.grid.multiple || 1);
      const stepPx = displayStep * camera.scale;
      if (stepPx >= 6) {
        const tl = screenToWorld(0, 0);
        const br = screenToWorld(w, h);
        const startX = Math.floor(tl.wx / displayStep) * displayStep;
        const endX = Math.ceil(br.wx / displayStep) * displayStep;
        const startY = Math.floor(br.wy / displayStep) * displayStep;
        const endY = Math.ceil(tl.wy / displayStep) * displayStep;

        if (project.schematic.grid.style === 'dots') {
          ctx.fillStyle = darkCanvas ? 'rgba(148, 163, 184, 0.35)' : 'rgba(15, 23, 42, 0.25)';
          for (let gx = startX; gx <= endX; gx += displayStep) {
            const sx = Math.round(camera.offsetX + gx * camera.scale);
            for (let gy = startY; gy <= endY; gy += displayStep) {
              const sy = Math.round(camera.offsetY - gy * camera.scale);
              ctx.fillRect(sx, sy, 1.4, 1.4);
            }
          }
        } else {
          ctx.strokeStyle = darkCanvas ? 'rgba(148, 163, 184, 0.11)' : 'rgba(15, 23, 42, 0.08)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          for (let gx = startX; gx <= endX; gx += displayStep) {
            const sx = Math.round(camera.offsetX + gx * camera.scale) + 0.5;
            ctx.moveTo(sx, 0);
            ctx.lineTo(sx, h);
          }
          for (let gy = startY; gy <= endY; gy += displayStep) {
            const sy = Math.round(camera.offsetY - gy * camera.scale) + 0.5;
            ctx.moveTo(0, sy);
            ctx.lineTo(w, sy);
          }
          ctx.stroke();
        }
      }
    }

    // Origin cross
    const origin = worldToScreen(0, 0);
    ctx.strokeStyle = darkCanvas ? 'rgba(226,232,240,0.32)' : 'rgba(15,23,42,0.28)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(origin.sx - 8, origin.sy);
    ctx.lineTo(origin.sx + 8, origin.sy);
    ctx.moveTo(origin.sx, origin.sy - 8);
    ctx.lineTo(origin.sx, origin.sy + 8);
    ctx.stroke();

    // 3. Sheet Frame & Plain Wires / Texts on activeSheet
    for (const pw of liveProject.schematic.plainWires) {
      if ((pw.sheet || 1) !== activeSheet) continue;
      const isGroupedPw = groupedExtra.plainWires.includes(pw.id);
      ctx.strokeStyle = isGroupedPw ? '#0EA5E9' : darkCanvas ? '#64748B' : '#94A3B8';
      const pts = computeEagleArcPoints(pw.x1, pw.y1, pw.x2, pw.y2, pw.curve);
      ctx.lineWidth = Math.max(isGroupedPw ? 2.4 : 1, pw.width * camera.scale);
      ctx.beginPath();
      pts.forEach((pt, idx) => {
        const sp = worldToScreen(pt.x, pt.y);
        if (idx === 0) ctx.moveTo(sp.sx, sp.sy);
        else ctx.lineTo(sp.sx, sp.sy);
      });
      ctx.stroke();
    }
    // Helper: Crisp, unambiguous EAGLE Origin / Anchor Crosshair (+) with contrast halo
    const drawAnchorHandle = (
      sx: number,
      sy: number,
      color: string,
      opts?: { size?: number; selected?: boolean; hovered?: boolean; subtle?: boolean }
    ) => {
      const arm = opts?.size ?? (opts?.hovered || opts?.selected ? 6.5 : 5);
      ctx.save();
      if (!opts?.subtle) {
        ctx.strokeStyle = darkCanvas ? 'rgba(11, 14, 20, 0.85)' : 'rgba(255, 255, 255, 0.9)';
        ctx.lineWidth = (opts?.hovered || opts?.selected ? 3.2 : 2.6);
        ctx.beginPath();
        ctx.moveTo(sx - arm, sy);
        ctx.lineTo(sx + arm, sy);
        ctx.moveTo(sx, sy - arm);
        ctx.lineTo(sx, sy + arm);
        ctx.stroke();
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = opts?.hovered || opts?.selected ? 1.8 : opts?.subtle ? 1 : 1.35;
      ctx.beginPath();
      ctx.moveTo(sx - arm, sy);
      ctx.lineTo(sx + arm, sy);
      ctx.moveTo(sx, sy - arm);
      ctx.lineTo(sx, sy + arm);
      ctx.stroke();
      if (!opts?.subtle) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(sx, sy, opts?.hovered || opts?.selected ? 2.1 : 1.35, 0, Math.PI * 2);
        ctx.fill();
      }
      if (opts?.hovered) {
        ctx.strokeStyle = '#38BDF8';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(sx, sy, arm + 3.5, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    };

    for (const pt of liveProject.schematic.plainTexts) {
      if ((pt.sheet || 1) !== activeSheet) continue;
      const isDraggingText = draggingPlainTextId === pt.id;
      const isSelectedText = selectedPlainTextId === pt.id;
      const isGroupedText = groupedExtra.plainTexts.includes(pt.id);
      const wx = pt.x + (isDraggingText ? dragDelta.dx : 0);
      const wy = pt.y + (isDraggingText ? dragDelta.dy : 0);
      const p = worldToScreen(wx, wy);
      renderRichTextCanvas(
        ctx,
        {
          ...pt,
          color: isDraggingText || isSelectedText ? '#2563EB' : isGroupedText ? '#0EA5E9' : pt.color,
        },
        p.sx,
        p.sy,
        {
          defaultColor: darkCanvas ? '#CBD5E1' : '#334155',
          scale: camera.scale,
          sizeFactor: 0.85,
          minFontPx: 5,
          maxFontPx: 320,
        }
      );
      const isHov = hoveredAnchor?.kind === 'text' && Math.hypot(hoveredAnchor.x - wx, hoveredAnchor.y - wy) < 0.15;
      drawAnchorHandle(p.sx, p.sy, isDraggingText || isSelectedText ? '#2563EB' : isGroupedText ? '#0EA5E9' : '#F59E0B', {
        selected: isDraggingText || isSelectedText || isGroupedText,
        hovered: isHov,
        size: 5,
      });
    }

    const groupedWireKeySet = new Set(groupedWires.map((w) => `${w.netName}::${w.wireId}`));

    // 4. Nets (Layer 91 Green wires, Junctions, Labels) on activeSheet from live continuous rubber-band schematic
    for (const net of liveProject.schematic.nets) {
      const isHighlighted = highlightedNetName === net.name;
      const baseNetColor = isHighlighted ? '#F59E0B' : darkCanvas ? '#22C55E' : '#15803D';
      const otherSheetsForNet = (netSheetsMap.get(net.name) || []).filter((s) => s !== activeSheet);

      for (let segIdx = 0; segIdx < net.segments.length; segIdx++) {
        const seg = net.segments[segIdx];
        if ((seg.sheet || 1) !== activeSheet) continue;
        ctx.lineCap = 'round';
        for (const nw of seg.wires) {
          const wKey = `${net.name}::${nw.id}`;
          const isSingleSelected = selectedNetWire?.netName === net.name && selectedNetWire?.wireId === nw.id;
          const isGroupSelected = groupedWireKeySet.has(wKey);

          const a = worldToScreen(nw.x1, nw.y1);
          const b = worldToScreen(nw.x2, nw.y2);

          if (isSingleSelected || isGroupSelected) {
            ctx.strokeStyle = isSingleSelected ? 'rgba(37, 99, 235, 0.35)' : 'rgba(14, 165, 233, 0.32)';
            ctx.lineWidth = Math.max(7, nw.width * camera.scale + 5);
            ctx.beginPath();
            ctx.moveTo(a.sx, a.sy);
            ctx.lineTo(b.sx, b.sy);
            ctx.stroke();
          }

          ctx.strokeStyle = isSingleSelected
            ? '#2563EB'
            : isGroupSelected
            ? '#0EA5E9'
            : baseNetColor;
          ctx.lineWidth =
            isSingleSelected || isGroupSelected || isHighlighted
              ? Math.max(2.8, nw.width * camera.scale * 1.45)
              : Math.max(1.8, nw.width * camera.scale);
          ctx.beginPath();
          ctx.moveTo(a.sx, a.sy);
          ctx.lineTo(b.sx, b.sy);
          ctx.stroke();

          if (isSingleSelected) {
            ctx.fillStyle = '#FFFFFF';
            ctx.strokeStyle = '#2563EB';
            ctx.lineWidth = 1.6;
            for (const pt of [a, b]) {
              ctx.beginPath();
              ctx.arc(pt.sx, pt.sy, 4, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }
          }
        }

        // Junction dots
        ctx.fillStyle = baseNetColor;
        for (const j of seg.junctions) {
          const jp = worldToScreen(j.x, j.y);
          ctx.beginPath();
          ctx.arc(jp.sx, jp.sy, Math.max(3, 0.55 * camera.scale), 0, Math.PI * 2);
          ctx.fill();
        }

        // Net Labels (with automatic EAGLE cross-sheet XREF suffix & crisp anchor handle!)
        for (let lblIdx = 0; lblIdx < seg.labels.length; lblIdx++) {
          const lbl = seg.labels[lblIdx];
          const isDraggingLbl =
            draggingNetLabel?.netName === net.name &&
            draggingNetLabel.segIdx === segIdx &&
            draggingNetLabel.labelIdx === lblIdx;
          const isSelectedLbl =
            selectedNetLabel?.netName === net.name &&
            selectedNetLabel.segIdx === segIdx &&
            selectedNetLabel.labelIdx === lblIdx;
          const isGroupedLbl = groupedExtra.netLabels.some(
            (nl) => nl.netName === net.name && nl.segIdx === segIdx && nl.labelIdx === lblIdx
          );
          const lwx = lbl.x + (isDraggingLbl ? dragDelta.dx : 0);
          const lwy = lbl.y + (isDraggingLbl ? dragDelta.dy : 0);
          const lp = worldToScreen(lwx, lwy);

          // Draw dashed leader line connecting dragged/selected net label to the nearest point on its net segment
          if ((isDraggingLbl || isSelectedLbl) && seg.wires.length > 0) {
            let bestWirePt: { x: number; y: number; dist: number } | null = null;
            for (const nw of seg.wires) {
              const dx = nw.x2 - nw.x1;
              const dy = nw.y2 - nw.y1;
              const lenSq = dx * dx + dy * dy || 1;
              const t = Math.max(0, Math.min(1, ((lwx - nw.x1) * dx + (lwy - nw.y1) * dy) / lenSq));
              const px = nw.x1 + t * dx;
              const py = nw.y1 + t * dy;
              const d = Math.hypot(lwx - px, lwy - py);
              if (!bestWirePt || d < bestWirePt.dist) {
                bestWirePt = { x: px, y: py, dist: d };
              }
            }
            if (bestWirePt) {
              const wp = worldToScreen(bestWirePt.x, bestWirePt.y);
              ctx.save();
              ctx.strokeStyle = '#F59E0B';
              ctx.lineWidth = 1.4;
              ctx.setLineDash([4, 3]);
              ctx.beginPath();
              ctx.moveTo(lp.sx, lp.sy);
              ctx.lineTo(wp.sx, wp.sy);
              ctx.stroke();
              ctx.setLineDash([]);
              ctx.restore();
            }
          }

          const fontSize = Math.max(8, lbl.size * camera.scale * 0.82);
          const hasCrossSheet = otherSheetsForNet.length > 0;
          const displayLabel = hasCrossSheet
            ? `${net.name} /${otherSheetsForNet.join(',')}`
            : net.name;
          ctx.save();
          ctx.translate(lp.sx, lp.sy);
          let angleDeg = ((lbl.rot || 0) % 360 + 360) % 360;
          if (angleDeg > 90 && angleDeg <= 270) angleDeg -= 180;
          if (Math.abs(angleDeg) > 0.1) ctx.rotate((-angleDeg * Math.PI) / 180);
          ctx.font = `600 ${fontSize}px "IBM Plex Mono", monospace`;
          const textWidth = ctx.measureText(displayLabel).width;
          if (lbl.xref || hasCrossSheet) {
            ctx.fillStyle = darkCanvas ? 'rgba(30,41,59,0.94)' : 'rgba(255,255,255,0.94)';
            ctx.strokeStyle = isDraggingLbl || isSelectedLbl ? '#2563EB' : isGroupedLbl ? '#0EA5E9' : baseNetColor;
            ctx.lineWidth = isDraggingLbl || isSelectedLbl || isGroupedLbl ? 1.8 : 1.2;
            ctx.fillRect(-3, -fontSize, textWidth + 8, fontSize + 4);
            ctx.strokeRect(-3, -fontSize, textWidth + 8, fontSize + 4);
          }
          ctx.fillStyle = isDraggingLbl || isSelectedLbl
            ? '#2563EB'
            : isGroupedLbl
            ? '#0EA5E9'
            : isHighlighted
            ? '#F59E0B'
            : darkCanvas
            ? '#CBD5E1'
            : '#1E293B';
          ctx.fillText(displayLabel, 1, 0);
          ctx.restore();
          const isHovLbl =
            hoveredAnchor?.kind === 'label' && Math.hypot(hoveredAnchor.x - lwx, hoveredAnchor.y - lwy) < 0.15;
          drawAnchorHandle(lp.sx, lp.sy, isDraggingLbl || isSelectedLbl ? '#2563EB' : isGroupedLbl ? '#0EA5E9' : '#10B981', {
            selected: isDraggingLbl || isSelectedLbl || isGroupedLbl,
            hovered: isHovLbl,
            size: 4.8,
          });
        }
      }
    }

    // 5. Draw Component Symbols Helper (Multi-gate + Curved Wires + Pin Visibility)
    const drawSymbolAt = (
      partName: string,
      partValue: string,
      libName: string,
      dsName: string,
      wx: number,
      wy: number,
      rot: number,
      mirrored: boolean,
      isSelected: boolean,
      isGrouped: boolean,
      alpha = 1,
      gateName?: string,
      deviceName?: string,
      isMultiGate = false
    ) => {
      const found = findDeviceSet(libraries, libName, dsName, gateName, deviceName);
      const sym = found?.symbol;
      ctx.save();
      ctx.globalAlpha = alpha;

      const symColor = isSelected
        ? '#2563EB'
        : isGrouped
        ? '#0EA5E9'
        : darkCanvas
        ? '#EF4444'
        : '#991B1B';
      const pinColor = darkCanvas ? '#4ADE80' : '#16A34A';

      if (sym) {
        ctx.strokeStyle = symColor;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (const sw of sym.wires) {
          const localPts = computeEagleArcPoints(sw.x1, sw.y1, sw.x2, sw.y2, sw.curve);
          ctx.lineWidth = Math.max(1.2, sw.width * camera.scale);
          ctx.beginPath();
          localPts.forEach((lp, idx) => {
            const wp = transformPoint(lp.x, lp.y, wx, wy, rot, mirrored);
            const sp = worldToScreen(wp.x, wp.y);
            if (idx === 0) ctx.moveTo(sp.sx, sp.sy);
            else ctx.lineTo(sp.sx, sp.sy);
          });
          ctx.stroke();
        }

        ctx.fillStyle = symColor;
        for (const r of sym.rects) {
          const a = transformPoint(r.x1, r.y1, wx, wy, rot, mirrored);
          const b = transformPoint(r.x2, r.y2, wx, wy, rot, mirrored);
          const sa = worldToScreen(a.x, a.y);
          const sb = worldToScreen(b.x, b.y);
          ctx.fillRect(
            Math.min(sa.sx, sb.sx),
            Math.min(sa.sy, sb.sy),
            Math.abs(sb.sx - sa.sx),
            Math.abs(sb.sy - sa.sy)
          );
        }

        ctx.strokeStyle = symColor;
        for (const c of sym.circles) {
          const cpt = transformPoint(c.x, c.y, wx, wy, rot, mirrored);
          const sc = worldToScreen(cpt.x, cpt.y);
          ctx.lineWidth = Math.max(1.1, c.width * camera.scale);
          ctx.beginPath();
          ctx.arc(sc.sx, sc.sy, c.radius * camera.scale, 0, Math.PI * 2);
          ctx.stroke();
        }

        for (const pin of sym.pins) {
          const pinLen =
            pin.length === 'point' ? 0 : pin.length === 'short' ? 2.54 : pin.length === 'middle' ? 5.08 : 7.62;
          const rad = (pin.rot * Math.PI) / 180;
          const endLx = pin.x + Math.cos(rad) * pinLen;
          const endLy = pin.y + Math.sin(rad) * pinLen;

          const startW = transformPoint(pin.x, pin.y, wx, wy, rot, mirrored);
          const endW = transformPoint(endLx, endLy, wx, wy, rot, mirrored);
          const sStart = worldToScreen(startW.x, startW.y);
          const sEnd = worldToScreen(endW.x, endW.y);

          if (pinLen > 0) {
            ctx.strokeStyle = pinColor;
            ctx.lineWidth = Math.max(1.2, 0.18 * camera.scale);
            ctx.beginPath();
            ctx.moveTo(sStart.sx, sStart.sy);
            ctx.lineTo(sEnd.sx, sEnd.sy);
            ctx.stroke();
          }

          if (pin.visible !== 'off' && camera.scale >= 2.2) {
            ctx.strokeStyle = pinColor;
            ctx.lineWidth = Math.max(1, Math.min(3, 0.09 * camera.scale));
            ctx.beginPath();
            ctx.arc(sStart.sx, sStart.sy, Math.max(1.5, Math.min(18, 0.22 * camera.scale)), 0, Math.PI * 2);
            ctx.stroke();
          }

          const variant = found?.deviceset ? resolveDeviceVariant(found.deviceset, deviceName) : null;
          const padNumbers = (variant?.connects || [])
            .filter((connect) => (!gateName || connect.gate === gateName) && connect.pin === pin.name)
            .flatMap((connect) => connect.pad.trim().split(/\s+/))
            .filter((padNumber) => Boolean(padNumber));
          const padSuffix = padNumbers.length ? ` (${padNumbers.join(', ')})` : '';
          const pinLabel =
            pin.visible === 'off'
              ? ''
              : pin.visible === 'pad'
              ? padNumbers.join(', ')
              : pin.visible === 'both'
              ? `${pin.name}${padSuffix}`
              : `${pin.name}${padSuffix}`;
          const showPinLabel = pinLabel && pin.visible !== 'off' && pin.length !== 'point';
          if (showPinLabel && camera.scale >= 2.2) {
            ctx.fillStyle = darkCanvas ? '#CBD5E1' : '#334155';
            const pinFontPx = Math.max(4.5, Math.min(260, 1.2 * camera.scale));
            ctx.font = `500 ${pinFontPx}px "IBM Plex Mono", monospace`;
            const dx = sEnd.sx - sStart.sx;
            const dy = sEnd.sy - sStart.sy;
            const tw = ctx.measureText(pinLabel).width;
            const pinGap = Math.max(2.5, 0.35 * camera.scale);
            const tx =
              sEnd.sx + (dx > 1 ? pinGap : dx < -1 ? -tw - pinGap : -tw / 2);
            const ty = sEnd.sy + (dy > 1 ? pinFontPx + pinGap * 0.4 : dy < -1 ? -pinGap : pinFontPx * 0.35);
            ctx.fillText(pinLabel, tx, ty);
          }
        }

        const displayPartName = isMultiGate && gateName ? `${partName}${gateName}` : partName;
        for (const t of sym.texts) {
          const upperT = (t.value || '').trim().toUpperCase();
          const isNamePl = upperT === '>NAME';
          const isValuePl = upperT === '>VALUE';
          const label = isNamePl ? displayPartName : isValuePl ? partValue : t.value;
          if (!label) continue;
          const tw = transformPoint(t.x, t.y, wx, wy, rot, mirrored);
          const st = worldToScreen(tw.x, tw.y);
          ctx.save();
          ctx.translate(st.sx, st.sy);
          let textAngle = ((rot + (mirrored ? -(t.rot || 0) : (t.rot || 0))) % 360 + 360) % 360;
          if (textAngle > 90 && textAngle <= 270) textAngle -= 180;
          if (Math.abs(textAngle) > 0.1) ctx.rotate((-textAngle * Math.PI) / 180);
          ctx.fillStyle =
            isNamePl
              ? isSelected || isGrouped
                ? '#2563EB'
                : darkCanvas
                ? '#F8FAFC'
                : '#0F172A'
              : darkCanvas
              ? '#94A3B8'
              : '#475569';
          const textPx = Math.max(5.5, Math.min(300, t.size * camera.scale * 0.85));
          ctx.font = `${isNamePl ? '600' : '400'} ${textPx}px "IBM Plex Mono", monospace`;
          ctx.fillText(label, 0, 0);
          ctx.restore();
          if (camera.scale >= 3.2) {
            drawAnchorHandle(
              st.sx,
              st.sy,
              darkCanvas ? 'rgba(148,163,184,0.55)' : 'rgba(100,116,139,0.5)',
              { size: 2.8, subtle: true }
            );
          }
        }
      } else {
        const c = worldToScreen(wx, wy);
        ctx.strokeStyle = symColor;
        ctx.lineWidth = 2;
        ctx.strokeRect(c.sx - 18, c.sy - 12, 36, 24);
        ctx.fillStyle = symColor;
        ctx.font = '600 11px "IBM Plex Mono", monospace';
        ctx.fillText(partName, c.sx - 12, c.sy + 4);
      }

      const orig = worldToScreen(wx, wy);
      const isHovPart =
        hoveredAnchor?.kind === 'part' && Math.hypot(hoveredAnchor.x - wx, hoveredAnchor.y - wy) < 0.15;
      drawAnchorHandle(
        orig.sx,
        orig.sy,
        isSelected ? '#2563EB' : isGrouped ? '#0EA5E9' : darkCanvas ? '#E2E8F0' : '#475569',
        { selected: isSelected || isGrouped, hovered: isHovPart, size: 5.5 }
      );

      if (isGrouped) {
        ctx.strokeStyle = '#0EA5E9';
        ctx.setLineDash([3, 3]);
        ctx.strokeRect(orig.sx - 16, orig.sy - 16, 32, 32);
        ctx.setLineDash([]);
      }

      // Draw attached ROM/GAL file badge if component has attachments
      const partAtts = liveProject.schematic.parts.find((p) => p.name === partName)?.attachments;
      if (partAtts && partAtts.length > 0 && camera.scale >= 2.2) {
        const firstAtt = partAtts[0];
        const tag =
          firstAtt.kind === 'rom_bin'
            ? 'BIN'
            : firstAtt.kind === 'gal_jed'
            ? 'JED'
            : firstAtt.kind === 'pld_logic'
            ? 'PLD'
            : firstAtt.kind === 'firmware_hex'
            ? 'HEX'
            : 'FILE';
        const badgeText = `${tag}: ${firstAtt.fileName}`;
        ctx.font = '600 9.5px "IBM Plex Mono", monospace';
        const tw = ctx.measureText(badgeText).width;
        const bx = orig.sx + 8;
        const by = orig.sy - 18;
        ctx.fillStyle = 'rgba(245, 158, 11, 0.22)';
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.75)';
        ctx.lineWidth = 1;
        ctx.fillRect(bx, by - 10, tw + 8, 13);
        ctx.strokeRect(bx, by - 10, tw + 8, 13);
        ctx.fillStyle = '#FCD34D';
        ctx.fillText(badgeText, bx + 4, by);
      }

      ctx.restore();
    };

    const draggingKeySet = new Set(draggingInstances.map((g) => `${g.partName}::${g.gate}`));
    const groupedKeySet = new Set(groupedInstances.map((g) => `${g.partName}::${g.gate}`));

    for (const inst of liveProject.schematic.instances) {
      if ((inst.sheet || 1) !== activeSheet) continue;
      const part = liveProject.schematic.parts.find((p) => p.name === inst.part);
      if (!part) continue;
      const gKey = `${inst.part}::${inst.gate}`;
      const isDraggingThis = draggingKeySet.has(gKey);
      const isMultiGate = (partGateCountMap.get(part.name) || 1) > 1;
      drawSymbolAt(
        part.name,
        part.value,
        part.library,
        part.deviceset,
        inst.x,
        inst.y,
        inst.rot,
        Boolean(inst.mirrored),
        selectedPartName === part.name,
        groupedKeySet.has(gKey),
        isDraggingThis ? 0.78 : 1,
        inst.gate,
        part.device,
        isMultiGate
      );
    }

    // 6. Pending ADD Part or INVOKE Gate ghost preview
    if (pendingInvokeGate) {
      drawSymbolAt(
        pendingInvokeGate.partName,
        pendingInvokeGate.value,
        pendingInvokeGate.libraryName,
        pendingInvokeGate.devicesetName,
        mouseWorld.x,
        mouseWorld.y,
        pendingRot,
        false,
        true,
        false,
        0.78,
        pendingInvokeGate.gateName,
        pendingInvokeGate.deviceName,
        true
      );
    } else if (pendingAddPart) {
      drawSymbolAt(
        pendingAddPart.existingPartName || `${pendingAddPart.deviceset.prefix}?`,
        pendingAddPart.deviceset.defaultValue || pendingAddPart.deviceset.name,
        pendingAddPart.library.name,
        pendingAddPart.deviceset.name,
        mouseWorld.x,
        mouseWorld.y,
        pendingRot,
        false,
        true,
        false,
        0.72,
        pendingAddPart.gateName || pendingAddPart.deviceset.gates?.[0]?.name,
        pendingAddPart.deviceName,
        Boolean(pendingAddPart.deviceset.gates && pendingAddPart.deviceset.gates.length > 1)
      );
    }

    // 7. Live Bend-Aware Net or Plain Wire Preview
    if (activeTool === 'net' && netStart) {
      const pts = computeBendPoints(netStart.x, netStart.y, mouseWorld.x, mouseWorld.y, bendStyle);
      ctx.strokeStyle = '#22C55E';
      ctx.lineWidth = 2.2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      pts.forEach((p, idx) => {
        const sp = worldToScreen(p.x, p.y);
        if (idx === 0) ctx.moveTo(sp.sx, sp.sy);
        else ctx.lineTo(sp.sx, sp.sy);
      });
      ctx.stroke();
      ctx.setLineDash([]);
    }

    if (activeTool === 'wire' && wireStart) {
      const pts = computeBendPoints(wireStart.x, wireStart.y, mouseWorld.x, mouseWorld.y, bendStyle);
      ctx.strokeStyle = darkCanvas ? '#CBD5E1' : '#334155';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      pts.forEach((p, idx) => {
        const sp = worldToScreen(p.x, p.y);
        if (idx === 0) ctx.moveTo(sp.sx, sp.sy);
        else ctx.lineTo(sp.sx, sp.sy);
      });
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 8. AutoCAD-Style Window (Blue Solid, L->R) vs Crossing (Green Dashed, R->L) Selection Box
    if (groupBoxStart && groupBoxEnd) {
      const isCrossing = groupBoxEnd.x < groupBoxStart.x;
      const a = worldToScreen(groupBoxStart.x, groupBoxStart.y);
      const b = worldToScreen(groupBoxEnd.x, groupBoxEnd.y);
      const x = Math.min(a.sx, b.sx);
      const y = Math.min(a.sy, b.sy);
      const bw = Math.abs(b.sx - a.sx);
      const bh = Math.abs(b.sy - a.sy);

      ctx.fillStyle = isCrossing ? 'rgba(34, 197, 94, 0.16)' : 'rgba(59, 130, 246, 0.16)';
      ctx.fillRect(x, y, bw, bh);
      ctx.strokeStyle = isCrossing ? '#22C55E' : '#3B82F6';
      ctx.lineWidth = 1.6;
      if (isCrossing) ctx.setLineDash([6, 4]);
      ctx.strokeRect(x, y, bw, bh);
      ctx.setLineDash([]);

      if (bw > 24 || bh > 16) {
        const modeText = isCrossing ? 'CROSSING (i částečně)' : 'WINDOW (celé uvnitř)';
        ctx.font = '600 10px "IBM Plex Mono", monospace';
        const tw = ctx.measureText(modeText).width;
        ctx.fillStyle = isCrossing ? 'rgba(20, 83, 45, 0.92)' : 'rgba(30, 58, 138, 0.92)';
        ctx.fillRect(x, Math.max(4, y - 18), tw + 10, 16);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(modeText, x + 5, Math.max(15, y - 7));
      }
    }

    // 8b. Zoom Window / Marquee Loupe Overlay
    if (zoomBoxStart && zoomBoxEnd) {
      const a = worldToScreen(zoomBoxStart.x, zoomBoxStart.y);
      const b = worldToScreen(zoomBoxEnd.x, zoomBoxEnd.y);
      const x = Math.min(a.sx, b.sx);
      const y = Math.min(a.sy, b.sy);
      const bw = Math.abs(b.sx - a.sx);
      const bh = Math.abs(b.sy - a.sy);

      ctx.fillStyle = 'rgba(250, 204, 21, 0.14)';
      ctx.fillRect(x, y, bw, bh);
      ctx.strokeStyle = '#FACC15';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(x, y, bw, bh);
      ctx.setLineDash([]);

      if (bw > 14 || bh > 14) {
        const wMm = Math.abs(zoomBoxEnd.x - zoomBoxStart.x).toFixed(1);
        const hMm = Math.abs(zoomBoxEnd.y - zoomBoxStart.y).toFixed(1);
        const zoomTag = `LUPA: ${wMm} × ${hMm} mm · Přiblížit na celé okno`;
        ctx.font = '600 10px "IBM Plex Mono", monospace';
        const tw = ctx.measureText(zoomTag).width;
        ctx.fillStyle = 'rgba(20, 23, 29, 0.94)';
        ctx.fillRect(x, Math.max(4, y - 19), tw + 10, 17);
        ctx.strokeStyle = '#FACC15';
        ctx.lineWidth = 1;
        ctx.strokeRect(x, Math.max(4, y - 19), tw + 10, 17);
        ctx.fillStyle = '#FDE047';
        ctx.fillText(zoomTag, x + 5, Math.max(15, y - 7));
      }
    }

    // 9. Measure Caliper Overlay
    if (measurePts) {
      const endPt = measurePts.end || mouseWorld;
      const a = worldToScreen(measurePts.start.x, measurePts.start.y);
      const b = worldToScreen(endPt.x, endPt.y);
      const dx = endPt.x - measurePts.start.x;
      const dy = endPt.y - measurePts.start.y;
      const dist = Math.hypot(dx, dy);
      const angle = ((Math.atan2(dy, dx) * 180) / Math.PI).toFixed(1);

      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(a.sx, a.sy);
      ctx.lineTo(b.sx, b.sy);
      ctx.stroke();

      ctx.fillStyle = '#F59E0B';
      ctx.beginPath();
      ctx.arc(a.sx, a.sy, 3.5, 0, Math.PI * 2);
      ctx.arc(b.sx, b.sy, 3.5, 0, Math.PI * 2);
      ctx.fill();

      const label = `${dist.toFixed(2)} mm (${(dist / 0.0254).toFixed(0)} mil) · dX ${dx.toFixed(2)} dY ${dy.toFixed(2)} · ${angle}°`;
      const mx = (a.sx + b.sx) / 2;
      const my = (a.sy + b.sy) / 2 - 14;
      ctx.font = '600 11px "IBM Plex Mono", monospace';
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(20, 23, 29, 0.92)';
      ctx.fillRect(mx - tw / 2 - 6, my - 13, tw + 12, 19);
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 1;
      ctx.strokeRect(mx - tw / 2 - 6, my - 13, tw + 12, 19);
      ctx.fillStyle = '#FDE68A';
      ctx.fillText(label, mx - tw / 2, my);
    }

    // 10. ERC Violation markers
    for (const v of ercViolations) {
      if (typeof v.x !== 'number' || typeof v.y !== 'number') continue;
      const vp = worldToScreen(v.x, v.y);
      ctx.strokeStyle = v.severity === 'error' ? '#EF4444' : '#F59E0B';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(vp.sx, vp.sy, 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(vp.sx - 11, vp.sy);
      ctx.lineTo(vp.sx + 11, vp.sy);
      ctx.moveTo(vp.sx, vp.sy - 11);
      ctx.lineTo(vp.sx, vp.sy + 11);
      ctx.stroke();
    }

    // 10b. Hovered Anchor Badge (Unambiguous grab target indicator)
    // 10b. Anchor hover target ring is rendered directly on anchor; rich info is displayed via CanvasHoverCard overlay.
    // 11. Snapped Cursor Crosshair
    const cursorS = worldToScreen(mouseWorld.x, mouseWorld.y);
    ctx.strokeStyle = altPressed
      ? 'rgba(245, 158, 11, 0.45)'
      : darkCanvas
      ? 'rgba(248,250,252,0.22)'
      : 'rgba(15,23,42,0.18)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cursorS.sx, 0);
    ctx.lineTo(cursorS.sx, h);
    ctx.moveTo(0, cursorS.sy);
    ctx.lineTo(w, cursorS.sy);
    ctx.stroke();
  }, [
    project,
    liveProject,
    libraries,
    activeSheet,
    camera,
    darkCanvas,
    selectedPartName,
    selectedNetWire,
    highlightedNetName,
    mouseWorld,
    draggingInstances,
    draggingPlainTextId,
    draggingNetLabel,
    dragDelta,
    hoveredAnchor,
    groupedInstances,
    groupedWires,
    groupBoxStart,
    groupBoxEnd,
    zoomBoxStart,
    zoomBoxEnd,
    pendingAddPart,
    pendingInvokeGate,
    pendingRot,
    netStart,
    wireStart,
    measurePts,
    bendStyle,
    activeTool,
    ercViolations,
    baseGrid,
    altPressed,
    partGateCountMap,
    netSheetsMap,
  ]);

  const findNearestInstance = (wx: number, wy: number): { part: string; gate: string } | null => {
    let best: { part: string; gate: string; area: number; dist: number } | null = null;
    for (const inst of project.schematic.instances) {
      if ((inst.sheet || 1) !== activeSheet) continue;
      const part = project.schematic.parts.find((p) => p.name === inst.part);
      const box = getSchematicInstanceBBox(inst, part, libraries);
      const bw = box.maxX - box.minX;
      const bh = box.maxY - box.minY;
      // Drawing frames (e.g., A4L-LOC) span the entire sheet; only hit them near their border or origin
      if (bw > 120 && bh > 80) {
        const nearBorder =
          Math.abs(wx - box.minX) < 3.5 ||
          Math.abs(wx - box.maxX) < 3.5 ||
          Math.abs(wy - box.minY) < 3.5 ||
          Math.abs(wy - box.maxY) < 3.5 ||
          Math.hypot(inst.x - wx, inst.y - wy) < 4;
        if (!nearBorder) continue;
      }
      const pad = 1.2;
      if (wx >= box.minX - pad && wx <= box.maxX + pad && wy >= box.minY - pad && wy <= box.maxY + pad) {
        const area = Math.max(1, bw * bh);
        const d = Math.hypot((box.minX + box.maxX) / 2 - wx, (box.minY + box.maxY) / 2 - wy);
        if (!best || area < best.area * 0.5 || (Math.abs(area - best.area) <= best.area * 0.5 && d < best.dist)) {
          best = { part: inst.part, gate: inst.gate, area, dist: d };
        }
      }
    }
    return best ? { part: best.part, gate: best.gate } : null;
  };

  const findNearestPin = (wx: number, wy: number) => {
    let best: { part: string; pin: string; x: number; y: number; dist: number } | null = null;
    for (const p of allPins) {
      const d = Math.hypot(p.x - wx, p.y - wy);
      if (d < 2.2 && (!best || d < best.dist)) {
        best = { ...p, dist: d };
      }
    }
    return best;
  };

  const findNearestNetWire = (wx: number, wy: number) => {
    let best: {
      netName: string;
      wireId: string;
      width: number;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      dist: number;
    } | null = null;
    const hitTolerance = Math.max(1.4, 9 / camera.scale);
    for (const net of project.schematic.nets) {
      for (const seg of net.segments) {
        if ((seg.sheet || 1) !== activeSheet) continue;
        for (const w of seg.wires) {
          const dx = w.x2 - w.x1;
          const dy = w.y2 - w.y1;
          const lenSq = dx * dx + dy * dy || 1;
          const t = Math.max(0, Math.min(1, ((wx - w.x1) * dx + (wy - w.y1) * dy) / lenSq));
          const px = w.x1 + t * dx;
          const py = w.y1 + t * dy;
          const d = Math.hypot(wx - px, wy - py);
          if (d < hitTolerance && (!best || d < best.dist)) {
            best = {
              netName: net.name,
              wireId: w.id,
              width: w.width,
              x1: w.x1,
              y1: w.y1,
              x2: w.x2,
              y2: w.y2,
              dist: d,
            };
          }
        }
      }
    }
    return best;
  };

  const findNearestPlainText = (wx: number, wy: number) => {
    const tol = Math.max(1.8, 13 / camera.scale);
    let best: { id: string; value: string; x: number; y: number; dist: number } | null = null;
    for (const pt of project.schematic.plainTexts) {
      if ((pt.sheet || 1) !== activeSheet) continue;
      const dOrigin = Math.hypot(pt.x - wx, pt.y - wy);
      const box = estimateRichTextHitBoxMm(pt);
      // Transform cursor into text local coordinates
      const rad = -((pt.rot || 0) * Math.PI) / 180;
      const dx = wx - pt.x;
      const dy = wy - pt.y;
      const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
      const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
      const insideBox =
        lx >= box.minX - 0.6 && lx <= box.maxX + 0.6 && ly >= box.minY - 0.6 && ly <= box.maxY + 0.6;
      const effDist = dOrigin < tol ? dOrigin : insideBox ? Math.min(dOrigin, tol * 0.85) : Infinity;
      if (effDist < tol && (!best || effDist < best.dist)) {
        best = { id: pt.id, value: pt.value, x: pt.x, y: pt.y, dist: effDist };
      }
    }
    return best;
  };

  const findNearestNetLabel = (wx: number, wy: number) => {
    const tol = Math.max(1.8, 13 / camera.scale);
    let best: { netName: string; segIdx: number; labelIdx: number; x: number; y: number; dist: number } | null = null;
    for (const net of project.schematic.nets) {
      for (let segIdx = 0; segIdx < net.segments.length; segIdx++) {
        const seg = net.segments[segIdx];
        if ((seg.sheet || 1) !== activeSheet) continue;
        for (let labelIdx = 0; labelIdx < seg.labels.length; labelIdx++) {
          const lbl = seg.labels[labelIdx];
          const dOrigin = Math.hypot(lbl.x - wx, lbl.y - wy);
          const size = lbl.size || 1.524;
          const textW = Math.max(size * 1.4, net.name.length * size * 0.65);
          let angleDeg = ((lbl.rot || 0) % 360 + 360) % 360;
          if (angleDeg > 90 && angleDeg <= 270) angleDeg -= 180;
          const rad = -(angleDeg * Math.PI) / 180;
          const dx = wx - lbl.x;
          const dy = wy - lbl.y;
          const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
          const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
          const insideBox = lx >= -0.6 && lx <= textW + 0.6 && ly >= -0.6 && ly <= size * 1.2 + 0.6;
          const effDist = dOrigin < tol ? dOrigin : insideBox ? Math.min(dOrigin, tol * 0.85) : Infinity;
          if (effDist < tol && (!best || effDist < best.dist)) {
            best = { netName: net.name, segIdx, labelIdx, x: lbl.x, y: lbl.y, dist: effDist };
          }
        }
      }
    }
    return best;
  };

  const findNearestAnchor = (wx: number, wy: number) => {
    const ptHit = findNearestPlainText(wx, wy);
    const lblHit = findNearestNetLabel(wx, wy);
    const tol = Math.max(2.0, 14 / camera.scale);
    let best: { x: number; y: number; label: string; kind: 'part' | 'text' | 'label'; dist: number } | null = null;
    if (ptHit) {
      best = { x: ptHit.x, y: ptHit.y, label: `Text: ${ptHit.value}`, kind: 'text', dist: ptHit.dist };
    }
    if (lblHit && (!best || lblHit.dist < best.dist)) {
      best = { x: lblHit.x, y: lblHit.y, label: `Label: ${lblHit.netName}`, kind: 'label', dist: lblHit.dist };
    }
    for (const inst of project.schematic.instances) {
      if ((inst.sheet || 1) !== activeSheet) continue;
      const d = Math.hypot(inst.x - wx, inst.y - wy);
      if (d < tol && (!best || d < best.dist)) {
        best = { x: inst.x, y: inst.y, label: inst.part, kind: 'part', dist: d };
      }
    }
    return best ? { x: best.x, y: best.y, label: best.label, kind: best.kind } : null;
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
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
    const pinHit = activeTool === 'net' ? findNearestPin(raw.wx, raw.wy) : null;
    const snappedX = pinHit ? pinHit.x : snapToGrid(raw.wx, effectiveGrid);
    const snappedY = pinHit ? pinHit.y : snapToGrid(raw.wy, effectiveGrid);

    setMouseWorld({ x: snappedX, y: snappedY });
    onCursorMove(snappedX, snappedY);

    if (
      (draggingInstances.length > 0 || draggingWires.length > 0 || draggingPlainTextId || draggingNetLabel) &&
      dragOriginWorld
    ) {
      setDragDelta({
        dx: snappedX - dragOriginWorld.x,
        dy: snappedY - dragOriginWorld.y,
      });
      setHoverCard(null);
    } else if (activeTool !== 'pan' && activeTool !== 'zoom' && !contextMenu && !pendingAddPart && !pendingInvokeGate) {
      const anc = findNearestAnchor(raw.wx, raw.wy);
      setHoveredAnchor((prev) => {
        if (!anc && !prev) return prev;
        if (anc && prev && anc.kind === prev.kind && anc.label === prev.label && anc.x === prev.x && anc.y === prev.y) {
          return prev;
        }
        return anc;
      });

      const hPin = findNearestPin(raw.wx, raw.wy);
      const hLbl = findNearestNetLabel(raw.wx, raw.wy);
      const hPt = findNearestPlainText(raw.wx, raw.wy);
      const hWire = findNearestNetWire(raw.wx, raw.wy);
      const hInst = findNearestInstance(raw.wx, raw.wy);

      let nextCard: HoverCardInfo | null = null;

      if (hLbl) {
        nextCard = {
          sx,
          sy,
          kindBadge: 'ŠTÍTEK',
          badgeColor: '#38BDF8',
          title: hLbl.netName,
          subtitle: 'L95 Names',
          rows: [
            { label: 'Síť (NET)', value: hLbl.netName, accent: true },
            { label: 'Anchor (+)', value: `X ${hLbl.x.toFixed(2)}, Y ${hLbl.y.toFixed(2)} mm` },
          ],
          footerHint: 'MOVE = přesunout · NAME = přejmenovat síť · Pravý klik při tažení = otočit',
        };
      } else if (hPt) {
        nextCard = {
          sx,
          sy,
          kindBadge: 'TEXT',
          badgeColor: '#38BDF8',
          title: hPt.value,
          subtitle: 'L94 Symbols',
          rows: [
            { label: 'Anchor (+)', value: `X ${hPt.x.toFixed(2)}, Y ${hPt.y.toFixed(2)} mm` },
          ],
          footerHint: 'MOVE = přesunout · ROTATE = otočit · DELETE = smazat',
        };
      } else if (hPin && hPin.dist < 1.35) {
        const connectedNet = project.schematic.nets.find((n) =>
          n.segments.some((s) => s.pinrefs.some((pr) => pr.part === hPin.part && pr.pin === hPin.pin))
        );
        nextCard = {
          sx,
          sy,
          kindBadge: 'PIN',
          badgeColor: '#22C55E',
          title: `${hPin.part}.${hPin.pin}`,
          subtitle: connectedNet ? connectedNet.name : 'volný pin',
          rows: [
            { label: 'Součástka / Pin', value: `${hPin.part} · ${hPin.pin}` },
            { label: 'Síť (NET)', value: connectedNet?.name || '(nepřipojeno)', accent: Boolean(connectedNet) },
            { label: 'Pozice', value: `X ${hPin.x.toFixed(2)}, Y ${hPin.y.toFixed(2)} mm` },
          ],
          footerHint: 'NET (N) = zahájit spoj z tohoto pinu',
        };
      } else if (hWire && (!hInst || hWire.dist < 1.2)) {
        const netObj = project.schematic.nets.find((n) => n.name === hWire.netName);
        const rules = resolveSignalRules(project, hWire.netName);
        const segLen = Math.hypot(hWire.x2 - hWire.x1, hWire.y2 - hWire.y1);
        const allPinRefs = Array.from(
          new Set(
            (netObj?.segments || []).flatMap((s) => s.pinrefs.map((pr) => `${pr.part}.${pr.pin}`))
          )
        );
        const pinSummary =
          allPinRefs.length > 0
            ? allPinRefs.slice(0, 4).join(', ') +
              (allPinRefs.length > 4 ? ` (+${allPinRefs.length - 4})` : '')
            : 'bez připojených pinů';
        const sheets = netSheetsMap.get(hWire.netName) || [activeSheet];
        const tags: HoverCardTag[] = [
          { text: `Class: ${rules.netClassName}`, tone: 'emerald' },
          { text: `${rules.widthMm} mm (DPS)`, tone: 'slate' },
        ];
        if (sheets.length > 1) tags.push({ text: `Listy: ${sheets.join(', ')}`, tone: 'sky' });
        if (rules.diffPair) tags.push({ text: `Diff: ${rules.diffPair.name}`, tone: 'sky' });
        nextCard = {
          sx,
          sy,
          kindBadge: 'VODIČ (NET)',
          badgeColor: '#10B981',
          title: hWire.netName,
          subtitle: 'L91 Nets',
          tags,
          rows: [
            { label: 'Název sítě', value: hWire.netName, accent: true },
            { label: 'Šířka / Délka', value: `${hWire.width.toFixed(3)} mm · ${segLen.toFixed(2)} mm` },
            { label: `Piny (${allPinRefs.length})`, value: pinSummary },
            {
              label: 'Úsek',
              value: `(${hWire.x1.toFixed(1)}, ${hWire.y1.toFixed(1)}) → (${hWire.x2.toFixed(1)}, ${hWire.y2.toFixed(1)})`,
            },
          ],
          footerHint: 'Klik = Inspector · Pravý klik = přejmenovat / šířka / štítek / pravidla',
        };
      } else if (hInst) {
        const partObj = project.schematic.parts.find((p) => p.name === hInst.part);
        const instObj = project.schematic.instances.find(
          (i) => i.part === hInst.part && i.gate === hInst.gate && (i.sheet || 1) === activeSheet
        );
        if (partObj && instObj) {
          const foundDs = findDeviceSet(libraries, partObj.library, partObj.deviceset);
          const ds = foundDs?.deviceset;
          const symName =
            ds?.gates?.find((g) => g.name === instObj.gate)?.symbol || ds?.symbolName || '';
          const libObj = libraries.find(
            (l) => l.name.replace(/\.lbr$/i, '').toLowerCase() === partObj.library.replace(/\.lbr$/i, '').toLowerCase()
          );
          const sym = libObj?.symbols[symName];
          const pinCount = sym?.pins.length || 0;
          const connectedNets = Array.from(
            new Set(
              project.schematic.nets
                .filter((n) => n.segments.some((s) => s.pinrefs.some((pr) => pr.part === partObj.name)))
                .map((n) => n.name)
            )
          );
          const netSummary =
            connectedNets.length > 0
              ? connectedNets.slice(0, 4).join(', ') +
                (connectedNets.length > 4 ? ` (+${connectedNets.length - 4})` : '')
              : 'žádné připojené sítě';
          const tags: HoverCardTag[] = [
            { text: `List ${activeSheet}`, tone: 'slate' },
            { text: `${instObj.rot}°`, tone: 'slate' },
          ];
          if (instObj.mirrored) tags.push({ text: 'Zrcadleno', tone: 'sky' });
          if ((partGateCountMap.get(partObj.name) || 1) > 1) {
            tags.push({ text: `Gate ${instObj.gate}`, tone: 'amber' });
          }
          if (partObj.attachments && partObj.attachments.length > 0) {
            tags.push({
              text: `Soubor: ${partObj.attachments[0].fileName}`,
              tone: 'amber',
            });
          }
          const rows = [
            { label: 'Hodnota (VALUE)', value: partObj.value || '—', accent: true },
            { label: 'Zařízení / Pouzdro', value: `${partObj.deviceset} (${partObj.device || '—'})` },
            { label: 'Knihovna', value: `${partObj.library}.lbr` },
            { label: 'Pozice', value: `X ${instObj.x.toFixed(2)}, Y ${instObj.y.toFixed(2)} mm` },
            { label: `Piny (${pinCount})`, value: netSummary },
          ];
          if (partObj.attachments && partObj.attachments.length > 0) {
            for (const att of partObj.attachments) {
              rows.push({
                label: `ROM/GAL (${att.checksum16})`,
                value: `${att.fileName}${att.targetNote ? ` · ${att.targetNote}` : ''}`,
                accent: true,
              });
            }
          }
          nextCard = {
            sx,
            sy,
            kindBadge: 'SOUČÁSTKA',
            badgeColor: '#38BDF8',
            title: partObj.name,
            subtitle: partObj.value || partObj.deviceset,
            tags,
            rows,
            footerHint: 'Klik = Inspector · Pravý klik = Soubory (.bin/.jed) / Name / Value / Rotate',
          };
        }
      }

      setHoverCard(nextCard);
    } else {
      setHoverCard(null);
    }

    if (groupBoxStart) {
      setGroupBoxEnd({ x: raw.wx, y: raw.wy });
    }
    if (zoomBoxStart) {
      setZoomBoxEnd({ x: raw.wx, y: raw.wy });
    }
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (contextMenu) setContextMenu(null);

    if (e.button === 1 || (e.button === 0 && (e.shiftKey || activeTool === 'pan'))) {
      e.preventDefault();
      setIsPanning(true);
      panStartRef.current = { sx, sy, ox: camera.offsetX, oy: camera.offsetY };
      return;
    }

    const raw = screenToWorld(sx, sy);
    const snappedX = snapToGrid(raw.wx, effectiveGrid);
    const snappedY = snapToGrid(raw.wy, effectiveGrid);

    if (activeTool === 'zoom') {
      e.preventDefault();
      if (e.button === 2 || (e.button === 0 && e.altKey)) {
        if (zoomBoxStart) {
          setZoomBoxStart(null);
          setZoomBoxEnd(null);
          return;
        }
        const nextScale = Math.max(0.6, Math.min(80, camera.scale / 1.45));
        setCamera({
          scale: nextScale,
          offsetX: sx - raw.wx * nextScale,
          offsetY: sy + raw.wy * nextScale,
        });
        return;
      }
      if (e.button === 0) {
        setZoomBoxStart({ x: raw.wx, y: raw.wy });
        setZoomBoxEnd({ x: raw.wx, y: raw.wy });
      }
      return;
    }

    if (e.button === 2) {
      e.preventDefault();
      if (pendingAddPart || pendingInvokeGate) {
        setPendingRot((r) => (r + 90) % 360);
      } else if (draggingPlainTextId) {
        onRotatePlainText?.(draggingPlainTextId);
      } else if (draggingNetLabel) {
        onRotateNetLabel?.(draggingNetLabel.netName, draggingNetLabel.segIdx, draggingNetLabel.labelIdx);
      } else if (draggingInstances.length > 0) {
        const unique = Array.from(new Set(draggingInstances.map((g) => g.partName)));
        unique.forEach((p) => onRotateInstance(p));
      } else if (netStart || wireStart) {
        setBendStyle((b) => ((b + 1) % 5) as WireBendStyle);
      } else {
        const hitText = findNearestPlainText(raw.wx, raw.wy);
        const hitWire = findNearestNetWire(raw.wx, raw.wy);
        const hitInst = findNearestInstance(raw.wx, raw.wy);
        if (hitText || hitWire || hitInst) {
          setHoverCard(null);
          setContextMenu({
            sx: Math.min(sx, rect.width - 230),
            sy: Math.min(sy, rect.height - 290),
            wx: snappedX,
            wy: snappedY,
            partName: hitInst?.part || undefined,
            wire: hitWire
              ? { netName: hitWire.netName, wireId: hitWire.wireId, width: hitWire.width }
              : undefined,
            plainTextId: hitText?.id,
          });
        }
      }
      return;
    }

    if (pendingInvokeGate && onPlaceInvokedGate) {
      onPlaceInvokedGate(pendingInvokeGate.partName, pendingInvokeGate.gateName, snappedX, snappedY, pendingRot);
      return;
    }

    if (pendingAddPart) {
      onPlacePendingPart(snappedX, snappedY, pendingRot);
      return;
    }

    const hitPlainText = findNearestPlainText(raw.wx, raw.wy);
    const hitNetLabel = findNearestNetLabel(raw.wx, raw.wy);
    const hitWire = findNearestNetWire(raw.wx, raw.wy);
    const hitInst = findNearestInstance(raw.wx, raw.wy);
    const hitPart = hitInst?.part || null;

    if (activeTool === 'group') {
      setGroupBoxStart({ x: raw.wx, y: raw.wy });
      setGroupBoxEnd({ x: raw.wx, y: raw.wy });
      return;
    }

    if (activeTool === 'measure') {
      if (!measurePts || measurePts.end) {
        setMeasurePts({ start: { x: snappedX, y: snappedY } });
      } else {
        setMeasurePts({ start: measurePts.start, end: { x: snappedX, y: snappedY } });
      }
      return;
    }

    if (activeTool === 'move') {
      if (
        draggingPlainTextId ||
        draggingNetLabel ||
        draggingInstances.length > 0 ||
        draggingWires.length > 0 ||
        hasDraggingExtra
      ) {
        if (Math.abs(dragDelta.dx) > 0.001 || Math.abs(dragDelta.dy) > 0.001) {
          if (draggingPlainTextId) {
            onMovePlainText?.(draggingPlainTextId, dragDelta.dx, dragDelta.dy);
          } else if (draggingNetLabel) {
            onMoveNetLabel?.(
              draggingNetLabel.netName,
              draggingNetLabel.segIdx,
              draggingNetLabel.labelIdx,
              dragDelta.dx,
              dragDelta.dy
            );
          } else {
            onMoveInstancesAndWiresGroup(
              draggingInstances.map((g) => ({ partName: g.partName, gate: g.gate, dx: dragDelta.dx, dy: dragDelta.dy })),
              draggingWires.map((w) => ({ netName: w.netName, wireId: w.wireId, dx: dragDelta.dx, dy: dragDelta.dy })),
              hasDraggingExtra
                ? {
                    plainTexts: draggingExtra.plainTexts,
                    plainWires: draggingExtra.plainWires,
                    netLabels: draggingExtra.netLabels,
                    dx: dragDelta.dx,
                    dy: dragDelta.dy,
                  }
                : undefined
            );
          }
        }
        justCommittedDragRef.current = true;
        setDraggingPlainTextId(null);
        setDraggingNetLabel(null);
        setDraggingInstances([]);
        setDraggingWires([]);
        setDraggingExtra({ plainTexts: [], plainWires: [], netLabels: [] });
        setDragOriginWorld(null);
        setDragDelta({ dx: 0, dy: 0 });
      } else if (hitPlainText) {
        setSelectedPlainTextId(hitPlainText.id);
        setSelectedNetLabel(null);
        const inGroup = groupedExtra.plainTexts.includes(hitPlainText.id);
        if (inGroup && (groupedInstances.length > 0 || groupedWires.length > 0 || hasGroupedExtra)) {
          setDraggingInstances(groupedInstances);
          setDraggingWires(groupedWires);
          setDraggingExtra(groupedExtra);
        } else {
          setDraggingPlainTextId(hitPlainText.id);
        }
        setDragOriginWorld({ x: snappedX, y: snappedY });
        setDragDelta({ dx: 0, dy: 0 });
      } else if (hitNetLabel) {
        setSelectedNetLabel({
          netName: hitNetLabel.netName,
          segIdx: hitNetLabel.segIdx,
          labelIdx: hitNetLabel.labelIdx,
        });
        setSelectedPlainTextId(null);
        onSelectNet(hitNetLabel.netName);
        const inGroup = groupedExtra.netLabels.some(
          (nl) =>
            nl.netName === hitNetLabel.netName &&
            nl.segIdx === hitNetLabel.segIdx &&
            nl.labelIdx === hitNetLabel.labelIdx
        );
        if (inGroup && (groupedInstances.length > 0 || groupedWires.length > 0 || hasGroupedExtra)) {
          setDraggingInstances(groupedInstances);
          setDraggingWires(groupedWires);
          setDraggingExtra(groupedExtra);
        } else {
          setDraggingNetLabel({
            netName: hitNetLabel.netName,
            segIdx: hitNetLabel.segIdx,
            labelIdx: hitNetLabel.labelIdx,
          });
        }
        setDragOriginWorld({ x: snappedX, y: snappedY });
        setDragDelta({ dx: 0, dy: 0 });
      } else if (hitWire && (!hitInst || hitWire.dist < 1.2)) {
        // Select & drag trace/net wire (or entire group if wire is inside group)
        setSelectedPlainTextId(null);
        setSelectedNetLabel(null);
        onSelectNetWire({ netName: hitWire.netName, wireId: hitWire.wireId });
        onSelectNet(hitWire.netName);
        onSelectPart(null);
        const inGroup = groupedWires.some((gw) => gw.netName === hitWire.netName && gw.wireId === hitWire.wireId);
        if (inGroup) {
          setDraggingInstances(groupedInstances);
          setDraggingWires(groupedWires);
          setDraggingExtra(groupedExtra);
        } else {
          setDraggingInstances([]);
          setDraggingWires([{ netName: hitWire.netName, wireId: hitWire.wireId }]);
          setDraggingExtra({ plainTexts: [], plainWires: [], netLabels: [] });
        }
        setDragOriginWorld({ x: snappedX, y: snappedY });
        setDragDelta({ dx: 0, dy: 0 });
      } else if (hitInst) {
        setSelectedPlainTextId(null);
        setSelectedNetLabel(null);
        onSelectPart(hitInst.part);
        onSelectNetWire(null);
        const inGroup = groupedInstances.some((g) => g.partName === hitInst.part && g.gate === hitInst.gate);
        if (inGroup) {
          setDraggingInstances(groupedInstances);
          setDraggingWires(groupedWires);
          setDraggingExtra(groupedExtra);
        } else {
          setDraggingInstances([{ partName: hitInst.part, gate: hitInst.gate }]);
          setDraggingWires([]);
          setDraggingExtra({ plainTexts: [], plainWires: [], netLabels: [] });
        }
        setDragOriginWorld({ x: snappedX, y: snappedY });
        setDragDelta({ dx: 0, dy: 0 });
      } else if (hasGroupSelection) {
        // Clicking inside or dragging an active group selection moves the entire group
        setDraggingInstances(groupedInstances);
        setDraggingWires(groupedWires);
        setDraggingExtra(groupedExtra);
        setDragOriginWorld({ x: snappedX, y: snappedY });
        setDragDelta({ dx: 0, dy: 0 });
      } else {
        // Dragging on empty space starts AutoCAD Window/Crossing selection box!
        setGroupBoxStart({ x: raw.wx, y: raw.wy });
        setGroupBoxEnd({ x: raw.wx, y: raw.wy });
      }
      return;
    }

    if (activeTool === 'info' || activeTool === 'show') {
      if (hitPlainText) {
        setSelectedPlainTextId(hitPlainText.id);
        setSelectedNetLabel(null);
        return;
      }
      if (hitNetLabel) {
        setSelectedNetLabel({
          netName: hitNetLabel.netName,
          segIdx: hitNetLabel.segIdx,
          labelIdx: hitNetLabel.labelIdx,
        });
        setSelectedPlainTextId(null);
        onSelectNet(hitNetLabel.netName);
        onSelectPart(null);
        onSelectNetWire(null);
        return;
      }
      if (hitWire && (!hitPart || hitWire.dist < 1.2)) {
        onSelectNetWire({ netName: hitWire.netName, wireId: hitWire.wireId });
        onSelectNet(hitWire.netName);
        onSelectPart(null);
        setGroupedInstances([]);
        setGroupedWires([]);
        setGroupedExtra({ plainTexts: [], plainWires: [], netLabels: [] });
      } else if (hitPart) {
        onSelectPart(hitPart);
        onSelectNetWire(null);
        onSelectNet(null);
        setGroupedInstances([]);
        setGroupedWires([]);
        setGroupedExtra({ plainTexts: [], plainWires: [], netLabels: [] });
      } else {
        // Empty space click-drag starts AutoCAD Window/Crossing selection box
        setGroupBoxStart({ x: raw.wx, y: raw.wy });
        setGroupBoxEnd({ x: raw.wx, y: raw.wy });
      }
      return;
    }

    if (activeTool === 'rotate') {
      if (hitPlainText) {
        onRotatePlainText?.(hitPlainText.id);
        return;
      }
      if (hitNetLabel) {
        onRotateNetLabel?.(hitNetLabel.netName, hitNetLabel.segIdx, hitNetLabel.labelIdx);
        return;
      }
      if (hitPart) {
        const inGroup = groupedInstances.some((g) => g.partName === hitPart);
        const targets = inGroup ? Array.from(new Set(groupedInstances.map((g) => g.partName))) : [hitPart];
        targets.forEach((p) => onRotateInstance(p));
        onSelectPart(hitPart);
        return;
      }
    }

    if (activeTool === 'mirror' && hitPart) {
      onMirrorInstance(hitPart);
      onSelectPart(hitPart);
      return;
    }

    if (activeTool === 'copy' && hitPart) {
      onCopyPart(hitPart);
      return;
    }

    if (activeTool === 'delete') {
      if (hitPlainText) {
        onDeletePlainText?.(hitPlainText.id);
        return;
      }
      if (hitNetLabel) {
        onDeleteNetLabel?.(hitNetLabel.netName, hitNetLabel.segIdx, hitNetLabel.labelIdx);
        return;
      }
      if (hitWire && (!hitPart || hitWire.dist < 1.2)) {
        onDeleteNetWire(hitWire.netName, hitWire.wireId);
        if (selectedNetWire?.wireId === hitWire.wireId) onSelectNetWire(null);
      } else if (hitPart) {
        const inGroup = groupedInstances.some((g) => g.partName === hitPart);
        if (inGroup && (groupedInstances.length > 1 || groupedWires.length > 0 || hasGroupedExtra)) {
          const unique = Array.from(new Set(groupedInstances.map((g) => g.partName)));
          onDeleteSelectionGroup(unique, groupedWires, groupedExtra);
          setGroupedInstances([]);
          setGroupedWires([]);
          setGroupedExtra({ plainTexts: [], plainWires: [], netLabels: [] });
        } else {
          onDeletePart(hitPart);
        }
      }
      return;
    }

    if (activeTool === 'name') {
      if (hitNetLabel) {
        onRenameNetPrompt?.(hitNetLabel.netName);
        return;
      }
      if (hitWire && (!hitPart || hitWire.dist < 1.2)) {
        onSelectNetWire({ netName: hitWire.netName, wireId: hitWire.wireId });
        onSelectNet(hitWire.netName);
        onRenameNetPrompt?.(hitWire.netName);
        return;
      }
      if (hitPart) {
        onSelectPart(hitPart);
        onRenamePartPrompt(hitPart);
        return;
      }
    }

    if (activeTool === 'invoke') {
      if (hitPart) {
        onSelectPart(hitPart);
        onInvokePart?.(hitPart);
      }
      return;
    }

    if (activeTool === 'value' && hitPart) {
      onSelectPart(hitPart);
      onEditValuePrompt(hitPart);
      return;
    }

    if (activeTool === 'net') {
      const pinHit = findNearestPin(raw.wx, raw.wy);
      const tx = pinHit ? pinHit.x : snappedX;
      const ty = pinHit ? pinHit.y : snappedY;
      if (!netStart) {
        setNetStart({ x: tx, y: ty, pin: pinHit ? { part: pinHit.part, pin: pinHit.pin } : undefined });
      } else {
        const endPin = pinHit ? { part: pinHit.part, pin: pinHit.pin } : undefined;
        const pts = computeBendPoints(netStart.x, netStart.y, tx, ty, bendStyle);
        for (let i = 0; i < pts.length - 1; i++) {
          const pA = pts[i];
          const pB = pts[i + 1];
          if (Math.hypot(pB.x - pA.x, pB.y - pA.y) < 0.01) continue;
          onAddNetWire(
            pA.x,
            pA.y,
            pB.x,
            pB.y,
            i === 0 ? netStart.pin : undefined,
            i === pts.length - 2 ? endPin : undefined
          );
        }
        setNetStart(endPin ? null : { x: tx, y: ty });
      }
      return;
    }

    if (activeTool === 'wire') {
      if (!wireStart) {
        setWireStart({ x: snappedX, y: snappedY });
      } else {
        const pts = computeBendPoints(wireStart.x, wireStart.y, snappedX, snappedY, bendStyle);
        for (let i = 0; i < pts.length - 1; i++) {
          onAddPlainWire(pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y, 94);
        }
        setWireStart({ x: snappedX, y: snappedY });
      }
      return;
    }

    if (activeTool === 'junction') {
      onAddJunction(snappedX, snappedY);
      return;
    }

    if (activeTool === 'label') {
      onAddNetLabel(snappedX, snappedY);
      return;
    }

    if (activeTool === 'text') {
      if (hitPlainText && onEditPlainText) {
        onEditPlainText(hitPlainText.id);
      } else {
        onAddPlainText(snappedX, snappedY);
      }
    }
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (isPanning) {
      setIsPanning(false);
      panStartRef.current = null;
      return;
    }
    // Right mouse button release MUST NEVER interrupt or commit an active move/drag!
    if (e.button !== 0) return;

    if (justCommittedDragRef.current) {
      justCommittedDragRef.current = false;
      return;
    }

    if (zoomBoxStart && zoomBoxEnd) {
      const el = containerRef.current;
      if (el) {
        const rect = el.getBoundingClientRect();
        const a = worldToScreen(zoomBoxStart.x, zoomBoxStart.y);
        const b = worldToScreen(zoomBoxEnd.x, zoomBoxEnd.y);
        const bw = Math.abs(b.sx - a.sx);
        const bh = Math.abs(b.sy - a.sy);
        if (bw >= 8 && bh >= 8) {
          const minX = Math.min(zoomBoxStart.x, zoomBoxEnd.x);
          const maxX = Math.max(zoomBoxStart.x, zoomBoxEnd.x);
          const minY = Math.min(zoomBoxStart.y, zoomBoxEnd.y);
          const maxY = Math.max(zoomBoxStart.y, zoomBoxEnd.y);
          const boxW = Math.max(0.5, maxX - minX);
          const boxH = Math.max(0.5, maxY - minY);
          const nextScale = Math.max(
            0.6,
            Math.min(80, Math.min((rect.width * 0.94) / boxW, (rect.height * 0.94) / boxH))
          );
          const cx = (minX + maxX) / 2;
          const cy = (minY + maxY) / 2;
          setCamera({
            scale: nextScale,
            offsetX: rect.width / 2 - cx * nextScale,
            offsetY: rect.height / 2 + cy * nextScale,
          });
        } else {
          // Single click with Loupe tool zooms in 1.45x centered on cursor
          const nextScale = Math.max(0.6, Math.min(80, camera.scale * 1.45));
          setCamera({
            scale: nextScale,
            offsetX: a.sx - zoomBoxStart.x * nextScale,
            offsetY: a.sy + zoomBoxStart.y * nextScale,
          });
        }
      }
      setZoomBoxStart(null);
      setZoomBoxEnd(null);
      return;
    }
    if (groupBoxStart && groupBoxEnd) {
      const boxDist = Math.hypot(groupBoxEnd.x - groupBoxStart.x, groupBoxEnd.y - groupBoxStart.y);
      if (boxDist < 0.8) {
        // Simple click on empty canvas clears selection
        setGroupedInstances([]);
        setGroupedWires([]);
        setGroupedExtra({ plainTexts: [], plainWires: [], netLabels: [] });
        onSelectPart(null);
        onSelectNetWire(null);
        onSelectNet(null);
      } else {
        // AutoCAD rule: Left->Right = Window (completely inside), Right->Left = Crossing (touches/intersects)
        const isCrossing = groupBoxEnd.x < groupBoxStart.x;
        const selRect = normalizeRect(groupBoxStart.x, groupBoxStart.y, groupBoxEnd.x, groupBoxEnd.y);

        const matchedInstances = project.schematic.instances
          .filter((inst) => {
            if ((inst.sheet || 1) !== activeSheet) return false;
            const part = project.schematic.parts.find((p) => p.name === inst.part);
            const bbox = getSchematicInstanceBBox(inst, part, libraries);
            // Don't accidentally grab the outer drawing frame when selecting components inside it
            if (bbox.maxX - bbox.minX > 120 && bbox.maxY - bbox.minY > 80) {
              return boxInsideRect(bbox, selRect);
            }
            return isCrossing ? boxIntersectsRect(bbox, selRect) : boxInsideRect(bbox, selRect);
          })
          .map((i) => ({ partName: i.part, gate: i.gate }));

        const matchedWires: SelectedSchematicWire[] = [];
        const matchedNetLabels: { netName: string; segIdx: number; labelIdx: number }[] = [];
        for (const net of project.schematic.nets) {
          for (let segIdx = 0; segIdx < net.segments.length; segIdx++) {
            const seg = net.segments[segIdx];
            if ((seg.sheet || 1) !== activeSheet) continue;
            for (const w of seg.wires) {
              const hit = isCrossing
                ? segmentIntersectsRect(w.x1, w.y1, w.x2, w.y2, selRect)
                : segmentInsideRect(w.x1, w.y1, w.x2, w.y2, selRect);
              if (hit) matchedWires.push({ netName: net.name, wireId: w.id });
            }
            for (let labelIdx = 0; labelIdx < seg.labels.length; labelIdx++) {
              const lbl = seg.labels[labelIdx];
              const lBox = {
                minX: lbl.x - 0.5,
                maxX: lbl.x + Math.max(2, net.name.length * (lbl.size || 1.27) * 0.65),
                minY: lbl.y - 0.5,
                maxY: lbl.y + (lbl.size || 1.27),
              };
              const hit = isCrossing ? boxIntersectsRect(lBox, selRect) : boxInsideRect(lBox, selRect);
              if (hit) matchedNetLabels.push({ netName: net.name, segIdx, labelIdx });
            }
          }
        }

        const matchedPlainTexts: string[] = [];
        for (const pt of project.schematic.plainTexts) {
          if ((pt.sheet || 1) !== activeSheet) continue;
          const localBox = estimateRichTextHitBoxMm(pt);
          const box = {
            minX: pt.x + localBox.minX,
            maxX: pt.x + localBox.maxX,
            minY: pt.y + localBox.minY,
            maxY: pt.y + localBox.maxY,
          };
          const hit = isCrossing ? boxIntersectsRect(box, selRect) : boxInsideRect(box, selRect);
          if (hit) matchedPlainTexts.push(pt.id);
        }

        const matchedPlainWires: string[] = [];
        for (const pw of project.schematic.plainWires) {
          if ((pw.sheet || 1) !== activeSheet) continue;
          // Exclude outer title block frame wires (> 120 mm span) unless completely inside selection
          const span = Math.hypot(pw.x2 - pw.x1, pw.y2 - pw.y1);
          const hit =
            span > 120
              ? segmentInsideRect(pw.x1, pw.y1, pw.x2, pw.y2, selRect)
              : isCrossing
              ? segmentIntersectsRect(pw.x1, pw.y1, pw.x2, pw.y2, selRect)
              : segmentInsideRect(pw.x1, pw.y1, pw.x2, pw.y2, selRect);
          if (hit) matchedPlainWires.push(pw.id);
        }

        setGroupedInstances(matchedInstances);
        setGroupedWires(matchedWires);
        setGroupedExtra({
          plainTexts: matchedPlainTexts,
          plainWires: matchedPlainWires,
          netLabels: matchedNetLabels,
        });

        const totalMatched =
          matchedInstances.length +
          matchedWires.length +
          matchedPlainTexts.length +
          matchedPlainWires.length +
          matchedNetLabels.length;

        if (matchedInstances.length === 1 && totalMatched === 1) {
          onSelectPart(matchedInstances[0].partName);
          onSelectNetWire(null);
        } else if (matchedWires.length === 1 && totalMatched === 1) {
          onSelectNetWire(matchedWires[0]);
          onSelectNet(matchedWires[0].netName);
          onSelectPart(null);
        } else if (totalMatched > 0) {
          if (activeTool === 'group') onSelectTool('move');
        }
      }
      setGroupBoxStart(null);
      setGroupBoxEnd(null);
      return;
    }

    if (draggingPlainTextId) {
      if (Math.abs(dragDelta.dx) > 0.001 || Math.abs(dragDelta.dy) > 0.001) {
        onMovePlainText?.(draggingPlainTextId, dragDelta.dx, dragDelta.dy);
        setDraggingPlainTextId(null);
        setDragOriginWorld(null);
        setDragDelta({ dx: 0, dy: 0 });
      }
      return;
    }

    if (draggingNetLabel) {
      if (Math.abs(dragDelta.dx) > 0.001 || Math.abs(dragDelta.dy) > 0.001) {
        onMoveNetLabel?.(
          draggingNetLabel.netName,
          draggingNetLabel.segIdx,
          draggingNetLabel.labelIdx,
          dragDelta.dx,
          dragDelta.dy
        );
        setDraggingNetLabel(null);
        setDragOriginWorld(null);
        setDragDelta({ dx: 0, dy: 0 });
      }
      return;
    }

    if (draggingInstances.length > 0 || draggingWires.length > 0 || hasDraggingExtra) {
      // Only commit and drop on mouseUp if the user actually dragged the mouse (press-drag-release).
      // If they clicked once (dragDelta == 0), keep the item attached to the cursor (EAGLE click-move-click mode)!
      if (Math.abs(dragDelta.dx) > 0.001 || Math.abs(dragDelta.dy) > 0.001) {
        onMoveInstancesAndWiresGroup(
          draggingInstances.map((g) => ({ partName: g.partName, gate: g.gate, dx: dragDelta.dx, dy: dragDelta.dy })),
          draggingWires.map((w) => ({ netName: w.netName, wireId: w.wireId, dx: dragDelta.dx, dy: dragDelta.dy })),
          hasDraggingExtra
            ? {
                plainTexts: draggingExtra.plainTexts,
                plainWires: draggingExtra.plainWires,
                netLabels: draggingExtra.netLabels,
                dx: dragDelta.dx,
                dy: dragDelta.dy,
              }
            : undefined
        );
        setDraggingInstances([]);
        setDraggingWires([]);
        setDraggingExtra({ plainTexts: [], plainWires: [], netLabels: [] });
        setDragOriginWorld(null);
        setDragDelta({ dx: 0, dy: 0 });
      }
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const before = screenToWorld(sx, sy);
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    const nextScale = Math.max(0.6, Math.min(80, camera.scale * factor));
    setCamera({
      scale: nextScale,
      offsetX: sx - before.wx * nextScale,
      offsetY: sy + before.wy * nextScale,
    });
  };

  const hasGroupSelection = groupedInstances.length > 0 || groupedWires.length > 0 || hasGroupedExtra;
  const activeSheetMeta = sheetList.find((s) => s.number === activeSheet) || sheetList[0];

  return (
    <div className="flex flex-1 min-h-0 overflow-hidden">
      {/* Left 2-Column EAGLE Classic Schematic Tool Palette (No Scrolling!) */}
      {!readOnly && <aside className="w-[78px] bg-[#1E2229] border-r border-[#2E3440] p-1.5 flex flex-col gap-1.5 overflow-y-auto shrink-0 select-none">
        <div className="grid grid-cols-2 gap-1">
          {SCHEMATIC_TOOLS.map((tool) => {
            const Icon = tool.icon;
            const isActive = activeTool === tool.id || (tool.id === 'add' && Boolean(pendingAddPart));
            return (
              <button
                key={tool.id}
                onClick={() => {
                  if (tool.id === 'add') {
                    onOpenAddDialog();
                  } else {
                    onCancelPendingPart();
                    setNetStart(null);
                    setWireStart(null);
                    setMeasurePts(null);
                    setZoomBoxStart(null);
                    setZoomBoxEnd(null);
                    onSelectTool(tool.id);
                  }
                }}
                title={`${tool.label}${tool.shortcut ? ` (${tool.shortcut})` : ''}`}
                className={`w-8 h-8 rounded flex items-center justify-center transition-colors shrink-0 ${
                  isActive ? 'bg-[#2E7DDF] text-white' : 'text-[#A5AEBD] hover:bg-[#2A303A] hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4" />
              </button>
            );
          })}
        </div>

        <div className="h-px bg-[#2E3440] my-0.5 shrink-0" />

        <div className="grid grid-cols-2 gap-1">
          <button
            onClick={onRunErc}
            title="ERC — Electrical Rule Check"
            className="w-8 h-8 rounded flex items-center justify-center text-amber-400 hover:bg-[#2A303A] transition-colors shrink-0"
          >
            <AlertCircle className="w-4 h-4" />
          </button>

          <button
            onClick={fitToView}
            title="Zoom Fit (F2)"
            className="w-8 h-8 rounded flex items-center justify-center text-[#A5AEBD] hover:bg-[#2A303A] hover:text-white transition-colors shrink-0"
          >
            <Maximize2 className="w-4 h-4" />
          </button>
        </div>
      </aside>}

      {/* Collapsible Left EAGLE Sheet Navigator Sidebar (Ideal for 20+ Sheet Schematics) */}
      {!readOnly && showSheetSidebar && (
        <SchematicSheetSidebar
          project={project}
          sheetList={sheetList}
          activeSheet={activeSheet}
          onSelectSheet={onSelectSheet}
          onAddSheet={onAddSheet}
          onUpdateSheetMeta={onUpdateSheetMeta}
          onReorderSheet={onReorderSheet}
          onDuplicateSheet={onDuplicateSheet}
          onDeleteSheet={onDeleteSheet}
          onJumpToPart={(sh, partName) => {
            onSelectSheet(sh);
            onSelectPart(partName);
            onSelectNet(null);
          }}
          onJumpToNet={(sh, netName) => {
            onSelectSheet(sh);
            onSelectNet(netName);
            onSelectPart(null);
          }}
          onOpenOverviewModal={() => setShowSheetOverviewModal(true)}
          onCloseSidebar={() => setShowSheetSidebar(false)}
        />
      )}

      {/* Main Schematic Column */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Top Parameter & Scalable Sheet Management Bar */}
        {!readOnly && <div className="min-h-9 py-1 bg-[#1B1F26] border-b border-[#2E3440] px-3 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0 select-none">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            {/* Scalable EAGLE Sheet Navigation Strip (stays crisp even with 20–50+ sheets!) */}
            <div className="flex items-center gap-1 shrink-0">
              <button
                onClick={() => setShowSheetSidebar((v) => !v)}
                title={showSheetSidebar ? 'Skrýt postranní navigátor listů' : 'Zobrazit postranní navigátor listů (miniatury, skupiny, vyhledávání)'}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium transition-colors ${
                  showSheetSidebar
                    ? 'bg-[#2E7DDF]/25 border-[#58A6FF] text-sky-200'
                    : 'bg-[#252A34] border-[#343B47] text-[#C5CCD6] hover:bg-[#313846] hover:text-white'
                }`}
              >
                <PanelLeft className="w-3.5 h-3.5" />
                <span>Listy ({sheetList.length})</span>
              </button>

              <button
                disabled={activeSheet <= 1}
                onClick={() => onSelectSheet(Math.max(1, activeSheet - 1))}
                title="Předchozí list (Alt+← / PageUp)"
                className="p-1 bg-[#252A34] hover:bg-[#313846] border border-[#343B47] text-[#C5CCD6] hover:text-white rounded disabled:opacity-35 transition-colors"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>

              {/* Searchable Quick-Jump Sheet Picker */}
              <div ref={sheetJumpRef} className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setSheetJumpOpen((v) => !v);
                    setSheetJumpQuery('');
                  }}
                  title="Rychlý skok mezi listy (vyhledávání podle čísla, názvu nebo sekce)"
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 bg-[#151820] hover:bg-[#222834] border border-[#3B4454] rounded font-mono-cad text-[11px] text-white max-w-[260px] transition-colors"
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: activeSheetMeta?.color || '#38BDF8' }}
                  />
                  <span className="text-[#8B95A5] shrink-0">
                    {activeSheet}/{sheetList.length}
                  </span>
                  {activeSheetMeta?.group && (
                    <span className="px-1 rounded bg-[#252D3D] text-sky-300 text-[10px] shrink-0 max-w-[78px] truncate">
                      {activeSheetMeta.group}
                    </span>
                  )}
                  <span className="truncate font-semibold">{activeSheetMeta?.description || `List ${activeSheet}`}</span>
                  <span className="text-[10px] text-[#8B95A5] shrink-0">
                    ({sheetInstanceCounts.get(activeSheet) || 0})
                  </span>
                  <ChevronDown className="w-3 h-3 text-[#8B95A5] shrink-0" />
                </button>

                {sheetJumpOpen && (
                  <div className="absolute left-0 top-full mt-1 z-50 w-72 bg-[#1A1E26] border border-[#3B4454] rounded-md shadow-2xl overflow-hidden">
                    <div className="p-2 border-b border-[#2C3340] bg-[#14171D]">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-[#8B95A5] absolute left-2 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          autoFocus
                          value={sheetJumpQuery}
                          onChange={(e) => setSheetJumpQuery(e.target.value)}
                          placeholder="Rychle přejít na list..."
                          className="w-full bg-[#101318] border border-[#343C4A] rounded pl-7 pr-2 py-1 text-[11px] text-white focus:outline-none focus:border-[#58A6FF]"
                        />
                      </div>
                    </div>
                    <div className="max-h-72 overflow-y-auto p-1 space-y-0.5">
                      {sheetList
                        .filter((s) => {
                          const q = sheetJumpQuery.trim().toLowerCase();
                          if (!q) return true;
                          return (
                            String(s.number).includes(q) ||
                            s.description.toLowerCase().includes(q) ||
                            (s.group || '').toLowerCase().includes(q)
                          );
                        })
                        .map((s) => {
                          const isCurr = s.number === activeSheet;
                          const cnt = sheetInstanceCounts.get(s.number) || 0;
                          return (
                            <button
                              key={s.number}
                              onClick={() => {
                                onSelectSheet(s.number);
                                setSheetJumpOpen(false);
                              }}
                              className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded text-left text-[11px] transition-colors ${
                                isCurr ? 'bg-[#2E7DDF] text-white font-semibold' : 'text-[#D6DCE5] hover:bg-[#272E3B]'
                              }`}
                            >
                              <span className="flex items-center gap-1.5 min-w-0">
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: s.color || '#38BDF8' }}
                                />
                                <span className="font-mono-cad text-[10px] opacity-80 shrink-0">
                                  {String(s.number).padStart(2, '0')}
                                </span>
                                <span className="truncate">{s.description}</span>
                              </span>
                              <span className="flex items-center gap-1 shrink-0">
                                {s.group && (
                                  <span
                                    className={`px-1 rounded text-[9px] max-w-[68px] truncate ${
                                      isCurr ? 'bg-black/25 text-sky-100' : 'bg-[#12151B] text-sky-300'
                                    }`}
                                  >
                                    {s.group}
                                  </span>
                                )}
                                <span className="font-mono-cad text-[10px] opacity-75">{cnt}p</span>
                              </span>
                            </button>
                          );
                        })}
                    </div>
                    <div className="p-1.5 border-t border-[#2C3340] bg-[#14171D] flex items-center justify-between">
                      <button
                        onClick={() => {
                          setSheetJumpOpen(false);
                          setShowSheetOverviewModal(true);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] text-amber-300 hover:bg-[#262C36]"
                      >
                        <LayoutGrid className="w-3 h-3" />
                        Přehled všech listů
                      </button>
                      <button
                        onClick={() => {
                          setSheetJumpOpen(false);
                          onAddSheet(undefined, activeSheetMeta?.group);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] text-emerald-300 hover:bg-emerald-950/60"
                      >
                        <FilePlus2 className="w-3 h-3" />
                        + Nový list
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <button
                disabled={activeSheet >= sheetList.length}
                onClick={() => onSelectSheet(Math.min(sheetList.length, activeSheet + 1))}
                title="Další list (Alt+→ / PageDown)"
                className="p-1 bg-[#252A34] hover:bg-[#313846] border border-[#343B47] text-[#C5CCD6] hover:text-white rounded disabled:opacity-35 transition-colors"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>

              <button
                onClick={() => setShowSheetOverviewModal(true)}
                title="Celoobrazovkový organizátor a přehledová mřížka všech listů (ideální pro 20+ listů)"
                className="inline-flex items-center gap-1 px-2 py-0.5 bg-[#252A34] hover:bg-[#313846] border border-[#343B47] text-amber-300 hover:text-amber-200 rounded text-[11px] whitespace-nowrap transition-colors"
              >
                <LayoutGrid className="w-3 h-3" />
                <span>Přehled</span>
              </button>

              <button
                onClick={() => onAddSheet(undefined, activeSheetMeta?.group)}
                title="Přidat nový list schématu (SHEET ADD)"
                className="px-2 py-0.5 bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-300 rounded text-[11px] font-medium whitespace-nowrap inline-flex items-center gap-1 transition-colors"
              >
                <FilePlus2 className="w-3 h-3" />
                <span>+ List</span>
              </button>
            </div>

            <div className="h-4 w-px bg-[#2E3440]" />

            <div className="flex items-center gap-1">
              <span className="text-[#8B95A5] whitespace-nowrap mr-1">Bend:</span>
              {BEND_STYLES.map((b) => (
                <button
                  key={b.style}
                  onClick={() => setBendStyle(b.style)}
                  title={`${b.title} (Pravý klik při kreslení)`}
                  className={`w-6 h-6 rounded flex items-center justify-center border transition-colors ${
                    bendStyle === b.style
                      ? 'bg-[#2E7DDF] border-[#58A6FF] text-white'
                      : 'bg-[#252A34] border-[#343B47] text-[#A5AEBD] hover:text-white'
                  }`}
                >
                  <svg viewBox="0 0 15 15" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <path d={b.path} />
                  </svg>
                </button>
              ))}
            </div>

            <div className="h-4 w-px bg-[#2E3440]" />

            <div className="flex items-center gap-1">
              <Zap className="w-3.5 h-3.5 text-amber-400 mr-0.5" />
              {(['+3V3', '+5V', 'GND'] as const).map((sup) => (
                <button
                  key={sup}
                  onClick={() => onQuickAddSupply(sup)}
                  title={`Rychle vložit napájecí symbol ${sup} (supply1.lbr)`}
                  className="px-2 py-0.5 bg-[#252A34] hover:bg-[#313846] border border-[#343B47] rounded font-mono-cad text-[#E6E9EF] whitespace-nowrap transition-colors"
                >
                  {sup}
                </button>
              ))}
            </div>

            {hasGroupSelection && (
              <>
                <div className="h-4 w-px bg-[#2E3440]" />
                <div className="flex items-center gap-2 text-sky-300 font-mono-cad whitespace-nowrap">
                  <span>
                    Výběr: {groupedInstances.length} souč., {groupedWires.length} spojů
                    {groupedExtra.plainTexts.length + groupedExtra.netLabels.length > 0
                      ? `, ${groupedExtra.plainTexts.length + groupedExtra.netLabels.length} textů`
                      : ''}
                    {groupedExtra.plainWires.length > 0 ? `, ${groupedExtra.plainWires.length} čar` : ''}
                  </span>
                  {groupedInstances.length > 0 && sheetList.length > 1 && (
                    <div className="inline-flex items-center gap-1">
                      <ArrowRightLeft className="w-3 h-3 text-sky-300" />
                      <select
                        value=""
                        onChange={(e) => {
                          const targetSheet = parseInt(e.target.value, 10);
                          if (!targetSheet) return;
                          const unique = Array.from(new Set(groupedInstances.map((g) => g.partName)));
                          onMovePartsToSheet(unique, targetSheet);
                          setGroupedInstances([]);
                          setGroupedWires([]);
                          setGroupedExtra({ plainTexts: [], plainWires: [], netLabels: [] });
                        }}
                        className="bg-[#252A34] border border-[#343B47] rounded px-1.5 py-0.5 text-[11px] text-white"
                      >
                        <option value="">Přesunout na list...</option>
                        {sheetList
                          .filter((s) => s.number !== activeSheet)
                          .map((s) => (
                            <option key={s.number} value={s.number}>
                              List {s.number}: {s.description}
                            </option>
                          ))}
                      </select>
                    </div>
                  )}
                  <button
                    onClick={() => {
                      const unique = Array.from(new Set(groupedInstances.map((g) => g.partName)));
                      onDeleteSelectionGroup(unique, groupedWires, groupedExtra);
                      setGroupedInstances([]);
                      setGroupedWires([]);
                      setGroupedExtra({ plainTexts: [], plainWires: [], netLabels: [] });
                    }}
                    className="text-[11px] text-red-300 hover:text-red-200 underline"
                  >
                    Smazat
                  </button>
                  <button
                    onClick={() => {
                      setGroupedInstances([]);
                      setGroupedWires([]);
                      setGroupedExtra({ plainTexts: [], plainWires: [], netLabels: [] });
                    }}
                    className="text-[11px] text-[#94A3B8] hover:text-white underline"
                  >
                    Zrušit
                  </button>
                </div>
              </>
            )}
          </div>

          <button
            onClick={() => setDarkCanvas((d) => !d)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-[#252A34] hover:bg-[#313846] text-[#C5CCD6] rounded text-xs whitespace-nowrap transition-colors shrink-0"
          >
            {darkCanvas ? <Sun className="w-3.5 h-3.5 text-amber-300" /> : <Moon className="w-3.5 h-3.5 text-sky-300" />}
            {darkCanvas ? 'Světlý list' : 'Tmavý list'}
          </button>
        </div>

        }
        {/* Canvas Viewport */}
        <div ref={containerRef} className="relative flex-1 min-w-0 min-h-0 overflow-hidden">
          <canvas
            ref={canvasRef}
            onMouseMove={handleMouseMove}
            onMouseLeave={() => {
              setHoverCard(null);
              setHoveredAnchor(null);
            }}
            onMouseDown={handleMouseDown}
            onMouseUp={handleMouseUp}
            onWheel={handleWheel}
            onContextMenu={(e) => e.preventDefault()}
            className={`w-full h-full block ${
              isPanning
                ? 'cursor-grabbing'
                : activeTool === 'pan'
                ? 'cursor-grab'
                : activeTool === 'zoom'
                ? 'cursor-zoom-in'
                : 'cursor-crosshair'
            }`}
          />

          <CanvasHoverCard
            info={contextMenu ? null : hoverCard}
            containerWidth={containerRef.current?.clientWidth ?? 0}
            containerHeight={containerRef.current?.clientHeight ?? 0}
          />

          {pendingInvokeGate && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 bg-[#1E2229]/95 border border-amber-500 px-4 py-1.5 rounded text-xs text-white flex items-center gap-3 shadow-lg">
              <span>
                INVOKE na List {activeSheet}:{' '}
                <strong className="font-mono-cad text-amber-300">
                  {pendingInvokeGate.partName}
                  {pendingInvokeGate.gateName}
                </strong>{' '}
                (Levý klik = umístit · Pravý klik / R = otočit {pendingRot}° · Esc = zrušit)
              </span>
              {onCancelInvokeGate && (
                <button onClick={onCancelInvokeGate} className="text-[#94A3B8] hover:text-white underline">
                  Zrušit
                </button>
              )}
            </div>
          )}

          {!pendingInvokeGate && pendingAddPart && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 bg-[#1E2229]/95 border border-[#2E7DDF] px-4 py-1.5 rounded text-xs text-white flex items-center gap-3 shadow-lg">
              <span>
                Umístění na List {activeSheet}:{' '}
                <strong className="font-mono-cad">
                  {pendingAddPart.existingPartName
                    ? `${pendingAddPart.existingPartName}${pendingAddPart.gateName || ''}`
                    : pendingAddPart.deviceset.name}
                </strong>{' '}
                (Pravý klik / R = otočit {pendingRot}°, Esc = konec)
              </span>
              <button onClick={onCancelPendingPart} className="text-[#94A3B8] hover:text-white underline">
                Zrušit
              </button>
            </div>
          )}

          {activeTool === 'net' && netStart && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 bg-[#1E2229]/95 border border-emerald-500/70 px-4 py-1.5 rounded text-xs text-white flex items-center gap-3 shadow-lg">
              <span>
                NET (Bend {bendStyle}) — Pravý klik mění styl ohybu · Esc ukončí spoj
              </span>
            </div>
          )}

          {/* Right-Click Context Menu */}
          {!readOnly && contextMenu && (
            <div
              style={{ left: contextMenu.sx, top: contextMenu.sy }}
              className="absolute z-40 w-56 bg-[#1E222A] border border-[#3B4454] rounded shadow-2xl py-1 text-xs text-[#E6E9EF]"
            >
              <div className="px-3 py-1 text-[10px] font-mono-cad text-[#8B95A5] border-b border-[#2E3440]">
                {contextMenu.plainTextId
                  ? `Textový blok (List ${activeSheet})`
                  : contextMenu.partName
                  ? `Součástka ${contextMenu.partName} (List ${activeSheet})`
                  : `Spoj sítě ${contextMenu.wire?.netName}`}
              </div>
              {contextMenu.plainTextId && (
                <>
                  {onEditPlainText && (
                    <button
                      onClick={() => {
                        const tid = contextMenu.plainTextId!;
                        setContextMenu(null);
                        onEditPlainText(tid);
                      }}
                      className="w-full px-3 py-1.5 text-left text-amber-300 hover:bg-[#2E7DDF] hover:text-white"
                    >
                      Upravit text (Rich Text)...
                    </button>
                  )}
                  {onRotatePlainText && (
                    <button
                      onClick={() => {
                        const tid = contextMenu.plainTextId!;
                        setContextMenu(null);
                        onRotatePlainText(tid);
                      }}
                      className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white"
                    >
                      Otočit text o 90°
                    </button>
                  )}
                  {onDeletePlainText && (
                    <button
                      onClick={() => {
                        const tid = contextMenu.plainTextId!;
                        setContextMenu(null);
                        onDeletePlainText(tid);
                      }}
                      className="w-full px-3 py-1.5 text-left hover:bg-red-700 text-red-300 hover:text-white"
                    >
                      Smazat text
                    </button>
                  )}
                  {(contextMenu.partName || contextMenu.wire) && <div className="h-px bg-[#2E3440] my-1" />}
                </>
              )}
              {contextMenu.partName && (
                <>
                  <button
                    onClick={() => {
                      const p = contextMenu.partName!;
                      setContextMenu(null);
                      onSelectPart(p);
                      onSelectNetWire(null);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white"
                  >
                    Vlastnosti součástky (INFO / Properties)
                  </button>
                  <button
                    onClick={() => {
                      const p = contextMenu.partName!;
                      setContextMenu(null);
                      onSelectPart(p);
                      onSelectTool('move');
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white"
                  >
                    Move (Přesunout)
                  </button>
                  <button
                    onClick={() => {
                      const p = contextMenu.partName!;
                      setContextMenu(null);
                      onRotateInstance(p);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white"
                  >
                    Rotate 90°
                  </button>
                  <button
                    onClick={() => {
                      const p = contextMenu.partName!;
                      setContextMenu(null);
                      onMirrorInstance(p);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white"
                  >
                    Mirror (Zrcadlit)
                  </button>
                  <button
                    onClick={() => {
                      const p = contextMenu.partName!;
                      setContextMenu(null);
                      onRenamePartPrompt(p);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white"
                  >
                    Name...
                  </button>
                  <button
                    onClick={() => {
                      const p = contextMenu.partName!;
                      setContextMenu(null);
                      onEditValuePrompt(p);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white"
                  >
                    Value...
                  </button>
                  {onInvokePart && (
                    <button
                      onClick={() => {
                        const p = contextMenu.partName!;
                        setContextMenu(null);
                        onSelectPart(p);
                        onInvokePart(p);
                      }}
                      className="w-full px-3 py-1.5 text-left text-amber-300 hover:bg-[#2E7DDF] hover:text-white"
                    >
                      Invoke — Vytáhnout blok / napájení (Gate)...
                    </button>
                  )}
                  {onOpenPartAttachments && (
                    <button
                      onClick={() => {
                        const p = contextMenu.partName!;
                        setContextMenu(null);
                        onSelectPart(p);
                        onOpenPartAttachments(p);
                      }}
                      className="w-full px-3 py-1.5 text-left text-cyan-300 hover:bg-[#2E7DDF] hover:text-white"
                    >
                      Soubory součástky (.bin / .jed / .pld)...
                    </button>
                  )}
                  <button
                    onClick={() => {
                      const p = contextMenu.partName!;
                      setContextMenu(null);
                      onCopyPart(p);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white"
                  >
                    Copy (Duplikovat)
                  </button>
                  {sheetList.length > 1 && (
                    <>
                      <div className="h-px bg-[#2E3440] my-1" />
                      <div className="px-3 py-0.5 text-[10px] text-[#8B95A5]">Přesunout na jiný list:</div>
                      <div className="max-h-40 overflow-y-auto">
                        {sheetList
                          .filter((s) => s.number !== activeSheet)
                          .map((s) => (
                            <button
                              key={s.number}
                              onClick={() => {
                                const p = contextMenu.partName!;
                                setContextMenu(null);
                                onMovePartsToSheet([p], s.number);
                              }}
                              className="w-full px-3 py-1 text-left text-sky-300 hover:bg-[#2E7DDF] hover:text-white font-mono-cad flex items-center justify-between gap-2"
                            >
                              <span className="truncate">
                                → {String(s.number).padStart(2, '0')}: {s.description}
                              </span>
                              {s.group && <span className="text-[9px] opacity-75 shrink-0">{s.group}</span>}
                            </button>
                          ))}
                      </div>
                    </>
                  )}
                  <div className="h-px bg-[#2E3440] my-1" />
                  <button
                    onClick={() => {
                      const p = contextMenu.partName!;
                      setContextMenu(null);
                      onDeletePart(p);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-red-700 text-red-300 hover:text-white"
                  >
                    Delete
                  </button>
                </>
              )}
              {contextMenu.wire && (
                <>
                  {contextMenu.partName && <div className="h-px bg-[#2E3440] my-1" />}
                  <button
                    onClick={() => {
                      const w = contextMenu.wire!;
                      setContextMenu(null);
                      onSelectNetWire({ netName: w.netName, wireId: w.wireId });
                      onSelectNet(w.netName);
                      onSelectPart(null);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white"
                  >
                    Vlastnosti spoje (INFO / Properties)
                  </button>
                  {onRenameNetPrompt && (
                    <button
                      onClick={() => {
                        const w = contextMenu.wire!;
                        setContextMenu(null);
                        onRenameNetPrompt(w.netName);
                      }}
                      className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white"
                    >
                      Přejmenovat síť (NAME)...
                    </button>
                  )}
                  {onEditNetWireWidthPrompt && (
                    <button
                      onClick={() => {
                        const w = contextMenu.wire!;
                        setContextMenu(null);
                        onEditNetWireWidthPrompt(w.netName, w.wireId, w.width);
                      }}
                      className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white"
                    >
                      Změnit šířku vodiče ({contextMenu.wire.width} mm)...
                    </button>
                  )}
                  <button
                    onClick={() => {
                      const w = contextMenu.wire!;
                      const { wx, wy } = contextMenu;
                      setContextMenu(null);
                      onSelectNet(w.netName);
                      onAddNetLabel(wx, wy, w.netName);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white"
                  >
                    Přidat štítek sítě (LABEL)
                  </button>
                  {onOpenNetClasses && (
                    <button
                      onClick={() => {
                        const w = contextMenu.wire!;
                        setContextMenu(null);
                        onOpenNetClasses(w.netName);
                      }}
                      className="w-full px-3 py-1.5 text-left text-sky-300 hover:bg-[#2E7DDF] hover:text-white"
                    >
                      Pravidla sítě (Net Class / Diff pár)...
                    </button>
                  )}
                  <div className="h-px bg-[#2E3440] my-1" />
                  <button
                    onClick={() => {
                      const w = contextMenu.wire!;
                      setContextMenu(null);
                      onDeleteNetWire(w.netName, w.wireId);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-red-700 text-red-300 hover:text-white"
                  >
                    Smazat tento segment
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Bird's-Eye Sheet Overview Modal (20+ Sheet Organizer) */}
      <SchematicSheetOverviewModal
        open={!readOnly && showSheetOverviewModal}
        project={project}
        sheetList={sheetList}
        activeSheet={activeSheet}
        onClose={() => setShowSheetOverviewModal(false)}
        onSelectSheet={onSelectSheet}
        onAddSheet={onAddSheet}
        onUpdateSheetMeta={onUpdateSheetMeta}
        onReorderSheet={onReorderSheet}
        onDuplicateSheet={onDuplicateSheet}
        onDeleteSheet={onDeleteSheet}
        onJumpToPart={(sh, partName) => {
          onSelectSheet(sh);
          onSelectPart(partName);
          onSelectNet(null);
        }}
        onJumpToNet={(sh, netName) => {
          onSelectSheet(sh);
          onSelectNet(netName);
          onSelectPart(null);
        }}
      />
    </div>
  );
};
