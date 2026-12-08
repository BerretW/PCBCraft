import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  BoxSelect,
  Circle,
  CircleDot,
  Cpu,
  Crosshair,
  Eye,
  FlipHorizontal2,
  Focus,
  GitFork,
  Hand,
  Info,
  Layers,
  Lock,
  Maximize2,
  Move,
  Pencil,
  Pentagon,
  RotateCw,
  Ruler,
  ScanSearch,
  Scissors,
  Settings2,
  Shield,
  Slash,
  Sparkles,
  Square,
  Tag,
  Trash2,
  Type,
  Unlink2,
  Waypoints,
  X,
} from 'lucide-react';
import {
  BOARD_DRAW_LAYER_OPTIONS,
  type BoardTool,
  type EagleLayer,
  type EagleLibrary,
  type EaglePolygonConfig,
  type EagleProject,
  type EagleRouteConfig,
  type RuleViolation,
  type SelectedBoardText,
  type SelectedBoardTrace,
  type WireBendStyle,
} from '../types/eagle';
import {
  boxInsideRect,
  boxIntersectsRect,
  computeAirwires,
  computeBendPoints,
  computeEagleArcPoints,
  findPackage,
  getBoardElementBBox,
  moveBoardGroupContinuous,
  normalizeRect,
  segmentInsideRect,
  segmentIntersectsRect,
  snapToGrid,
  transformPoint,
} from '../engine/eagleCadOps';
import { computeSignalCopperLengthMm, resolveSignalRules } from '../engine/netRules';
import {
  ALL_COPPER_LAYERS,
  getCopperLayerName,
  getCopperLayerShortLabel,
  getLayerColor,
  hexToRgba,
} from '../engine/boardLayerOps';
import { estimateRichTextHitBoxMm, renderRichTextCanvas } from '../engine/richTextRender';
import { CanvasHoverCard, type HoverCardInfo, type HoverCardTag } from './CanvasHoverCard';

interface BoardCanvasProps {
  project: EagleProject;
  libraries: EagleLibrary[];
  layers: EagleLayer[];
  dimInactiveLayers?: boolean;
  soloLayerNum?: number | null;
  onToggleDimInactiveLayers?: () => void;
  onToggleSoloLayer?: (layerNum: number) => void;
  onChangePlainShapeLayer?: (kind: 'wire' | 'rect' | 'circle' | 'polygon', id: string, newLayer: number) => void;
  activeTool: BoardTool;
  onSelectTool: (tool: BoardTool) => void;
  altPressed: boolean;
  routingLayer: number;
  onChangeRoutingLayer: (layer: number) => void;
  traceWidthMm: number;
  onChangeTraceWidth: (w: number) => void;
  routeConfig: EagleRouteConfig;
  onChangeRouteConfig: (updates: Partial<EagleRouteConfig>) => void;
  polygonConfig: EaglePolygonConfig;
  onChangePolygonConfig: (updates: Partial<EaglePolygonConfig>) => void;
  onPourFullBoardGroundPlane: () => void;
  onDeletePolygonPour: (signalName: string, polygonId: string) => void;
  selectedElementName: string | null;
  selectedTrace: SelectedBoardTrace | null;
  highlightedSignalName: string | null;
  onSelectElement: (name: string | null) => void;
  onSelectTrace: (trace: SelectedBoardTrace | null) => void;
  onSelectSignal: (signal: string | null) => void;
  onMoveElementsAndTracesGroup: (
    elementMoves: { name: string; dx: number; dy: number }[],
    traceMoves: { signal: string; wireId: string; dx: number; dy: number }[]
  ) => void;
  onUpdateTraceProp: (
    signal: string,
    wireId: string,
    updates: { layer?: number; width?: number; x1?: number; y1?: number; x2?: number; y2?: number }
  ) => void;
  onDeleteTracesGroup: (traces: SelectedBoardTrace[]) => void;
  onRotateElement: (name: string) => void;
  onMirrorElement: (name: string) => void;
  onToggleElementLock: (name: string) => void;
  onAddTraceSegment: (
    signalName: string,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    layer: number,
    width: number
  ) => void;
  onAddVia: (signalName: string, x: number, y: number) => void;
  onAddPolygonPour: (vertices: { x: number; y: number }[], layer: number) => void;
  onAddBoardPlainWire: (x1: number, y1: number, x2: number, y2: number, layer: number, width?: number) => void;
  onAddBoardPlainRect?: (x1: number, y1: number, x2: number, y2: number, layer: number) => void;
  onAddBoardPlainCircle?: (x: number, y: number, radius: number, layer: number, width?: number) => void;
  onAddBoardPlainPolygon?: (vertices: { x: number; y: number }[], layer: number, width?: number) => void;
  onDeleteBoardPlainShape?: (kind: 'wire' | 'rect' | 'circle' | 'polygon', id: string) => void;
  onRipupTrace: (signalName: string, wireId: string) => void;
  onRipupSignal: (signalName: string) => void;
  onRipupAll: () => void;
  onAddHole: (x: number, y: number) => void;
  onAddBoardPlainText?: (x: number, y: number) => void;
  onEditBoardPlainText?: (textId: string) => void;
  onMoveBoardText?: (target: SelectedBoardText, dx: number, dy: number) => void;
  onRotateBoardText?: (target: SelectedBoardText) => void;
  onDeleteBoardPlainText?: (textId: string) => void;
  onSmashElement?: (elementName: string) => void;
  onRenameElementPrompt?: (elementName: string) => void;
  onEditElementValuePrompt?: (elementName: string) => void;
  onRenameSignalPrompt?: (signalName: string) => void;
  onEditTraceWidthPrompt?: (signalName: string, wireId: string, currentWidth: number) => void;
  onApplySignalTraceWidth?: (signalName: string, width: number) => void;
  onFlipSignalTracesLayer?: (signalName: string) => void;
  isolatedSignals?: string[];
  isolateModeActive?: boolean;
  onToggleIsolateMode?: () => void;
  onToggleIsolatedSignal?: (signalName: string, mode?: 'toggle' | 'only' | 'remove') => void;
  onClearIsolatedSignals?: () => void;
  onOpenLayerDialog: () => void;
  onOpenDrcDialog: () => void;
  onRunRatsnest: () => void;
  onRunAutorouter: () => void;
  onOpenAutorouterModal: () => void;
  onOpenNetClasses?: (focusSignal?: string | null) => void;
  drcViolations: RuleViolation[];
  onCursorMove: (x: number, y: number) => void;
  zoomCommand: { action: 'in' | 'out' | 'fit'; seq: number };
}

interface ContextMenuState {
  sx: number;
  sy: number;
  elementName?: string;
  trace?: SelectedBoardTrace & { layer: number; width: number };
  plainShape?: { kind: 'wire' | 'rect' | 'circle' | 'polygon'; id: string; layer: number };
  plainTextId?: string;
  isLocked?: boolean;
}

const BOARD_TOOLS: {
  id: BoardTool;
  label: string;
  shortcut: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'info', label: 'Info / Výběr', shortcut: 'I', icon: Info },
  { id: 'pan', label: 'Ručička — Posun pohledu (Pan)', shortcut: 'Q', icon: Hand },
  { id: 'zoom', label: 'Lupa — Přiblížit vybranou oblast na celé okno (Zoom Window)', shortcut: 'Z', icon: ScanSearch },
  { id: 'show', label: 'Show Signal', shortcut: 'S', icon: Eye },
  { id: 'group', label: 'Group (AutoCAD Window/Crossing)', shortcut: 'G', icon: BoxSelect },
  { id: 'move', label: 'Move', shortcut: 'M', icon: Move },
  { id: 'mirror', label: 'Mirror (Top/Bot)', shortcut: 'F', icon: FlipHorizontal2 },
  { id: 'rotate', label: 'Rotate', shortcut: 'R', shortcut2: '', icon: RotateCw } as {
    id: BoardTool;
    label: string;
    shortcut: string;
    icon: React.ComponentType<{ className?: string }>;
  },
  { id: 'lock', label: 'Lock / Unlock', shortcut: 'L', icon: Lock },
  { id: 'route', label: 'Route Airwire', shortcut: 'U', icon: Waypoints },
  { id: 'ripup', label: 'Ripup Trace', shortcut: 'K', icon: Scissors },
  { id: 'via', label: 'Via', shortcut: 'V', icon: CircleDot },
  { id: 'polygon', label: 'Polygon (GND Plane nebo Restrict/Keepout zóna)', shortcut: 'P', icon: Pentagon },
  { id: 'wire', label: 'Line / Wire (Dimension, Restrict, Keepout, Potisk)', shortcut: 'W', icon: Slash },
  { id: 'rect', label: 'Rectangle / Keepout Zone (tRestrict, bRestrict, vRestrict)', shortcut: 'B', icon: Square },
  { id: 'circle', label: 'Circle (Dimension, Milling, Keepout)', shortcut: 'C', icon: Circle },
  { id: 'hole', label: 'Mounting Hole', shortcut: 'H', icon: Crosshair },
  { id: 'smash', label: 'Smash — Oddělit popisky >NAME / >VALUE pro samostatný posun', shortcut: 'X', icon: Unlink2 },
  { id: 'text', label: 'Text — Vložit textový popisek na desku', shortcut: 'T', icon: Type },
  { id: 'measure', label: 'Measure (Měření)', shortcut: 'E', icon: Ruler },
  { id: 'name', label: 'Name — Přejmenovat součástku nebo signál/trasu', shortcut: 'N', icon: Pencil },
  { id: 'value', label: 'Value — Změnit hodnotu součástky', shortcut: '', icon: Tag },
  { id: 'delete', label: 'Delete / Ripup (Trasy, Dimension, Keepouty, Texty)', shortcut: 'D', icon: Trash2 },
];

const ISOLATION_COLORS = ['#FACC15', '#22D3EE', '#4ADE80', '#F472B6', '#FB923C', '#C084FC'];

const getBoardPlainLayerStyle = (layer: number): { stroke: string; fill: string; hatch?: '/' | '\\' | 'x'; dashed?: boolean; label: string } => {
  switch (layer) {
    case 20:
      return { stroke: '#FACC15', fill: 'rgba(250, 204, 21, 0.08)', label: '20 Dimension' };
    case 46:
      return { stroke: '#22D3EE', fill: 'rgba(34, 211, 238, 0.14)', hatch: 'x', label: '46 Milling' };
    case 41:
      return { stroke: '#F43F5E', fill: 'rgba(244, 63, 94, 0.14)', hatch: '/', label: '41 tRestrict' };
    case 42:
      return { stroke: '#3B82F6', fill: 'rgba(59, 130, 246, 0.14)', hatch: '\\', label: '42 bRestrict' };
    case -4142:
      return { stroke: '#EC4899', fill: 'rgba(236, 72, 153, 0.16)', hatch: 'x', label: '41+42 t+bRestrict' };
    case 43:
      return { stroke: '#10B981', fill: 'rgba(16, 185, 129, 0.14)', hatch: 'x', label: '43 vRestrict' };
    case 39:
      return { stroke: '#F59E0B', fill: 'rgba(245, 158, 11, 0.12)', hatch: '/', dashed: true, label: '39 tKeepout' };
    case 40:
      return { stroke: '#A855F7', fill: 'rgba(168, 85, 247, 0.12)', hatch: '\\', dashed: true, label: '40 bKeepout' };
    case 22:
      return { stroke: '#5EA3B8', fill: 'rgba(94, 163, 184, 0.14)', label: '22 bPlace' };
    case 51:
      return { stroke: '#94A3B8', fill: 'rgba(148, 163, 184, 0.10)', label: '51 tDocu' };
    case 52:
      return { stroke: '#64748B', fill: 'rgba(100, 116, 139, 0.10)', label: '52 bDocu' };
    case 48:
    case 49:
      return { stroke: '#94A3B8', fill: 'rgba(148, 163, 184, 0.10)', label: `${layer} Doc` };
    default:
      return { stroke: '#D4D8DF', fill: 'rgba(212, 216, 223, 0.12)', label: `${layer} tPlace` };
  }
};

const BEND_STYLES: { style: WireBendStyle; title: string; path: string }[] = [
  { style: 0, title: 'Bend 0: 90° H→V', path: 'M2 12 H12 V2' },
  { style: 1, title: 'Bend 1: 45° Miter (EAGLE Default)', path: 'M2 12 L8 6 H13' },
  { style: 2, title: 'Bend 2: Přímý spoj', path: 'M2 12 L13 2' },
  { style: 3, title: 'Bend 3: Ortho → 45°', path: 'M2 12 H7 L13 6' },
  { style: 4, title: 'Bend 4: 90° V→H', path: 'M2 12 V2 H12' },
];

const TRACE_WIDTH_PRESETS = [
  { mm: 0.127, label: '0.127 mm (5 mil)' },
  { mm: 0.15, label: '0.15 mm (6 mil)' },
  { mm: 0.2, label: '0.20 mm (8 mil)' },
  { mm: 0.254, label: '0.254 mm (10 mil)' },
  { mm: 0.3048, label: '0.305 mm (12 mil)' },
  { mm: 0.4, label: '0.40 mm (16 mil)' },
  { mm: 0.508, label: '0.508 mm (20 mil)' },
  { mm: 0.6, label: '0.60 mm (24 mil)' },
  { mm: 0.8128, label: '0.813 mm (32 mil)' },
  { mm: 1.0, label: '1.00 mm (40 mil)' },
  { mm: 1.27, label: '1.27 mm (50 mil)' },
  { mm: 2.0, label: '2.00 mm (80 mil)' },
];

export const BoardCanvas: React.FC<BoardCanvasProps> = ({
  project,
  libraries,
  layers,
  dimInactiveLayers = false,
  soloLayerNum = null,
  onToggleDimInactiveLayers,
  onToggleSoloLayer,
  onChangePlainShapeLayer,
  activeTool,
  onSelectTool,
  altPressed,
  routingLayer,
  onChangeRoutingLayer,
  traceWidthMm,
  onChangeTraceWidth,
  routeConfig,
  onChangeRouteConfig,
  polygonConfig,
  onChangePolygonConfig,
  onPourFullBoardGroundPlane,
  onDeletePolygonPour,
  selectedElementName,
  selectedTrace,
  highlightedSignalName,
  onSelectElement,
  onSelectTrace,
  onSelectSignal,
  onMoveElementsAndTracesGroup,
  onUpdateTraceProp,
  onDeleteTracesGroup,
  onRotateElement,
  onMirrorElement,
  onToggleElementLock,
  onAddTraceSegment,
  onAddVia,
  onAddPolygonPour,
  onAddBoardPlainWire,
  onAddBoardPlainRect,
  onAddBoardPlainCircle,
  onAddBoardPlainPolygon,
  onDeleteBoardPlainShape,
  onRipupTrace,
  onRipupSignal,
  onRipupAll,
  onAddHole,
  onAddBoardPlainText,
  onEditBoardPlainText,
  onMoveBoardText,
  onRotateBoardText,
  onDeleteBoardPlainText,
  onSmashElement,
  onRenameElementPrompt,
  onEditElementValuePrompt,
  onRenameSignalPrompt,
  onEditTraceWidthPrompt,
  onApplySignalTraceWidth,
  onFlipSignalTracesLayer,
  isolatedSignals = [],
  isolateModeActive = false,
  onToggleIsolateMode,
  onToggleIsolatedSignal,
  onClearIsolatedSignals,
  onOpenLayerDialog,
  onOpenDrcDialog,
  onRunRatsnest,
  onRunAutorouter,
  onOpenAutorouterModal,
  onOpenNetClasses,
  drcViolations,
  onCursorMove,
  zoomCommand,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [camera, setCamera] = useState({ offsetX: 140, offsetY: 500, scale: 11.5 });
  const [mouseWorld, setMouseWorld] = useState({ x: 0, y: 0 });
  const [realisticPreview, setRealisticPreview] = useState(false);
  const [bendStyle, setBendStyle] = useState<WireBendStyle>(1);

  // Popover panels for Ground Plane (Polygon), Dimension/Keepout Drawing Layers & AutoRouter Setup
  const [showGroundPlanePanel, setShowGroundPlanePanel] = useState(false);
  const [showDrawLayersPanel, setShowDrawLayersPanel] = useState(false);
  const [showAutorouterPanel, setShowAutorouterPanel] = useState(false);

  // Active Board Drawing Layer & Shape Mode (20 Dimension, 41 tRestrict, 42 bRestrict, -4142 both, 43 vRestrict, 39/40 Keepout, 46 Milling, 21 tPlace...)
  const [drawLayer, setDrawLayer] = useState<number>(20);
  const [drawLineWidthMm, setDrawLineWidthMm] = useState<number>(0.15);
  const [polygonDrawMode, setPolygonDrawMode] = useState<'copper' | 'zone'>('copper');

  // Dragging elements, traces & texts/smashed attributes
  const [draggingEls, setDraggingEls] = useState<string[]>([]);
  const [draggingTraces, setDraggingTraces] = useState<SelectedBoardTrace[]>([]);
  const [draggingBoardText, setDraggingBoardText] = useState<SelectedBoardText | null>(null);
  const [dragOriginWorld, setDragOriginWorld] = useState<{ x: number; y: number } | null>(null);
  const [dragDelta, setDragDelta] = useState<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const [hoveredAnchor, setHoveredAnchor] = useState<{
    x: number;
    y: number;
    label: string;
    kind: 'element' | 'text' | 'attribute';
  } | null>(null);
  const [hoverCard, setHoverCard] = useState<HoverCardInfo | null>(null);

  // Group selection (BOTH components AND traces!)
  const [groupedEls, setGroupedEls] = useState<string[]>([]);
  const [groupedTraces, setGroupedTraces] = useState<SelectedBoardTrace[]>([]);
  const [groupBoxStart, setGroupBoxStart] = useState<{ x: number; y: number } | null>(null);
  const [groupBoxEnd, setGroupBoxEnd] = useState<{ x: number; y: number } | null>(null);

  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null);
  const [zoomBoxStart, setZoomBoxStart] = useState<{ x: number; y: number } | null>(null);
  const [zoomBoxEnd, setZoomBoxEnd] = useState<{ x: number; y: number } | null>(null);
  const [routeStart, setRouteStart] = useState<{ x: number; y: number; signal: string } | null>(null);
  const [polyPoints, setPolyPoints] = useState<{ x: number; y: number }[]>([]);
  const [wireStart, setWireStart] = useState<{ x: number; y: number } | null>(null);
  const [rectStart, setRectStart] = useState<{ x: number; y: number } | null>(null);
  const [circleCenter, setCircleCenter] = useState<{ x: number; y: number } | null>(null);
  const [measurePts, setMeasurePts] = useState<{ start: { x: number; y: number }; end?: { x: number; y: number } } | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  // Count active Restrict / Keepout / Milling zones on the board for badge display
  const keepoutZoneCount = useMemo(() => {
    const KEEP_LAYERS = new Set([39, 40, 41, 42, 43, 46]);
    let count = 0;
    for (const r of project.board.plainRects || []) if (KEEP_LAYERS.has(r.layer)) count++;
    for (const c of project.board.plainCircles || []) if (KEEP_LAYERS.has(c.layer)) count++;
    for (const p of project.board.plainPolygons || []) if (KEEP_LAYERS.has(p.layer)) count++;
    for (const w of project.board.plainWires) if (KEEP_LAYERS.has(w.layer)) count++;
    return count;
  }, [project.board.plainRects, project.board.plainCircles, project.board.plainPolygons, project.board.plainWires]);

  const baseGrid = project.board.grid.distance || 1.27;
  const effectiveGrid = altPressed ? project.board.grid.altDistance || 0.254 : baseGrid;
  const layerMap = useMemo(() => new Map(layers.map((l) => [l.number, l])), [layers]);
  const isLayerVisible = (num: number) => layerMap.get(num)?.visible ?? true;
  const isLayerLocked = (num: number) => Boolean(layerMap.get(num)?.locked);
  const customBoardLayers = useMemo(
    () =>
      layers
        .filter((l) => l.custom || l.number >= 100 || (l.number >= 2 && l.number <= 15))
        .sort((a, b) => a.number - b.number),
    [layers]
  );

  // Resolve dynamic plain layer style honoring custom layer colors & custom layers
  const resolvePlainLayerStyle = (layer: number) => {
    const base = getBoardPlainLayerStyle(layer);
    const customLayerObj = layerMap.get(layer);
    if (!customLayerObj) return base;
    const stroke = customLayerObj.color || base.stroke;
    const label = `${customLayerObj.number} ${customLayerObj.name}`;
    return {
      ...base,
      stroke,
      fill: hexToRgba(stroke, [39, 40, 41, 42, 43, 46].includes(layer) ? 0.14 : 0.1),
      label,
    };
  };

  // Single-Layer / Dim Inactive Layers alpha helper
  const isDrawingPlainTool =
    activeTool === 'wire' ||
    activeTool === 'rect' ||
    activeTool === 'circle' ||
    (activeTool === 'polygon' && polygonDrawMode === 'zone');
  const getLayerRenderAlpha = (layerNum: number): number => {
    if (!dimInactiveLayers || realisticPreview) return 1;
    if (layerNum === 20 || layerNum === 45) return 0.7; // keep board outline & holes faintly legible
    if (isDrawingPlainTool) {
      if (drawLayer === -4142 && (layerNum === 41 || layerNum === 42)) return 1;
      return layerNum === drawLayer ? 1 : 0.15;
    }
    if (layerNum === routingLayer || layerNum === 17 || layerNum === 18 || layerNum === 19) return 1;
    return 0.15;
  };

  // Live board state including dragged elements AND continuously rubber-banded traces
  const liveBoard = useMemo(() => {
    if (
      (draggingEls.length === 0 && draggingTraces.length === 0) ||
      (Math.abs(dragDelta.dx) < 0.001 && Math.abs(dragDelta.dy) < 0.001)
    ) {
      return project.board;
    }
    return moveBoardGroupContinuous(
      project.board,
      libraries,
      draggingEls.map((name) => ({ name, dx: dragDelta.dx, dy: dragDelta.dy })),
      draggingTraces.map((t) => ({ signal: t.signal, wireId: t.wireId, dx: dragDelta.dx, dy: dragDelta.dy })),
      true
    );
  }, [project.board, libraries, draggingEls, draggingTraces, dragDelta]);

  const airwires = useMemo(() => computeAirwires(liveBoard, libraries), [liveBoard, libraries]);

  const padSignals = useMemo(() => {
    const padToSig = new Map<string, string>();
    for (const sig of project.board.signals) {
      for (const ref of sig.contactrefs) {
        padToSig.set(`${ref.element}:${ref.pad}`, sig.name);
      }
    }
    const list: {
      element: string;
      pad: string;
      signal: string;
      x: number;
      y: number;
      rx: number;
      ry: number;
      isThroughHole: boolean;
      smdLayer?: number;
    }[] = [];
    for (const el of liveBoard.elements) {
      const pkg = findPackage(libraries, el.library, el.packageName);
      if (!pkg) continue;
      for (const smd of pkg.smds) {
        const pt = transformPoint(smd.x, smd.y, el.x, el.y, el.rot, el.mirrored);
        const effLayer = el.mirrored ? (smd.layer === 1 ? 16 : smd.layer === 16 ? 1 : smd.layer) : smd.layer;
        const totalRot = ((el.rot + (smd.rot || 0)) % 180 + 180) % 180;
        const swapped = Math.abs(totalRot - 90) < 45;
        list.push({
          element: el.name,
          pad: smd.name,
          signal: padToSig.get(`${el.name}:${smd.name}`) || '',
          x: pt.x,
          y: pt.y,
          rx: (swapped ? smd.dy : smd.dx) / 2,
          ry: (swapped ? smd.dx : smd.dy) / 2,
          isThroughHole: false,
          smdLayer: effLayer,
        });
      }
      for (const pad of pkg.pads) {
        const pt = transformPoint(pad.x, pad.y, el.x, el.y, el.rot, el.mirrored);
        const r = Math.max(pad.diameter, pad.drill) / 2;
        list.push({
          element: el.name,
          pad: pad.name,
          signal: padToSig.get(`${el.name}:${pad.name}`) || '',
          x: pt.x,
          y: pt.y,
          rx: r,
          ry: r,
          isThroughHole: true,
        });
      }
    }
    return list;
  }, [liveBoard.elements, project.board.signals, libraries]);

  // Existing polygon pours across all signals
  const existingPours = useMemo(() => {
    const pours: Array<{
      signalName: string;
      id: string;
      layer: number;
      isolate: number;
      width: number;
      pour: string;
      thermals: boolean;
      vertexCount: number;
    }> = [];
    for (const sig of project.board.signals) {
      for (const p of sig.polygons) {
        pours.push({
          signalName: sig.name,
          id: p.id,
          layer: p.layer,
          isolate: p.isolate,
          width: p.width,
          pour: p.pour || 'solid',
          thermals: p.thermals !== false,
          vertexCount: p.vertices.length,
        });
      }
    }
    return pours;
  }, [project.board.signals]);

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

    for (const elem of project.board.elements) {
      const box = getBoardElementBBox(elem, libraries);
      expand(box.minX, box.minY);
      expand(box.maxX, box.maxY);
    }
    for (const pw of project.board.plainWires) {
      expand(pw.x1, pw.y1);
      expand(pw.x2, pw.y2);
    }
    for (const pr of project.board.plainRects || []) {
      expand(pr.x1, pr.y1);
      expand(pr.x2, pr.y2);
    }
    for (const pc of project.board.plainCircles || []) {
      expand(pc.x - pc.radius, pc.y - pc.radius);
      expand(pc.x + pc.radius, pc.y + pc.radius);
    }
    for (const pp of project.board.plainPolygons || []) {
      for (const v of pp.vertices) expand(v.x, v.y);
    }
    for (const sig of project.board.signals) {
      for (const poly of sig.polygons) {
        for (const v of poly.vertices) expand(v.x, v.y);
      }
      for (const w of sig.wires) {
        if (w.layer === 19) continue;
        expand(w.x1, w.y1);
        expand(w.x2, w.y2);
      }
    }

    if (!Number.isFinite(minX) || maxX - minX < 1) {
      minX = 0;
      minY = 0;
      maxX = Math.max(20, project.board.widthMm);
      maxY = Math.max(20, project.board.heightMm);
    }

    const padX = Math.max(5, (maxX - minX) * 0.08);
    const padY = Math.max(5, (maxY - minY) * 0.08);
    const spanX = Math.max(20, maxX - minX + padX * 2);
    const spanY = Math.max(20, maxY - minY + padY * 2);
    const scale = Math.max(1.2, Math.min(36, Math.min((rect.width - 48) / spanX, (rect.height - 48) / spanY)));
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
    const key = `${project.id}:${project.board.elements.length > 0 || project.board.plainWires.length > 0 ? 'has' : 'empty'}:${libraries.length > 0 ? 'libs' : 'nolibs'}`;
    if (lastAutoFitKeyRef.current !== key && (project.board.elements.length > 0 || project.board.plainWires.length > 0)) {
      lastAutoFitKeyRef.current = key;
      fitToView();
    }
  }, [project.id, project.board.elements.length, project.board.plainWires.length, libraries.length]);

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
      const nextScale = Math.max(1.0, Math.min(120, prev.scale * factor));
      return {
        scale: nextScale,
        offsetX: cx - beforeX * nextScale,
        offsetY: cy + beforeY * nextScale,
      };
    });
  }, [zoomCommand]);

  // Keyboard shortcuts inside PCB Editor (Space = Via + Flip, Esc = cancel, Delete = ripup selected trace/group)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'Escape') {
        const hadActiveOp = Boolean(
          routeStart ||
            draggingEls.length > 0 ||
            draggingTraces.length > 0 ||
            draggingBoardText ||
            polyPoints.length > 0 ||
            wireStart ||
            rectStart ||
            circleCenter ||
            measurePts ||
            groupBoxStart ||
            zoomBoxStart ||
            contextMenu
        );
        setRouteStart(null);
        setDraggingEls([]);
        setDraggingTraces([]);
        setDraggingBoardText(null);
        setDragOriginWorld(null);
        setDragDelta({ dx: 0, dy: 0 });
        setPolyPoints([]);
        setWireStart(null);
        setRectStart(null);
        setCircleCenter(null);
        setMeasurePts(null);
        setGroupBoxStart(null);
        setGroupBoxEnd(null);
        setZoomBoxStart(null);
        setZoomBoxEnd(null);
        setGroupedEls([]);
        setGroupedTraces([]);
        setContextMenu(null);
        setShowGroundPlanePanel(false);
        setShowDrawLayersPanel(false);
        setShowAutorouterPanel(false);
        if (!hadActiveOp && isolateModeActive && onClearIsolatedSignals) {
          onClearIsolatedSignals();
        }
        onSelectTrace(null);
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (groupedTraces.length > 0) {
          e.preventDefault();
          onDeleteTracesGroup(groupedTraces);
          setGroupedTraces([]);
        } else if (selectedTrace) {
          e.preventDefault();
          onRipupTrace(selectedTrace.signal, selectedTrace.wireId);
          onSelectTrace(null);
        }
      } else if (e.key === ' ' && activeTool === 'route' && routeStart) {
        e.preventDefault();
        const sigRules = resolveSignalRules(project, routeStart.signal, routeConfig);
        const effLayer: number =
          sigRules.routingLayers && sigRules.routingLayers.length > 0
            ? sigRules.routingLayers.includes(routingLayer)
              ? routingLayer
              : sigRules.routingLayers[0]
            : sigRules.allowedLayers === 'top'
              ? 1
              : sigRules.allowedLayers === 'bottom'
                ? 16
                : routingLayer;
        const effWidth =
          sigRules.hasOverride || sigRules.netClassId !== 0 || sigRules.diffPair
            ? sigRules.widthMm
            : traceWidthMm;
        const effBend: WireBendStyle =
          sigRules.noRightAngles && (bendStyle === 0 || bendStyle === 4) ? 1 : bendStyle;

        const pts = computeBendPoints(routeStart.x, routeStart.y, mouseWorld.x, mouseWorld.y, effBend);
        for (let i = 0; i < pts.length - 1; i++) {
          if (Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y) > 0.02) {
            onAddTraceSegment(
              routeStart.signal,
              pts[i].x,
              pts[i].y,
              pts[i + 1].x,
              pts[i + 1].y,
              effLayer,
              effWidth
            );
          }
        }
        // Cycle through allowed copper layers (or toggle active layer between Top & Bottom)
        const cycleLayers =
          sigRules.routingLayers && sigRules.routingLayers.length > 1
            ? sigRules.routingLayers
            : sigRules.allowedLayers === 'both'
              ? routeConfig.activeCopperLayers && routeConfig.activeCopperLayers.length >= 2
                ? routeConfig.activeCopperLayers
                : [1, 16]
              : [];
        if (cycleLayers.length > 1) {
          const curIdx = cycleLayers.indexOf(effLayer);
          const nextLayer = cycleLayers[(curIdx + 1 + cycleLayers.length) % cycleLayers.length];
          onAddVia(routeStart.signal, mouseWorld.x, mouseWorld.y);
          onChangeRoutingLayer(nextLayer);
        }
        setRouteStart({ x: mouseWorld.x, y: mouseWorld.y, signal: routeStart.signal });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    project,
    routeConfig,
    activeTool,
    routeStart,
    draggingEls,
    draggingTraces,
    draggingBoardText,
    polyPoints,
    wireStart,
    rectStart,
    circleCenter,
    measurePts,
    groupBoxStart,
    zoomBoxStart,
    contextMenu,
    isolateModeActive,
    onClearIsolatedSignals,
    mouseWorld,
    routingLayer,
    traceWidthMm,
    bendStyle,
    groupedTraces,
    selectedTrace,
    onAddTraceSegment,
    onAddVia,
    onChangeRoutingLayer,
    onDeleteTracesGroup,
    onRipupTrace,
    onSelectTrace,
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

    // 1. Dark PCB Background
    const bgFill = realisticPreview ? '#0D1117' : '#080B0F';
    ctx.fillStyle = bgFill;
    ctx.fillRect(0, 0, w, h);

    // 2. Grid
    if (liveBoard.grid.display && !realisticPreview) {
      const displayStep = baseGrid * Math.max(1, liveBoard.grid.multiple || 1);
      const stepPx = displayStep * camera.scale;
      if (stepPx >= 6) {
        const tl = screenToWorld(0, 0);
        const br = screenToWorld(w, h);
        const startX = Math.floor(tl.wx / displayStep) * displayStep;
        const endX = Math.ceil(br.wx / displayStep) * displayStep;
        const startY = Math.floor(br.wy / displayStep) * displayStep;
        const endY = Math.ceil(tl.wy / displayStep) * displayStep;

        if (liveBoard.grid.style === 'dots') {
          ctx.fillStyle = 'rgba(148, 163, 184, 0.34)';
          for (let gx = startX; gx <= endX; gx += displayStep) {
            const sx = Math.round(camera.offsetX + gx * camera.scale);
            for (let gy = startY; gy <= endY; gy += displayStep) {
              const sy = Math.round(camera.offsetY - gy * camera.scale);
              ctx.fillRect(sx, sy, 1.4, 1.4);
            }
          }
        } else {
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.11)';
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

    // 3. FR-4 Soldermask Preview Fill
    if (realisticPreview) {
      const p0 = worldToScreen(0, liveBoard.heightMm);
      const p1 = worldToScreen(liveBoard.widthMm, 0);
      ctx.fillStyle = '#0F4C2E';
      ctx.fillRect(p0.sx, p0.sy, p1.sx - p0.sx, p1.sy - p0.sy);
    }

    const topCopperHex = getLayerColor(layerMap, 1, '#CC2929');
    const botCopperHex = getLayerColor(layerMap, 16, '#2952CC');
    const padColorHex = getLayerColor(layerMap, 17, '#1FA65A');
    const viaColorHex = getLayerColor(layerMap, 18, '#1FA65A');
    const airwireColorHex = getLayerColor(layerMap, 19, '#EAB308');
    const tPlaceHex = getLayerColor(layerMap, 21, '#D4D8DF');
    const bPlaceHex = getLayerColor(layerMap, 22, '#5EA3B8');

    // Multi-Signal Isolation Lookup (for ultra-clear visibility on dense complex boards)
    const isIsolating = Boolean(isolateModeActive && isolatedSignals.length > 0);
    const isolatedColorMap = new Map<string, string>();
    isolatedSignals.forEach((sigName, idx) => {
      isolatedColorMap.set(sigName, ISOLATION_COLORS[idx % ISOLATION_COLORS.length]);
    });
    const padToSignalMap = new Map<string, string>();
    const isolatedElementSet = new Set<string>();
    for (const ps of padSignals) {
      if (ps.signal) {
        padToSignalMap.set(`${ps.element}:${ps.pad}`, ps.signal);
        if (isolatedColorMap.has(ps.signal)) {
          isolatedElementSet.add(ps.element);
        }
      }
    }

    // Crisp EAGLE Origin / Anchor Crosshair (+) with dark contrast halo & hover target ring
    const drawAnchorHandle = (
      sx: number,
      sy: number,
      color: string,
      opts?: { size?: number; selected?: boolean; hovered?: boolean; subtle?: boolean; alpha?: number }
    ) => {
      const arm = opts?.size ?? (opts?.hovered || opts?.selected ? 6.5 : 5);
      ctx.save();
      if (opts?.alpha !== undefined) ctx.globalAlpha = opts.alpha;
      if (!opts?.subtle) {
        ctx.strokeStyle = 'rgba(6, 9, 14, 0.9)';
        ctx.lineWidth = opts?.hovered || opts?.selected ? 3.2 : 2.6;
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

    // Copper render order: layers 16..1 with active routingLayer drawn last on top
    const copperRenderOrder = [
      ...[...ALL_COPPER_LAYERS].reverse().filter((l) => l !== routingLayer),
      routingLayer,
    ];

    // 4. Copper Pour Polygons (Ground/Power Planes across ALL layers 1..16 with Real Isolation Cutouts & Thermal Relief Spokes!)
    for (const targetLayer of copperRenderOrder) {
      if (!isLayerVisible(targetLayer)) continue;
      const layerAlpha = getLayerRenderAlpha(targetLayer);
      const layerCopperHex = getLayerColor(
        layerMap,
        targetLayer,
        targetLayer === 1 ? topCopperHex : targetLayer === 16 ? botCopperHex : '#22C55E'
      );
      for (const sig of liveBoard.signals) {
        const isoColor = isIsolating ? isolatedColorMap.get(sig.name) : undefined;
        const pourAlphaMult = isIsolating ? (isoColor ? 1 : 0.08) : 1;
        for (const poly of sig.polygons) {
          if (poly.layer !== targetLayer || poly.vertices.length < 3) continue;

          const isolateMm = Math.max(0.15, poly.isolate || 0.3048);
          const pourWidthMm = Math.max(0.12, poly.width || 0.254);
          const pourStyle = poly.pour || 'solid';
          const useThermals = poly.thermals !== false;
          const pourFillColor = isoColor
            ? hexToRgba(isoColor, 0.24)
            : realisticPreview
            ? targetLayer === 1
              ? 'rgba(26, 107, 64, 0.72)'
              : targetLayer === 16
              ? 'rgba(13, 62, 37, 0.52)'
              : 'rgba(18, 86, 52, 0.34)'
            : hexToRgba(layerCopperHex, 0.24 * layerAlpha * pourAlphaMult);
          const pourStrokeColor = isoColor
            ? isoColor
            : hexToRgba(layerCopperHex, 0.75 * layerAlpha * pourAlphaMult);
          const cutoutFill = realisticPreview ? '#0F4C2E' : bgFill;

          ctx.save();
          ctx.beginPath();
          let pMinX = Infinity;
          let pMaxX = -Infinity;
          let pMinY = Infinity;
          let pMaxY = -Infinity;
          poly.vertices.forEach((v, idx) => {
            if (v.x < pMinX) pMinX = v.x;
            if (v.x > pMaxX) pMaxX = v.x;
            if (v.y < pMinY) pMinY = v.y;
            if (v.y > pMaxY) pMaxY = v.y;
            const sv = worldToScreen(v.x, v.y);
            if (idx === 0) ctx.moveTo(sv.sx, sv.sy);
            else ctx.lineTo(sv.sx, sv.sy);
          });
          ctx.closePath();
          ctx.clip();

          if (pourStyle === 'hatch') {
            const spacingMm = Math.max(0.4, poly.spacing || 0.8);
            const stepWorld = Math.max(spacingMm, 4 / camera.scale);
            ctx.strokeStyle = hexToRgba(layerCopperHex, 0.5 * layerAlpha * pourAlphaMult);
            ctx.lineWidth = Math.max(1.1, pourWidthMm * camera.scale * 0.75);
            ctx.beginPath();
            for (let gx = pMinX; gx <= pMaxX; gx += stepWorld) {
              const a = worldToScreen(gx, pMinY);
              const b = worldToScreen(gx, pMaxY);
              ctx.moveTo(a.sx, a.sy);
              ctx.lineTo(b.sx, b.sy);
            }
            for (let gy = pMinY; gy <= pMaxY; gy += stepWorld) {
              const a = worldToScreen(pMinX, gy);
              const b = worldToScreen(pMaxX, gy);
              ctx.moveTo(a.sx, a.sy);
              ctx.lineTo(b.sx, b.sy);
            }
            ctx.stroke();
          } else if (pourStyle === 'solid') {
            ctx.fillStyle = pourFillColor;
            ctx.fillRect(0, 0, w, h);
          }

          if (pourStyle !== 'cutout') {
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.strokeStyle = cutoutFill;
            for (const otherSig of liveBoard.signals) {
              if (otherSig.name === sig.name) continue;
              for (const tw of otherSig.wires) {
                if (tw.layer !== targetLayer || tw.layer === 19) continue;
                const pts = computeEagleArcPoints(tw.x1, tw.y1, tw.x2, tw.y2, tw.curve);
                ctx.lineWidth = Math.max(3, (tw.width + isolateMm * 2) * camera.scale);
                ctx.beginPath();
                pts.forEach((pt, idx) => {
                  const sp = worldToScreen(pt.x, pt.y);
                  if (idx === 0) ctx.moveTo(sp.sx, sp.sy);
                  else ctx.lineTo(sp.sx, sp.sy);
                });
                ctx.stroke();
              }
            }

            for (const otherSig of liveBoard.signals) {
              const isSameSig = otherSig.name === sig.name;
              for (const v of otherSig.vias) {
                if (isSameSig) continue;
                const sv = worldToScreen(v.x, v.y);
                const rCut = (v.diameter / 2 + isolateMm) * camera.scale;
                ctx.fillStyle = cutoutFill;
                ctx.beginPath();
                ctx.arc(sv.sx, sv.sy, rCut, 0, Math.PI * 2);
                ctx.fill();
              }
            }

            for (const hole of liveBoard.holes) {
              const sh = worldToScreen(hole.x, hole.y);
              const rCut = (hole.drill / 2 + isolateMm) * camera.scale;
              ctx.fillStyle = cutoutFill;
              ctx.beginPath();
              ctx.arc(sh.sx, sh.sy, rCut, 0, Math.PI * 2);
              ctx.fill();
            }

            for (const p of padSignals) {
              if (!p.isThroughHole && p.smdLayer !== targetLayer) continue;
              const isSameSig = p.signal === sig.name && sig.name !== '';
              if (isSameSig && !useThermals) {
                continue;
              }
              const sp = worldToScreen(p.x, p.y);
              const cutRx = (p.rx + isolateMm) * camera.scale;
              const cutRy = (p.ry + isolateMm) * camera.scale;

              ctx.fillStyle = cutoutFill;
              if (p.isThroughHole && Math.abs(p.rx - p.ry) < 0.01) {
                ctx.beginPath();
                ctx.arc(sp.sx, sp.sy, cutRx, 0, Math.PI * 2);
                ctx.fill();
              } else {
                ctx.fillRect(sp.sx - cutRx, sp.sy - cutRy, cutRx * 2, cutRy * 2);
              }

              if (isSameSig && useThermals) {
                const spokeW = Math.max(1.6, pourWidthMm * camera.scale * 1.15);
                ctx.strokeStyle = hexToRgba(layerCopperHex, 0.88 * layerAlpha * pourAlphaMult);
                ctx.lineWidth = spokeW;
                ctx.beginPath();
                ctx.moveTo(sp.sx - cutRx - 1.5, sp.sy);
                ctx.lineTo(sp.sx + cutRx + 1.5, sp.sy);
                ctx.moveTo(sp.sx, sp.sy - cutRy - 1.5);
                ctx.lineTo(sp.sx, sp.sy + cutRy + 1.5);
                ctx.stroke();
              }
            }

            const restrictLayerForPour = targetLayer === 1 ? 41 : targetLayer === 16 ? 42 : -1;
            ctx.fillStyle = cutoutFill;
            for (const pr of liveBoard.plainRects || []) {
              if (pr.layer !== restrictLayerForPour && pr.layer !== 46) continue;
              const sa = worldToScreen(Math.min(pr.x1, pr.x2) - isolateMm, Math.max(pr.y1, pr.y2) + isolateMm);
              const sb = worldToScreen(Math.max(pr.x1, pr.x2) + isolateMm, Math.min(pr.y1, pr.y2) - isolateMm);
              ctx.fillRect(sa.sx, sa.sy, sb.sx - sa.sx, sb.sy - sa.sy);
            }
            for (const pc of liveBoard.plainCircles || []) {
              if (pc.layer !== restrictLayerForPour && pc.layer !== 46) continue;
              const sc = worldToScreen(pc.x, pc.y);
              ctx.beginPath();
              ctx.arc(sc.sx, sc.sy, (pc.radius + isolateMm) * camera.scale, 0, Math.PI * 2);
              ctx.fill();
            }
            for (const pp of liveBoard.plainPolygons || []) {
              if ((pp.layer !== restrictLayerForPour && pp.layer !== 46) || pp.vertices.length < 3) continue;
              ctx.beginPath();
              pp.vertices.forEach((v, idx) => {
                const sv = worldToScreen(v.x, v.y);
                if (idx === 0) ctx.moveTo(sv.sx, sv.sy);
                else ctx.lineTo(sv.sx, sv.sy);
              });
              ctx.closePath();
              ctx.fill();
            }
          }

          ctx.restore();

          ctx.beginPath();
          poly.vertices.forEach((v, idx) => {
            const sv = worldToScreen(v.x, v.y);
            if (idx === 0) ctx.moveTo(sv.sx, sv.sy);
            else ctx.lineTo(sv.sx, sv.sy);
          });
          ctx.closePath();
          ctx.strokeStyle = pourStrokeColor;
          ctx.lineWidth = 1.2;
          ctx.setLineDash([5, 3]);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
    }

    // 5. Routed Copper Traces across ALL layers 1..16 (with crisp selection glow, endpoint handles & Multi-Signal Isolation!)
    const groupedTraceSet = new Set(groupedTraces.map((t) => `${t.signal}::${t.wireId}`));

    for (const targetLayer of copperRenderOrder) {
      if (!isLayerVisible(targetLayer)) continue;
      const baseLayerAlpha = getLayerRenderAlpha(targetLayer);
      const layerCopperHex = getLayerColor(
        layerMap,
        targetLayer,
        targetLayer === 1 ? topCopperHex : targetLayer === 16 ? botCopperHex : '#22C55E'
      );
      for (const sig of liveBoard.signals) {
        const isoColor = isIsolating ? isolatedColorMap.get(sig.name) : undefined;
        const isSigHi = highlightedSignalName === sig.name;
        const baseColor = realisticPreview
          ? targetLayer === 1
            ? '#228B4E'
            : targetLayer === 16
            ? '#115733'
            : '#1B6E41'
          : layerCopperHex;

        ctx.save();
        ctx.globalAlpha = isIsolating ? (isoColor ? 1 : 0.08) : baseLayerAlpha;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (const tw of sig.wires) {
          if (tw.layer !== targetLayer || tw.layer === 19) continue;
          const isSingleSelected = selectedTrace?.signal === sig.name && selectedTrace?.wireId === tw.id;
          const isGroupSelected = groupedTraceSet.has(`${sig.name}::${tw.id}`);
          const pts = computeEagleArcPoints(tw.x1, tw.y1, tw.x2, tw.y2, tw.curve);
          const a = worldToScreen(tw.x1, tw.y1);
          const b = worldToScreen(tw.x2, tw.y2);
          const lineW = Math.max(1.8, tw.width * camera.scale);

          const strokeTracePath = () => {
            ctx.beginPath();
            pts.forEach((pt, idx) => {
              const sp = worldToScreen(pt.x, pt.y);
              if (idx === 0) ctx.moveTo(sp.sx, sp.sy);
              else ctx.lineTo(sp.sx, sp.sy);
            });
            ctx.stroke();
          };

          if (isoColor) {
            ctx.strokeStyle = hexToRgba(isoColor, 0.34);
            ctx.lineWidth = lineW + 7;
            strokeTracePath();
          } else if (isSingleSelected || isGroupSelected) {
            ctx.strokeStyle = isSingleSelected ? 'rgba(96, 165, 250, 0.45)' : 'rgba(56, 189, 248, 0.35)';
            ctx.lineWidth = lineW + 6;
            strokeTracePath();
          }

          ctx.strokeStyle = isSingleSelected
            ? '#FFFFFF'
            : isoColor
            ? isoColor
            : isGroupSelected
            ? '#38BDF8'
            : isSigHi
            ? '#FACC15'
            : baseColor;
          ctx.lineWidth = isSingleSelected || isoColor ? Math.max(2.6, lineW) : lineW;
          strokeTracePath();

          if (isoColor && lineW >= 2.2) {
            ctx.strokeStyle = hexToRgba(layerCopperHex, 0.72);
            ctx.lineWidth = Math.max(1, lineW * 0.36);
            strokeTracePath();
          }

          if (isSingleSelected) {
            ctx.fillStyle = '#0B1220';
            ctx.strokeStyle = '#60A5FA';
            ctx.lineWidth = 1.6;
            for (const pt of [a, b]) {
              ctx.beginPath();
              ctx.arc(pt.sx, pt.sy, 4, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }
          }
        }
        ctx.restore();
      }
    }

    // 6. Components (Footprints)
    const flipBoardLayer = (layer: number, mirrored?: boolean): number => {
      if (!mirrored) return layer;
      if (layer === 1) return 16;
      if (layer === 16) return 1;
      if (layer === 21) return 22;
      if (layer === 22) return 21;
      if (layer === 25) return 26;
      if (layer === 26) return 25;
      if (layer === 27) return 28;
      if (layer === 28) return 27;
      if (layer === 39) return 40;
      if (layer === 40) return 39;
      if (layer === 41) return 42;
      if (layer === 42) return 41;
      if (layer === 51) return 52;
      if (layer === 52) return 51;
      return layer;
    };

    const drawBoardText = (
      text: string,
      wx: number,
      wy: number,
      sizeMm: number,
      rotDeg: number,
      mirroredText: boolean,
      color: string,
      bold = false
    ) => {
      if (!text) return;
      const sc = worldToScreen(wx, wy);
      ctx.save();
      ctx.translate(sc.sx, sc.sy);
      ctx.rotate((-rotDeg * Math.PI) / 180);
      if (mirroredText) ctx.scale(-1, 1);
      ctx.fillStyle = color;
      const fontPx = Math.max(6.5, sizeMm * camera.scale * 0.95);
      ctx.font = `${bold ? '600' : '500'} ${fontPx}px "IBM Plex Mono", monospace`;
      ctx.fillText(text, 0, 0);
      ctx.restore();
    };

    const groupedSet = new Set(groupedEls);
    for (const el of liveBoard.elements) {
      const pkg = findPackage(libraries, el.library, el.packageName);
      const isSelected = selectedElementName === el.name;
      const isGrouped = groupedSet.has(el.name);
      const elConnectedToIso = isIsolating && isolatedElementSet.has(el.name);
      const elNonPadAlpha = isIsolating ? (elConnectedToIso ? 0.34 : 0.08) : 1;

      if (pkg) {
        // Two-pass SMD rendering: Layer 16 (Bottom) FIRST, Layer 1 (Top) ON TOP so double-sided edge connectors match EAGLE
        for (const targetSmdLayer of [16, 1]) {
          if (!isLayerVisible(targetSmdLayer)) continue;
          for (const smd of pkg.smds) {
            const effLayer = flipBoardLayer(smd.layer, el.mirrored);
            if (effLayer !== targetSmdLayer) continue;
            const smdSig = padToSignalMap.get(`${el.name}:${smd.name}`) || '';
            const smdIsoColor = isIsolating ? isolatedColorMap.get(smdSig) : undefined;
            const smdHi = !isIsolating && highlightedSignalName && smdSig === highlightedSignalName;
            const pt = transformPoint(smd.x, smd.y, el.x, el.y, el.rot, el.mirrored);
            const sc = worldToScreen(pt.x, pt.y);
            const effRot = el.rot + (el.mirrored ? -(smd.rot || 0) : smd.rot || 0);
            ctx.save();
            ctx.globalAlpha = isIsolating ? (smdIsoColor ? 1 : 0.09) : getLayerRenderAlpha(effLayer);
            ctx.translate(sc.sx, sc.sy);
            ctx.rotate((-effRot * Math.PI) / 180);
            const rw = smd.dx * camera.scale;
            const rh = smd.dy * camera.scale;
            if (smdIsoColor) {
              ctx.fillStyle = hexToRgba(smdIsoColor, 0.35);
              ctx.fillRect(-rw / 2 - 3, -rh / 2 - 3, rw + 6, rh + 6);
            }
            ctx.fillStyle = smdIsoColor
              ? smdIsoColor
              : realisticPreview
              ? '#D4AF37'
              : effLayer === 1
              ? topCopperHex
              : botCopperHex;
            ctx.fillRect(-rw / 2, -rh / 2, rw, rh);
            if (smdIsoColor || smdHi || isSelected || isGrouped) {
              ctx.strokeStyle = smdIsoColor ? '#FFFFFF' : smdHi ? '#FACC15' : isSelected ? '#60A5FA' : '#38BDF8';
              ctx.lineWidth = smdIsoColor ? 1.8 : 1.5;
              ctx.strokeRect(-rw / 2 - 1, -rh / 2 - 1, rw + 2, rh + 2);
            }
            ctx.restore();
          }
        }

        // Package Rectangles (e.g., tPlace / tDocu / tRestrict / bRestrict / vRestrict / Keepout / copper fills)
        for (const r of pkg.rects || []) {
          const effLayer = flipBoardLayer(r.layer, el.mirrored);
          if (!isLayerVisible(effLayer)) continue;
          const a = transformPoint(r.x1, r.y1, el.x, el.y, el.rot, el.mirrored);
          const b = transformPoint(r.x2, r.y2, el.x, el.y, el.rot, el.mirrored);
          const sa = worldToScreen(a.x, a.y);
          const sb = worldToScreen(b.x, b.y);
          const rx = Math.min(sa.sx, sb.sx);
          const ry = Math.min(sa.sy, sb.sy);
          const rw = Math.abs(sb.sx - sa.sx);
          const rh = Math.abs(sb.sy - sa.sy);
          ctx.save();
          ctx.globalAlpha = elNonPadAlpha;
          if ([39, 40, 41, 42, 43, 46].includes(effLayer)) {
            const st = getBoardPlainLayerStyle(effLayer);
            ctx.fillStyle = st.fill;
            ctx.fillRect(rx, ry, rw, rh);
            ctx.strokeStyle = st.stroke;
            ctx.lineWidth = 1;
            ctx.strokeRect(rx, ry, rw, rh);
          } else {
            ctx.fillStyle =
              effLayer === 1
                ? 'rgba(204, 41, 41, 0.7)'
                : effLayer === 16
                ? 'rgba(41, 82, 204, 0.7)'
                : effLayer === 22
                ? 'rgba(94, 163, 184, 0.45)'
                : effLayer === 51 || effLayer === 52
                ? 'rgba(148, 163, 184, 0.35)'
                : 'rgba(212, 216, 223, 0.55)';
            ctx.fillRect(rx, ry, rw, rh);
          }
          ctx.restore();
        }

        if (isLayerVisible(17)) {
          for (const pad of pkg.pads) {
            const padSig = padToSignalMap.get(`${el.name}:${pad.name}`) || '';
            const padIsoColor = isIsolating ? isolatedColorMap.get(padSig) : undefined;
            const padHi = !isIsolating && highlightedSignalName && padSig === highlightedSignalName;
            const pt = transformPoint(pad.x, pad.y, el.x, el.y, el.rot, el.mirrored);
            const sc = worldToScreen(pt.x, pt.y);
            const rOuter = (pad.diameter / 2) * camera.scale;
            const rDrill = (pad.drill / 2) * camera.scale;
            const padRot = el.rot + (el.mirrored ? -(pad.rot || 0) : pad.rot || 0);
            ctx.save();
            ctx.globalAlpha = isIsolating ? (padIsoColor ? 1 : 0.09) : getLayerRenderAlpha(17);
            ctx.translate(sc.sx, sc.sy);
            ctx.rotate((-padRot * Math.PI) / 180);
            if (padIsoColor) {
              ctx.strokeStyle = hexToRgba(padIsoColor, 0.65);
              ctx.lineWidth = 3;
              ctx.beginPath();
              ctx.arc(0, 0, rOuter + 3, 0, Math.PI * 2);
              ctx.stroke();
            }
            ctx.fillStyle = padIsoColor ? padIsoColor : padHi ? '#FACC15' : realisticPreview ? '#D4AF37' : padColorHex;
            if (pad.shape === 'square') {
              ctx.fillRect(-rOuter, -rOuter, rOuter * 2, rOuter * 2);
            } else if (pad.shape === 'long') {
              const halfLen = rOuter * 1.45;
              ctx.beginPath();
              ctx.arc(-halfLen + rOuter, 0, rOuter, Math.PI / 2, (3 * Math.PI) / 2);
              ctx.arc(halfLen - rOuter, 0, rOuter, -Math.PI / 2, Math.PI / 2);
              ctx.closePath();
              ctx.fill();
            } else {
              ctx.beginPath();
              ctx.arc(0, 0, rOuter, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.fillStyle = '#080B0F';
            ctx.beginPath();
            ctx.arc(0, 0, Math.max(1.1, rDrill), 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
        }

        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (const pw of pkg.wires) {
          const effLayer = flipBoardLayer(pw.layer, el.mirrored);
          if (!isLayerVisible(effLayer)) continue;
          const localPts = computeEagleArcPoints(pw.x1, pw.y1, pw.x2, pw.y2, pw.curve);
          ctx.save();
          ctx.globalAlpha = isIsolating ? elNonPadAlpha : getLayerRenderAlpha(effLayer);
          ctx.strokeStyle = isSelected
            ? '#60A5FA'
            : isGrouped
            ? '#38BDF8'
            : realisticPreview
            ? '#F8FAFC'
            : effLayer === 20
            ? getLayerColor(layerMap, 20, '#EAB308')
            : effLayer === 22
            ? bPlaceHex
            : effLayer === 51 || effLayer === 52
            ? getLayerColor(layerMap, effLayer, '#7C8798')
            : tPlaceHex;
          ctx.lineWidth = Math.max(1, pw.width * camera.scale);
          ctx.beginPath();
          localPts.forEach((lp, idx) => {
            const wp = transformPoint(lp.x, lp.y, el.x, el.y, el.rot, el.mirrored);
            const sp = worldToScreen(wp.x, wp.y);
            if (idx === 0) ctx.moveTo(sp.sx, sp.sy);
            else ctx.lineTo(sp.sx, sp.sy);
          });
          ctx.stroke();
          ctx.restore();
        }

        for (const c of pkg.circles) {
          const effLayer = flipBoardLayer(c.layer, el.mirrored);
          if (!isLayerVisible(effLayer)) continue;
          const pt = transformPoint(c.x, c.y, el.x, el.y, el.rot, el.mirrored);
          const sc = worldToScreen(pt.x, pt.y);
          ctx.save();
          ctx.globalAlpha = isIsolating ? elNonPadAlpha : getLayerRenderAlpha(effLayer);
          ctx.strokeStyle = realisticPreview
            ? '#F8FAFC'
            : effLayer === 22
            ? '#5EA3B8'
            : effLayer === 51 || effLayer === 52
            ? '#7C8798'
            : '#D4D8DF';
          ctx.lineWidth = Math.max(1, c.width * camera.scale);
          ctx.beginPath();
          ctx.arc(sc.sx, sc.sy, c.radius * camera.scale, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        // Package Silkscreen, Documentation, >NAME and >VALUE Texts (FRONT, BACK, P65_EDGE, HDF15 CONEC, etc.)
        const hasSmashedName = Boolean(el.smashed && el.attributes?.some((a) => a.name === 'NAME'));
        const hasSmashedValue = Boolean(el.smashed && el.attributes?.some((a) => a.name === 'VALUE'));
        let drewNamePlaceholder = false;

        for (const t of pkg.texts || []) {
          if (t.value === '>NAME') {
            drewNamePlaceholder = true;
            if (hasSmashedName) continue;
          }
          if (t.value === '>VALUE' && hasSmashedValue) continue;

          const effLayer = flipBoardLayer(t.layer, el.mirrored);
          if (!isLayerVisible(effLayer)) continue;

          const renderedText =
            t.value === '>NAME'
              ? el.locked
                ? `${el.name} [L]`
                : el.name
              : t.value === '>VALUE'
              ? el.value
              : t.value;
          if (!renderedText) continue;

          const tw = transformPoint(t.x, t.y, el.x, el.y, el.rot, el.mirrored);
          const textRot = el.rot + (el.mirrored ? -(t.rot || 0) : t.rot || 0);
          const isMirroredText = Boolean(el.mirrored) !== Boolean(t.mirrored);
          const textColor =
            t.value === '>NAME' && (isSelected || isGrouped)
              ? isSelected
                ? '#60A5FA'
                : '#38BDF8'
              : realisticPreview
              ? '#F8FAFC'
              : effLayer === 22 || effLayer === 26 || effLayer === 28
              ? '#5EA3B8'
              : effLayer === 51 || effLayer === 52
              ? '#94A3B8'
              : '#D4D8DF';

          ctx.save();
          ctx.globalAlpha = isIsolating ? elNonPadAlpha : getLayerRenderAlpha(effLayer);
          drawBoardText(
            renderedText,
            tw.x,
            tw.y,
            t.size || 1.27,
            textRot,
            isMirroredText,
            textColor,
            t.value === '>NAME'
          );
          if (!realisticPreview && !isIsolating && camera.scale >= 4.2 && (t.value === '>NAME' || t.value === '>VALUE')) {
            const tsc = worldToScreen(tw.x, tw.y);
            drawAnchorHandle(tsc.sx, tsc.sy, 'rgba(148, 163, 184, 0.6)', { size: 2.8, subtle: true });
          }
          ctx.restore();
        }

        // Render smashed attributes (e.g., independently positioned NAME / VALUE) with crisp movable anchor crosshairs!
        if (el.smashed && el.attributes) {
          for (const attr of el.attributes) {
            if (!isLayerVisible(attr.layer)) continue;
            const renderedText =
              attr.name === 'NAME'
                ? el.locked
                  ? `${el.name} [L]`
                  : el.name
                : attr.name === 'VALUE'
                ? el.value
                : '';
            if (!renderedText) continue;
            const isDraggingAttr =
              draggingBoardText?.kind === 'attribute' &&
              draggingBoardText.elementName === el.name &&
              draggingBoardText.attrName === attr.name;
            const ax = attr.x + (isDraggingAttr ? dragDelta.dx : 0);
            const ay = attr.y + (isDraggingAttr ? dragDelta.dy : 0);
            const attrColor = isDraggingAttr
              ? '#38BDF8'
              : attr.name === 'NAME' && (isSelected || isGrouped)
              ? isSelected
                ? '#60A5FA'
                : '#38BDF8'
              : realisticPreview
              ? '#F8FAFC'
              : attr.layer === 22 || attr.layer === 26 || attr.layer === 28
              ? '#5EA3B8'
              : '#D4D8DF';
            ctx.save();
            ctx.globalAlpha = isIsolating ? elNonPadAlpha : getLayerRenderAlpha(attr.layer);
            drawBoardText(
              renderedText,
              ax,
              ay,
              attr.size || 1.27,
              attr.rot || 0,
              Boolean(attr.mirrored),
              attrColor,
              attr.name === 'NAME'
            );
            ctx.restore();
            if (!realisticPreview && !isIsolating) {
              const asc = worldToScreen(ax, ay);
              const isHovAttr =
                hoveredAnchor?.kind === 'attribute' &&
                Math.hypot(hoveredAnchor.x - ax, hoveredAnchor.y - ay) < 0.15;
              drawAnchorHandle(asc.sx, asc.sy, isDraggingAttr ? '#38BDF8' : '#F59E0B', {
                selected: isDraggingAttr,
                hovered: isHovAttr,
                size: 4.5,
              });
            }
          }
        }

        // Fallback component name if footprint has no >NAME text placeholder
        if (!drewNamePlaceholder && !hasSmashedName) {
          const nameLayer = el.mirrored ? 26 : 25;
          if (isLayerVisible(nameLayer)) {
            const orig = worldToScreen(el.x, el.y);
            ctx.save();
            ctx.globalAlpha = isIsolating ? elNonPadAlpha : getLayerRenderAlpha(nameLayer);
            ctx.fillStyle = isSelected
              ? '#60A5FA'
              : isGrouped
              ? '#38BDF8'
              : realisticPreview
              ? '#F8FAFC'
              : el.mirrored
              ? '#7DD3FC'
              : '#CBD5E1';
            ctx.font = `600 ${Math.max(8, 1.05 * camera.scale)}px "IBM Plex Mono", monospace`;
            ctx.fillText(el.locked ? `${el.name} [L]` : el.name, orig.sx - 6, orig.sy - 4);
            ctx.restore();
          }
        }
      }

      if (isLayerVisible(23) && !realisticPreview) {
        const orig = worldToScreen(el.x, el.y);
        const isHovEl =
          hoveredAnchor?.kind === 'element' && Math.hypot(hoveredAnchor.x - el.x, hoveredAnchor.y - el.y) < 0.15;
        drawAnchorHandle(
          orig.sx,
          orig.sy,
          el.locked ? '#F59E0B' : isSelected ? '#60A5FA' : isGrouped ? '#38BDF8' : '#E2E8F0',
          {
            selected: isSelected || isGrouped || Boolean(el.locked),
            hovered: isHovEl,
            size: 5.5,
            alpha: isIsolating ? (elConnectedToIso ? 0.5 : 0.12) : 0.9,
          }
        );
      }
    }

    // 7. Vias (Round, Octagon, or Square)
    if (isLayerVisible(18)) {
      const baseViaAlpha = getLayerRenderAlpha(18);
      for (const sig of liveBoard.signals) {
        const isoColor = isIsolating ? isolatedColorMap.get(sig.name) : undefined;
        const isHi = highlightedSignalName === sig.name;
        ctx.save();
        ctx.globalAlpha = isIsolating ? (isoColor ? 1 : 0.08) : baseViaAlpha;
        for (const v of sig.vias) {
          const sc = worldToScreen(v.x, v.y);
          const rOuter = Math.max(3, (v.diameter / 2) * camera.scale);
          const rDrill = Math.max(1.3, (v.drill / 2) * camera.scale);
          if (isoColor) {
            ctx.strokeStyle = hexToRgba(isoColor, 0.7);
            ctx.lineWidth = 2.8;
            ctx.beginPath();
            ctx.arc(sc.sx, sc.sy, rOuter + 3, 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.fillStyle = isoColor ? isoColor : isHi ? '#FACC15' : realisticPreview ? '#D4AF37' : viaColorHex;
          if (v.shape === 'square') {
            ctx.fillRect(sc.sx - rOuter, sc.sy - rOuter, rOuter * 2, rOuter * 2);
          } else if (v.shape === 'octagon') {
            ctx.beginPath();
            for (let k = 0; k < 8; k++) {
              const ang = ((k * 45 + 22.5) * Math.PI) / 180;
              const px = sc.sx + rOuter * Math.cos(ang);
              const py = sc.sy + rOuter * Math.sin(ang);
              if (k === 0) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
            }
            ctx.closePath();
            ctx.fill();
          } else {
            ctx.beginPath();
            ctx.arc(sc.sx, sc.sy, rOuter, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.fillStyle = '#080B0F';
          ctx.beginPath();
          ctx.arc(sc.sx, sc.sy, rDrill, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    // 8. Mounting Holes
    if (isLayerVisible(45)) {
      ctx.save();
      if (isIsolating) ctx.globalAlpha = 0.22;
      for (const hole of liveBoard.holes) {
        const sc = worldToScreen(hole.x, hole.y);
        const r = (hole.drill / 2) * camera.scale;
        ctx.fillStyle = '#080B0F';
        ctx.beginPath();
        ctx.arc(sc.sx, sc.sy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = realisticPreview ? '#D4AF37' : '#E5E7EB';
        ctx.lineWidth = 1.4;
        ctx.stroke();
        if (!realisticPreview && !isIsolating) {
          drawAnchorHandle(sc.sx, sc.sy, 'rgba(229, 231, 235, 0.7)', { size: 4, subtle: true });
        }
      }
      ctx.restore();
    }

    // 9. Board Dimension Outline, Keepout / Restrict / Milling Zones & Plain Silkscreen
    const drawHatchedShape = (
      layer: number,
      bounds: { sx0: number; sy0: number; sx1: number; sy1: number },
      definePath: () => void,
      strokeWidthPx = 1.4
    ) => {
      const st = resolvePlainLayerStyle(layer);
      const alpha = getLayerRenderAlpha(layer);
      const minSx = Math.min(bounds.sx0, bounds.sx1);
      const maxSx = Math.max(bounds.sx0, bounds.sx1);
      const minSy = Math.min(bounds.sy0, bounds.sy1);
      const maxSy = Math.max(bounds.sy0, bounds.sy1);

      ctx.save();
      ctx.globalAlpha = alpha;
      definePath();
      ctx.fillStyle = st.fill;
      ctx.fill();

      if (st.hatch && maxSx - minSx > 3 && maxSy - minSy > 3) {
        ctx.clip();
        ctx.strokeStyle = st.stroke;
        ctx.globalAlpha = 0.52 * alpha;
        ctx.lineWidth = 1;
        const hatchGap = 7;
        const span = maxSx - minSx + (maxSy - minSy);
        ctx.beginPath();
        if (st.hatch === '/' || st.hatch === 'x') {
          for (let d = -span; d <= span; d += hatchGap) {
            ctx.moveTo(minSx + d, maxSy);
            ctx.lineTo(minSx + d + (maxSy - minSy), minSy);
          }
        }
        if (st.hatch === '\\' || st.hatch === 'x') {
          for (let d = -span; d <= span; d += hatchGap) {
            ctx.moveTo(minSx + d, minSy);
            ctx.lineTo(minSx + d + (maxSy - minSy), maxSy);
          }
        }
        ctx.stroke();
      }
      ctx.restore();

      ctx.save();
      ctx.globalAlpha = alpha;
      definePath();
      ctx.strokeStyle = st.stroke;
      ctx.lineWidth = strokeWidthPx;
      if (st.dashed) ctx.setLineDash([5, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    };

    // 9a. Plain Rectangles (tRestrict 41, bRestrict 42, vRestrict 43, tKeepout 39, bKeepout 40, Milling 46, etc.)
    if (!realisticPreview) {
      for (const pr of liveBoard.plainRects || []) {
        if (!isLayerVisible(pr.layer)) continue;
        const sa = worldToScreen(pr.x1, pr.y1);
        const sb = worldToScreen(pr.x2, pr.y2);
        const rx = Math.min(sa.sx, sb.sx);
        const ry = Math.min(sa.sy, sb.sy);
        const rw = Math.abs(sb.sx - sa.sx);
        const rh = Math.abs(sb.sy - sa.sy);
        drawHatchedShape(
          pr.layer,
          { sx0: rx, sy0: ry, sx1: rx + rw, sy1: ry + rh },
          () => {
            ctx.beginPath();
            ctx.rect(rx, ry, rw, rh);
          },
          1.4
        );
        if (rw > 42 && rh > 16) {
          const st = getBoardPlainLayerStyle(pr.layer);
          ctx.fillStyle = st.stroke;
          ctx.font = '600 9.5px "IBM Plex Mono", monospace';
          ctx.fillText(st.label, rx + 4, ry + 12);
        }
      }

      // 9b. Plain Polygons (Restrict / Keepout / Milling polygons)
      for (const pp of liveBoard.plainPolygons || []) {
        if (!isLayerVisible(pp.layer) || pp.vertices.length < 3) continue;
        const sPts = pp.vertices.map((v) => worldToScreen(v.x, v.y));
        const sx0 = Math.min(...sPts.map((p) => p.sx));
        const sx1 = Math.max(...sPts.map((p) => p.sx));
        const sy0 = Math.min(...sPts.map((p) => p.sy));
        const sy1 = Math.max(...sPts.map((p) => p.sy));
        drawHatchedShape(
          pp.layer,
          { sx0, sy0, sx1, sy1 },
          () => {
            ctx.beginPath();
            sPts.forEach((p, idx) => {
              if (idx === 0) ctx.moveTo(p.sx, p.sy);
              else ctx.lineTo(p.sx, p.sy);
            });
            ctx.closePath();
          },
          Math.max(1.3, (pp.width || 0.2) * camera.scale * 0.7)
        );
      }

      // 9c. Plain Circles (Dimension / Milling / Restrict / Keepout / Silkscreen circles)
      for (const pc of liveBoard.plainCircles || []) {
        if (!isLayerVisible(pc.layer)) continue;
        const sc = worldToScreen(pc.x, pc.y);
        const rPx = Math.max(2, pc.radius * camera.scale);
        if ([39, 40, 41, 42, 43, 46].includes(pc.layer)) {
          drawHatchedShape(
            pc.layer,
            { sx0: sc.sx - rPx, sy0: sc.sy - rPx, sx1: sc.sx + rPx, sy1: sc.sy + rPx },
            () => {
              ctx.beginPath();
              ctx.arc(sc.sx, sc.sy, rPx, 0, Math.PI * 2);
            },
            Math.max(1.3, (pc.width || 0.15) * camera.scale)
          );
        } else {
          const st = getBoardPlainLayerStyle(pc.layer);
          ctx.strokeStyle = st.stroke;
          ctx.lineWidth = Math.max(1.2, (pc.width || 0.15) * camera.scale);
          ctx.beginPath();
          ctx.arc(sc.sx, sc.sy, rPx, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }

    // 9d. Plain Wires (Layer 20 Dimension, 46 Milling, 41/42/43 Restrict, 39/40 Keepout, 21/22 Silkscreen, Custom layers)
    for (const pw of liveBoard.plainWires) {
      if (!isLayerVisible(pw.layer)) continue;
      if (realisticPreview && [39, 40, 41, 42, 43, 48, 49, 51, 52].includes(pw.layer)) continue;
      const pts = computeEagleArcPoints(pw.x1, pw.y1, pw.x2, pw.y2, pw.curve);
      const st = resolvePlainLayerStyle(pw.layer);
      ctx.save();
      ctx.globalAlpha = isIsolating
        ? pw.layer === 20
          ? 0.42
          : 0.08
        : getLayerRenderAlpha(pw.layer);
      ctx.strokeStyle = realisticPreview && (pw.layer === 21 || pw.layer === 22) ? '#F8FAFC' : st.stroke;
      ctx.lineWidth =
        pw.layer === 20 || pw.layer === 46
          ? Math.max(1.6, pw.width * camera.scale)
          : Math.max(1.2, pw.width * camera.scale);
      if (st.dashed) ctx.setLineDash([5, 3]);
      ctx.beginPath();
      pts.forEach((pt, idx) => {
        const sp = worldToScreen(pt.x, pt.y);
        if (idx === 0) ctx.moveTo(sp.sx, sp.sy);
        else ctx.lineTo(sp.sx, sp.sy);
      });
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    for (const pt of liveBoard.plainTexts) {
      if (!isLayerVisible(pt.layer)) continue;
      const isDraggingPt = draggingBoardText?.kind === 'plain' && draggingBoardText.textId === pt.id;
      const ptx = pt.x + (isDraggingPt ? dragDelta.dx : 0);
      const pty = pt.y + (isDraggingPt ? dragDelta.dy : 0);
      const color = isDraggingPt
        ? '#38BDF8'
        : realisticPreview
        ? '#F8FAFC'
        : pt.color ||
          getLayerColor(layerMap, pt.layer, pt.layer === 22 || pt.layer === 26 || pt.layer === 28 ? '#5EA3B8' : '#D4D8DF');
      const ptSc = worldToScreen(ptx, pty);
      ctx.save();
      ctx.globalAlpha = isIsolating ? 0.1 : getLayerRenderAlpha(pt.layer);
      renderRichTextCanvas(ctx, pt, ptSc.sx, ptSc.sy, {
        defaultColor: color,
        scale: camera.scale,
        minFontPx: 4,
        maxFontPx: 260,
      });
      ctx.restore();
      if (!realisticPreview && !isIsolating) {
        const isHovPt = hoveredAnchor?.kind === 'text' && Math.hypot(hoveredAnchor.x - ptx, hoveredAnchor.y - pty) < 0.15;
        drawAnchorHandle(ptSc.sx, ptSc.sy, isDraggingPt ? '#38BDF8' : '#F59E0B', {
          selected: isDraggingPt,
          hovered: isHovPt,
          size: 4.8,
        });
      }
    }

    // 10. Golden Unrouted Airwires
    if (isLayerVisible(19) && !realisticPreview) {
      const baseAirAlpha = getLayerRenderAlpha(19);
      for (const aw of airwires) {
        const isoColor = isIsolating ? isolatedColorMap.get(aw.signal) : undefined;
        const isHi = highlightedSignalName === aw.signal;
        const a = worldToScreen(aw.x1, aw.y1);
        const b = worldToScreen(aw.x2, aw.y2);
        ctx.save();
        ctx.globalAlpha = isIsolating ? (isoColor ? 1 : 0.05) : baseAirAlpha;
        ctx.strokeStyle = isoColor ? isoColor : isHi ? '#FEF08A' : airwireColorHex;
        ctx.lineWidth = isoColor ? 2.2 : isHi ? 2 : 1.15;
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 11. Live Bend-Aware Copper Route Preview
    const activeRouteColor = getLayerColor(layerMap, routingLayer, routingLayer === 1 ? '#EF4444' : '#3B82F6');
    if (activeTool === 'route' && routeStart) {
      const pts = computeBendPoints(routeStart.x, routeStart.y, mouseWorld.x, mouseWorld.y, bendStyle);
      ctx.strokeStyle = activeRouteColor;
      ctx.lineWidth = Math.max(2.2, traceWidthMm * camera.scale);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      pts.forEach((p, idx) => {
        const sp = worldToScreen(p.x, p.y);
        if (idx === 0) ctx.moveTo(sp.sx, sp.sy);
        else ctx.lineTo(sp.sx, sp.sy);
      });
      ctx.stroke();
    }

    // 12. Live Polygon Pour OR Keepout/Restrict Polygon Preview
    if (activeTool === 'polygon' && polyPoints.length > 0) {
      const zoneStyle = getBoardPlainLayerStyle(drawLayer);
      const pourColor = getLayerColor(layerMap, polygonConfig.layer || routingLayer, activeRouteColor);
      ctx.strokeStyle = polygonDrawMode === 'zone' ? zoneStyle.stroke : pourColor;
      ctx.fillStyle = polygonDrawMode === 'zone' ? zoneStyle.fill : hexToRgba(pourColor, 0.16);
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      polyPoints.forEach((pt, idx) => {
        const sp = worldToScreen(pt.x, pt.y);
        if (idx === 0) ctx.moveTo(sp.sx, sp.sy);
        else ctx.lineTo(sp.sx, sp.sy);
      });
      const curS = worldToScreen(mouseWorld.x, mouseWorld.y);
      ctx.lineTo(curS.sx, curS.sy);
      ctx.stroke();
      if (polyPoints.length >= 2) ctx.fill();
      ctx.setLineDash([]);
    }

    // 13. Live Board Line / Wire Preview (colored by active drawLayer: Dimension, Restrict, Keepout, Silkscreen)
    if (activeTool === 'wire' && wireStart) {
      const pts = computeBendPoints(wireStart.x, wireStart.y, mouseWorld.x, mouseWorld.y, bendStyle);
      const st = getBoardPlainLayerStyle(drawLayer);
      ctx.strokeStyle = st.stroke;
      ctx.lineWidth = Math.max(1.8, drawLineWidthMm * camera.scale);
      ctx.setLineDash([5, 3]);
      ctx.beginPath();
      pts.forEach((p, idx) => {
        const sp = worldToScreen(p.x, p.y);
        if (idx === 0) ctx.moveTo(sp.sx, sp.sy);
        else ctx.lineTo(sp.sx, sp.sy);
      });
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 13b. Live Rectangle / Keepout Zone Preview
    if (activeTool === 'rect' && rectStart) {
      const a = worldToScreen(rectStart.x, rectStart.y);
      const b = worldToScreen(mouseWorld.x, mouseWorld.y);
      const rx = Math.min(a.sx, b.sx);
      const ry = Math.min(a.sy, b.sy);
      const rw = Math.abs(b.sx - a.sx);
      const rh = Math.abs(b.sy - a.sy);
      const st = getBoardPlainLayerStyle(drawLayer);
      drawHatchedShape(
        drawLayer,
        { sx0: rx, sy0: ry, sx1: rx + rw, sy1: ry + rh },
        () => {
          ctx.beginPath();
          ctx.rect(rx, ry, rw, rh);
        },
        1.8
      );
      const wMm = Math.abs(mouseWorld.x - rectStart.x).toFixed(2);
      const hMm = Math.abs(mouseWorld.y - rectStart.y).toFixed(2);
      const tag = `${st.label} · ${wMm} × ${hMm} mm`;
      ctx.font = '600 10px "IBM Plex Mono", monospace';
      const tw = ctx.measureText(tag).width;
      ctx.fillStyle = 'rgba(15, 19, 26, 0.92)';
      ctx.fillRect(rx, Math.max(4, ry - 18), tw + 10, 16);
      ctx.fillStyle = st.stroke;
      ctx.fillText(tag, rx + 5, Math.max(15, ry - 7));
    }

    // 13c. Live Circle Preview
    if (activeTool === 'circle' && circleCenter) {
      const c = worldToScreen(circleCenter.x, circleCenter.y);
      const radiusMm = Math.hypot(mouseWorld.x - circleCenter.x, mouseWorld.y - circleCenter.y);
      const rPx = Math.max(2, radiusMm * camera.scale);
      const st = getBoardPlainLayerStyle(drawLayer);
      drawHatchedShape(
        drawLayer,
        { sx0: c.sx - rPx, sy0: c.sy - rPx, sx1: c.sx + rPx, sy1: c.sy + rPx },
        () => {
          ctx.beginPath();
          ctx.arc(c.sx, c.sy, rPx, 0, Math.PI * 2);
        },
        1.8
      );
      const tag = `${st.label} · R=${radiusMm.toFixed(2)} mm (⌀${(radiusMm * 2).toFixed(2)})`;
      ctx.font = '600 10px "IBM Plex Mono", monospace';
      const tw = ctx.measureText(tag).width;
      ctx.fillStyle = 'rgba(15, 19, 26, 0.92)';
      ctx.fillRect(c.sx - tw / 2 - 5, Math.max(4, c.sy - rPx - 20), tw + 10, 16);
      ctx.fillStyle = st.stroke;
      ctx.fillText(tag, c.sx - tw / 2, Math.max(15, c.sy - rPx - 9));
    }

    // 14. AutoCAD-Style Window (Blue Solid, L->R) vs Crossing (Green Dashed, R->L) Selection Box
    if (groupBoxStart && groupBoxEnd) {
      const isCrossing = groupBoxEnd.x < groupBoxStart.x;
      const a = worldToScreen(groupBoxStart.x, groupBoxStart.y);
      const b = worldToScreen(groupBoxEnd.x, groupBoxEnd.y);
      const x = Math.min(a.sx, b.sx);
      const y = Math.min(a.sy, b.sy);
      const bw = Math.abs(b.sx - a.sx);
      const bh = Math.abs(b.sy - a.sy);

      ctx.fillStyle = isCrossing ? 'rgba(34, 197, 94, 0.17)' : 'rgba(59, 130, 246, 0.18)';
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
        ctx.fillStyle = isCrossing ? 'rgba(20, 83, 45, 0.94)' : 'rgba(30, 58, 138, 0.94)';
        ctx.fillRect(x, Math.max(4, y - 18), tw + 10, 16);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(modeText, x + 5, Math.max(15, y - 7));
      }
    }

    // 14b. Zoom Window / Marquee Loupe Overlay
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
        const wMm = Math.abs(zoomBoxEnd.x - zoomBoxStart.x).toFixed(2);
        const hMm = Math.abs(zoomBoxEnd.y - zoomBoxStart.y).toFixed(2);
        const zoomTag = `LUPA: ${wMm} × ${hMm} mm · Přiblížit na celé okno`;
        ctx.font = '600 10px "IBM Plex Mono", monospace';
        const tw = ctx.measureText(zoomTag).width;
        ctx.fillStyle = 'rgba(15, 19, 26, 0.94)';
        ctx.fillRect(x, Math.max(4, y - 19), tw + 10, 17);
        ctx.strokeStyle = '#FACC15';
        ctx.lineWidth = 1;
        ctx.strokeRect(x, Math.max(4, y - 19), tw + 10, 17);
        ctx.fillStyle = '#FDE047';
        ctx.fillText(zoomTag, x + 5, Math.max(15, y - 7));
      }
    }

    // 15. Measure Caliper Overlay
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
      ctx.fillStyle = 'rgba(15, 19, 26, 0.94)';
      ctx.fillRect(mx - tw / 2 - 6, my - 13, tw + 12, 19);
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 1;
      ctx.strokeRect(mx - tw / 2 - 6, my - 13, tw + 12, 19);
      ctx.fillStyle = '#FDE68A';
      ctx.fillText(label, mx - tw / 2, my);
    }

    // 16. DRC Violations Overlay
    for (const v of drcViolations) {
      if (typeof v.x !== 'number' || typeof v.y !== 'number') continue;
      const sc = worldToScreen(v.x, v.y);
      ctx.strokeStyle = v.severity === 'error' ? '#EF4444' : '#F59E0B';
      ctx.lineWidth = 2;
      ctx.strokeRect(sc.sx - 7, sc.sy - 7, 14, 14);
      ctx.beginPath();
      ctx.moveTo(sc.sx - 7, sc.sy - 7);
      ctx.lineTo(sc.sx + 7, sc.sy + 7);
      ctx.moveTo(sc.sx + 7, sc.sy - 7);
      ctx.lineTo(sc.sx - 7, sc.sy + 7);
      ctx.stroke();
    }

    // 16b. Anchor hover target ring is already drawn directly on the anchor; rich info is shown via CanvasHoverCard overlay.
    // 17. Cursor Crosshair
    if (!realisticPreview) {
      const c = worldToScreen(mouseWorld.x, mouseWorld.y);
      ctx.strokeStyle = altPressed ? 'rgba(245, 158, 11, 0.48)' : 'rgba(226, 232, 240, 0.22)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(c.sx, 0);
      ctx.lineTo(c.sx, h);
      ctx.moveTo(0, c.sy);
      ctx.lineTo(w, c.sy);
      ctx.stroke();
    }
  }, [
    liveBoard,
    libraries,
    layers,
    camera,
    mouseWorld,
    selectedElementName,
    selectedTrace,
    highlightedSignalName,
    isolatedSignals,
    isolateModeActive,
    draggingBoardText,
    dragDelta,
    hoveredAnchor,
    airwires,
    padSignals,
    activeTool,
    routeStart,
    polyPoints,
    wireStart,
    rectStart,
    circleCenter,
    drawLayer,
    drawLineWidthMm,
    polygonDrawMode,
    measurePts,
    groupBoxStart,
    groupBoxEnd,
    zoomBoxStart,
    zoomBoxEnd,
    groupedEls,
    groupedTraces,
    bendStyle,
    routingLayer,
    traceWidthMm,
    drcViolations,
    realisticPreview,
    dimInactiveLayers,
    soloLayerNum,
    baseGrid,
    altPressed,
  ]);

  const findNearestElement = (wx: number, wy: number) => {
    let best: { name: string; dist: number; locked?: boolean } | null = null;
    for (const el of liveBoard.elements) {
      const sideLayer = el.mirrored ? 16 : 1;
      const bbox = getBoardElementBBox(el, libraries);
      const pad = 0.6;
      if (wx >= bbox.minX - pad && wx <= bbox.maxX + pad && wy >= bbox.minY - pad && wy <= bbox.maxY + pad) {
        const d = Math.hypot(el.x - wx, el.y - wy);
        if (!best || d < best.dist) {
          best = { name: el.name, dist: d, locked: Boolean(el.locked || isLayerLocked(sideLayer)) };
        }
      }
    }
    return best;
  };

  const findNearestPad = (wx: number, wy: number) => {
    let best: ((typeof padSignals)[number] & { dist: number }) | null = null;
    for (const p of padSignals) {
      const d = Math.hypot(p.x - wx, p.y - wy);
      if (d < 1.8 && (!best || d < best.dist)) {
        best = { ...p, dist: d };
      }
    }
    return best;
  };

  const findNearestTrace = (wx: number, wy: number) => {
    let best: {
      signal: string;
      wireId: string;
      layer: number;
      width: number;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      dist: number;
    } | null = null;
    const tol = Math.max(0.95, 9 / camera.scale);
    for (const sig of liveBoard.signals) {
      for (const w of sig.wires) {
        if (!isLayerVisible(w.layer)) continue;
        const dx = w.x2 - w.x1;
        const dy = w.y2 - w.y1;
        const lenSq = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((wx - w.x1) * dx + (wy - w.y1) * dy) / lenSq));
        const px = w.x1 + t * dx;
        const py = w.y1 + t * dy;
        const d = Math.hypot(wx - px, wy - py);
        if (d < Math.max(tol, w.width * 0.75) && (!best || d < best.dist)) {
          best = {
            signal: sig.name,
            wireId: w.id,
            layer: w.layer,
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
    return best;
  };

  const findNearestPlainShape = (
    wx: number,
    wy: number
  ): { kind: 'wire' | 'rect' | 'circle' | 'polygon'; id: string; layer: number; dist: number } | null => {
    const tol = Math.max(0.8, 8 / camera.scale);
    let best: { kind: 'wire' | 'rect' | 'circle' | 'polygon'; id: string; layer: number; dist: number } | null = null;

    // 1. Plain wires (Dimension, Milling, Restrict, Silkscreen)
    for (const pw of liveBoard.plainWires) {
      if (!isLayerVisible(pw.layer)) continue;
      const dx = pw.x2 - pw.x1;
      const dy = pw.y2 - pw.y1;
      const lenSq = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((wx - pw.x1) * dx + (wy - pw.y1) * dy) / lenSq));
      const d = Math.hypot(wx - (pw.x1 + t * dx), wy - (pw.y1 + t * dy));
      if (d < tol && (!best || d < best.dist)) {
        best = { kind: 'wire', id: pw.id, layer: pw.layer, dist: d };
      }
    }

    // 2. Plain circles
    for (let i = 0; i < (liveBoard.plainCircles || []).length; i++) {
      const pc = liveBoard.plainCircles![i];
      if (!isLayerVisible(pc.layer)) continue;
      const dCenter = Math.hypot(wx - pc.x, wy - pc.y);
      const dEdge = Math.abs(dCenter - pc.radius);
      const hit = dEdge < tol || ([39, 40, 41, 42, 43, 46].includes(pc.layer) && dCenter <= pc.radius);
      if (hit && (!best || dEdge < best.dist)) {
        best = { kind: 'circle', id: pc.id || `bpc_${i}`, layer: pc.layer, dist: Math.min(dEdge, 0.5) };
      }
    }

    // 3. Plain rects (click border or interior!)
    for (let i = 0; i < (liveBoard.plainRects || []).length; i++) {
      const pr = liveBoard.plainRects![i];
      if (!isLayerVisible(pr.layer)) continue;
      const minX = Math.min(pr.x1, pr.x2);
      const maxX = Math.max(pr.x1, pr.x2);
      const minY = Math.min(pr.y1, pr.y2);
      const maxY = Math.max(pr.y1, pr.y2);
      if (wx >= minX - tol && wx <= maxX + tol && wy >= minY - tol && wy <= maxY + tol) {
        const dBorder = Math.min(Math.abs(wx - minX), Math.abs(wx - maxX), Math.abs(wy - minY), Math.abs(wy - maxY));
        const d = wx >= minX && wx <= maxX && wy >= minY && wy <= maxY ? Math.min(dBorder, 0.4) : dBorder;
        if (!best || d < best.dist) {
          best = { kind: 'rect', id: pr.id || `bpr_${i}`, layer: pr.layer, dist: d };
        }
      }
    }

    // 4. Plain polygons
    for (const pp of liveBoard.plainPolygons || []) {
      if (!isLayerVisible(pp.layer) || pp.vertices.length < 3) continue;
      let inside = false;
      for (let i = 0, j = pp.vertices.length - 1; i < pp.vertices.length; j = i++) {
        const xi = pp.vertices[i].x;
        const yi = pp.vertices[i].y;
        const xj = pp.vertices[j].x;
        const yj = pp.vertices[j].y;
        const intersect = yi > wy !== yj > wy && wx < ((xj - xi) * (wy - yi)) / (yj - yi + 1e-12) + xi;
        if (intersect) inside = !inside;
      }
      if (inside && (!best || 0.45 < best.dist)) {
        best = { kind: 'polygon', id: pp.id, layer: pp.layer, dist: 0.45 };
      }
    }

    return best;
  };

  const findNearestBoardText = (
    wx: number,
    wy: number
  ): { target: SelectedBoardText; x: number; y: number; label: string; layer: number; dist: number } | null => {
    const tol = Math.max(1.2, 13 / camera.scale);
    let best: { target: SelectedBoardText; x: number; y: number; label: string; layer: number; dist: number } | null =
      null;

    for (const pt of liveBoard.plainTexts) {
      if (!isLayerVisible(pt.layer)) continue;
      const dAnchor = Math.hypot(pt.x - wx, pt.y - wy);
      const box = estimateRichTextHitBoxMm(pt);
      const inside =
        wx >= pt.x + box.minX - 0.8 &&
        wx <= pt.x + box.maxX + 0.8 &&
        wy >= pt.y + box.minY - 0.8 &&
        wy <= pt.y + box.maxY + 0.8;
      const d = inside ? Math.min(dAnchor, tol * 0.45) : dAnchor;
      if ((d < tol || inside) && (!best || d < best.dist)) {
        const firstLine = (pt.value || '').split('\n')[0] || '';
        const lineCount = (pt.value || '').split('\n').length;
        best = {
          target: { kind: 'plain', textId: pt.id },
          x: pt.x,
          y: pt.y,
          label: lineCount > 1 ? `${firstLine} (+${lineCount - 1} ř.)` : firstLine,
          layer: pt.layer,
          dist: d,
        };
      }
    }

    for (const el of liveBoard.elements) {
      if (!el.smashed || !el.attributes) continue;
      for (const attr of el.attributes) {
        if (!isLayerVisible(attr.layer)) continue;
        const d = Math.hypot(attr.x - wx, attr.y - wy);
        if (d < tol && (!best || d < best.dist)) {
          best = {
            target: { kind: 'attribute', elementName: el.name, attrName: attr.name },
            x: attr.x,
            y: attr.y,
            label: `${el.name} >${attr.name}`,
            layer: attr.layer,
            dist: d,
          };
        }
      }
    }

    return best;
  };

  const findNearestVia = (wx: number, wy: number) => {
    const tol = Math.max(1.0, 10 / camera.scale);
    let best: { signal: string; x: number; y: number; drill: number; diameter: number; extent: string; dist: number } | null = null;
    for (const sig of liveBoard.signals) {
      for (const v of sig.vias) {
        const d = Math.hypot(v.x - wx, v.y - wy);
        if (d < Math.max(tol, v.diameter * 0.75) && (!best || d < best.dist)) {
          best = {
            signal: sig.name,
            x: v.x,
            y: v.y,
            drill: v.drill,
            diameter: v.diameter,
            extent: v.extent || '1-16',
            dist: d,
          };
        }
      }
    }
    return best;
  };

  const findNearestAirwire = (wx: number, wy: number) => {
    const tol = Math.max(0.95, 9 / camera.scale);
    let best: { signal: string; x1: number; y1: number; x2: number; y2: number; dist: number } | null = null;
    for (const aw of airwires) {
      const dx = aw.x2 - aw.x1;
      const dy = aw.y2 - aw.y1;
      const lenSq = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((wx - aw.x1) * dx + (wy - aw.y1) * dy) / lenSq));
      const d = Math.hypot(wx - (aw.x1 + t * dx), wy - (aw.y1 + t * dy));
      if (d < tol && (!best || d < best.dist)) {
        best = { signal: aw.signal, x1: aw.x1, y1: aw.y1, x2: aw.x2, y2: aw.y2, dist: d };
      }
    }
    return best;
  };

  const findNearestAnchor = (wx: number, wy: number) => {
    const textHit = findNearestBoardText(wx, wy);
    const tol = Math.max(1.4, 14 / camera.scale);
    let best: { x: number; y: number; label: string; kind: 'element' | 'text' | 'attribute'; dist: number } | null =
      textHit
        ? {
            x: textHit.x,
            y: textHit.y,
            label: textHit.label,
            kind: textHit.target.kind === 'plain' ? 'text' : 'attribute',
            dist: textHit.dist,
          }
        : null;

    for (const el of liveBoard.elements) {
      const d = Math.hypot(el.x - wx, el.y - wy);
      if (d < tol && (!best || d < best.dist)) {
        best = { x: el.x, y: el.y, label: el.name, kind: 'element', dist: d };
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
    const padSnap = activeTool === 'route' ? findNearestPad(raw.wx, raw.wy) : null;
    const snappedX = padSnap ? padSnap.x : snapToGrid(raw.wx, effectiveGrid);
    const snappedY = padSnap ? padSnap.y : snapToGrid(raw.wy, effectiveGrid);

    setMouseWorld({ x: snappedX, y: snappedY });
    onCursorMove(snappedX, snappedY);

    if ((draggingEls.length > 0 || draggingTraces.length > 0 || draggingBoardText) && dragOriginWorld) {
      setDragDelta({
        dx: snappedX - dragOriginWorld.x,
        dy: snappedY - dragOriginWorld.y,
      });
      setHoverCard(null);
    } else if (activeTool !== 'pan' && activeTool !== 'zoom' && !contextMenu) {
      const anc = findNearestAnchor(raw.wx, raw.wy);
      setHoveredAnchor((prev) => {
        if (!anc && !prev) return prev;
        if (anc && prev && anc.kind === prev.kind && anc.label === prev.label && anc.x === prev.x && anc.y === prev.y) {
          return prev;
        }
        return anc;
      });

      // Compute rich EAGLE-style hover readout for traces, vias, pads, components, airwires & texts
      const hTrace = findNearestTrace(raw.wx, raw.wy);
      const hVia = findNearestVia(raw.wx, raw.wy);
      const hPad = findNearestPad(raw.wx, raw.wy);
      const hText = findNearestBoardText(raw.wx, raw.wy);
      const hEl = findNearestElement(raw.wx, raw.wy);
      const hAirwire = findNearestAirwire(raw.wx, raw.wy);

      let nextCard: HoverCardInfo | null = null;

      if (hTrace && (!hVia || hTrace.dist <= hVia.dist) && (!hPad || hTrace.dist < 0.7)) {
        const sigObj = project.board.signals.find((s) => s.name === hTrace.signal);
        const rules = resolveSignalRules(project, hTrace.signal, routeConfig);
        const segLen = Math.hypot(hTrace.x2 - hTrace.x1, hTrace.y2 - hTrace.y1);
        const totalLen = computeSignalCopperLengthMm(sigObj);
        const traceLayerHex = getLayerColor(layerMap, hTrace.layer, hTrace.layer === 1 ? '#EF4444' : '#3B82F6');
        const tags: HoverCardTag[] = [
          {
            text: getCopperLayerName(hTrace.layer),
            tone: hTrace.layer === 1 ? 'red' : hTrace.layer === 16 ? 'blue' : 'emerald',
          },
          { text: `Class: ${rules.netClassName}`, tone: 'slate' },
        ];
        if (rules.noRightAngles) tags.push({ text: 'Bez 90°', tone: 'emerald' });
        if (rules.routingLayers && rules.routingLayers.length > 0) {
          tags.push({
            text: `Vrstvy: ${rules.routingLayers.map((l) => `L${l}`).join(',')}`,
            tone: 'amber',
          });
        } else if (rules.allowedLayers !== 'both') {
          tags.push({ text: rules.allowedLayers === 'top' ? 'Jen Top' : 'Jen Bot', tone: 'amber' });
        }
        if (rules.diffPair) tags.push({ text: `Diff: ${rules.diffPair.name}`, tone: 'sky' });
        nextCard = {
          sx,
          sy,
          kindBadge: 'TRASA',
          badgeColor: traceLayerHex,
          title: hTrace.signal,
          subtitle: `${hTrace.width.toFixed(3)} mm`,
          tags,
          rows: [
            { label: 'Signál (NET)', value: hTrace.signal, accent: true },
            {
              label: 'Šířka',
              value: `${hTrace.width.toFixed(3)} mm (${(hTrace.width / 0.0254).toFixed(1)} mil)`,
            },
            {
              label: 'Délka úseku / celkem',
              value: `${segLen.toFixed(2)} mm / ${totalLen.toFixed(2)} mm`,
            },
            {
              label: 'Prokovy / Segmenty',
              value: `${sigObj?.vias.length ?? 0}× via · ${sigObj?.wires.length ?? 0}× seg`,
            },
            {
              label: 'Úsek',
              value: `(${hTrace.x1.toFixed(1)}, ${hTrace.y1.toFixed(1)}) → (${hTrace.x2.toFixed(1)}, ${hTrace.y2.toFixed(1)})`,
            },
          ],
          footerHint: 'Pravý klik = přejmenovat / šířka / vrstva · Ctrl+klik = izolovat',
        };
      } else if (hVia) {
        nextCard = {
          sx,
          sy,
          kindBadge: 'VIA',
          badgeColor: '#22C55E',
          title: hVia.signal,
          subtitle: `Vrstvy ${hVia.extent}`,
          rows: [
            { label: 'Signál', value: hVia.signal, accent: true },
            { label: 'Vrtání / Průměr', value: `${hVia.drill.toFixed(2)} / ${hVia.diameter.toFixed(2)} mm` },
            { label: 'Pozice', value: `X ${hVia.x.toFixed(2)}, Y ${hVia.y.toFixed(2)} mm` },
          ],
          footerHint: 'Ctrl+klik = izolovat signál',
        };
      } else if (hPad && hPad.dist < Math.max(1.2, Math.max(hPad.rx, hPad.ry) + 0.35)) {
        const padLayerTxt = hPad.isThroughHole
          ? 'THT (1-16)'
          : hPad.smdLayer === 16
          ? '16 Bottom SMD'
          : '1 Top SMD';
        nextCard = {
          sx,
          sy,
          kindBadge: hPad.isThroughHole ? 'PAD' : 'SMD',
          badgeColor: hPad.isThroughHole ? '#22C55E' : hPad.smdLayer === 16 ? '#3B82F6' : '#EF4444',
          title: `${hPad.element}.${hPad.pad}`,
          subtitle: padLayerTxt,
          rows: [
            { label: 'Signál', value: hPad.signal || '(nepřipojeno)', accent: Boolean(hPad.signal) },
            { label: 'Rozměr', value: `${(hPad.rx * 2).toFixed(2)} × ${(hPad.ry * 2).toFixed(2)} mm` },
            { label: 'Pozice', value: `X ${hPad.x.toFixed(2)}, Y ${hPad.y.toFixed(2)} mm` },
          ],
          footerHint: hPad.signal ? 'Ctrl+klik = izolovat signál · Klik = vybrat' : 'Součástka ' + hPad.element,
        };
      } else if (hText && hText.dist < Math.max(1.4, 14 / camera.scale)) {
        const layerObj = layerMap.get(hText.layer);
        nextCard = {
          sx,
          sy,
          kindBadge: hText.target.kind === 'plain' ? 'TEXT' : 'ATRIBUT',
          badgeColor: '#38BDF8',
          title: hText.label,
          subtitle: `${hText.layer} ${layerObj?.name || ''}`,
          rows: [
            { label: 'Vrstva', value: `${hText.layer} ${layerObj?.name || ''}` },
            { label: 'Anchor (+)', value: `X ${hText.x.toFixed(2)}, Y ${hText.y.toFixed(2)} mm` },
          ],
          footerHint: 'MOVE = přesunout za anchor (+) · Pravý klik při tažení = otočit 90°',
        };
      } else if (hEl) {
        const elObj = liveBoard.elements.find((item) => item.name === hEl.name);
        if (elObj) {
          const pkg = findPackage(libraries, elObj.library, elObj.packageName);
          const padCount = (pkg?.smds.length || 0) + (pkg?.pads.length || 0);
          const connectedSigs = Array.from(
            new Set(
              project.board.signals
                .filter((s) => s.contactrefs.some((c) => c.element === elObj.name))
                .map((s) => s.name)
            )
          );
          const sigPreview =
            connectedSigs.length > 0
              ? connectedSigs.slice(0, 4).join(', ') +
                (connectedSigs.length > 4 ? ` (+${connectedSigs.length - 4})` : '')
              : 'žádné signály';
          const tags: HoverCardTag[] = [
            { text: elObj.mirrored ? 'Bottom (M)' : 'Top', tone: elObj.mirrored ? 'blue' : 'red' },
            { text: `${elObj.rot}°`, tone: 'slate' },
          ];
          if (elObj.locked) tags.push({ text: 'Zamčeno', tone: 'amber' });
          if (elObj.smashed) tags.push({ text: 'Smashed', tone: 'sky' });
          nextCard = {
            sx,
            sy,
            kindBadge: 'SOUČÁSTKA',
            badgeColor: '#38BDF8',
            title: elObj.name,
            subtitle: elObj.value || elObj.packageName,
            tags,
            rows: [
              { label: 'Hodnota (VALUE)', value: elObj.value || '—', accent: true },
              { label: 'Pouzdro', value: elObj.packageName },
              { label: 'Knihovna', value: `${elObj.library}.lbr` },
              { label: 'Pozice', value: `X ${elObj.x.toFixed(2)}, Y ${elObj.y.toFixed(2)} mm` },
              { label: `Pady (${padCount})`, value: sigPreview },
            ],
            footerHint: 'Klik = Inspector · Pravý klik = Name / Value / Smash / Mirror',
          };
        }
      } else if (hAirwire) {
        const distMm = Math.hypot(hAirwire.x2 - hAirwire.x1, hAirwire.y2 - hAirwire.y1);
        nextCard = {
          sx,
          sy,
          kindBadge: 'AIRWIRE',
          badgeColor: '#FACC15',
          title: hAirwire.signal,
          subtitle: `${distMm.toFixed(2)} mm`,
          rows: [
            { label: 'Signál', value: hAirwire.signal, accent: true },
            { label: 'Nepropojená délka', value: `${distMm.toFixed(2)} mm` },
            {
              label: 'Trasa',
              value: `(${hAirwire.x1.toFixed(1)}, ${hAirwire.y1.toFixed(1)}) → (${hAirwire.x2.toFixed(1)}, ${hAirwire.y2.toFixed(1)})`,
            },
          ],
          footerHint: 'ROUTE (U) = naroutovat · Ctrl+klik = izolovat signál',
        };
      } else {
        const hPlain = findNearestPlainShape(raw.wx, raw.wy);
        if (hPlain) {
          const st = resolvePlainLayerStyle(hPlain.layer);
          const kindLabel =
            hPlain.kind === 'wire'
              ? 'Čára'
              : hPlain.kind === 'rect'
              ? 'Obdélník / Zóna'
              : hPlain.kind === 'circle'
              ? 'Kružnice'
              : 'Polygon';
          nextCard = {
            sx,
            sy,
            kindBadge: kindLabel.toUpperCase(),
            badgeColor: st.stroke,
            title: st.label,
            rows: [
              { label: 'Vrstva', value: st.label },
              { label: 'Typ objektu', value: kindLabel },
            ],
            footerHint: 'Pravý klik = změnit vrstvu nebo smazat',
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
        const nextScale = Math.max(1.0, Math.min(120, camera.scale / 1.45));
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
      if (draggingBoardText) {
        onRotateBoardText?.(draggingBoardText);
      } else if (draggingEls.length > 0) {
        draggingEls.forEach((name) => onRotateElement(name));
      } else if (routeStart || wireStart) {
        setBendStyle((b) => ((b + 1) % 5) as WireBendStyle);
      } else if (rectStart || circleCenter) {
        setRectStart(null);
        setCircleCenter(null);
      } else if (polyPoints.length > 0) {
        setPolyPoints([]);
      } else {
        const hitText = findNearestBoardText(raw.wx, raw.wy);
        const hitTrace = findNearestTrace(raw.wx, raw.wy);
        const hitEl = findNearestElement(raw.wx, raw.wy);
        const hitPlain = findNearestPlainShape(raw.wx, raw.wy);
        if (hitText && hitText.target.kind === 'plain') {
          setHoverCard(null);
          setContextMenu({
            sx: Math.min(sx, rect.width - 230),
            sy: Math.min(sy, rect.height - 200),
            plainTextId: hitText.target.textId,
          });
        } else if (hitTrace || hitEl || hitPlain) {
          setHoverCard(null);
          setContextMenu({
            sx: Math.min(sx, rect.width - 230),
            sy: Math.min(sy, rect.height - 340),
            elementName: hitEl?.name,
            isLocked: hitEl?.locked,
            trace: hitTrace
              ? { signal: hitTrace.signal, wireId: hitTrace.wireId, layer: hitTrace.layer, width: hitTrace.width }
              : undefined,
            plainShape:
              !hitTrace && !hitEl && hitPlain
                ? { kind: hitPlain.kind, id: hitPlain.id, layer: hitPlain.layer }
                : undefined,
          });
        }
      }
      return;
    }

    const hitBoardText = findNearestBoardText(raw.wx, raw.wy);
    const hitTrace = findNearestTrace(raw.wx, raw.wy);
    const hitEl = findNearestElement(raw.wx, raw.wy);
    const hitPad = findNearestPad(raw.wx, raw.wy);
    const hitVia = findNearestVia(raw.wx, raw.wy);
    const hitAirwire = findNearestAirwire(raw.wx, raw.wy);

    // Ctrl+Click (or Cmd+Click) on any trace, pad, via, or airwire toggles that signal in Multi-Signal Isolation Mode!
    if ((e.ctrlKey || e.metaKey) && e.button === 0 && onToggleIsolatedSignal) {
      const clickedSig =
        (hitTrace && (!hitPad || hitTrace.dist <= hitPad.dist) ? hitTrace.signal : null) ||
        hitPad?.signal ||
        hitVia?.signal ||
        hitAirwire?.signal ||
        null;
      if (clickedSig) {
        e.preventDefault();
        onToggleIsolatedSignal(clickedSig, 'toggle');
        onSelectSignal(clickedSig);
        return;
      }
    }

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

    if (activeTool === 'lock' && hitEl) {
      onToggleElementLock(hitEl.name);
      return;
    }

    if (activeTool === 'smash' && hitEl) {
      onSmashElement?.(hitEl.name);
      return;
    }

    if (activeTool === 'name') {
      if (hitTrace && (!hitEl || hitTrace.dist < 0.75)) {
        onSelectTrace({ signal: hitTrace.signal, wireId: hitTrace.wireId });
        onSelectSignal(hitTrace.signal);
        onRenameSignalPrompt?.(hitTrace.signal);
        return;
      }
      if (hitEl) {
        onSelectElement(hitEl.name);
        onRenameElementPrompt?.(hitEl.name);
        return;
      }
      const sigTarget = hitPad?.signal || hitVia?.signal || hitAirwire?.signal;
      if (sigTarget) {
        onSelectSignal(sigTarget);
        onRenameSignalPrompt?.(sigTarget);
      }
      return;
    }

    if (activeTool === 'value' && hitEl) {
      onSelectElement(hitEl.name);
      onEditElementValuePrompt?.(hitEl.name);
      return;
    }

    if (activeTool === 'text') {
      if (hitBoardText && hitBoardText.target.kind === 'plain' && onEditBoardPlainText) {
        onEditBoardPlainText(hitBoardText.target.textId);
        return;
      }
      onAddBoardPlainText?.(snappedX, snappedY);
      return;
    }

    if (activeTool === 'move') {
      if (draggingBoardText || draggingEls.length > 0 || draggingTraces.length > 0) {
        if (Math.abs(dragDelta.dx) > 0.001 || Math.abs(dragDelta.dy) > 0.001) {
          if (draggingBoardText) {
            onMoveBoardText?.(draggingBoardText, dragDelta.dx, dragDelta.dy);
          } else {
            onMoveElementsAndTracesGroup(
              draggingEls.map((name) => ({ name, dx: dragDelta.dx, dy: dragDelta.dy })),
              draggingTraces.map((t) => ({ signal: t.signal, wireId: t.wireId, dx: dragDelta.dx, dy: dragDelta.dy }))
            );
          }
        }
        setDraggingBoardText(null);
        setDraggingEls([]);
        setDraggingTraces([]);
        setDragOriginWorld(null);
        setDragDelta({ dx: 0, dy: 0 });
      } else if (hitBoardText && !isLayerLocked(hitBoardText.layer)) {
        setDraggingBoardText(hitBoardText.target);
        setDragOriginWorld({ x: snappedX, y: snappedY });
        setDragDelta({ dx: 0, dy: 0 });
      } else if (hitTrace && (!hitEl || hitTrace.dist < 0.7)) {
        // Select and move trace (respecting layer lock!)
        onSelectTrace({ signal: hitTrace.signal, wireId: hitTrace.wireId });
        onSelectSignal(hitTrace.signal);
        onSelectElement(null);
        if (isLayerLocked(hitTrace.layer)) return;
        const inGroup = groupedTraces.some((gt) => gt.signal === hitTrace.signal && gt.wireId === hitTrace.wireId);
        if (inGroup) {
          setDraggingEls(
            groupedEls.filter((n) => !project.board.elements.find((el) => el.name === n)?.locked)
          );
          setDraggingTraces(groupedTraces);
        } else {
          setDraggingEls([]);
          setDraggingTraces([{ signal: hitTrace.signal, wireId: hitTrace.wireId }]);
        }
        setDragOriginWorld({ x: snappedX, y: snappedY });
        setDragDelta({ dx: 0, dy: 0 });
      } else if (hitEl) {
        onSelectElement(hitEl.name);
        onSelectTrace(null);
        if (hitEl.locked) return;
        const inGroup = groupedEls.includes(hitEl.name);
        if (inGroup) {
          setDraggingEls(
            groupedEls.filter((n) => !project.board.elements.find((el) => el.name === n)?.locked)
          );
          setDraggingTraces(groupedTraces);
        } else {
          setDraggingEls([hitEl.name]);
          setDraggingTraces([]);
        }
        setDragOriginWorld({ x: snappedX, y: snappedY });
        setDragDelta({ dx: 0, dy: 0 });
      } else {
        // Dragging on empty space starts AutoCAD Window/Crossing selection box!
        setGroupBoxStart({ x: raw.wx, y: raw.wy });
        setGroupBoxEnd({ x: raw.wx, y: raw.wy });
      }
      return;
    }

    if (activeTool === 'rotate') {
      if (hitBoardText && !isLayerLocked(hitBoardText.layer)) {
        onRotateBoardText?.(hitBoardText.target);
        return;
      }
      if (hitEl && !hitEl.locked) {
        const targets = groupedEls.includes(hitEl.name) ? groupedEls : [hitEl.name];
        targets.forEach((n) => onRotateElement(n));
        onSelectElement(hitEl.name);
        return;
      }
    }

    if (activeTool === 'mirror' && hitEl && !hitEl.locked) {
      const targets = groupedEls.includes(hitEl.name) ? groupedEls : [hitEl.name];
      targets.forEach((n) => onMirrorElement(n));
      onSelectElement(hitEl.name);
      return;
    }

    if (activeTool === 'info' || activeTool === 'show') {
      // Prioritize direct trace click when very close to trace!
      if (hitTrace && (!hitEl || hitTrace.dist < 0.75)) {
        onSelectTrace({ signal: hitTrace.signal, wireId: hitTrace.wireId });
        onSelectSignal(hitTrace.signal);
        onSelectElement(null);
        if (isolateModeActive && onToggleIsolatedSignal) {
          onToggleIsolatedSignal(hitTrace.signal, 'only');
        }
        setGroupedEls([]);
        setGroupedTraces([]);
      } else if (hitPad && hitPad.signal && (activeTool === 'show' || isolateModeActive)) {
        onSelectSignal(hitPad.signal);
        onSelectElement(hitPad.element);
        onSelectTrace(null);
        if (isolateModeActive && onToggleIsolatedSignal) {
          onToggleIsolatedSignal(hitPad.signal, 'only');
        }
      } else if (hitEl) {
        onSelectElement(hitEl.name);
        onSelectTrace(null);
        onSelectSignal(null);
        setGroupedEls([]);
        setGroupedTraces([]);
      } else if (hitPad && hitPad.signal) {
        onSelectSignal(hitPad.signal);
        onSelectElement(hitPad.element);
        onSelectTrace(null);
      } else if (hitVia && hitVia.signal) {
        onSelectSignal(hitVia.signal);
        if (isolateModeActive && onToggleIsolatedSignal) {
          onToggleIsolatedSignal(hitVia.signal, 'only');
        }
      } else if (hitAirwire && hitAirwire.signal) {
        onSelectSignal(hitAirwire.signal);
        if (isolateModeActive && onToggleIsolatedSignal) {
          onToggleIsolatedSignal(hitAirwire.signal, 'only');
        }
      } else {
        // Click-drag on empty canvas opens AutoCAD Window/Crossing box!
        setGroupBoxStart({ x: raw.wx, y: raw.wy });
        setGroupBoxEnd({ x: raw.wx, y: raw.wy });
      }
      return;
    }

    if (activeTool === 'route') {
      const tx = hitPad ? hitPad.x : snappedX;
      const ty = hitPad ? hitPad.y : snappedY;
      if (!routeStart) {
        const sigName = hitPad?.signal || hitTrace?.signal || highlightedSignalName || 'GND';
        const sigRules = resolveSignalRules(project, sigName, routeConfig);
        // Automatically adopt per-signal rules (width, layer lock, 45° no-90° bend style)
        if (sigRules.hasOverride || sigRules.netClassId !== 0 || sigRules.diffPair) {
          onChangeTraceWidth(sigRules.widthMm);
        }
        if (sigRules.routingLayers && sigRules.routingLayers.length > 0 && !sigRules.routingLayers.includes(routingLayer)) {
          onChangeRoutingLayer(sigRules.routingLayers[0]);
        } else if (sigRules.allowedLayers === 'top' && routingLayer !== 1) {
          onChangeRoutingLayer(1);
        } else if (sigRules.allowedLayers === 'bottom' && routingLayer !== 16) {
          onChangeRoutingLayer(16);
        }
        if (sigRules.noRightAngles && (bendStyle === 0 || bendStyle === 4)) {
          setBendStyle(1);
        }
        onSelectSignal(sigName);
        setRouteStart({ x: tx, y: ty, signal: sigName });
      } else {
        const sigRules = resolveSignalRules(project, routeStart.signal, routeConfig);
        const effLayer: number =
          sigRules.routingLayers && sigRules.routingLayers.length > 0
            ? sigRules.routingLayers.includes(routingLayer)
              ? routingLayer
              : sigRules.routingLayers[0]
            : sigRules.allowedLayers === 'top'
              ? 1
              : sigRules.allowedLayers === 'bottom'
                ? 16
                : routingLayer;
        const effWidth =
          sigRules.hasOverride || sigRules.netClassId !== 0 || sigRules.diffPair
            ? sigRules.widthMm
            : traceWidthMm;
        const effBend: WireBendStyle =
          sigRules.noRightAngles && (bendStyle === 0 || bendStyle === 4) ? 1 : bendStyle;

        const pts = computeBendPoints(routeStart.x, routeStart.y, tx, ty, effBend);
        for (let i = 0; i < pts.length - 1; i++) {
          const a = pts[i];
          const b = pts[i + 1];
          if (Math.hypot(b.x - a.x, b.y - a.y) > 0.02) {
            onAddTraceSegment(routeStart.signal, a.x, a.y, b.x, b.y, effLayer, effWidth);
          }
        }
        if (hitPad && hitPad.signal === routeStart.signal) {
          setRouteStart(null);
        } else {
          setRouteStart({ x: tx, y: ty, signal: routeStart.signal });
        }
      }
      return;
    }

    if (activeTool === 'polygon') {
      if (polyPoints.length >= 3) {
        const first = polyPoints[0];
        if (Math.hypot(snappedX - first.x, snappedY - first.y) < Math.max(1.5, baseGrid * 1.4)) {
          if (polygonDrawMode === 'zone' && onAddBoardPlainPolygon) {
            onAddBoardPlainPolygon(polyPoints, drawLayer, drawLineWidthMm);
          } else {
            onAddPolygonPour(polyPoints, polygonConfig.layer || routingLayer);
          }
          setPolyPoints([]);
          return;
        }
      }
      setPolyPoints((prev) => [...prev, { x: snappedX, y: snappedY }]);
      return;
    }

    if (activeTool === 'wire') {
      if (!wireStart) {
        setWireStart({ x: snappedX, y: snappedY });
      } else {
        const pts = computeBendPoints(wireStart.x, wireStart.y, snappedX, snappedY, bendStyle);
        for (let i = 0; i < pts.length - 1; i++) {
          if (Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y) > 0.02) {
            onAddBoardPlainWire(pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y, drawLayer, drawLineWidthMm);
          }
        }
        setWireStart({ x: snappedX, y: snappedY });
      }
      return;
    }

    if (activeTool === 'rect') {
      if (!rectStart) {
        setRectStart({ x: snappedX, y: snappedY });
      } else {
        if (Math.abs(snappedX - rectStart.x) > 0.1 && Math.abs(snappedY - rectStart.y) > 0.1) {
          onAddBoardPlainRect?.(rectStart.x, rectStart.y, snappedX, snappedY, drawLayer);
        }
        setRectStart(null);
      }
      return;
    }

    if (activeTool === 'circle') {
      if (!circleCenter) {
        setCircleCenter({ x: snappedX, y: snappedY });
      } else {
        const r = Math.hypot(snappedX - circleCenter.x, snappedY - circleCenter.y);
        if (r > 0.15) {
          onAddBoardPlainCircle?.(circleCenter.x, circleCenter.y, r, drawLayer, drawLineWidthMm);
        }
        setCircleCenter(null);
      }
      return;
    }

    if ((activeTool === 'ripup' || activeTool === 'delete') && hitTrace) {
      if (isLayerLocked(hitTrace.layer)) return;
      onRipupTrace(hitTrace.signal, hitTrace.wireId);
      if (selectedTrace?.wireId === hitTrace.wireId) onSelectTrace(null);
      return;
    }

    if (activeTool === 'delete') {
      if (hitBoardText && hitBoardText.target.kind === 'plain' && !isLayerLocked(hitBoardText.layer)) {
        onDeleteBoardPlainText?.(hitBoardText.target.textId);
        return;
      }
      const hitPlain = findNearestPlainShape(raw.wx, raw.wy);
      if (hitPlain && !isLayerLocked(hitPlain.layer) && onDeleteBoardPlainShape) {
        onDeleteBoardPlainShape(hitPlain.kind, hitPlain.id);
        return;
      }
    }

    if (activeTool === 'via') {
      const sigName = hitTrace?.signal || highlightedSignalName || 'GND';
      onAddVia(sigName, snappedX, snappedY);
      return;
    }

    if (activeTool === 'hole') {
      onAddHole(snappedX, snappedY);
    }
  };

  const handleDoubleClick = () => {
    if (activeTool === 'polygon' && polyPoints.length >= 3) {
      if (polygonDrawMode === 'zone' && onAddBoardPlainPolygon) {
        onAddBoardPlainPolygon(polyPoints, drawLayer, drawLineWidthMm);
      } else {
        onAddPolygonPour(polyPoints, polygonConfig.layer || routingLayer);
      }
      setPolyPoints([]);
    } else if (activeTool === 'wire' && wireStart) {
      setWireStart(null);
    }
  };

  const handleMouseUp = () => {
    if (isPanning) {
      setIsPanning(false);
      panStartRef.current = null;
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
          const boxW = Math.max(0.4, maxX - minX);
          const boxH = Math.max(0.4, maxY - minY);
          const nextScale = Math.max(
            1.0,
            Math.min(120, Math.min((rect.width * 0.94) / boxW, (rect.height * 0.94) / boxH))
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
          const nextScale = Math.max(1.0, Math.min(120, camera.scale * 1.45));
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
      if (boxDist < 0.6) {
        // Simple click on empty space clears selection
        setGroupedEls([]);
        setGroupedTraces([]);
        onSelectElement(null);
        onSelectTrace(null);
        onSelectSignal(null);
      } else {
        // AutoCAD Window (Left->Right: fully enclosed) vs Crossing (Right->Left: touches/intersects)
        const isCrossing = groupBoxEnd.x < groupBoxStart.x;
        const selRect = normalizeRect(groupBoxStart.x, groupBoxStart.y, groupBoxEnd.x, groupBoxEnd.y);

        const matchedEls = project.board.elements
          .filter((el) => {
            const bbox = getBoardElementBBox(el, libraries);
            return isCrossing ? boxIntersectsRect(bbox, selRect) : boxInsideRect(bbox, selRect);
          })
          .map((el) => el.name);

        const matchedTraces: SelectedBoardTrace[] = [];
        for (const sig of project.board.signals) {
          for (const w of sig.wires) {
            if (!isLayerVisible(w.layer)) continue;
            const hit = isCrossing
              ? segmentIntersectsRect(w.x1, w.y1, w.x2, w.y2, selRect)
              : segmentInsideRect(w.x1, w.y1, w.x2, w.y2, selRect);
            if (hit) matchedTraces.push({ signal: sig.name, wireId: w.id });
          }
        }

        setGroupedEls(matchedEls);
        setGroupedTraces(matchedTraces);

        if (matchedEls.length === 1 && matchedTraces.length === 0) {
          onSelectElement(matchedEls[0]);
          onSelectTrace(null);
        } else if (matchedEls.length === 0 && matchedTraces.length === 1) {
          onSelectTrace(matchedTraces[0]);
          onSelectSignal(matchedTraces[0].signal);
          onSelectElement(null);
        } else if (matchedEls.length > 0 || matchedTraces.length > 0) {
          if (activeTool === 'group') onSelectTool('move');
        }
      }
      setGroupBoxStart(null);
      setGroupBoxEnd(null);
      return;
    }

    if (draggingBoardText) {
      if (Math.abs(dragDelta.dx) > 0.001 || Math.abs(dragDelta.dy) > 0.001) {
        onMoveBoardText?.(draggingBoardText, dragDelta.dx, dragDelta.dy);
      }
      setDraggingBoardText(null);
      setDragOriginWorld(null);
      setDragDelta({ dx: 0, dy: 0 });
      return;
    }

    if (draggingEls.length > 0 || draggingTraces.length > 0) {
      if (Math.abs(dragDelta.dx) > 0.001 || Math.abs(dragDelta.dy) > 0.001) {
        onMoveElementsAndTracesGroup(
          draggingEls.map((name) => ({ name, dx: dragDelta.dx, dy: dragDelta.dy })),
          draggingTraces.map((t) => ({ signal: t.signal, wireId: t.wireId, dx: dragDelta.dx, dy: dragDelta.dy }))
        );
      }
      setDraggingEls([]);
      setDraggingTraces([]);
      setDragOriginWorld(null);
      setDragDelta({ dx: 0, dy: 0 });
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const before = screenToWorld(sx, sy);
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    const nextScale = Math.max(1.0, Math.min(120, camera.scale * factor));
    setCamera({
      scale: nextScale,
      offsetX: sx - before.wx * nextScale,
      offsetY: sy + before.wy * nextScale,
    });
  };

  const hasGroupSelection = groupedEls.length > 0 || groupedTraces.length > 0;
  const availableSignalNames = useMemo(() => {
    const names = new Set<string>(['GND', '+3V3', '+5V', 'VCC']);
    for (const s of project.board.signals) names.add(s.name);
    return Array.from(names);
  }, [project.board.signals]);

  return (
    <div className="flex flex-1 min-h-0 overflow-hidden">
      {/* Left 2-Column EAGLE Classic PCB Tool Palette (No Scrolling!) */}
      <aside className="w-[78px] bg-[#1E2229] border-r border-[#2E3440] p-1.5 flex flex-col gap-1.5 overflow-y-auto shrink-0 select-none">
        <div className="grid grid-cols-2 gap-1">
          {BOARD_TOOLS.map((tool) => {
            const Icon = tool.icon;
            const isActive = activeTool === tool.id;
            return (
              <button
                key={tool.id}
                onClick={() => {
                  setRouteStart(null);
                  setPolyPoints([]);
                  setWireStart(null);
                  setRectStart(null);
                  setCircleCenter(null);
                  setMeasurePts(null);
                  setZoomBoxStart(null);
                  setZoomBoxEnd(null);
                  if (tool.id === 'rect' && ![39, 40, 41, 42, 43, 46, -4142].includes(drawLayer)) {
                    setDrawLayer(41);
                  }
                  if (tool.id === 'polygon') {
                    setPolygonDrawMode('copper');
                  }
                  onSelectTool(tool.id);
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
            onClick={onOpenLayerDialog}
            title="Layer Settings (DISPLAY)"
            className="w-8 h-8 rounded flex items-center justify-center text-[#A5AEBD] hover:bg-[#2A303A] hover:text-white transition-colors shrink-0"
          >
            <Layers className="w-4 h-4" />
          </button>

          <button
            onClick={onRunRatsnest}
            title="Ratsnest — Přepočítat nejkratší airwires a rozlít GND plochu"
            className="w-8 h-8 rounded flex items-center justify-center text-amber-400 hover:bg-[#2A303A] transition-colors shrink-0"
          >
            <GitFork className="w-4 h-4" />
          </button>

          <button
            onClick={onOpenAutorouterModal}
            title="EAGLE Smart AutoRouter — Multi-variantní PathFinder Rip-Up & Reroute"
            className="w-8 h-8 rounded flex items-center justify-center text-emerald-400 hover:bg-[#2A303A] transition-colors shrink-0"
          >
            <Cpu className="w-4 h-4" />
          </button>

          <button
            onClick={onOpenDrcDialog}
            title="DRC — Design Rule Check & Rozměry DPS"
            className="w-8 h-8 rounded flex items-center justify-center text-red-400 hover:bg-[#2A303A] transition-colors shrink-0"
          >
            <AlertTriangle className="w-4 h-4" />
          </button>

          <button
            onClick={fitToView}
            title="Zoom Fit (F2)"
            className="w-8 h-8 rounded flex items-center justify-center text-[#A5AEBD] hover:bg-[#2A303A] hover:text-white transition-colors shrink-0"
          >
            <Maximize2 className="w-4 h-4" />
          </button>

          {onToggleIsolateMode && (
            <button
              onClick={onToggleIsolateMode}
              title="Režim izolace signálů — zobrazí pouze vybraný signál (+ další přes Ctrl+klik)"
              className={`w-8 h-8 rounded flex items-center justify-center transition-colors shrink-0 ${
                isolateModeActive
                  ? 'bg-amber-500 text-black'
                  : 'text-amber-300 hover:bg-[#2A303A] hover:text-amber-200'
              }`}
            >
              <Focus className="w-4 h-4" />
            </button>
          )}
        </div>
      </aside>

      {/* PCB Viewport + Contextual Parameter Bar */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Main Top Parameter Bar (EAGLE Route / Via / Clearance / Ground Plane / AutoRouter controls) */}
        <div className="h-9 bg-[#1B1F26] border-b border-[#2E3440] px-3 flex items-center justify-between gap-2.5 text-xs shrink-0 overflow-x-auto select-none">
          <div className="flex items-center gap-2">
            {/* Full 1–16 Copper Layers (Quick 1 Top / 16 Bot + L1..L16 selector) + Dim + Isolate + Solo */}
            <div className="flex items-center gap-1">
              <button
                onClick={() => {
                  onChangeRoutingLayer(1);
                  if (activeTool === 'polygon') onChangePolygonConfig({ layer: 1 });
                }}
                title={isLayerLocked(1) ? '1 Top (Vrstva je zamčena)' : 'Aktivní vrstva 1 Top'}
                className={`px-2 py-0.5 rounded font-mono-cad whitespace-nowrap transition-colors inline-flex items-center gap-1 ${
                  routingLayer === 1
                    ? 'text-white font-semibold'
                    : 'bg-[#252A34] text-[#A5AEBD] hover:text-white'
                }`}
                style={routingLayer === 1 ? { backgroundColor: getLayerColor(layerMap, 1, '#CC2929') } : undefined}
              >
                <span>1 Top</span>
                {isLayerLocked(1) && <Lock className="w-2.5 h-2.5 text-amber-200" />}
              </button>
              <button
                onClick={() => {
                  onChangeRoutingLayer(16);
                  if (activeTool === 'polygon') onChangePolygonConfig({ layer: 16 });
                }}
                title={isLayerLocked(16) ? '16 Bottom (Vrstva je zamčena)' : 'Aktivní vrstva 16 Bottom'}
                className={`px-2 py-0.5 rounded font-mono-cad whitespace-nowrap transition-colors inline-flex items-center gap-1 ${
                  routingLayer === 16
                    ? 'text-white font-semibold'
                    : 'bg-[#252A34] text-[#A5AEBD] hover:text-white'
                }`}
                style={routingLayer === 16 ? { backgroundColor: getLayerColor(layerMap, 16, '#2952CC') } : undefined}
              >
                <span>16 Bot</span>
                {isLayerLocked(16) && <Lock className="w-2.5 h-2.5 text-amber-200" />}
              </button>
              <div
                className="flex items-center gap-1 bg-[#252A34] border rounded px-1.5 py-0.5"
                style={{
                  borderColor:
                    routingLayer !== 1 && routingLayer !== 16
                      ? getLayerColor(layerMap, routingLayer, '#22C55E')
                      : '#343B47',
                }}
                title="Výběr aktivní měděné vrstvy v plném rozsahu 1–16 (1 Top, 2–15 vnitřní Route2..Route15, 16 Bottom)"
              >
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: getLayerColor(layerMap, routingLayer, '#CC2929') }}
                />
                <select
                  value={routingLayer}
                  onChange={(e) => {
                    const nextL = parseInt(e.target.value, 10);
                    if (nextL >= 1 && nextL <= 16) {
                      onChangeRoutingLayer(nextL);
                      if (activeTool === 'polygon') onChangePolygonConfig({ layer: nextL });
                    }
                  }}
                  className="bg-transparent text-white font-mono-cad text-[11px] focus:outline-none cursor-pointer"
                >
                  {ALL_COPPER_LAYERS.map((lNum) => (
                    <option key={lNum} value={lNum} className="bg-[#16191F] text-white">
                      {getCopperLayerName(lNum)}
                    </option>
                  ))}
                </select>
              </div>
              {onToggleDimInactiveLayers && (
                <button
                  onClick={onToggleDimInactiveLayers}
                  title="Single-Layer Dim režim — ztlumí ostatní vrstvy na 15 % pro čisté routování aktivní vrstvy"
                  className={`px-2 py-0.5 rounded font-mono-cad text-[11px] whitespace-nowrap border transition-colors inline-flex items-center gap-1 ${
                    dimInactiveLayers
                      ? 'bg-amber-600/30 border-amber-400 text-amber-200 font-semibold'
                      : 'bg-[#252A34] border-[#343B47] text-[#9AA5B4] hover:text-white'
                  }`}
                >
                  <Layers className="w-3 h-3" />
                  <span>{dimInactiveLayers ? 'Dim ON' : 'Dim'}</span>
                </button>
              )}
              {onToggleIsolateMode && (
                <button
                  onClick={onToggleIsolateMode}
                  title="Izolovat vybraný signál na desce — potlačí vše ostatní · Přes Ctrl+klik přidáte nebo odeberete další signály"
                  className={`px-2 py-0.5 rounded font-mono-cad text-[11px] whitespace-nowrap border transition-colors inline-flex items-center gap-1 ${
                    isolateModeActive
                      ? 'bg-amber-500 border-amber-300 text-black font-bold shadow'
                      : 'bg-[#252A34] border-[#343B47] text-amber-300 hover:text-amber-100 hover:border-amber-500/60'
                  }`}
                >
                  <Focus className="w-3 h-3" />
                  <span>
                    {isolateModeActive
                      ? `Izolace (${isolatedSignals.length})`
                      : highlightedSignalName
                      ? `Izolovat ${highlightedSignalName}`
                      : 'Izolovat'}
                  </span>
                </button>
              )}
              {soloLayerNum !== null && onToggleSoloLayer && (
                <button
                  onClick={() => onToggleSoloLayer(soloLayerNum)}
                  title="Ukončit Solo režim a obnovit předchozí vrstvy"
                  className="px-2 py-0.5 rounded bg-amber-500 text-black font-mono-cad text-[10px] font-bold whitespace-nowrap hover:bg-amber-400"
                >
                  SOLO {soloLayerNum} ×
                </button>
              )}
            </div>

            <div className="h-4 w-px bg-[#2E3440]" />

            {/* Bend Style */}
            <div className="flex items-center gap-1">
              {BEND_STYLES.map((b) => (
                <button
                  key={b.style}
                  onClick={() => setBendStyle(b.style)}
                  title={`${b.title} (Pravý klik při routování)`}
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

            {/* EAGLE Trace Width (Preset + Custom Input used by Manual Route & AutoRouter) */}
            <div className="flex items-center gap-1" title="Šířka měděné trasy (Width) pro ruční routování i AutoRouter">
              <span className="text-[#8B95A5] whitespace-nowrap">Width:</span>
              <select
                value={
                  TRACE_WIDTH_PRESETS.some((p) => Math.abs(p.mm - traceWidthMm) < 0.002)
                    ? TRACE_WIDTH_PRESETS.find((p) => Math.abs(p.mm - traceWidthMm) < 0.002)!.mm
                    : 'custom'
                }
                onChange={(e) => {
                  if (e.target.value === 'custom') return;
                  const val = parseFloat(e.target.value);
                  onChangeTraceWidth(val);
                  onChangeRouteConfig({ traceWidthMm: val });
                }}
                className="bg-[#14171D] border border-[#343B47] rounded px-1.5 py-0.5 text-[#E6E9EF] font-mono-cad text-[11px] focus:outline-none focus:border-[#2E7DDF]"
              >
                {TRACE_WIDTH_PRESETS.map((p) => (
                  <option key={p.mm} value={p.mm}>
                    {p.label}
                  </option>
                ))}
                {!TRACE_WIDTH_PRESETS.some((p) => Math.abs(p.mm - traceWidthMm) < 0.002) && (
                  <option value="custom">Vlastní ({traceWidthMm} mm)</option>
                )}
              </select>
              <input
                type="number"
                step="0.05"
                min="0.08"
                max="5.0"
                value={traceWidthMm}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  if (Number.isFinite(val) && val >= 0.05 && val <= 10) {
                    onChangeTraceWidth(val);
                    onChangeRouteConfig({ traceWidthMm: val });
                  }
                }}
                title="Vlastní šířka trasy v mm"
                className="w-14 bg-[#14171D] border border-[#343B47] rounded px-1.5 py-0.5 text-[#E6E9EF] font-mono-cad text-[11px] focus:outline-none focus:border-[#2E7DDF]"
              />
            </div>

            {/* Clearance */}
            <div className="flex items-center gap-1" title="Izolační odstup tras (Clearance) pro AutoRouter a DRC">
              <span className="text-[#8B95A5] whitespace-nowrap">Clear:</span>
              <select
                value={routeConfig.clearanceMm}
                onChange={(e) => onChangeRouteConfig({ clearanceMm: parseFloat(e.target.value) })}
                className="bg-[#14171D] border border-[#343B47] rounded px-1.5 py-0.5 text-[#E6E9EF] font-mono-cad text-[11px] focus:outline-none focus:border-[#2E7DDF]"
              >
                <option value={0.15}>0.15 mm (6 mil)</option>
                <option value={0.2}>0.20 mm (8 mil)</option>
                <option value={0.254}>0.254 mm (10 mil)</option>
                <option value={0.3}>0.30 mm (12 mil)</option>
                <option value={0.4}>0.40 mm (16 mil)</option>
                <option value={0.5}>0.50 mm (20 mil)</option>
              </select>
            </div>

            <div className="h-4 w-px bg-[#2E3440]" />

            {/* Via Drill, Diameter & Shape */}
            <div className="flex items-center gap-1" title="Parametry prokovu (Via Drill / Diameter / Shape)">
              <span className="text-[#8B95A5] whitespace-nowrap">Via:</span>
              <select
                value={routeConfig.viaDrillMm}
                onChange={(e) => {
                  const drill = parseFloat(e.target.value);
                  const minDia = Number(Math.max(drill * 1.8, drill + 0.3).toFixed(2));
                  onChangeRouteConfig({
                    viaDrillMm: drill,
                    viaDiameterMm: Math.max(routeConfig.viaDiameterMm, minDia),
                  });
                }}
                title="Vrtání prokovu (Via Drill)"
                className="bg-[#14171D] border border-[#343B47] rounded px-1 py-0.5 text-[#E6E9EF] font-mono-cad text-[11px] focus:outline-none focus:border-[#2E7DDF]"
              >
                <option value={0.25}>⌀0.25</option>
                <option value={0.3}>⌀0.30</option>
                <option value={0.35}>⌀0.35</option>
                <option value={0.4}>⌀0.40</option>
                <option value={0.5}>⌀0.50</option>
                <option value={0.6}>⌀0.60</option>
                <option value={0.8}>⌀0.80</option>
              </select>
              <span className="text-[#64748B]">/</span>
              <select
                value={routeConfig.viaDiameterMm}
                onChange={(e) => onChangeRouteConfig({ viaDiameterMm: parseFloat(e.target.value) })}
                title="Vnější průměr prokovu (Via Diameter)"
                className="bg-[#14171D] border border-[#343B47] rounded px-1 py-0.5 text-[#E6E9EF] font-mono-cad text-[11px] focus:outline-none focus:border-[#2E7DDF]"
              >
                <option value={0.55}>0.55 mm</option>
                <option value={0.65}>0.65 mm</option>
                <option value={0.7}>0.70 mm</option>
                <option value={0.8}>0.80 mm</option>
                <option value={0.9}>0.90 mm</option>
                <option value={1.0}>1.00 mm</option>
                <option value={1.27}>1.27 mm</option>
              </select>
              {(['round', 'octagon', 'square'] as const).map((sh) => (
                <button
                  key={sh}
                  onClick={() => onChangeRouteConfig({ viaShape: sh })}
                  title={`Tvar prokovu (Via Shape): ${sh}`}
                  className={`w-5 h-5 rounded flex items-center justify-center border text-[10px] transition-colors ${
                    routeConfig.viaShape === sh
                      ? 'bg-emerald-700 border-emerald-400 text-white'
                      : 'bg-[#252A34] border-[#343B47] text-[#94A3B8] hover:text-white'
                  }`}
                >
                  {sh === 'round' ? '●' : sh === 'octagon' ? '⬡' : '■'}
                </button>
              ))}
            </div>

            <div className="h-4 w-px bg-[#2E3440]" />

            {onOpenNetClasses && (
              <>
                <button
                  onClick={() => onOpenNetClasses(highlightedSignalName)}
                  title="EAGLE Net Classes, tloušťky jednotlivých tras (např. VBUS_5V = 0.50mm), zákaz 90° úhlů, zamčení vrstvy, prokovy a diferenciální páry (příkaz CLASS)"
                  className="px-2 py-0.5 rounded bg-[#252A34] hover:bg-[#323A49] border border-[#3B4454] text-sky-300 hover:text-sky-200 font-medium whitespace-nowrap flex items-center gap-1 transition-colors"
                >
                  <Settings2 className="w-3 h-3" />
                  Net Classes (CLASS)
                </button>
                <div className="h-4 w-px bg-[#2E3440]" />
              </>
            )}

            <span className="text-[#94A3B8] font-mono-cad whitespace-nowrap">
              Airwires:{' '}
              <strong className={airwires.length > 0 ? 'text-amber-400' : 'text-emerald-400'}>
                {airwires.length}
              </strong>
            </span>

            {hasGroupSelection && (
              <>
                <div className="h-4 w-px bg-[#2E3440]" />
                <div className="flex items-center gap-2 text-sky-300 font-mono-cad whitespace-nowrap">
                  <span>
                    Výběr: {groupedEls.length} souč., {groupedTraces.length} tras
                  </span>
                  {groupedTraces.length > 0 && (
                    <>
                      <button
                        onClick={() => {
                          groupedTraces.forEach((tr) =>
                            onUpdateTraceProp(tr.signal, tr.wireId, { width: traceWidthMm })
                          );
                        }}
                        title={`Nastavit šířku vybraných tras na ${traceWidthMm} mm`}
                        className="text-[11px] text-emerald-300 hover:text-emerald-200 underline"
                      >
                        Šířka={traceWidthMm}mm
                      </button>
                      <button
                        onClick={() => {
                          onDeleteTracesGroup(groupedTraces);
                          setGroupedTraces([]);
                        }}
                        className="text-[11px] text-red-300 hover:text-red-200 underline"
                      >
                        Ripup
                      </button>
                    </>
                  )}
                  <button
                    onClick={() => {
                      setGroupedEls([]);
                      setGroupedTraces([]);
                    }}
                    className="text-[11px] text-[#94A3B8] hover:text-white underline"
                  >
                    Zrušit
                  </button>
                </div>
              </>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Dimension / Keepout / Restrict Line & Zone Types Button */}
            <button
              onClick={() => {
                setShowDrawLayersPanel((v) => !v);
                setShowGroundPlanePanel(false);
                setShowAutorouterPanel(false);
              }}
              title="Typy čar a zón pro desku & AutoRouter: 20 Dimension, 41 tRestrict, 42 bRestrict, 43 vRestrict, 39/40 Keepout, 46 Milling, 21 tPlace"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium whitespace-nowrap border transition-colors ${
                showDrawLayersPanel || activeTool === 'wire' || activeTool === 'rect' || activeTool === 'circle' || (activeTool === 'polygon' && polygonDrawMode === 'zone')
                  ? 'bg-amber-900/50 border-amber-500/70 text-amber-200 hover:bg-amber-800/60'
                  : 'bg-[#252A34] border-[#343B47] text-[#C5CCD6] hover:text-white'
              }`}
            >
              <Ban className="w-3.5 h-3.5 text-rose-400" />
              <span>Dimension / Keepout</span>
              {keepoutZoneCount > 0 && (
                <span className="px-1 rounded bg-rose-500/30 text-[10px] font-mono-cad text-rose-100">
                  {keepoutZoneCount}
                </span>
              )}
            </button>

            {/* Ground Plane / Polygon Pour Button */}
            <button
              onClick={() => {
                setShowGroundPlanePanel((v) => !v);
                setShowDrawLayersPanel(false);
                setShowAutorouterPanel(false);
              }}
              title="Nastavení Ground Plane / Polygon Copper Pour (GND, Isolate, Thermals, Hatch/Solid)"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium whitespace-nowrap border transition-colors ${
                showGroundPlanePanel || (activeTool === 'polygon' && polygonDrawMode === 'copper') || existingPours.length > 0
                  ? 'bg-sky-900/50 border-sky-500/60 text-sky-200 hover:bg-sky-800/60'
                  : 'bg-[#252A34] border-[#343B47] text-[#C5CCD6] hover:text-white'
              }`}
            >
              <Shield className="w-3.5 h-3.5 text-sky-400" />
              <span>GND Plane</span>
              {existingPours.length > 0 && (
                <span className="px-1 rounded bg-sky-500/30 text-[10px] font-mono-cad text-sky-100">
                  {existingPours.length}
                </span>
              )}
            </button>

            {/* AutoRoute Split Button (Open Smart AutoRouter Modal + Quick Setup Strip) */}
            <div className="inline-flex items-center rounded overflow-hidden border border-emerald-600/50">
              <button
                onClick={onOpenAutorouterModal}
                title="Otevřít EAGLE Smart AutoRouter (PathFinder Rip-Up & Reroute + Varianty)"
                className="inline-flex items-center gap-1 px-2 py-1 bg-[#252A34] hover:bg-emerald-800/80 text-emerald-300 hover:text-white text-xs font-medium whitespace-nowrap transition-colors"
              >
                <Cpu className="w-3.5 h-3.5" />
                <span>AutoRoute</span>
              </button>
              <button
                onClick={() => {
                  setShowAutorouterPanel((v) => !v);
                  setShowGroundPlanePanel(false);
                }}
                title="Rychlé nastavení AutoRouteru (Vrstvy Top/Bottom, Grid, Effort, Via Cost)"
                className={`px-1.5 py-1 border-l border-emerald-600/40 text-xs transition-colors ${
                  showAutorouterPanel
                    ? 'bg-emerald-700 text-white'
                    : 'bg-[#1E222A] text-emerald-300 hover:bg-emerald-800/70 hover:text-white'
                }`}
              >
                <Settings2 className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              onClick={onRipupAll}
              title="Odstranit všechny routované spoje (RIPUP ;)"
              className="px-2 py-1 bg-[#252A34] hover:bg-red-900/70 text-[#C5CCD6] hover:text-red-200 rounded text-xs whitespace-nowrap transition-colors"
            >
              Ripup ;
            </button>
            <button
              onClick={() => setRealisticPreview((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap transition-colors ${
                realisticPreview
                  ? 'bg-emerald-700 text-white'
                  : 'bg-[#252A34] text-[#C5CCD6] hover:bg-[#313846]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              {realisticPreview ? 'CAD pohled' : 'Náhled DPS'}
            </button>
          </div>
        </div>

        {/* Contextual Secondary Bar for Board Drawing Layer Types (Dimension, Milling, Restrict/Keepout for AutoRouter, Silkscreen) */}
        {(showDrawLayersPanel ||
          activeTool === 'wire' ||
          activeTool === 'rect' ||
          activeTool === 'circle' ||
          (activeTool === 'polygon' && polygonDrawMode === 'zone')) && (
          <div className="bg-[#161A22] border-b border-amber-500/45 px-3 py-2 flex flex-wrap items-center justify-between gap-2.5 text-xs shrink-0 select-none">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-amber-300 inline-flex items-center gap-1 whitespace-nowrap">
                <Ban className="w-3.5 h-3.5 text-rose-400" />
                Vrstva / Typ čáry:
              </span>

              {/* Full EAGLE Layer / Line Type Dropdown */}
              <select
                value={drawLayer}
                onChange={(e) => {
                  const val = parseInt(e.target.value, 10);
                  setDrawLayer(val);
                  const opt = BOARD_DRAW_LAYER_OPTIONS.find((o) => o.layer === val);
                  if (opt) setDrawLineWidthMm(opt.defaultWidthMm);
                  if (!['wire', 'rect', 'circle', 'polygon'].includes(activeTool)) {
                    onSelectTool([39, 40, 41, 42, 43, -4142].includes(val) ? 'rect' : 'wire');
                  }
                }}
                className="bg-[#12151B] border border-[#3B4454] rounded px-2 py-0.5 text-white font-mono-cad text-[11px] focus:outline-none focus:border-amber-400"
              >
                <optgroup label="Obrys desky & Frézování">
                  <option value={20}>20 Dimension (Obrys desky DPS)</option>
                  <option value={46}>46 Milling (Frézovaný výřez — zákaz Top+Bot+Via)</option>
                </optgroup>
                <optgroup label="AutoRouter Keepouty / Restrict zóny">
                  <option value={41}>41 tRestrict (Zákaz tras & mědi 1 Top)</option>
                  <option value={42}>42 bRestrict (Zákaz tras & mědi 16 Bot)</option>
                  <option value={-4142}>41+42 t+bRestrict (Zákaz tras OBĚ vrstvy)</option>
                  <option value={43}>43 vRestrict (Zákaz prokovů Via)</option>
                  <option value={39}>39 tKeepout (Keepout součástek Top)</option>
                  <option value={40}>40 bKeepout (Keepout součástek Bot)</option>
                </optgroup>
                <optgroup label="Potisk & Dokumentace">
                  <option value={21}>21 tPlace (Horní potisk)</option>
                  <option value={22}>22 bPlace (Spodní potisk)</option>
                  <option value={51}>51 tDocu (Dokumentace Top)</option>
                  <option value={52}>52 bDocu (Dokumentace Bot)</option>
                  <option value={48}>48 Document (Dokumentace)</option>
                </optgroup>
                {customBoardLayers.length > 0 && (
                  <optgroup label="Vlastní vrstvy (Custom)">
                    {customBoardLayers.map((cl) => (
                      <option key={cl.number} value={cl.number}>
                        {cl.number} {cl.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>

              {/* Quick 1-click EAGLE Layer Presets */}
              <div className="flex items-center gap-1 flex-wrap">
                {(
                  [
                    { layer: 20, label: '20 Dimension', tool: 'wire' as BoardTool, dot: '#FACC15', tip: 'Obrys desky DPS (AutoRouter drží trasy uvnitř)' },
                    { layer: 41, label: '41 tRestrict', tool: 'rect' as BoardTool, dot: '#F43F5E', tip: 'Zákaz tras AutoRouteru & mědi na 1 Top' },
                    { layer: 42, label: '42 bRestrict', tool: 'rect' as BoardTool, dot: '#3B82F6', tip: 'Zákaz tras AutoRouteru & mědi na 16 Bot' },
                    { layer: -4142, label: '41+42 Obě', tool: 'rect' as BoardTool, dot: '#EC4899', tip: 'Zákaz tras AutoRouteru na Top i Bottom současně (např. pod anténou)' },
                    { layer: 43, label: '43 vRestrict', tool: 'rect' as BoardTool, dot: '#10B981', tip: 'Zákaz prokovů (Via) — trasy projdou, prokov ne' },
                    { layer: 39, label: '39 tKeepout', tool: 'rect' as BoardTool, dot: '#F59E0B', tip: 'Zóna zákazu součástek na vrstvě Top' },
                    { layer: 46, label: '46 Milling', tool: 'wire' as BoardTool, dot: '#22D3EE', tip: 'Vnitřní výřez/drážka — blokuje Top, Bot i prokovy' },
                    { layer: 21, label: '21 tPlace', tool: 'wire' as BoardTool, dot: '#D4D8DF', tip: 'Horní potisk součástek (Silkscreen)' },
                  ] as const
                ).map((preset) => (
                  <button
                    key={preset.layer}
                    type="button"
                    title={preset.tip}
                    onClick={() => {
                      setDrawLayer(preset.layer);
                      if (!['wire', 'rect', 'circle', 'polygon'].includes(activeTool)) {
                        onSelectTool(preset.tool);
                      }
                    }}
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono-cad text-[11px] border transition-colors ${
                      drawLayer === preset.layer
                        ? 'bg-[#283142] border-amber-400 text-white font-semibold'
                        : 'bg-[#12151B] border-[#303744] text-[#9AA5B4] hover:text-white'
                    }`}
                  >
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: preset.dot }} />
                    <span>{preset.label}</span>
                  </button>
                ))}
              </div>

              <div className="h-4 w-px bg-[#2E3440]" />

              {/* Drawing Shape Switcher (Line / Rect / Circle / Polygon) */}
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setRectStart(null);
                    setCircleCenter(null);
                    setPolyPoints([]);
                    onSelectTool('wire');
                  }}
                  title="Kreslit lomenou čáru v aktivní vrstvě (W)"
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] transition-colors ${
                    activeTool === 'wire'
                      ? 'bg-[#2E7DDF] border-[#58A6FF] text-white font-medium'
                      : 'bg-[#1D222B] border-[#343B47] text-[#C5CCD6] hover:text-white'
                  }`}
                >
                  <Slash className="w-3 h-3" />
                  Čára
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setWireStart(null);
                    setCircleCenter(null);
                    setPolyPoints([]);
                    onSelectTool('rect');
                  }}
                  title="Kreslit obdélníkovou zónu Keepout/Restrict (B)"
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] transition-colors ${
                    activeTool === 'rect'
                      ? 'bg-[#2E7DDF] border-[#58A6FF] text-white font-medium'
                      : 'bg-[#1D222B] border-[#343B47] text-[#C5CCD6] hover:text-white'
                  }`}
                >
                  <Square className="w-3 h-3" />
                  Obdélník
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setWireStart(null);
                    setRectStart(null);
                    setPolyPoints([]);
                    onSelectTool('circle');
                  }}
                  title="Kreslit kruhovou zónu nebo výřez (C)"
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] transition-colors ${
                    activeTool === 'circle'
                      ? 'bg-[#2E7DDF] border-[#58A6FF] text-white font-medium'
                      : 'bg-[#1D222B] border-[#343B47] text-[#C5CCD6] hover:text-white'
                  }`}
                >
                  <Circle className="w-3 h-3" />
                  Kružnice
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setWireStart(null);
                    setRectStart(null);
                    setCircleCenter(null);
                    setPolygonDrawMode('zone');
                    onSelectTool('polygon');
                  }}
                  title="Kreslit nepravidelnou polygonální zónu Restrict/Keepout/Milling"
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] transition-colors ${
                    activeTool === 'polygon' && polygonDrawMode === 'zone'
                      ? 'bg-[#2E7DDF] border-[#58A6FF] text-white font-medium'
                      : 'bg-[#1D222B] border-[#343B47] text-[#C5CCD6] hover:text-white'
                  }`}
                >
                  <Pentagon className="w-3 h-3" />
                  Polygon
                </button>
              </div>

              {/* Line Width */}
              <div className="flex items-center gap-1">
                <span className="text-[#8B95A5]">Tloušťka:</span>
                <select
                  value={drawLineWidthMm}
                  onChange={(e) => setDrawLineWidthMm(parseFloat(e.target.value))}
                  className="bg-[#12151B] border border-[#343B47] rounded px-1.5 py-0.5 text-white font-mono-cad text-[11px]"
                >
                  <option value={0.1}>0.10 mm</option>
                  <option value={0.15}>0.15 mm</option>
                  <option value={0.2}>0.20 mm</option>
                  <option value={0.254}>0.254 mm</option>
                  <option value={0.4}>0.40 mm</option>
                  <option value={0.5}>0.50 mm</option>
                </select>
              </div>
            </div>

            <div className="flex items-center gap-2 text-[11px] text-[#9AA5B4]">
              <span className="hidden xl:inline">
                {drawLayer === -4142
                  ? 'Blokuje AutoRouter & měď na vrstvě 1 Top i 16 Bottom'
                  : BOARD_DRAW_LAYER_OPTIONS.find((o) => o.layer === drawLayer)?.hint || ''}
              </span>
              <button
                type="button"
                onClick={() => setShowDrawLayersPanel(false)}
                className="px-2 py-0.5 bg-[#252A34] hover:bg-[#313846] text-[#94A3B8] hover:text-white rounded"
              >
                Zavřít
              </button>
            </div>
          </div>
        )}

        {/* Contextual Secondary Bar when Polygon Tool (Copper mode) or Ground Plane Panel is open */}
        {(showGroundPlanePanel || (activeTool === 'polygon' && polygonDrawMode === 'copper')) && (
          <div className="bg-[#161A22] border-b border-sky-500/40 px-3 py-2 flex flex-wrap items-center justify-between gap-3 text-xs shrink-0 select-none">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-semibold text-sky-300 inline-flex items-center gap-1">
                <Pentagon className="w-3.5 h-3.5" />
                POLYGON / Ground Plane:
              </span>

              {/* Signal Name */}
              <div className="flex items-center gap-1">
                <span className="text-[#8B95A5]">Signal:</span>
                <select
                  value={availableSignalNames.includes(polygonConfig.signalName) ? polygonConfig.signalName : 'custom'}
                  onChange={(e) => {
                    if (e.target.value !== 'custom') {
                      onChangePolygonConfig({ signalName: e.target.value });
                    }
                  }}
                  className="bg-[#12151B] border border-[#343B47] rounded px-1.5 py-0.5 text-white font-mono-cad text-[11px]"
                >
                  {availableSignalNames.map((sName) => (
                    <option key={sName} value={sName}>
                      {sName}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={polygonConfig.signalName}
                  onChange={(e) => onChangePolygonConfig({ signalName: e.target.value.toUpperCase() || 'GND' })}
                  className="w-16 bg-[#12151B] border border-[#343B47] rounded px-1.5 py-0.5 text-amber-300 font-mono-cad text-[11px]"
                  title="Název signálu měděné plochy (např. GND, +3V3)"
                />
              </div>

              {/* Layer (Full 1..16 Copper Layers) */}
              <div className="flex items-center gap-1">
                <span className="text-[#8B95A5]">Vrstva:</span>
                <select
                  value={polygonConfig.layer}
                  onChange={(e) => {
                    const l = Math.max(1, Math.min(16, parseInt(e.target.value, 10) || 16));
                    onChangePolygonConfig({ layer: l });
                    onChangeRoutingLayer(l);
                  }}
                  className="bg-[#12151B] border border-[#343B47] rounded px-1.5 py-0.5 text-white font-mono-cad text-[11px]"
                >
                  {ALL_COPPER_LAYERS.map((lNum) => (
                    <option key={lNum} value={lNum}>
                      {getCopperLayerName(lNum)}
                    </option>
                  ))}
                </select>
              </div>

              {/* Isolate (Clearance around pads/traces) */}
              <div className="flex items-center gap-1" title="Izolační mezera kolem cizích plošek a tras (Isolate)">
                <span className="text-[#8B95A5]">Isolate:</span>
                <select
                  value={polygonConfig.isolateMm}
                  onChange={(e) => onChangePolygonConfig({ isolateMm: parseFloat(e.target.value) })}
                  className="bg-[#12151B] border border-[#343B47] rounded px-1.5 py-0.5 text-white font-mono-cad text-[11px]"
                >
                  <option value={0.2}>0.20 mm (8 mil)</option>
                  <option value={0.254}>0.254 mm (10 mil)</option>
                  <option value={0.3048}>0.305 mm (12 mil)</option>
                  <option value={0.4064}>0.406 mm (16 mil)</option>
                  <option value={0.508}>0.508 mm (20 mil)</option>
                  <option value={0.635}>0.635 mm (25 mil)</option>
                  <option value={0.8}>0.80 mm (32 mil)</option>
                </select>
              </div>

              {/* Pour Style: Solid vs Hatch */}
              <div className="flex items-center gap-1">
                <span className="text-[#8B95A5]">Pour:</span>
                <select
                  value={polygonConfig.pour}
                  onChange={(e) => onChangePolygonConfig({ pour: e.target.value as 'solid' | 'hatch' })}
                  className="bg-[#12151B] border border-[#343B47] rounded px-1.5 py-0.5 text-white font-mono-cad text-[11px]"
                >
                  <option value="solid">Solid (Plná měď)</option>
                  <option value="hatch">Hatch (Mřížka)</option>
                </select>
              </div>

              {polygonConfig.pour === 'hatch' && (
                <div className="flex items-center gap-1">
                  <span className="text-[#8B95A5]">Spacing:</span>
                  <select
                    value={polygonConfig.spacingMm}
                    onChange={(e) => onChangePolygonConfig({ spacingMm: parseFloat(e.target.value) })}
                    className="bg-[#12151B] border border-[#343B47] rounded px-1.5 py-0.5 text-white font-mono-cad text-[11px]"
                  >
                    <option value={0.5}>0.50 mm</option>
                    <option value={0.8}>0.80 mm</option>
                    <option value={1.0}>1.00 mm</option>
                    <option value={1.27}>1.27 mm</option>
                  </select>
                </div>
              )}

              {/* Thermals & Orphans checkboxes */}
              <label className="inline-flex items-center gap-1 text-[#C5CCD6] cursor-pointer" title="Připojit plošky stejného signálu pomocí tepelných můstků (+) pro snadné pájení">
                <input
                  type="checkbox"
                  checked={polygonConfig.thermals}
                  onChange={(e) => onChangePolygonConfig({ thermals: e.target.checked })}
                  className="rounded border-[#343B47]"
                />
                <span>Thermals (+)</span>
              </label>

              <label className="inline-flex items-center gap-1 text-[#C5CCD6] cursor-pointer" title="Ponechat izolované ostrůvky mědi (Orphans)">
                <input
                  type="checkbox"
                  checked={polygonConfig.orphans}
                  onChange={(e) => onChangePolygonConfig({ orphans: e.target.checked })}
                  className="rounded border-[#343B47]"
                />
                <span>Orphans</span>
              </label>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={onPourFullBoardGroundPlane}
                title="Jedním kliknutím vytvořit/aktualizovat Ground Plane přes celý obrys desky"
                className="px-2.5 py-1 bg-sky-600 hover:bg-sky-500 text-white rounded font-medium text-xs whitespace-nowrap transition-colors shadow"
              >
                Rozlít {polygonConfig.signalName} po celé desce
              </button>
              <button
                onClick={() => onSelectTool('polygon')}
                className={`px-2 py-1 rounded text-xs whitespace-nowrap border transition-colors ${
                  activeTool === 'polygon'
                    ? 'bg-[#2E7DDF] border-[#58A6FF] text-white'
                    : 'bg-[#252A34] border-[#343B47] text-[#C5CCD6] hover:text-white'
                }`}
              >
                Kreslit obrys ručně
              </button>
              {existingPours.map((ep) => (
                <span
                  key={`${ep.signalName}_${ep.id}`}
                  className="inline-flex items-center gap-1 px-2 py-0.5 bg-[#252A34] border border-[#343B47] rounded font-mono-cad text-[11px] text-[#E6E9EF]"
                >
                  <span>
                    {ep.signalName} ({getCopperLayerShortLabel(ep.layer)}, iso {ep.isolate}mm)
                  </span>
                  <button
                    onClick={() => onDeletePolygonPour(ep.signalName, ep.id)}
                    title="Smazat tuto měděnou plochu"
                    className="text-red-400 hover:text-red-200 ml-1"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Contextual Secondary Bar for EAGLE AutoRouter Setup */}
        {showAutorouterPanel && (
          <div className="bg-[#161A22] border-b border-emerald-500/40 px-3 py-2 flex flex-wrap items-center justify-between gap-3 text-xs shrink-0 select-none">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-semibold text-emerald-300 inline-flex items-center gap-1">
                <Cpu className="w-3.5 h-3.5" />
                EAGLE A* AutoRouter Setup:
              </span>

              <div className="flex items-center gap-1" title="Preferovaný směr routování na vrstvě 1 Top">
                <span className="text-[#8B95A5]">1 Top:</span>
                <select
                  value={routeConfig.topDirection}
                  onChange={(e) =>
                    onChangeRouteConfig({ topDirection: e.target.value as EagleRouteConfig['topDirection'] })
                  }
                  className="bg-[#12151B] border border-[#343B47] rounded px-1.5 py-0.5 text-white font-mono-cad text-[11px]"
                >
                  <option value="-">- (Horizontálně)</option>
                  <option value="|">| (Vertikálně)</option>
                  <option value="*">* (Všechny směry 45°)</option>
                  <option value="off">N/A (Vypnuto - 1 vrstva)</option>
                </select>
              </div>

              <div className="flex items-center gap-1" title="Preferovaný směr routování na vrstvě 16 Bottom">
                <span className="text-[#8B95A5]">16 Bottom:</span>
                <select
                  value={routeConfig.bottomDirection}
                  onChange={(e) =>
                    onChangeRouteConfig({ bottomDirection: e.target.value as EagleRouteConfig['bottomDirection'] })
                  }
                  className="bg-[#12151B] border border-[#343B47] rounded px-1.5 py-0.5 text-white font-mono-cad text-[11px]"
                >
                  <option value="|">| (Vertikálně)</option>
                  <option value="-">- (Horizontálně)</option>
                  <option value="*">* (Všechny směry 45°)</option>
                  <option value="off">N/A (Vypnuto - 1 vrstva)</option>
                </select>
              </div>

              <div className="flex items-center gap-1" title="Krok routovací mřížky A* algoritmu">
                <span className="text-[#8B95A5]">Routing Grid:</span>
                <select
                  value={routeConfig.routingGridMm}
                  onChange={(e) => onChangeRouteConfig({ routingGridMm: parseFloat(e.target.value) })}
                  className="bg-[#12151B] border border-[#343B47] rounded px-1.5 py-0.5 text-white font-mono-cad text-[11px]"
                >
                  <option value={0.25}>0.25 mm (Jemný)</option>
                  <option value={0.3175}>0.3175 mm (12.5 mil)</option>
                  <option value={0.35}>0.35 mm (Standard)</option>
                  <option value={0.5}>0.50 mm (20 mil)</option>
                  <option value={0.635}>0.635 mm (25 mil)</option>
                </select>
              </div>

              <div className="flex items-center gap-1" title="Cena prokovu (vyšší hodnota = méně prokovů)">
                <span className="text-[#8B95A5]">Via Cost:</span>
                <select
                  value={routeConfig.viaCost}
                  onChange={(e) => onChangeRouteConfig({ viaCost: parseInt(e.target.value, 10) })}
                  className="bg-[#12151B] border border-[#343B47] rounded px-1.5 py-0.5 text-white font-mono-cad text-[11px]"
                >
                  <option value={8}>Nízká (8)</option>
                  <option value={14}>Střední (14)</option>
                  <option value={24}>Vysoká — min. vias (24)</option>
                </select>
              </div>
              <div className="flex items-center gap-1" title="Úroveň výpočtu (počet soutěžících variant & Rip-Up iterací)">
                <span className="text-[#8B95A5]">Effort:</span>
                <select
                  value={routeConfig.effort || 'medium'}
                  onChange={(e) =>
                    onChangeRouteConfig({ effort: e.target.value as EagleRouteConfig['effort'] })
                  }
                  className="bg-[#12151B] border border-[#343B47] rounded px-1.5 py-0.5 text-emerald-300 font-mono-cad text-[11px]"
                >
                  <option value="low">Nízká (2 var)</option>
                  <option value="medium">Střední (4 var)</option>
                  <option value="high">Vysoká (6 var)</option>
                </select>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={onOpenAutorouterModal}
                className="px-3 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded font-medium text-xs whitespace-nowrap transition-colors shadow"
              >
                Varianty &amp; PathFinder ({airwires.length} airwires)
              </button>
              <button
                onClick={onRunAutorouter}
                title="Okamžitě spustit chytrý AutoRouter bez otevírání dialogu"
                className="px-2.5 py-1 bg-[#252A34] hover:bg-emerald-800/70 text-emerald-300 hover:text-white border border-emerald-600/40 rounded font-medium text-xs whitespace-nowrap transition-colors"
              >
                Rychlé routování
              </button>
              <button
                onClick={() => setShowAutorouterPanel(false)}
                className="px-2 py-1 bg-[#252A34] hover:bg-[#313846] text-[#94A3B8] hover:text-white rounded text-xs"
              >
                Zavřít
              </button>
            </div>
          </div>
        )}

        {/* Active Signal Isolation Strip (Multi-Signal Ctrl+Click Mode) */}
        {isolateModeActive && (
          <div className="bg-[#141923] border-b border-amber-500/50 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0 select-none">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 font-semibold text-amber-300 font-mono-cad text-[11px]">
                <Focus className="w-3.5 h-3.5" />
                IZOLOVANÉ SIGNÁLY:
              </span>
              {isolatedSignals.length === 0 ? (
                <span className="text-[#94A3B8] text-[11px]">
                  Klikněte na trasu, pad nebo signál v panelu Signals (Ctrl+klik přidá další)
                </span>
              ) : (
                isolatedSignals.map((sigName, idx) => {
                  const chipColor = ISOLATION_COLORS[idx % ISOLATION_COLORS.length];
                  return (
                    <span
                      key={sigName}
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#1E2533] border font-mono-cad text-[11px] font-semibold text-white"
                      style={{ borderColor: chipColor }}
                    >
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: chipColor }} />
                      <span>{sigName}</span>
                      {onToggleIsolatedSignal && (
                        <button
                          type="button"
                          onClick={() => onToggleIsolatedSignal(sigName, 'remove')}
                          title={`Odebrat ${sigName} z izolace`}
                          className="text-[#94A3B8] hover:text-white"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </span>
                  );
                })
              )}
              {onToggleIsolatedSignal && (
                <select
                  value=""
                  onChange={(e) => {
                    if (e.target.value) onToggleIsolatedSignal(e.target.value, 'toggle');
                  }}
                  title="Přidat další signál do izolovaného pohledu"
                  className="bg-[#10141C] border border-[#343E52] rounded px-1.5 py-0.5 text-[11px] font-mono-cad text-[#C5CCD6] focus:outline-none focus:border-amber-400"
                >
                  <option value="">+ Přidat signál...</option>
                  {availableSignalNames
                    .filter((s) => !isolatedSignals.includes(s))
                    .map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                </select>
              )}
              <span className="hidden xl:inline text-[11px] text-[#8B95A5] ml-1">
                · Ctrl+klik na desce nebo v Signals přidá/odebere signál
              </span>
            </div>
            {onClearIsolatedSignals && (
              <button
                type="button"
                onClick={onClearIsolatedSignals}
                className="px-2.5 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/60 text-amber-200 font-medium text-[11px] whitespace-nowrap transition-colors"
              >
                Zobrazit vše (Esc)
              </button>
            )}
          </div>
        )}

        {/* Canvas Container */}
        <div ref={containerRef} className="relative flex-1 min-w-0 min-h-0 overflow-hidden">
          <canvas
            ref={canvasRef}
            onMouseMove={handleMouseMove}
            onMouseLeave={() => {
              setHoverCard(null);
              setHoveredAnchor(null);
            }}
            onMouseDown={handleMouseDown}
            onDoubleClick={handleDoubleClick}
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

          {activeTool === 'route' && routeStart && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 bg-[#1E2229]/95 border border-[#2E7DDF] px-4 py-1.5 rounded text-xs text-white flex items-center gap-3 shadow-lg">
              <span>
                ROUTE <strong className="font-mono-cad text-amber-300">{routeStart.signal}</strong> · Vrstva{' '}
                {getCopperLayerName(routingLayer)} · Šířka {traceWidthMm} mm · Bend {bendStyle} (Pravý klik = ohyb · Mezerník = Via + přepnout vrstvu · Esc = konec)
              </span>
            </div>
          )}

          {activeTool === 'polygon' && polyPoints.length > 0 && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 bg-[#1E2229]/95 border border-emerald-500/70 px-4 py-1.5 rounded text-xs text-white shadow-lg">
              {polygonDrawMode === 'zone'
                ? `POLYGON ${getBoardPlainLayerStyle(drawLayer).label} (${polyPoints.length} bodů) — Klikněte na počáteční bod nebo dvojklikem uzavřete zónu (Esc = zrušit)`
                : `POLYGON ${polygonConfig.signalName} (${polyPoints.length} bodů) — Klikněte na počáteční bod nebo dvojklikem uzavřete měděnou plochu (Esc = zrušit)`}
            </div>
          )}

          {activeTool === 'wire' && wireStart && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 bg-[#1E2229]/95 border border-amber-500/70 px-4 py-1.5 rounded text-xs text-white shadow-lg">
              LINE <strong className="font-mono-cad text-amber-300">{getBoardPlainLayerStyle(drawLayer).label}</strong> · Šířka {drawLineWidthMm} mm (Pravý klik = ohyb · Dvojklik / Esc = ukončit čáru)
            </div>
          )}

          {activeTool === 'rect' && rectStart && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 bg-[#1E2229]/95 border border-rose-500/70 px-4 py-1.5 rounded text-xs text-white shadow-lg">
              RECT <strong className="font-mono-cad text-rose-300">{getBoardPlainLayerStyle(drawLayer).label}</strong> — Klikněte na protilehlý roh zóny (Pravý klik / Esc = zrušit)
            </div>
          )}

          {activeTool === 'circle' && circleCenter && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 bg-[#1E2229]/95 border border-cyan-500/70 px-4 py-1.5 rounded text-xs text-white shadow-lg">
              CIRCLE <strong className="font-mono-cad text-cyan-300">{getBoardPlainLayerStyle(drawLayer).label}</strong> — Klikněte pro nastavení poloměru (Pravý klik / Esc = zrušit)
            </div>
          )}

          {/* Right-Click Context Menu */}
          {contextMenu && (
            <div
              style={{ left: contextMenu.sx, top: contextMenu.sy }}
              className="absolute z-40 w-56 bg-[#1E222A] border border-[#3B4454] rounded shadow-2xl py-1 text-xs text-[#E6E9EF]"
            >
              <div className="px-3 py-1 text-[10px] font-mono-cad text-[#8B95A5] border-b border-[#2E3440]">
                {contextMenu.plainTextId
                  ? 'Text na desce (Rich Text)'
                  : contextMenu.trace && !contextMenu.elementName
                  ? `Trasa ${contextMenu.trace.signal} (${getCopperLayerName(contextMenu.trace.layer)})`
                  : contextMenu.plainShape
                  ? `Objekt (${resolvePlainLayerStyle(contextMenu.plainShape.layer).label})`
                  : `Pouzdro ${contextMenu.elementName}${contextMenu.isLocked ? ' (Zamčeno)' : ''}`}
              </div>
              {contextMenu.plainTextId && (
                <>
                  {onEditBoardPlainText && (
                    <button
                      onClick={() => {
                        const tid = contextMenu.plainTextId!;
                        setContextMenu(null);
                        onEditBoardPlainText(tid);
                      }}
                      className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white"
                    >
                      Upravit text (Rich Text)...
                    </button>
                  )}
                  {onRotateBoardText && (
                    <button
                      onClick={() => {
                        const tid = contextMenu.plainTextId!;
                        setContextMenu(null);
                        onRotateBoardText({ kind: 'plain', textId: tid });
                      }}
                      className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white"
                    >
                      Otočit o 90°
                    </button>
                  )}
                  {onDeleteBoardPlainText && (
                    <>
                      <div className="h-px bg-[#2E3440] my-1" />
                      <button
                        onClick={() => {
                          const tid = contextMenu.plainTextId!;
                          setContextMenu(null);
                          onDeleteBoardPlainText(tid);
                        }}
                        className="w-full px-3 py-1.5 text-left hover:bg-red-700 text-red-300 hover:text-white"
                      >
                        Smazat text
                      </button>
                    </>
                  )}
                </>
              )}
              {contextMenu.plainShape && (
                <>
                  {onChangePlainShapeLayer && (
                    <div className="px-2 py-1.5 space-y-1">
                      <div className="text-[10px] text-[#8B95A5] px-1">Přesunout do vrstvy (CHANGE LAYER):</div>
                      <div className="max-h-36 overflow-y-auto space-y-0.5">
                        {[20, 46, 41, 42, 43, 39, 40, 21, 22, 51, 52, 48, ...customBoardLayers.map((c) => c.number)]
                          .filter((num, idx, arr) => num !== contextMenu.plainShape!.layer && arr.indexOf(num) === idx)
                          .map((targetNum) => {
                            const st = resolvePlainLayerStyle(targetNum);
                            return (
                              <button
                                key={targetNum}
                                disabled={isLayerLocked(contextMenu.plainShape!.layer)}
                                onClick={() => {
                                  const ps = contextMenu.plainShape!;
                                  setContextMenu(null);
                                  onChangePlainShapeLayer(ps.kind, ps.id, targetNum);
                                }}
                                className="w-full px-2 py-1 text-left rounded hover:bg-[#2E7DDF] hover:text-white disabled:opacity-40 flex items-center gap-2 font-mono-cad text-[11px]"
                              >
                                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: st.stroke }} />
                                <span className="truncate">{st.label}</span>
                              </button>
                            );
                          })}
                      </div>
                    </div>
                  )}
                  {onDeleteBoardPlainShape && (
                    <>
                      <div className="h-px bg-[#2E3440] my-1" />
                      <button
                        disabled={isLayerLocked(contextMenu.plainShape.layer)}
                        onClick={() => {
                          const ps = contextMenu.plainShape!;
                          setContextMenu(null);
                          onDeleteBoardPlainShape(ps.kind, ps.id);
                        }}
                        className="w-full px-3 py-1.5 text-left hover:bg-red-700 text-red-300 hover:text-white disabled:opacity-40"
                      >
                        Smazat objekt
                      </button>
                    </>
                  )}
                </>
              )}
              {contextMenu.trace && (
                <>
                  <button
                    onClick={() => {
                      const tr = contextMenu.trace!;
                      setContextMenu(null);
                      onSelectTrace({ signal: tr.signal, wireId: tr.wireId });
                      onSelectSignal(tr.signal);
                      onSelectElement(null);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white"
                  >
                    Vlastnosti trasy (INFO / Properties)
                  </button>
                  {onRenameSignalPrompt && (
                    <button
                      onClick={() => {
                        const tr = contextMenu.trace!;
                        setContextMenu(null);
                        onRenameSignalPrompt(tr.signal);
                      }}
                      className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white"
                    >
                      Přejmenovat signál (NAME)...
                    </button>
                  )}
                  {onEditTraceWidthPrompt && (
                    <button
                      disabled={isLayerLocked(contextMenu.trace.layer)}
                      onClick={() => {
                        const tr = contextMenu.trace!;
                        setContextMenu(null);
                        onEditTraceWidthPrompt(tr.signal, tr.wireId, tr.width);
                      }}
                      className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white disabled:opacity-40"
                    >
                      Změnit šířku úseku ({contextMenu.trace.width} mm)...
                    </button>
                  )}
                  {onApplySignalTraceWidth && (
                    <button
                      onClick={() => {
                        const tr = contextMenu.trace!;
                        setContextMenu(null);
                        onApplySignalTraceWidth(tr.signal, traceWidthMm);
                      }}
                      className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white"
                    >
                      Šířka {traceWidthMm} mm pro celý signál
                    </button>
                  )}
                  <div className="px-3 py-1.5 flex items-center justify-between gap-2 border-y border-[#2E3440]/70 my-0.5">
                    <span className="text-[11px] text-[#9AA5B4]">Vrstva úseku:</span>
                    <select
                      disabled={isLayerLocked(contextMenu.trace.layer)}
                      value={contextMenu.trace.layer}
                      onChange={(e) => {
                        const tr = contextMenu.trace!;
                        const nextL = parseInt(e.target.value, 10);
                        setContextMenu(null);
                        onUpdateTraceProp(tr.signal, tr.wireId, { layer: nextL });
                      }}
                      className="bg-[#12151B] border border-[#343B47] rounded px-1.5 py-0.5 text-[11px] font-mono-cad text-white disabled:opacity-40"
                    >
                      {ALL_COPPER_LAYERS.map((lNum) => (
                        <option key={lNum} value={lNum}>
                          {getCopperLayerName(lNum)}
                        </option>
                      ))}
                    </select>
                  </div>
                  {onFlipSignalTracesLayer && (
                    <button
                      onClick={() => {
                        const tr = contextMenu.trace!;
                        setContextMenu(null);
                        onFlipSignalTracesLayer(tr.signal);
                      }}
                      className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white"
                    >
                      Přehodit celý signál (Top ↔ Bot)
                    </button>
                  )}
                  {onOpenNetClasses && (
                    <button
                      onClick={() => {
                        const tr = contextMenu.trace!;
                        setContextMenu(null);
                        onOpenNetClasses(tr.signal);
                      }}
                      className="w-full px-3 py-1.5 text-left text-sky-300 hover:bg-[#2E7DDF] hover:text-white"
                    >
                      Pravidla sítě (Net Class / Diff pár)...
                    </button>
                  )}
                  {onToggleIsolatedSignal && (
                    <button
                      onClick={() => {
                        const tr = contextMenu.trace!;
                        setContextMenu(null);
                        onToggleIsolatedSignal(tr.signal, 'toggle');
                      }}
                      className="w-full px-3 py-1.5 text-left text-amber-300 hover:bg-amber-600 hover:text-white"
                    >
                      {isolatedSignals.includes(contextMenu.trace.signal)
                        ? `Odebrat ${contextMenu.trace.signal} z izolace`
                        : `Izolovat signál ${contextMenu.trace.signal} (Ctrl+klik)`}
                    </button>
                  )}
                  <div className="h-px bg-[#2E3440] my-1" />
                  <button
                    disabled={isLayerLocked(contextMenu.trace.layer)}
                    onClick={() => {
                      const tr = contextMenu.trace!;
                      setContextMenu(null);
                      onRipupTrace(tr.signal, tr.wireId);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-red-700 text-red-300 hover:text-white disabled:opacity-40"
                  >
                    Ripup tento segment
                  </button>
                  <button
                    onClick={() => {
                      const tr = contextMenu.trace!;
                      setContextMenu(null);
                      onRipupSignal(tr.signal);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-red-700 text-red-300 hover:text-white"
                  >
                    Ripup celý signál {contextMenu.trace.signal}
                  </button>
                </>
              )}
              {contextMenu.elementName && (
                <>
                  {contextMenu.trace && <div className="h-px bg-[#2E3440] my-1" />}
                  <button
                    onClick={() => {
                      const el = contextMenu.elementName!;
                      setContextMenu(null);
                      onSelectElement(el);
                      onSelectTrace(null);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white"
                  >
                    Vlastnosti součástky (INFO / Properties)
                  </button>
                  {onRenameElementPrompt && (
                    <button
                      onClick={() => {
                        const el = contextMenu.elementName!;
                        setContextMenu(null);
                        onRenameElementPrompt(el);
                      }}
                      className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white"
                    >
                      Přejmenovat (NAME)...
                    </button>
                  )}
                  {onEditElementValuePrompt && (
                    <button
                      onClick={() => {
                        const el = contextMenu.elementName!;
                        setContextMenu(null);
                        onEditElementValuePrompt(el);
                      }}
                      className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white"
                    >
                      Změnit hodnotu (VALUE)...
                    </button>
                  )}
                  <div className="h-px bg-[#2E3440] my-1" />
                  <button
                    disabled={contextMenu.isLocked}
                    onClick={() => {
                      const el = contextMenu.elementName!;
                      setContextMenu(null);
                      onSelectElement(el);
                      onSelectTrace(null);
                      onSelectTool('move');
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white disabled:opacity-40"
                  >
                    Move (Přesunout)
                  </button>
                  <button
                    disabled={contextMenu.isLocked}
                    onClick={() => {
                      const el = contextMenu.elementName!;
                      setContextMenu(null);
                      onRotateElement(el);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white disabled:opacity-40"
                  >
                    Rotate 90°
                  </button>
                  <button
                    disabled={contextMenu.isLocked}
                    onClick={() => {
                      const el = contextMenu.elementName!;
                      setContextMenu(null);
                      onMirrorElement(el);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white disabled:opacity-40"
                  >
                    Mirror (Top ↔ Bottom)
                  </button>
                  {onSmashElement && (
                    <button
                      onClick={() => {
                        const el = contextMenu.elementName!;
                        setContextMenu(null);
                        onSmashElement(el);
                      }}
                      className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white"
                    >
                      Smash (Oddělit &gt;NAME / &gt;VALUE)
                    </button>
                  )}
                  <button
                    onClick={() => {
                      const el = contextMenu.elementName!;
                      setContextMenu(null);
                      onToggleElementLock(el);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white"
                  >
                    {contextMenu.isLocked ? 'Unlock (Odemknout)' : 'Lock (Zamknout pozici)'}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
