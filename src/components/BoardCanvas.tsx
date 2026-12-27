import { resolvePadGeometry } from '../engine/routingGeometry';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { resolveDeviceVariant } from '../engine/deviceVariants';
import {
  AlertTriangle,
  Ban,
  BoxSelect,
  Cable,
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
  PlusCircle,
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
  type EagleDeviceSet,
  type EagleLayer,
  type EagleLibrary,
  type EaglePolygonConfig,
  type EagleProject,
  type EagleRouteConfig,
  type EagleWire,
  type RuleViolation,
  type SelectedBoardText,
  type SelectedBoardTrace,
  type WireBendStyle,
} from '../types/eagle';
import {
  boxInsideRect,
  boxIntersectsRect,
  computeBendPoints,
  computeEagleArcPoints,
  findPackage,
  getBoardElementBBox,
  moveBoardGroupContinuous,
  normalizeRect,
  pointInRect,
  segmentIntersectsRect,
  snapToGrid,
  transformPoint,
  type BoardExtraGroupMoves,
} from '../engine/eagleCadOps';
import {
  computeCurvedBendSegments,
  fitFreehandStrokeToArcs,
  getWireEndTangent,
  type CurvedSegmentSpec,
} from '../engine/handDrawnTraces';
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
import { boardOutline, computePadTransitions, COPPER_SCALE } from '../engine/copperPour';
import type { BoardAnalysisResult } from '../engine/boardAnalysis';
import { boardRectangleVertices, hitBoardPrimitive, type BoardPrimitiveHit, type BoardPrimitiveRef } from '../engine/boardInteraction';

const EMPTY_BOARD_ANALYSIS: BoardAnalysisResult = { copper: { pours: [], errors: [], warnings: [] }, airwires: [] };

interface BoardCanvasProps {
  onTransformBoardObjects: (targets: BoardPrimitiveRef[], operation: 'rotate' | 'mirror', origin: { x: number; y: number }) => void;
  onNotify: (message: string) => void;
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
  onOpenFootprint?: (partName: string) => void;
  onOpenViaProperties?: (signal: string, viaId: string) => void;
  onOpenPolygonProperties?: (polygonId: string, signal?: string) => void;
  onSelectTrace: (trace: SelectedBoardTrace | null) => void;
  onSelectSignal: (signal: string | null) => void;
  onMoveElementsAndTracesGroup: (
    elementMoves: { name: string; dx: number; dy: number }[],
    traceMoves: { signal: string; wireId: string; dx: number; dy: number }[],
    extraMoves?: BoardExtraGroupMoves
  ) => void;
  onUpdateTraceProp: (
    signal: string,
    wireId: string,
    updates: { layer?: number; width?: number; x1?: number; y1?: number; x2?: number; y2?: number }
  ) => void;
  onDeleteTracesGroup: (
    traces: SelectedBoardTrace[],
    extraDeletes?: {
      elementNames?: string[];
      plainTextIds?: string[];
      signalPolygons?: { signal: string; polygonId: string }[];
      plainWires?: string[];
      plainRects?: string[];
      plainCircles?: string[];
      plainPolygons?: string[];
      vias?: { signal: string; viaId: string }[];
      holes?: string[];
    }
  ) => void;
  onRotateElement: (name: string) => void;
  onMirrorElement: (name: string) => void;
  onToggleElementLock: (name: string) => void;
  onAddTraceSegmentsBatch: (
    signalName: string,
    segments: CurvedSegmentSpec[],
    layer: number,
    width: number
  ) => boolean;
  onConvertBoardToHandDrawn?: (style: 'rounded' | 'hand_drawn') => void;
  onAddVia: (signalName: string, x: number, y: number) => boolean;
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
  onDeleteBoardText?: (target: SelectedBoardText) => void;
  onToggleBoardGridUnit?: () => void;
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
  pendingAddPart?: { library: EagleLibrary; deviceset: EagleDeviceSet; deviceName?: string } | null;
  onOpenAddDialog?: () => void;
  onPlaceBoardElement?: (x: number, y: number, rot: number) => void;
  onCancelPendingPart?: () => void;
  onDeleteBoardElement?: (elementName: string) => void;
  onConnectBoardPads?: (
    padA: { element: string; pad: string },
    padB: { element: string; pad: string },
    preferredSignalName?: string
  ) => void;
  onOpenLayerDialog: () => void;
  onOpenDrcDialog: () => void;
  onRunRatsnest: () => void;
  ratsnestAnalysis: { pending: boolean; result?: BoardAnalysisResult; error?: string } | null;
  onRunAutorouter: () => void;
  onOpenAutorouterModal: () => void;
  onOpenNetClasses?: (focusSignal?: string | null) => void;
  onOpenPartAttachments?: (partName: string) => void;
  drcViolations: RuleViolation[];
  onCursorMove: (x: number, y: number) => void;
  zoomCommand: { action: 'in' | 'out' | 'fit'; seq: number };
}

interface ContextMenuState {
  primitive?: BoardPrimitiveHit;
  sx: number;
  sy: number;
  elementName?: string;
  trace?: SelectedBoardTrace & { layer: number; width: number };
  plainShape?: { kind: 'wire' | 'rect' | 'circle' | 'polygon'; id: string; layer: number };
  signalPolygon?: { signal: string; polygonId: string };
  via?: { signal: string; viaId: string };
  plainTextId?: string;
  boardText?: SelectedBoardText;
  boardTextLabel?: string;
  isLocked?: boolean;
}

interface GroupedBoardExtra {
  texts: SelectedBoardText[];
  signalPolygons: { signal: string; polygonId: string }[];
  plainWires: string[];
  plainRects: string[];
  plainCircles: string[];
  plainPolygons: string[];
  vias: { signal: string; viaId: string }[];
  holes: string[];
}

const EMPTY_GROUPED_BOARD_EXTRA: GroupedBoardExtra = {
  texts: [],
  signalPolygons: [],
  plainWires: [],
  plainRects: [],
  plainCircles: [],
  plainPolygons: [],
  vias: [],
  holes: [],
};

const countBoardExtra = (extra: GroupedBoardExtra): number =>
  extra.texts.length +
  extra.signalPolygons.length +
  extra.plainWires.length +
  extra.plainRects.length +
  extra.plainCircles.length +
  extra.plainPolygons.length +
  extra.vias.length +
  extra.holes.length;

const buildBoardExtraMoves = (extra: GroupedBoardExtra, dx: number, dy: number): BoardExtraGroupMoves => ({
  texts: extra.texts.map((target) => ({ target, dx, dy })),
  signalPolygons: extra.signalPolygons.map((p) => ({ ...p, dx, dy })),
  plainWires: extra.plainWires.map((id) => ({ id, dx, dy })),
  plainRects: extra.plainRects.map((id) => ({ id, dx, dy })),
  plainCircles: extra.plainCircles.map((id) => ({ id, dx, dy })),
  plainPolygons: extra.plainPolygons.map((id) => ({ id, dx, dy })),
  vias: extra.vias.map((v) => ({ ...v, dx, dy })),
  holes: extra.holes.map((id) => ({ id, dx, dy })),
});

const extraForPrimitive = (target: BoardPrimitiveRef): GroupedBoardExtra => ({
  ...EMPTY_GROUPED_BOARD_EXTRA,
  ...(target.kind === 'polygon' ? target.signal === undefined ? { plainPolygons: [target.id] }
    : { signalPolygons: [{ signal: target.signal, polygonId: target.id }] }
    : target.kind === 'via' ? { vias: [{ signal: target.signal, viaId: target.id }] }
    : target.kind === 'hole' ? { holes: [target.id] }
    : target.kind === 'wire' ? { plainWires: [target.id] }
    : target.kind === 'rect' ? { plainRects: [target.id] }
    : target.kind === 'circle' ? { plainCircles: [target.id] }
    : target.kind === 'text' ? { texts: [{ kind: 'plain', textId: target.id }] }
    : target.kind === 'attribute' ? { texts: [{ kind: 'attribute', elementName: target.elementName, attrName: target.id }] } : {}),
});

const primitivesForExtra = (extra: GroupedBoardExtra): BoardPrimitiveRef[] => [
  ...extra.signalPolygons.map(p => ({ kind: 'polygon' as const, id: p.polygonId, signal: p.signal })),
  ...extra.plainPolygons.map(id => ({ kind: 'polygon' as const, id })),
  ...extra.vias.map(v => ({ kind: 'via' as const, id: v.viaId, signal: v.signal })),
  ...extra.holes.map(id => ({ kind: 'hole' as const, id })),
  ...extra.plainWires.map(id => ({ kind: 'wire' as const, id })),
  ...extra.plainRects.map(id => ({ kind: 'rect' as const, id })),
  ...extra.plainCircles.map(id => ({ kind: 'circle' as const, id })),
  ...extra.texts.map(t => t.kind === 'plain' ? { kind: 'text' as const, id: t.textId }
    : { kind: 'attribute' as const, id: t.attrName, elementName: t.elementName }),
];

const samePrimitive = (a: BoardPrimitiveRef, b: BoardPrimitiveRef) => a.kind === b.kind && a.id === b.id &&
  ('signal' in a ? a.signal : undefined) === ('signal' in b ? b.signal : undefined) &&
  ('elementName' in a ? a.elementName : undefined) === ('elementName' in b ? b.elementName : undefined);

const polygonHandleMoves = (hit: BoardPrimitiveHit, dx: number, dy: number): BoardExtraGroupMoves => hit.target.kind !== 'polygon' ? {}
  : hit.target.signal === undefined ? { plainPolygons: [{ id: hit.target.id, dx, dy, vertexIndices: hit.vertexIndices }] }
    : { signalPolygons: [{ signal: hit.target.signal, polygonId: hit.target.id, dx, dy, vertexIndices: hit.vertexIndices }] };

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
  { id: 'delete', label: 'Delete (Polygony, prokovy, otvory, trasy, tvary, texty)', shortcut: 'D', icon: Trash2 },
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

const BEND_STYLES: { style: WireBendStyle; title: string; path: string; label?: string }[] = [
  { style: 0, title: 'Bend 0: 90° H→V', path: 'M2 12 H12 V2' },
  { style: 1, title: 'Bend 1: 45° Miter (EAGLE Default)', path: 'M2 12 L8 6 H13' },
  { style: 2, title: 'Bend 2: Přímý spoj', path: 'M2 12 L13 2' },
  { style: 3, title: 'Bend 3: Ortho → 45°', path: 'M2 12 H7 L13 6' },
  { style: 4, title: 'Bend 4: 90° V→H', path: 'M2 12 V2 H12' },
  { style: 5, title: 'Bend 5: Zaoblený oblouk (Curved Arc)', path: 'M2 12 H6 Q12 12 12 6 V2' },
  {
    style: 6,
    title: 'Bend 6: Hand-Drawn (Ručně kreslené — klik nebo táhnutí myší volnou rukou!)',
    path: 'M2 12 C6 13 6 7 9 6 C12 5 11 2 14 3',
    label: 'Hand-Drawn',
  },
];

const TRACE_WIDTH_PRESETS = [
  { mm: 0.1, label: '0.10 mm (4 mil — USB-C)' },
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
  onTransformBoardObjects,
  onNotify,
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
  onOpenFootprint,
  onOpenViaProperties,
  onOpenPolygonProperties,
  onSelectTrace,
  onSelectSignal,
  onMoveElementsAndTracesGroup,
  onUpdateTraceProp,
  onDeleteTracesGroup,
  onRotateElement,
  onMirrorElement,
  onToggleElementLock,
  onAddTraceSegmentsBatch,
  onConvertBoardToHandDrawn,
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
  onDeleteBoardText,
  onToggleBoardGridUnit,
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
  pendingAddPart = null,
  onOpenAddDialog,
  onPlaceBoardElement,
  onCancelPendingPart,
  onDeleteBoardElement,
  onConnectBoardPads,
  onOpenLayerDialog,
  onOpenDrcDialog,
  onRunRatsnest,
  ratsnestAnalysis,
  onRunAutorouter,
  onOpenAutorouterModal,
  onOpenNetClasses,
  onOpenPartAttachments,
  drcViolations,
  onCursorMove,
  zoomCommand,
}) => {
  const isBoardOnly = project.hasSchematic === false;
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [camera, setCamera] = useState({ offsetX: 140, offsetY: 500, scale: 11.5 });
  const [mouseWorld, setMouseWorld] = useState({ x: 0, y: 0 });
  const [realisticPreview, setRealisticPreview] = useState(false);
  const [bendStyle, setBendStyle] = useState<WireBendStyle>(1);
  const [pendingAddRot, setPendingAddRot] = useState<number>(0);
  const [signalStartPad, setSignalStartPad] = useState<{
    element: string;
    pad: string;
    x: number;
    y: number;
  } | null>(null);

  // Popover panels for Ground Plane (Polygon), Dimension/Keepout Drawing Layers & AutoRouter Setup
  const [showGroundPlanePanel, setShowGroundPlanePanel] = useState(false);
  const [showCopperLabels, setShowCopperLabels] = useState(true);
  const [showDrawLayersPanel, setShowDrawLayersPanel] = useState(false);
  const [showAutorouterPanel, setShowAutorouterPanel] = useState(false);

  // Active Board Drawing Layer & Shape Mode (20 Dimension, 41 tRestrict, 42 bRestrict, -4142 both, 43 vRestrict, 39/40 Keepout, 46 Milling, 21 tPlace...)
  const [drawLayer, setDrawLayer] = useState<number>(20);
  const [drawLineWidthMm, setDrawLineWidthMm] = useState<number>(0.15);
  const [polygonDrawMode, setPolygonDrawMode] = useState<'copper' | 'zone'>('copper');

  // Dragging elements, traces, texts/smashed attributes, polygons, plain shapes, vias & holes
  const [draggingEls, setDraggingEls] = useState<string[]>([]);
  const [draggingTraces, setDraggingTraces] = useState<SelectedBoardTrace[]>([]);
  const [draggingBoardText, setDraggingBoardText] = useState<SelectedBoardText | null>(null);
  const [selectedBoardText, setSelectedBoardText] = useState<SelectedBoardText | null>(null);
  const [draggingExtra, setDraggingExtra] = useState<GroupedBoardExtra>(EMPTY_GROUPED_BOARD_EXTRA);
  const [dragOriginWorld, setDragOriginWorld] = useState<{ x: number; y: number } | null>(null);
  const [dragDelta, setDragDelta] = useState<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const [polygonHandle, setPolygonHandle] = useState<BoardPrimitiveHit | null>(null);
  const justCommittedDragRef = useRef(false);
  const [hoveredAnchor, setHoveredAnchor] = useState<{
    x: number;
    y: number;
    label: string;
    kind: 'element' | 'text' | 'attribute';
    elementName?: string;
  } | null>(null);
  const [hoverCard, setHoverCard] = useState<HoverCardInfo | null>(null);

  const deleteBoardTextTarget = (target: SelectedBoardText) => {
    if (onDeleteBoardText) {
      onDeleteBoardText(target);
    } else if (target.kind === 'plain') {
      onDeleteBoardPlainText?.(target.textId);
    }
  };

  // Group selection (ALL elements: components, traces, texts, copper/plain polygons, shapes, vias, holes!)
  const [groupedEls, setGroupedEls] = useState<string[]>([]);
  const [groupedTraces, setGroupedTraces] = useState<SelectedBoardTrace[]>([]);
  const [groupedExtra, setGroupedExtra] = useState<GroupedBoardExtra>(EMPTY_GROUPED_BOARD_EXTRA);
  const [groupBoxStart, setGroupBoxStart] = useState<{ x: number; y: number } | null>(null);
  const [groupBoxEnd, setGroupBoxEnd] = useState<{ x: number; y: number } | null>(null);

  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null);
  const [zoomBoxStart, setZoomBoxStart] = useState<{ x: number; y: number } | null>(null);
  const [zoomBoxEnd, setZoomBoxEnd] = useState<{ x: number; y: number } | null>(null);
  const [routeStart, setRouteStart] = useState<{ x: number; y: number; signal: string } | null>(null);
  const [routeTangent, setRouteTangent] = useState<{ tx: number; ty: number } | null>(null);
  const [freehandDraw, setFreehandDraw] = useState<{
    signal: string;
    layer: number;
    width: number;
    rawPts: { x: number; y: number }[];
    isDragging: boolean;
    startClientX: number;
    startClientY: number;
  } | null>(null);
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
  const drawLayerOptions = useMemo(() => [
    ...BOARD_DRAW_LAYER_OPTIONS,
    ...Array.from({ length: 5 }, (_, i) => ({
      layer: 201 + i, code: `limits${i + 1}`, label: `${201 + i} limits${i + 1} (Pravidla autorouteru)`,
      shortLabel: `limits${i + 1}`, group: 'keepout' as const, color: '#FBBF24', defaultWidthMm: 0.15,
      hint: 'Nakreslete polygon a pravým klikem nastavte zákaz via, šířku a styl tras.',
    })),
  ], []);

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

  // Live board state including dragged elements, rubber-banded traces, texts, polygons, shapes, vias & holes
  const liveBoard = useMemo(() => {
    if (polygonHandle) return moveBoardGroupContinuous(project.board, libraries, [], [], true, [],
      polygonHandleMoves(polygonHandle, dragDelta.dx, dragDelta.dy));
    const extraCount = countBoardExtra(draggingExtra);
    if (
      (draggingEls.length === 0 && draggingTraces.length === 0 && extraCount === 0) ||
      (Math.abs(dragDelta.dx) < 0.001 && Math.abs(dragDelta.dy) < 0.001)
    ) {
      return project.board;
    }
    return moveBoardGroupContinuous(
      project.board,
      libraries,
      draggingEls.map((name) => ({ name, dx: dragDelta.dx, dy: dragDelta.dy })),
      draggingTraces.map((t) => ({ signal: t.signal, wireId: t.wireId, dx: dragDelta.dx, dy: dragDelta.dy })),
      true,
      [],
      extraCount > 0 ? buildBoardExtraMoves(draggingExtra, dragDelta.dx, dragDelta.dy) : undefined
    );
  }, [project.board, libraries, draggingEls, draggingTraces, draggingExtra, dragDelta, polygonHandle]);

  const previewOutline = useMemo(
    () => realisticPreview ? boardOutline(liveBoard, libraries) : [],
    [liveBoard, libraries, realisticPreview]
  );

  const analysisPending = ratsnestAnalysis?.pending ?? false;
  const analysisError = ratsnestAnalysis?.error;
  const currentAnalysis = ratsnestAnalysis?.result ?? null;
  const { copper: copperResult, airwires } = currentAnalysis ?? EMPTY_BOARD_ANALYSIS;
  const airwireCountLabel = analysisPending ? '…' : analysisError ? '?' : currentAnalysis ? airwires.length : '–';
  const copperPaths = useMemo(() => new Map(copperResult.pours.map(pour => {
    const path = new Path2D();
    for (const island of pour.islands) for (const ring of island) {
      ring.forEach((point, index) => {
        if (index === 0) path.moveTo(point.X / COPPER_SCALE, point.Y / COPPER_SCALE);
        else path.lineTo(point.X / COPPER_SCALE, point.Y / COPPER_SCALE);
      });
      path.closePath();
    }
    return [pour, path] as const;
  })), [copperResult]);

  const padTransitions = useMemo(() => computePadTransitions(liveBoard, libraries, project).transitions, [liveBoard, libraries, project]);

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
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.closest('[role="dialog"]'))) return;
      if (e.key === 'Escape') {
        const hadActiveOp = Boolean(
          polygonHandle || routeStart ||
            freehandDraw ||
            draggingEls.length > 0 ||
            draggingTraces.length > 0 ||
            draggingBoardText ||
            countBoardExtra(draggingExtra) > 0 ||
            polyPoints.length > 0 ||
            wireStart ||
            rectStart ||
            circleCenter ||
            measurePts ||
            groupBoxStart ||
            zoomBoxStart ||
            contextMenu ||
            signalStartPad ||
            pendingAddPart
        );
        setRouteStart(null);
        setRouteTangent(null);
        setFreehandDraw(null);
        setSignalStartPad(null);
        if (pendingAddPart) onCancelPendingPart?.();
        setDraggingEls([]);
        setPolygonHandle(null);
        setDraggingTraces([]);
        setDraggingBoardText(null);
        setSelectedBoardText(null);
        setDraggingExtra(EMPTY_GROUPED_BOARD_EXTRA);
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
        setGroupedExtra(EMPTY_GROUPED_BOARD_EXTRA);
        setContextMenu(null);
        setShowGroundPlanePanel(false);
        setShowDrawLayersPanel(false);
        setShowAutorouterPanel(false);
        if (!hadActiveOp && isolateModeActive && onClearIsolatedSignals) {
          onClearIsolatedSignals();
        }
        onSelectTrace(null);
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (polygonHandle) {
          e.preventDefault();
          deletePrimitive(polygonHandle);
          setPolygonHandle(null);
          setDragOriginWorld(null);
          setDragDelta({ dx: 0, dy: 0 });
          return;
        }
        if (draggingBoardText) {
          e.preventDefault();
          deleteBoardTextTarget(draggingBoardText);
          setDraggingBoardText(null);
          setSelectedBoardText(null);
          setDragOriginWorld(null);
          setDragDelta({ dx: 0, dy: 0 });
        } else if (selectedBoardText) {
          e.preventDefault();
          deleteBoardTextTarget(selectedBoardText);
          setSelectedBoardText(null);
        } else if (groupedTraces.length > 0 || countBoardExtra(groupedExtra) > 0 || (isBoardOnly && groupedEls.length > 0)) {
          e.preventDefault();
          for (const attrText of groupedExtra.texts.filter((t) => t.kind === 'attribute')) {
            deleteBoardTextTarget(attrText);
          }
          onDeleteTracesGroup(groupedTraces, {
            elementNames: isBoardOnly ? groupedEls : undefined,
            plainTextIds: groupedExtra.texts
              .filter((t): t is { kind: 'plain'; textId: string } => t.kind === 'plain')
              .map((t) => t.textId),
            signalPolygons: groupedExtra.signalPolygons,
            plainWires: groupedExtra.plainWires,
            plainRects: groupedExtra.plainRects,
            plainCircles: groupedExtra.plainCircles,
            plainPolygons: groupedExtra.plainPolygons,
            vias: groupedExtra.vias,
            holes: groupedExtra.holes,
          });
          setGroupedTraces([]);
          setGroupedExtra(EMPTY_GROUPED_BOARD_EXTRA);
          if (isBoardOnly) setGroupedEls([]);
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

        const segs = computeCurvedBendSegments(
          routeStart.x,
          routeStart.y,
          mouseWorld.x,
          mouseWorld.y,
          effBend,
          routeTangent
        );
        if (!onAddTraceSegmentsBatch(routeStart.signal, segs, effLayer, effWidth)) return;
        setRouteStart({ x: mouseWorld.x, y: mouseWorld.y, signal: routeStart.signal });
        setRouteTangent(segs.length > 0 ? getWireEndTangent(segs[segs.length - 1]) : null);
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
          if (!onAddVia(routeStart.signal, mouseWorld.x, mouseWorld.y)) return;
          onChangeRoutingLayer(nextLayer);
        }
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
    polygonHandle,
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
    onAddTraceSegmentsBatch,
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
      ctx.fillStyle = '#0F4C2E';
      ctx.beginPath();
      for (const ring of previewOutline) {
        ring.forEach((point, index) => {
          const p = worldToScreen(point.X / COPPER_SCALE, point.Y / COPPER_SCALE);
          if (index === 0) ctx.moveTo(p.sx, p.sy);
          else ctx.lineTo(p.sx, p.sy);
        });
        ctx.closePath();
      }
      ctx.fill('evenodd');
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
          ctx.save();
          const computed = copperResult.pours.find(pour => pour.signal === sig.name && pour.polygonId === poly.id);
          ctx.fillStyle = pourFillColor;
          const path = computed && copperPaths.get(computed);
          if (path) {
            ctx.translate(camera.offsetX, camera.offsetY);
            ctx.scale(camera.scale, -camera.scale);
            ctx.fill(path, 'evenodd');
          }

          ctx.restore();

          const isPolyGrouped = groupedExtra.signalPolygons.some(
            (gp) => gp.signal === sig.name && gp.polygonId === poly.id
          );
          ctx.beginPath();
          poly.vertices.forEach((v, idx) => {
            const sv = worldToScreen(v.x, v.y);
            if (idx === 0) ctx.moveTo(sv.sx, sv.sy);
            else ctx.lineTo(sv.sx, sv.sy);
          });
          ctx.closePath();
          ctx.strokeStyle = isPolyGrouped ? '#38BDF8' : pourStrokeColor;
          ctx.lineWidth = isPolyGrouped ? 2.4 : 1.2;
          ctx.setLineDash([5, 3]);
          ctx.stroke();
          ctx.setLineDash([]);
          if (isPolyGrouped) {
            ctx.fillStyle = '#38BDF8';
            poly.vertices.forEach(v => {
              const p = worldToScreen(v.x, v.y);
              ctx.fillRect(p.sx - 3, p.sy - 3, 6, 6);
            });
          }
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
        ctx.fillStyle = isoColor || (isSigHi ? '#FACC15' : baseColor);
        for (const transition of padTransitions) {
          if (transition.signal !== sig.name || transition.layer !== targetLayer) continue;
          ctx.beginPath();
          for (const ring of transition.paths) {
            ring.forEach((point, index) => {
              const screen = worldToScreen(point.X / COPPER_SCALE, point.Y / COPPER_SCALE);
              if (index === 0) ctx.moveTo(screen.sx, screen.sy); else ctx.lineTo(screen.sx, screen.sy);
            });
            ctx.closePath();
          }
          ctx.fill('evenodd');
        }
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
          if (showCopperLabels && !realisticPreview && camera.scale >= 18 && lineW >= 7) {
            const font = Math.min(12, Math.max(7, lineW * 0.72));
            ctx.save();
            ctx.font = `500 ${font}px "IBM Plex Mono", monospace`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            const labelWidth = ctx.measureText(sig.name).width;
            const lengths = pts.slice(1).map((point, index) => Math.hypot(point.x - pts[index].x, point.y - pts[index].y) * camera.scale);
            const total = lengths.reduce((sum, length) => sum + length, 0);
            const count = Math.min(64, Math.floor(total / Math.max(100, labelWidth + 26)));
            if (total >= labelWidth + 16) for (let label = 0; label < Math.max(1, count); label++) {
              let distance = total * (label + 0.5) / Math.max(1, count);
              let index = 0;
              while (index < lengths.length - 1 && distance > lengths[index]) distance -= lengths[index++];
              const t = lengths[index] ? distance / lengths[index] : 0;
              const from = pts[index], to = pts[index + 1];
              const position = worldToScreen(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t);
              if (position.sx < -labelWidth || position.sx > w + labelWidth || position.sy < 0 || position.sy > h) continue;
              let angle = -Math.atan2(to.y - from.y, to.x - from.x);
              if (angle > Math.PI / 2) angle -= Math.PI;
              if (angle < -Math.PI / 2) angle += Math.PI;
              ctx.save();
              ctx.translate(position.sx, position.sy); ctx.rotate(angle);
              ctx.strokeStyle = 'rgba(0,0,0,0.65)'; ctx.lineWidth = 2;
              ctx.strokeText(sig.name, 0, 0); ctx.fillStyle = '#FDE68A'; ctx.fillText(sig.name, 0, 0);
              ctx.restore();
            }
            ctx.restore();
          }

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
    const activeAttrParentElementName =
      draggingBoardText?.kind === 'attribute'
        ? draggingBoardText.elementName
        : selectedBoardText?.kind === 'attribute'
        ? selectedBoardText.elementName
        : hoveredAnchor?.kind === 'attribute'
        ? hoveredAnchor.elementName || null
        : null;
    const attrLeaderLinks: {
      elementName: string;
      attrName: string;
      elX: number;
      elY: number;
      tx: number;
      ty: number;
      isDragging: boolean;
    }[] = [];

    for (const el of liveBoard.elements) {
      const pkg = findPackage(libraries, el.library, el.packageName);
      const isSelected = selectedElementName === el.name;
      const isGrouped = groupedSet.has(el.name);
      const isAttrParentHighlight = activeAttrParentElementName === el.name;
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
            if (smdIsoColor || smdHi || isSelected || isGrouped || isAttrParentHighlight) {
              ctx.strokeStyle = smdIsoColor
                ? '#FFFFFF'
                : smdHi || isAttrParentHighlight
                ? '#FACC15'
                : isSelected
                ? '#60A5FA'
                : '#38BDF8';
              ctx.lineWidth = smdIsoColor || isAttrParentHighlight ? 1.8 : 1.5;
              ctx.strokeRect(-rw / 2 - 1, -rh / 2 - 1, rw + 2, rh + 2);
            }
            // Render net/signal name directly on SMD pad so signals are legible even on unrouted boards
            if (showCopperLabels && !realisticPreview && Math.max(rw, rh) >= 12 && Math.min(rw, rh) >= 7) {
              ctx.save();
              if (rh > rw * 1.12) {
                ctx.rotate(-Math.PI / 2);
              }
              const longSpan = Math.max(rw, rh);
              const shortSpan = Math.min(rw, rh);
              const detailed = shortSpan >= 24 && longSpan >= 32;
              const label = smd.name;
              const fontPx = Math.min(14, Math.max(7, Math.min(shortSpan * (detailed ? 0.35 : 0.64), (longSpan * 1.45) / Math.max(2, label.length))));
              ctx.font = `700 ${fontPx}px "IBM Plex Mono", monospace`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.lineWidth = 2.4;
              ctx.strokeStyle = 'rgba(8, 11, 15, 0.92)';
              ctx.strokeText(label, 0, detailed ? fontPx * 0.55 : 0, Math.max(8, longSpan - 2));
              ctx.fillStyle = smdHi ? '#FEF08A' : '#FFFFFF';
              ctx.fillText(label, 0, detailed ? fontPx * 0.55 : 0, Math.max(8, longSpan - 2));
              if (detailed && smdSig) {
                ctx.strokeText(smdSig, 0, -fontPx * 0.65, longSpan - 2);
                ctx.fillText(smdSig, 0, -fontPx * 0.65, longSpan - 2);
              }
              ctx.restore();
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
            const g = resolvePadGeometry(pad, el, project.board.drc);
            const rOuter = g.localRy * camera.scale;
            const rDrill = (pad.drill / 2) * camera.scale;
            const padRot = el.rot + (el.mirrored ? -(pad.rot || 0) : pad.rot || 0);
            ctx.save();
            ctx.globalAlpha = isIsolating ? (padIsoColor ? 1 : 0.09) : getLayerRenderAlpha(17);
            ctx.translate(sc.sx, sc.sy);
            ctx.rotate((-padRot * Math.PI) / 180);
            if (padIsoColor || isAttrParentHighlight) {
              ctx.strokeStyle = padIsoColor ? hexToRgba(padIsoColor, 0.65) : '#FACC15';
              ctx.lineWidth = padIsoColor ? 3 : 2;
              ctx.beginPath();
              ctx.arc(0, 0, rOuter + 2.5, 0, Math.PI * 2);
              ctx.stroke();
            }
            ctx.fillStyle = padIsoColor ? padIsoColor : padHi ? '#FACC15' : realisticPreview ? '#D4AF37' : padColorHex;
            if (pad.shape === 'square') {
              ctx.fillRect(-rOuter, -rOuter, rOuter * 2, rOuter * 2);
            } else if (pad.shape === 'long') {
              const halfLen = g.localRx * camera.scale;
              ctx.beginPath();
              ctx.arc(-halfLen + rOuter, 0, rOuter, Math.PI / 2, (3 * Math.PI) / 2);
              ctx.arc(halfLen - rOuter, 0, rOuter, -Math.PI / 2, Math.PI / 2);
              ctx.closePath();
              ctx.fill();
            } else if (pad.shape === 'octagon') {
              ctx.beginPath();
              for (let i = 0; i < 8; i++) {
                const angle = (i + 0.5) * Math.PI / 4;
                if (i === 0) ctx.moveTo(rOuter * Math.cos(angle), rOuter * Math.sin(angle));
                else ctx.lineTo(rOuter * Math.cos(angle), rOuter * Math.sin(angle));
              }
              ctx.closePath(); ctx.fill();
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

            // Render signal name badge on THT pad so net names are clearly visible on unrouted & routed boards
            if (showCopperLabels && !realisticPreview && rOuter >= 8 && (!isIsolating || padIsoColor)) {
              ctx.save();
              const fontPx = Math.min(16, Math.max(8, rOuter * 0.5));
              ctx.font = `700 ${fontPx}px "IBM Plex Mono", monospace`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'bottom';
              const ly = rOuter >= 16 ? sc.sy + fontPx * 1.1 : sc.sy - rOuter - 1.5;
              ctx.lineWidth = 2.6;
              ctx.strokeStyle = 'rgba(8, 11, 15, 0.94)';
              ctx.strokeText(pad.name, sc.sx, ly);
              ctx.fillStyle = padHi ? '#FEF08A' : '#E2E8F0';
              ctx.fillText(pad.name, sc.sx, ly);
              if (rOuter >= 16 && padSig) {
                ctx.strokeText(padSig, sc.sx, sc.sy - fontPx * 0.1);
                ctx.fillText(padSig, sc.sx, sc.sy - fontPx * 0.1);
              }
              ctx.restore();
            }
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
          ctx.strokeStyle = isAttrParentHighlight
            ? '#FACC15'
            : isSelected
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
          ctx.lineWidth = isAttrParentHighlight
            ? Math.max(2.2, pw.width * camera.scale + 0.8)
            : Math.max(1, pw.width * camera.scale);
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
          ctx.strokeStyle = isAttrParentHighlight
            ? '#FACC15'
            : realisticPreview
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

        // Package Silkscreen, Documentation, >NAME and >VALUE Texts (case-insensitive >Name / >NAME / >Value / >VALUE)
        const smashedNameAttr = el.smashed ? el.attributes?.find((a) => a.name === 'NAME') : undefined;
        const smashedValueAttr = el.smashed ? el.attributes?.find((a) => a.name === 'VALUE') : undefined;
        const hasSmashedName = Boolean(smashedNameAttr);
        const hasSmashedValue = Boolean(smashedValueAttr);
        let drewNamePlaceholder = false;

        for (const t of pkg.texts || []) {
          const upperTVal = (t.value || '').trim().toUpperCase();
          const isNamePh = upperTVal === '>NAME';
          const isValuePh = upperTVal === '>VALUE';
          if (isNamePh) {
            drewNamePlaceholder = true;
            if (hasSmashedName) continue;
          }
          if (isValuePh && hasSmashedValue) continue;

          const effLayer = flipBoardLayer(t.layer, el.mirrored);
          if (!isLayerVisible(effLayer)) continue;

          const renderedText = isNamePh
            ? el.locked
              ? `${el.name} [L]`
              : el.name
            : isValuePh
            ? el.value
            : t.value;
          if (!renderedText) continue;

          const phAttrName = isNamePh ? 'NAME' : isValuePh ? 'VALUE' : null;
          const isDraggingPh =
            phAttrName !== null &&
            draggingBoardText?.kind === 'attribute' &&
            draggingBoardText.elementName === el.name &&
            draggingBoardText.attrName === phAttrName;
          const isSelectedPh =
            phAttrName !== null &&
            selectedBoardText?.kind === 'attribute' &&
            selectedBoardText.elementName === el.name &&
            selectedBoardText.attrName === phAttrName;

          const baseTw = transformPoint(t.x, t.y, el.x, el.y, el.rot, el.mirrored);
          const tw = {
            x: baseTw.x + (isDraggingPh ? dragDelta.dx : 0),
            y: baseTw.y + (isDraggingPh ? dragDelta.dy : 0),
          };
          const textRot = el.rot + (el.mirrored ? -(t.rot || 0) : t.rot || 0);
          const isMirroredText = Boolean(el.mirrored) !== Boolean(t.mirrored);
          const textColor =
            isDraggingPh || isSelectedPh
              ? '#FACC15'
              : isNamePh && (isSelected || isGrouped || isAttrParentHighlight)
              ? isAttrParentHighlight
                ? '#FACC15'
                : isSelected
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
            isNamePh
          );
          if (!realisticPreview && !isIsolating && (isNamePh || isValuePh)) {
            const tsc = worldToScreen(tw.x, tw.y);
            const isHovPh =
              hoveredAnchor?.kind === 'attribute' &&
              hoveredAnchor.elementName === el.name &&
              Math.hypot(hoveredAnchor.x - tw.x, hoveredAnchor.y - tw.y) < 0.15;
            drawAnchorHandle(tsc.sx, tsc.sy, isDraggingPh || isSelectedPh ? '#FACC15' : 'rgba(245, 158, 11, 0.78)', {
              selected: isDraggingPh || isSelectedPh,
              hovered: isHovPh,
              size: isDraggingPh || isSelectedPh || isHovPh ? 4.5 : 3.2,
              subtle: !isDraggingPh && !isSelectedPh && !isHovPh,
            });
            if (isDraggingPh || isSelectedPh || isHovPh) {
              attrLeaderLinks.push({
                elementName: el.name,
                attrName: phAttrName || 'NAME',
                elX: el.x,
                elY: el.y,
                tx: tw.x,
                ty: tw.y,
                isDragging: isDraggingPh,
              });
            }
          }
          ctx.restore();
        }

        // Render smashed attributes (e.g., independently positioned NAME / VALUE) with crisp movable anchor crosshairs!
        if (el.smashed && el.attributes) {
          for (const attr of el.attributes) {
            if (attr.display === 'off' || !isLayerVisible(attr.layer)) continue;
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
            const isSelectedAttr =
              selectedBoardText?.kind === 'attribute' &&
              selectedBoardText.elementName === el.name &&
              selectedBoardText.attrName === attr.name;
            const ax = attr.x + (isDraggingAttr ? dragDelta.dx : 0);
            const ay = attr.y + (isDraggingAttr ? dragDelta.dy : 0);
            const attrColor =
              isDraggingAttr || isSelectedAttr
                ? '#FACC15'
                : attr.name === 'NAME' && (isSelected || isGrouped || isAttrParentHighlight)
                ? isAttrParentHighlight
                  ? '#FACC15'
                  : isSelected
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
                hoveredAnchor.elementName === el.name &&
                Math.hypot(hoveredAnchor.x - ax, hoveredAnchor.y - ay) < 0.15;
              drawAnchorHandle(asc.sx, asc.sy, isDraggingAttr || isSelectedAttr ? '#FACC15' : '#F59E0B', {
                selected: isDraggingAttr || isSelectedAttr,
                hovered: isHovAttr,
                size: 4.5,
              });
              if (isDraggingAttr || isSelectedAttr || isHovAttr) {
                attrLeaderLinks.push({
                  elementName: el.name,
                  attrName: attr.name,
                  elX: el.x,
                  elY: el.y,
                  tx: ax,
                  ty: ay,
                  isDragging: isDraggingAttr,
                });
              }
            }
          }
        }

        // Fallback component name if footprint has no >NAME text placeholder
        if (!drewNamePlaceholder && !hasSmashedName) {
          const nameLayer = el.mirrored ? 26 : 25;
          if (isLayerVisible(nameLayer)) {
            const isDraggingFallback =
              draggingBoardText?.kind === 'attribute' &&
              draggingBoardText.elementName === el.name &&
              draggingBoardText.attrName === 'NAME';
            const isSelectedFallback =
              selectedBoardText?.kind === 'attribute' &&
              selectedBoardText.elementName === el.name &&
              selectedBoardText.attrName === 'NAME';
            const fx = el.x + (isDraggingFallback ? dragDelta.dx : 0);
            const fy = el.y + (isDraggingFallback ? dragDelta.dy : 0);
            const orig = worldToScreen(fx, fy);
            ctx.save();
            ctx.globalAlpha = isIsolating ? elNonPadAlpha : getLayerRenderAlpha(nameLayer);
            ctx.fillStyle =
              isDraggingFallback || isSelectedFallback || isAttrParentHighlight
                ? '#FACC15'
                : isSelected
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
            if (isDraggingFallback || isSelectedFallback) {
              attrLeaderLinks.push({
                elementName: el.name,
                attrName: 'NAME',
                elX: el.x,
                elY: el.y,
                tx: fx,
                ty: fy,
                isDragging: isDraggingFallback,
              });
            }
          }
        }

        // Parent component highlight frame when dragging, selecting, or hovering its >NAME / >VALUE text!
        if (isAttrParentHighlight && !realisticPreview) {
          const bbox = getBoardElementBBox(el, libraries);
          const s0 = worldToScreen(bbox.minX - 0.55, bbox.maxY + 0.55);
          const s1 = worldToScreen(bbox.maxX + 0.55, bbox.minY - 0.55);
          const bx = Math.min(s0.sx, s1.sx);
          const by = Math.min(s0.sy, s1.sy);
          const bw = Math.max(12, Math.abs(s1.sx - s0.sx));
          const bh = Math.max(12, Math.abs(s1.sy - s0.sy));
          ctx.save();
          ctx.fillStyle = 'rgba(250, 204, 21, 0.10)';
          ctx.fillRect(bx, by, bw, bh);
          ctx.strokeStyle = '#FACC15';
          ctx.lineWidth = 2;
          ctx.setLineDash([5, 3]);
          ctx.strokeRect(bx, by, bw, bh);
          ctx.setLineDash([]);
          const tagText = `Součástka: ${el.name}${el.value ? ` (${el.value})` : ''}`;
          ctx.font = '700 10px "IBM Plex Mono", monospace';
          const tw = ctx.measureText(tagText).width;
          ctx.fillStyle = 'rgba(15, 23, 42, 0.94)';
          ctx.fillRect(bx, by - 16, tw + 10, 14);
          ctx.strokeStyle = '#FACC15';
          ctx.lineWidth = 1.2;
          ctx.strokeRect(bx, by - 16, tw + 10, 14);
          ctx.fillStyle = '#FEF08A';
          ctx.fillText(tagText, bx + 5, by - 5.5);
          ctx.restore();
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

        // Draw attached ROM/GAL file badge on PCB component
        const partAtts = project.schematic.parts.find((p) => p.name === el.name)?.attachments;
        if (partAtts && partAtts.length > 0 && camera.scale >= 3.2 && !isIsolating) {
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
          ctx.save();
          ctx.font = '600 9.5px "IBM Plex Mono", monospace';
          const tw = ctx.measureText(badgeText).width;
          const bx = orig.sx + 7;
          const by = orig.sy - 14;
          ctx.fillStyle = 'rgba(245, 158, 11, 0.24)';
          ctx.strokeStyle = 'rgba(245, 158, 11, 0.8)';
          ctx.lineWidth = 1;
          ctx.fillRect(bx, by - 10, tw + 8, 13);
          ctx.strokeRect(bx, by - 10, tw + 8, 13);
          ctx.fillStyle = '#FCD34D';
          ctx.fillText(badgeText, bx + 4, by);
          ctx.restore();
        }
      }
    }

    // 6b. Dashed Leader Line connecting any dragged/selected/hovered component text (>NAME / >VALUE) to its parent component origin
    if (attrLeaderLinks.length > 0 && !realisticPreview) {
      for (const link of attrLeaderLinks) {
        const sEl = worldToScreen(link.elX, link.elY);
        const sTx = worldToScreen(link.tx, link.ty);
        ctx.save();
        ctx.strokeStyle = 'rgba(6, 9, 14, 0.9)';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(sTx.sx, sTx.sy);
        ctx.lineTo(sEl.sx, sEl.sy);
        ctx.stroke();

        ctx.strokeStyle = link.isDragging ? '#38BDF8' : '#FACC15';
        ctx.lineWidth = 1.8;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(sTx.sx, sTx.sy);
        ctx.lineTo(sEl.sx, sEl.sy);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = link.isDragging ? '#38BDF8' : '#FACC15';
        ctx.beginPath();
        ctx.arc(sEl.sx, sEl.sy, 4.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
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
          if (showCopperLabels && !realisticPreview && rOuter >= 10) {
            ctx.save(); ctx.font = '10px "IBM Plex Mono", monospace'; ctx.textAlign = 'center';
            ctx.strokeStyle = '#080B0F'; ctx.lineWidth = 3; ctx.fillStyle = '#E2E8F0';
            const label = `${sig.name} (${v.extent})`;
            ctx.strokeText(label, sc.sx, sc.sy - rOuter - 4); ctx.fillText(label, sc.sx, sc.sy - rOuter - 4);
            ctx.restore();
          }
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
        const points = boardRectangleVertices(pr).map(p => worldToScreen(p.x, p.y));
        const rx = Math.min(...points.map(p => p.sx)), ry = Math.min(...points.map(p => p.sy));
        const rw = Math.max(...points.map(p => p.sx)) - rx, rh = Math.max(...points.map(p => p.sy)) - ry;
        drawHatchedShape(
          pr.layer,
          { sx0: rx, sy0: ry, sx1: rx + rw, sy1: ry + rh },
          () => {
            ctx.beginPath();
            points.forEach((p, index) => index ? ctx.lineTo(p.sx, p.sy) : ctx.moveTo(p.sx, p.sy));
            ctx.closePath();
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
        if (groupedExtra.plainPolygons.includes(pp.id)) {
          ctx.fillStyle = '#38BDF8';
          sPts.forEach(p => ctx.fillRect(p.sx - 3, p.sy - 3, 6, 6));
        }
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
    const groupedPlainWireSet = new Set(groupedExtra.plainWires);
    for (const pw of liveBoard.plainWires) {
      if (!isLayerVisible(pw.layer)) continue;
      if (realisticPreview && [39, 40, 41, 42, 43, 48, 49, 51, 52].includes(pw.layer)) continue;
      const isGroupedPw = groupedPlainWireSet.has(pw.id);
      const pts = computeEagleArcPoints(pw.x1, pw.y1, pw.x2, pw.y2, pw.curve);
      const st = resolvePlainLayerStyle(pw.layer);
      ctx.save();
      ctx.globalAlpha = isIsolating
        ? pw.layer === 20
          ? 0.42
          : 0.08
        : getLayerRenderAlpha(pw.layer);
      ctx.strokeStyle = isGroupedPw
        ? '#38BDF8'
        : realisticPreview && (pw.layer === 21 || pw.layer === 22)
        ? '#F8FAFC'
        : st.stroke;
      ctx.lineWidth = isGroupedPw
        ? Math.max(2.6, pw.width * camera.scale + 1.2)
        : pw.layer === 20 || pw.layer === 46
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

    const groupedPlainTextSet = new Set(
      groupedExtra.texts
        .filter((t): t is { kind: 'plain'; textId: string } => t.kind === 'plain')
        .map((t) => t.textId)
    );
    for (const pt of liveBoard.plainTexts) {
      if (!isLayerVisible(pt.layer)) continue;
      const isDraggingPt = draggingBoardText?.kind === 'plain' && draggingBoardText.textId === pt.id;
      const isGroupedPt = groupedPlainTextSet.has(pt.id);
      const ptx = pt.x + (isDraggingPt ? dragDelta.dx : 0);
      const pty = pt.y + (isDraggingPt ? dragDelta.dy : 0);
      const color =
        isDraggingPt || isGroupedPt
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
        drawAnchorHandle(ptSc.sx, ptSc.sy, isDraggingPt || isGroupedPt ? '#38BDF8' : '#F59E0B', {
          selected: isDraggingPt || isGroupedPt,
          hovered: isHovPt,
          size: 4.8,
        });
      }
    }

    // 10. Golden Unrouted Airwires + Signal Name Pills
    if (isLayerVisible(19) && !realisticPreview) {
      const baseAirAlpha = getLayerRenderAlpha(19);
      for (const aw of airwires) {
        const isoColor = isIsolating ? isolatedColorMap.get(aw.signal) : undefined;
        const isHi = highlightedSignalName === aw.signal;
        const a = worldToScreen(aw.x1, aw.y1);
        const b = worldToScreen(aw.x2, aw.y2);
        const screenLen = Math.hypot(b.sx - a.sx, b.sy - a.sy);
        ctx.save();
        ctx.globalAlpha = isIsolating ? (isoColor ? 1 : 0.05) : baseAirAlpha;
        ctx.strokeStyle = isoColor ? isoColor : isHi ? '#FEF08A' : airwireColorHex;
        ctx.lineWidth = isoColor ? 2.2 : isHi ? 2 : 1.15;
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.stroke();

        // Render signal name pill at midpoint of airwire so unrouted nets are always readable
        if (aw.signal && screenLen >= 24 && (!isIsolating || isoColor)) {
          const mx = (a.sx + b.sx) / 2;
          const my = (a.sy + b.sy) / 2;
          let ang = Math.atan2(b.sy - a.sy, b.sx - a.sx);
          if (ang > Math.PI / 2) ang -= Math.PI;
          else if (ang < -Math.PI / 2) ang += Math.PI;
          ctx.translate(mx, my);
          ctx.rotate(ang);
          const fontPx = isHi ? 10 : 8.5;
          ctx.font = `700 ${fontPx}px "IBM Plex Mono", monospace`;
          const tw = ctx.measureText(aw.signal).width;
          if (tw + 8 <= screenLen * 0.92 || isHi || camera.scale >= 6.5) {
            const pw = tw + 6;
            const ph = fontPx + 3.5;
            ctx.fillStyle = 'rgba(11, 15, 22, 0.90)';
            ctx.fillRect(-pw / 2, -ph / 2, pw, ph);
            ctx.strokeStyle = isoColor ? isoColor : isHi ? '#FEF08A' : 'rgba(234, 179, 8, 0.65)';
            ctx.lineWidth = isHi ? 1.4 : 0.9;
            ctx.strokeRect(-pw / 2, -ph / 2, pw, ph);
            ctx.fillStyle = isoColor ? '#FFFFFF' : isHi ? '#FEF08A' : '#FDE047';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(aw.signal, 0, 0.5);
          }
        }
        ctx.restore();
      }
    }

    // 11. Live Bend-Aware & Hand-Drawn Copper Route Preview
    const activeRouteColor = getLayerColor(layerMap, routingLayer, routingLayer === 1 ? '#EF4444' : '#3B82F6');
    if (activeTool === 'route' && freehandDraw && freehandDraw.isDragging && freehandDraw.rawPts.length >= 2) {
      const fittedSegs = fitFreehandStrokeToArcs(freehandDraw.rawPts, 0.24);
      const drawColor = getLayerColor(layerMap, freehandDraw.layer, freehandDraw.layer === 1 ? '#EF4444' : '#3B82F6');
      ctx.save();
      // Subtle amber hand-drawn halo
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.35)';
      ctx.lineWidth = Math.max(4, freehandDraw.width * camera.scale + 4);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const seg of fittedSegs) {
        const pts = seg.curve && Math.abs(seg.curve) > 0.1
          ? computeEagleArcPoints(seg.x1, seg.y1, seg.x2, seg.y2, seg.curve, 16)
          : [{ x: seg.x1, y: seg.y1 }, { x: seg.x2, y: seg.y2 }];
        ctx.beginPath();
        pts.forEach((p, idx) => {
          const sp = worldToScreen(p.x, p.y);
          if (idx === 0) ctx.moveTo(sp.sx, sp.sy);
          else ctx.lineTo(sp.sx, sp.sy);
        });
        ctx.stroke();
      }
      ctx.strokeStyle = drawColor;
      ctx.lineWidth = Math.max(2.2, freehandDraw.width * camera.scale);
      for (const seg of fittedSegs) {
        const pts = seg.curve && Math.abs(seg.curve) > 0.1
          ? computeEagleArcPoints(seg.x1, seg.y1, seg.x2, seg.y2, seg.curve, 16)
          : [{ x: seg.x1, y: seg.y1 }, { x: seg.x2, y: seg.y2 }];
        ctx.beginPath();
        pts.forEach((p, idx) => {
          const sp = worldToScreen(p.x, p.y);
          if (idx === 0) ctx.moveTo(sp.sx, sp.sy);
          else ctx.lineTo(sp.sx, sp.sy);
        });
        ctx.stroke();
      }
      ctx.restore();
    } else if (activeTool === 'route' && routeStart) {
      const segs = computeCurvedBendSegments(
        routeStart.x,
        routeStart.y,
        mouseWorld.x,
        mouseWorld.y,
        bendStyle,
        routeTangent
      );
      ctx.save();
      if (bendStyle === 6) {
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.28)';
        ctx.lineWidth = Math.max(4, traceWidthMm * camera.scale + 3.5);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (const seg of segs) {
          const pts = seg.curve && Math.abs(seg.curve) > 0.1
            ? computeEagleArcPoints(seg.x1, seg.y1, seg.x2, seg.y2, seg.curve, 18)
            : [{ x: seg.x1, y: seg.y1 }, { x: seg.x2, y: seg.y2 }];
          ctx.beginPath();
          pts.forEach((p, idx) => {
            const sp = worldToScreen(p.x, p.y);
            if (idx === 0) ctx.moveTo(sp.sx, sp.sy);
            else ctx.lineTo(sp.sx, sp.sy);
          });
          ctx.stroke();
        }
      }
      ctx.strokeStyle = activeRouteColor;
      ctx.lineWidth = Math.max(2.2, traceWidthMm * camera.scale);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const seg of segs) {
        const pts = seg.curve && Math.abs(seg.curve) > 0.1
          ? computeEagleArcPoints(seg.x1, seg.y1, seg.x2, seg.y2, seg.curve, 18)
          : [{ x: seg.x1, y: seg.y1 }, { x: seg.x2, y: seg.y2 }];
        ctx.beginPath();
        pts.forEach((p, idx) => {
          const sp = worldToScreen(p.x, p.y);
          if (idx === 0) ctx.moveTo(sp.sx, sp.sy);
          else ctx.lineTo(sp.sx, sp.sy);
        });
        ctx.stroke();
      }
      ctx.restore();
    }

    // 11b. Live Board-Only SIGNAL (Airwire) Rubber-Band Preview
    if (isBoardOnly && activeTool === 'signal' && signalStartPad) {
      const a = worldToScreen(signalStartPad.x, signalStartPad.y);
      const b = worldToScreen(mouseWorld.x, mouseWorld.y);
      ctx.save();
      ctx.strokeStyle = '#FACC15';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(a.sx, a.sy);
      ctx.lineTo(b.sx, b.sy);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#FACC15';
      ctx.beginPath();
      ctx.arc(a.sx, a.sy, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 11c. Live Board-Only ADD Footprint Ghost Preview
    if (isBoardOnly && activeTool === 'add' && pendingAddPart) {
      const pkgName = resolveDeviceVariant(pendingAddPart.deviceset, pendingAddPart.deviceName).packageName;
      const ghostPkg = pkgName
        ? pendingAddPart.library.packages[pkgName] || findPackage(libraries, pendingAddPart.library.name, pkgName)
        : null;
      if (ghostPkg) {
        const gx = snapToGrid(mouseWorld.x, effectiveGrid);
        const gy = snapToGrid(mouseWorld.y, effectiveGrid);
        ctx.save();
        ctx.globalAlpha = 0.72;
        ctx.strokeStyle = '#38BDF8';
        ctx.lineWidth = 1.4;
        for (const w of ghostPkg.wires) {
          const p1 = transformPoint(w.x1, w.y1, gx, gy, pendingAddRot, false);
          const p2 = transformPoint(w.x2, w.y2, gx, gy, pendingAddRot, false);
          const s1 = worldToScreen(p1.x, p1.y);
          const s2 = worldToScreen(p2.x, p2.y);
          ctx.beginPath();
          ctx.moveTo(s1.sx, s1.sy);
          ctx.lineTo(s2.sx, s2.sy);
          ctx.stroke();
        }
        ctx.fillStyle = '#EF4444';
        for (const smd of ghostPkg.smds) {
          const c = transformPoint(smd.x, smd.y, gx, gy, pendingAddRot, false);
          const sc = worldToScreen(c.x, c.y);
          const swap = pendingAddRot % 180 !== 0;
          const rw = (swap ? smd.dy : smd.dx) * camera.scale;
          const rh = (swap ? smd.dx : smd.dy) * camera.scale;
          ctx.fillRect(sc.sx - rw / 2, sc.sy - rh / 2, rw, rh);
        }
        for (const pad of ghostPkg.pads) {
          const c = transformPoint(pad.x, pad.y, gx, gy, pendingAddRot, false);
          const sc = worldToScreen(c.x, c.y);
          ctx.fillStyle = '#22C55E';
          ctx.beginPath();
          ctx.arc(sc.sx, sc.sy, Math.max(2.5, (pad.diameter / 2) * camera.scale), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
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
    copperResult,
    copperPaths,
    previewOutline,
    showCopperLabels,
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
    routeTangent,
    freehandDraw,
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
    padTransitions,
    dimInactiveLayers,
    soloLayerNum,
    baseGrid,
    altPressed,
  ]);

  const findNearestElement = (wx: number, wy: number) => {
    let best: { name: string; dist: number; locked?: boolean } | null = null;
    for (const el of liveBoard.elements) {
      const sideLayer = el.mirrored ? 16 : 1;
      if (!isLayerVisible(sideLayer)) continue;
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
        let d = Infinity;
        if (w.curve && Math.abs(w.curve) > 0.1) {
          const arcPts = computeEagleArcPoints(w.x1, w.y1, w.x2, w.y2, w.curve, 12);
          for (let k = 0; k < arcPts.length - 1; k++) {
            const ax = arcPts[k].x;
            const ay = arcPts[k].y;
            const bx = arcPts[k + 1].x;
            const by = arcPts[k + 1].y;
            const dx = bx - ax;
            const dy = by - ay;
            const lenSq = dx * dx + dy * dy || 1;
            const t = Math.max(0, Math.min(1, ((wx - ax) * dx + (wy - ay) * dy) / lenSq));
            const sd = Math.hypot(wx - (ax + t * dx), wy - (ay + t * dy));
            if (sd < d) d = sd;
          }
        } else {
          const dx = w.x2 - w.x1;
          const dy = w.y2 - w.y1;
          const lenSq = dx * dx + dy * dy || 1;
          const t = Math.max(0, Math.min(1, ((wx - w.x1) * dx + (wy - w.y1) * dy) / lenSq));
          const px = w.x1 + t * dx;
          const py = w.y1 + t * dy;
          d = Math.hypot(wx - px, wy - py);
        }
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
    const hit = hitBoardPrimitive({ ...liveBoard, signals: [], holes: [] }, { x: wx, y: wy }, camera.scale, routingLayer, isLayerVisible);
    if (!hit) return null;
    const target = hit.target;
    return target.kind === 'wire' || target.kind === 'rect' || target.kind === 'circle' || target.kind === 'polygon'
      ? { kind: target.kind, id: target.id, layer: hit.layer, dist: hit.distance } : null;
  };

  const findNearestBoardText = (
    wx: number,
    wy: number
  ): {
    target: SelectedBoardText;
    x: number;
    y: number;
    label: string;
    layer: number;
    dist: number;
    elementName?: string;
  } | null => {
    const tol = Math.max(1.25, 13 / camera.scale);
    const pad = Math.max(0.55, 6 / camera.scale);
    let best: {
      target: SelectedBoardText;
      x: number;
      y: number;
      label: string;
      layer: number;
      dist: number;
      elementName?: string;
    } | null = null;

    const pointInsideRotatedText = (
      tx: number,
      ty: number,
      rotDeg: number,
      mirrored: boolean,
      box: { minX: number; maxX: number; minY: number; maxY: number }
    ): boolean => {
      const dx = wx - tx;
      const dy = wy - ty;
      const rad = ((-rotDeg || 0) * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      let lx = dx * cos - dy * sin;
      const ly = dx * sin + dy * cos;
      if (mirrored) lx = -lx;
      return (
        lx >= box.minX - pad &&
        lx <= box.maxX + pad &&
        ly >= box.minY - pad &&
        ly <= box.maxY + pad
      );
    };

    for (const pt of liveBoard.plainTexts) {
      if (!isLayerVisible(pt.layer)) continue;
      const dAnchor = Math.hypot(pt.x - wx, pt.y - wy);
      const box = estimateRichTextHitBoxMm(pt);
      const inside = pointInsideRotatedText(pt.x, pt.y, pt.rot || 0, Boolean(pt.mirrored), box);
      const d = inside ? Math.min(dAnchor, tol * 0.35) : dAnchor;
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

    const flipBoardLayerLocal = (layer: number, mirrored?: boolean): number => {
      if (!mirrored) return layer;
      if (layer === 21) return 22;
      if (layer === 22) return 21;
      if (layer === 25) return 26;
      if (layer === 26) return 25;
      if (layer === 27) return 28;
      if (layer === 28) return 27;
      return layer;
    };

    for (const el of liveBoard.elements) {
      const hasSmashedName = Boolean(el.smashed && el.attributes?.some((a) => a.name === 'NAME'));
      const hasSmashedValue = Boolean(el.smashed && el.attributes?.some((a) => a.name === 'VALUE'));

      if (el.smashed && el.attributes) {
        for (const attr of el.attributes) {
          if (attr.display === 'off' || !isLayerVisible(attr.layer)) continue;
          const renderedText = attr.name === 'NAME' ? el.name : attr.name === 'VALUE' ? el.value : '';
          if (!renderedText) continue;
          const dAnchor = Math.hypot(attr.x - wx, attr.y - wy);
          const box = estimateRichTextHitBoxMm({ value: renderedText, size: attr.size || 1.27 });
          const inside = pointInsideRotatedText(attr.x, attr.y, attr.rot || 0, Boolean(attr.mirrored), box);
          const d = inside ? Math.min(dAnchor, tol * 0.38) : dAnchor;
          if ((d < tol || inside) && (!best || d < best.dist)) {
            best = {
              target: { kind: 'attribute', elementName: el.name, attrName: attr.name },
              x: attr.x,
              y: attr.y,
              label: `${el.name} >${attr.name}`,
              layer: attr.layer,
              dist: d,
              elementName: el.name,
            };
          }
        }
      }

      // Also hit-test un-smashed >NAME / >VALUE package placeholders so they can be moved, rotated, or deleted directly!
      const pkg = findPackage(libraries, el.library, el.packageName);
      let drewNamePh = false;
      if (pkg) {
        for (const t of pkg.texts || []) {
          const upperT = (t.value || '').trim().toUpperCase();
          const isNamePh = upperT === '>NAME';
          const isValuePh = upperT === '>VALUE';
          if (isNamePh) drewNamePh = true;
          if (!isNamePh && !isValuePh) continue;
          if (isNamePh && hasSmashedName) continue;
          if (isValuePh && hasSmashedValue) continue;
          const effLayer = flipBoardLayerLocal(t.layer, el.mirrored);
          if (!isLayerVisible(effLayer)) continue;
          const renderedText = isNamePh ? el.name : el.value;
          if (!renderedText) continue;
          const tw = transformPoint(t.x, t.y, el.x, el.y, el.rot, el.mirrored);
          const textRot = el.rot + (el.mirrored ? -(t.rot || 0) : t.rot || 0);
          const isMirroredText = Boolean(el.mirrored) !== Boolean(t.mirrored);
          const dAnchor = Math.hypot(tw.x - wx, tw.y - wy);
          const box = estimateRichTextHitBoxMm({ value: renderedText, size: t.size || 1.27 });
          const inside = pointInsideRotatedText(tw.x, tw.y, textRot, isMirroredText, box);
          const d = inside ? Math.min(dAnchor, tol * 0.4) : dAnchor;
          if ((d < tol || inside) && (!best || d < best.dist)) {
            const attrName = isNamePh ? 'NAME' : 'VALUE';
            best = {
              target: { kind: 'attribute', elementName: el.name, attrName },
              x: tw.x,
              y: tw.y,
              label: `${el.name} >${attrName}`,
              layer: effLayer,
              dist: d,
              elementName: el.name,
            };
          }
        }
      }

      if (!drewNamePh && !hasSmashedName) {
        const nameLayer = el.mirrored ? 26 : 25;
        if (isLayerVisible(nameLayer)) {
          const dAnchor = Math.hypot(el.x - wx, el.y - wy);
          const box = estimateRichTextHitBoxMm({ value: el.name, size: 1.05 });
          const inside = pointInsideRotatedText(el.x, el.y, 0, false, box);
          const d = inside ? Math.min(dAnchor, tol * 0.45) : dAnchor;
          if ((d < tol || inside) && (!best || d < best.dist)) {
            best = {
              target: { kind: 'attribute', elementName: el.name, attrName: 'NAME' },
              x: el.x,
              y: el.y,
              label: `${el.name} >NAME`,
              layer: nameLayer,
              dist: d,
              elementName: el.name,
            };
          }
        }
      }
    }

    return best;
  };

  const findNearestVia = (wx: number, wy: number) => {
    if (!isLayerVisible(18)) return null;
    const tol = 6 / camera.scale;
    let best: {
      signal: string;
      viaId: string;
      x: number;
      y: number;
      drill: number;
      diameter: number;
      extent: string;
      dist: number;
    } | null = null;
    for (const sig of liveBoard.signals) {
      for (const v of sig.vias) {
        const d = Math.hypot(v.x - wx, v.y - wy);
        if (d < v.diameter / 2 + tol && (!best || d < best.dist)) {
          best = {
            signal: sig.name,
            viaId: v.id,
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

  const findNearestSignalPolygon = (
    wx: number,
    wy: number
  ): { signal: string; polygonId: string; layer: number; dist: number } | null => {
    const tol = Math.max(1.1, 10 / camera.scale);
    let best: { signal: string; polygonId: string; layer: number; dist: number } | null = null;
    for (const sig of liveBoard.signals) {
      for (const poly of sig.polygons) {
        if (!isLayerVisible(poly.layer) || isLayerLocked(poly.layer) || poly.vertices.length < 3) continue;
        // Check proximity to polygon edges first
        for (let i = 0; i < poly.vertices.length; i++) {
          const a = poly.vertices[i];
          const b = poly.vertices[(i + 1) % poly.vertices.length];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const lenSq = dx * dx + dy * dy || 1;
          const t = Math.max(0, Math.min(1, ((wx - a.x) * dx + (wy - a.y) * dy) / lenSq));
          const d = Math.hypot(wx - (a.x + t * dx), wy - (a.y + t * dy));
          if (d < tol && (!best || d < best.dist)) {
            best = { signal: sig.name, polygonId: poly.id, layer: poly.layer, dist: d };
          }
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
    let best: {
      x: number;
      y: number;
      label: string;
      kind: 'element' | 'text' | 'attribute';
      elementName?: string;
      dist: number;
    } | null = textHit
      ? {
          x: textHit.x,
          y: textHit.y,
          label: textHit.label,
          kind: textHit.target.kind === 'plain' ? 'text' : 'attribute',
          elementName: textHit.elementName,
          dist: textHit.dist,
        }
      : null;

    for (const el of liveBoard.elements) {
      const d = Math.hypot(el.x - wx, el.y - wy);
      if (d < tol && (!best || d < best.dist)) {
        best = { x: el.x, y: el.y, label: el.name, kind: 'element', elementName: el.name, dist: d };
      }
    }
    return best
      ? { x: best.x, y: best.y, label: best.label, kind: best.kind, elementName: best.elementName }
      : null;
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

    // Freehand Hand-Drawn Pen Drag Capture (Bend 6 + Hold Left Mouse Button)
    if (freehandDraw && activeTool === 'route') {
      if ((e.buttons & 1) === 0) {
        setFreehandDraw(null);
      } else {
        const dragPx = Math.hypot(e.clientX - freehandDraw.startClientX, e.clientY - freehandDraw.startClientY);
        const targetPt = padSnap ? { x: padSnap.x, y: padSnap.y } : { x: raw.wx, y: raw.wy };
        if (freehandDraw.isDragging || dragPx >= 7) {
          setFreehandDraw((prev) => {
            if (!prev) return null;
            const last = prev.rawPts[prev.rawPts.length - 1];
            if (Math.hypot(targetPt.x - last.x, targetPt.y - last.y) < 0.14 && prev.isDragging) {
              return prev;
            }
            return {
              ...prev,
              isDragging: true,
              rawPts: [...prev.rawPts, targetPt],
            };
          });
          setHoverCard(null);
          return;
        }
      }
    }

    if (
      (polygonHandle || draggingEls.length > 0 ||
        draggingTraces.length > 0 ||
        draggingBoardText ||
        countBoardExtra(draggingExtra) > 0) &&
      dragOriginWorld
    ) {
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
          const schPart = project.schematic.parts.find((p) => p.name === elObj.name);
          if (schPart?.attachments && schPart.attachments.length > 0) {
            tags.push({
              text: `Soubor: ${schPart.attachments[0].fileName}`,
              tone: 'amber',
            });
          }
          const rows = [
            { label: 'Hodnota (VALUE)', value: elObj.value || '—', accent: true },
            { label: 'Pouzdro', value: elObj.packageName },
            { label: 'Knihovna', value: `${elObj.library}.lbr` },
            { label: 'Pozice', value: `X ${elObj.x.toFixed(2)}, Y ${elObj.y.toFixed(2)} mm` },
            { label: `Pady (${padCount})`, value: sigPreview },
          ];
          if (schPart?.attachments && schPart.attachments.length > 0) {
            for (const att of schPart.attachments) {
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
            title: elObj.name,
            subtitle: elObj.value || elObj.packageName,
            tags,
            rows,
            footerHint: 'Klik = Inspector · Pravý klik = Soubory (.bin/.jed) / Name / Value / Smash',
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

  const deletePrimitive = (hit: BoardPrimitiveHit) => {
    if (isLayerLocked(hit.layer)) { onNotify('Objekt je v zamčené vrstvě.'); return; }
    const target = hit.target;
    if (target.kind === 'polygon' && target.signal !== undefined) onDeletePolygonPour(target.signal, target.id);
    else if (target.kind === 'polygon' || target.kind === 'wire' || target.kind === 'rect' || target.kind === 'circle') onDeleteBoardPlainShape?.(target.kind, target.id);
    else if (target.kind === 'via') onDeleteTracesGroup([], { vias: [{ signal: target.signal, viaId: target.id }] });
    else if (target.kind === 'hole') onDeleteTracesGroup([], { holes: [target.id] });
    setGroupedExtra(EMPTY_GROUPED_BOARD_EXTRA);
    setGroupedEls([]); setGroupedTraces([]);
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
    const primitive = hitBoardPrimitive(liveBoard, { x: raw.wx, y: raw.wy }, camera.scale, routingLayer, isLayerVisible);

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
      if (isBoardOnly && activeTool === 'add' && pendingAddPart) {
        setPendingAddRot((r) => (r + 90) % 360);
      } else if (signalStartPad) {
        setSignalStartPad(null);
      } else if (polygonHandle) {
        setPolygonHandle(null); setDragOriginWorld(null); setDragDelta({ dx: 0, dy: 0 });
      } else if (draggingBoardText) {
        onRotateBoardText?.(draggingBoardText);
      } else if (draggingEls.length > 0 || draggingTraces.length > 0 || countBoardExtra(draggingExtra) > 0) {
        onTransformBoardObjects([...primitivesForExtra(draggingExtra),
          ...draggingEls.map(id => ({ kind: 'element' as const, id })),
          ...draggingTraces.map(t => ({ kind: 'trace' as const, id: t.wireId, signal: t.signal }))],
          'rotate', dragOriginWorld || { x: snappedX, y: snappedY });
      } else if (routeStart || wireStart) {
        setBendStyle((b) => ((b + 1) % 7) as WireBendStyle);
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
        const hitPolygon = findNearestSignalPolygon(raw.wx, raw.wy);
        const hitVia = findNearestVia(raw.wx, raw.wy);
        if (primitive && (!hitTrace || primitive.distance <= hitTrace.dist) && (!hitText || primitive.distance <= hitText.dist)) {
          const target = primitive.target;
          setGroupedEls([]); setGroupedTraces([]); setSelectedBoardText(null);
          onSelectElement(null); onSelectTrace(null);
          setGroupedExtra(extraForPrimitive(target));
          setContextMenu({
            sx: Math.max(0, Math.min(sx, rect.width - 230)), sy: Math.max(0, Math.min(sy, rect.height - 300)), primitive,
            via: target.kind === 'via' ? { signal: target.signal, viaId: target.id } : undefined,
            signalPolygon: target.kind === 'polygon' && target.signal !== undefined ? { signal: target.signal, polygonId: target.id } : undefined,
            plainShape: target.kind === 'wire' || target.kind === 'rect' || target.kind === 'circle' || target.kind === 'polygon' && target.signal === undefined
              ? { kind: target.kind, id: target.id, layer: primitive.layer } : undefined,
          });
        } else if (hitVia) {
          setHoverCard(null);
          setContextMenu({ sx: Math.min(sx, rect.width - 230), sy: Math.min(sy, rect.height - 150), via: { signal: hitVia.signal, viaId: hitVia.viaId } });
        } else if (hitText && (!hitTrace || hitText.dist <= hitTrace.dist)) {
          setHoverCard(null);
          setSelectedBoardText(hitText.target);
          setContextMenu({
            sx: Math.min(sx, rect.width - 230),
            sy: Math.min(sy, rect.height - 230),
            plainTextId: hitText.target.kind === 'plain' ? hitText.target.textId : undefined,
            boardText: hitText.target,
            boardTextLabel: hitText.label,
            elementName: hitText.elementName,
          });
        } else if (hitTrace || hitEl || hitPlain || hitPolygon) {
          setHoverCard(null);
          setContextMenu({
            sx: Math.min(sx, rect.width - 230),
            sy: Math.min(sy, rect.height - 340),
            elementName: hitEl?.name,
            isLocked: hitEl?.locked,
            trace: hitTrace
              ? { signal: hitTrace.signal, wireId: hitTrace.wireId, layer: hitTrace.layer, width: hitTrace.width }
              : undefined,
            signalPolygon: !hitTrace && !hitEl && hitPolygon ? { signal: hitPolygon.signal, polygonId: hitPolygon.polygonId } : undefined,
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
    const primitiveWins = primitive && (!hitTrace || primitive.distance <= hitTrace.dist) &&
      (!hitBoardText || primitive.distance <= hitBoardText.dist);
    const selectedPrimitives = [...primitivesForExtra(groupedExtra),
      ...groupedTraces.map(t => ({ kind: 'trace' as const, id: t.wireId, signal: t.signal })),
      ...groupedEls.map(id => ({ kind: 'element' as const, id }))];
    if ((activeTool === 'rotate' || activeTool === 'mirror') && selectedPrimitives.length > 1) {
      onTransformBoardObjects(selectedPrimitives, activeTool, { x: snappedX, y: snappedY });
      return;
    }

    if (!primitiveWins && (activeTool === 'rotate' || activeTool === 'mirror')) {
      const target: BoardPrimitiveRef | null = hitBoardText
        ? hitBoardText.target.kind === 'plain' ? { kind: 'text', id: hitBoardText.target.textId }
          : { kind: 'attribute', id: hitBoardText.target.attrName, elementName: hitBoardText.target.elementName }
        : hitTrace ? { kind: 'trace', id: hitTrace.wireId, signal: hitTrace.signal } : hitEl ? { kind: 'element', id: hitEl.name } : null;
      if (target) {
        const element = target.kind === 'element' ? liveBoard.elements.find(e => e.name === target.id) : null;
        if (hitBoardText && activeTool === 'rotate') onRotateBoardText?.(hitBoardText.target);
        else onTransformBoardObjects([target],
          activeTool, element ? { x: element.x, y: element.y } : hitBoardText ? { x: hitBoardText.x, y: hitBoardText.y } : { x: snappedX, y: snappedY });
        return;
      }
    }

    if (activeTool === 'move' && polygonHandle) {
      if (Math.abs(dragDelta.dx) > 0.001 || Math.abs(dragDelta.dy) > 0.001)
        onMoveElementsAndTracesGroup([], [], polygonHandleMoves(polygonHandle, dragDelta.dx, dragDelta.dy));
      setPolygonHandle(null);
      setDragOriginWorld(null);
      setDragDelta({ dx: 0, dy: 0 });
      justCommittedDragRef.current = true;
      return;
    }

    if (primitiveWins && primitive) {
      const target = primitive.target;
      const editing = ['move', 'delete', 'rotate', 'mirror', 'name', 'ripup'].includes(activeTool);
      if (editing && isLayerLocked(primitive.layer)) {
        onNotify('Objekt je v zamčené vrstvě. Nejprve vrstvu odemkněte.');
        return;
      }
      if (activeTool === 'delete' || activeTool === 'ripup' && target.kind === 'via') {
        deletePrimitive(primitive);
        return;
      }
      if (activeTool === 'info' || activeTool === 'show') {
        setGroupedEls([]); setGroupedTraces([]); setGroupedExtra(extraForPrimitive(target));
        setSelectedBoardText(null); onSelectElement(null); onSelectTrace(null);
        onSelectSignal('signal' in target ? target.signal ?? null : null);
        if (activeTool === 'info' && target.kind === 'polygon' && !isLayerLocked(primitive.layer)) onOpenPolygonProperties?.(target.id, target.signal);
        if (activeTool === 'info' && target.kind === 'via' && !isLayerLocked(18)) onOpenViaProperties?.(target.signal, target.id);
        if (activeTool === 'info' && target.kind === 'hole') {
          const hole = liveBoard.holes.find(h => h.id === target.id);
          if (hole) onNotify(`Otvor: vrtání ${hole.drill} mm; X ${hole.x}, Y ${hole.y} mm. Vybrán pro posun a Delete.`);
        } else if (activeTool === 'info' && target.kind !== 'polygon' && target.kind !== 'via') onNotify(`Objekt ${target.kind}, vrstva ${primitive.layer}. Vybrán pro posun a Delete.`);
        if (activeTool === 'show' && 'signal' in target && target.signal) onToggleIsolatedSignal?.(target.signal, 'only');
        return;
      }
      if (activeTool === 'name' && 'signal' in target && target.signal) {
        onRenameSignalPrompt?.(target.signal); return;
      }
      if (activeTool === 'rotate' || activeTool === 'mirror') {
        onTransformBoardObjects([target], activeTool, { x: snappedX, y: snappedY });
        return;
      }
      if (activeTool === 'move' && !dragOriginWorld) {
        const selected = primitivesForExtra(groupedExtra);
        const inGroup = selected.some(t => samePrimitive(t, target));
        if (inGroup && selected.length + groupedEls.length + groupedTraces.length > 1) {
          setDraggingEls(groupedEls.filter(n => !project.board.elements.find(el => el.name === n)?.locked));
          setDraggingTraces(groupedTraces); setDraggingExtra(groupedExtra);
        } else {
          setGroupedEls([]); setGroupedTraces([]); setGroupedExtra(extraForPrimitive(target));
          onSelectElement(null); onSelectTrace(null); setSelectedBoardText(null);
          setDraggingEls([]); setDraggingTraces([]);
          if (target.kind === 'polygon' && !e.ctrlKey && !e.metaKey) {
            setPolygonHandle(primitive); setDraggingExtra(EMPTY_GROUPED_BOARD_EXTRA);
          } else setDraggingExtra(extraForPrimitive(target));
        }
        setDragOriginWorld({ x: snappedX, y: snappedY }); setDragDelta({ dx: 0, dy: 0 });
        return;
      }
    }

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
      const startDraggingFullGroup = () => {
        setDraggingEls(
          groupedEls.filter((n) => !project.board.elements.find((el) => el.name === n)?.locked)
        );
        setDraggingTraces(groupedTraces);
        setDraggingExtra(groupedExtra);
        setDragOriginWorld({ x: snappedX, y: snappedY });
        setDragDelta({ dx: 0, dy: 0 });
      };

      const isTextInGroup = (target: SelectedBoardText) =>
        groupedExtra.texts.some((gt) =>
          gt.kind === 'plain' && target.kind === 'plain'
            ? gt.textId === target.textId
            : gt.kind === 'attribute' &&
              target.kind === 'attribute' &&
              gt.elementName === target.elementName &&
              gt.attrName === target.attrName
        );

      const hitPlain = findNearestPlainShape(raw.wx, raw.wy);
      const hitSignalPoly = findNearestSignalPolygon(raw.wx, raw.wy);

      if (
        draggingBoardText ||
        draggingEls.length > 0 ||
        draggingTraces.length > 0 ||
        countBoardExtra(draggingExtra) > 0
      ) {
        if (Math.abs(dragDelta.dx) > 0.001 || Math.abs(dragDelta.dy) > 0.001) {
          if (draggingBoardText) {
            onMoveBoardText?.(draggingBoardText, dragDelta.dx, dragDelta.dy);
          } else {
            const extraCount = countBoardExtra(draggingExtra);
            onMoveElementsAndTracesGroup(
              draggingEls.map((name) => ({ name, dx: dragDelta.dx, dy: dragDelta.dy })),
              draggingTraces.map((t) => ({ signal: t.signal, wireId: t.wireId, dx: dragDelta.dx, dy: dragDelta.dy })),
              extraCount > 0 ? buildBoardExtraMoves(draggingExtra, dragDelta.dx, dragDelta.dy) : undefined
            );
          }
        }
        justCommittedDragRef.current = true;
        setDraggingBoardText(null);
        setDraggingEls([]);
        setDraggingTraces([]);
        setDraggingExtra(EMPTY_GROUPED_BOARD_EXTRA);
        setDragOriginWorld(null);
        setDragDelta({ dx: 0, dy: 0 });
      } else if (hitBoardText && !isLayerLocked(hitBoardText.layer)) {
        setSelectedBoardText(hitBoardText.target);
        if (hitBoardText.elementName) {
          onSelectElement(hitBoardText.elementName);
        }
        if (isTextInGroup(hitBoardText.target)) {
          startDraggingFullGroup();
        } else {
          setDraggingBoardText(hitBoardText.target);
          setDragOriginWorld({ x: snappedX, y: snappedY });
          setDragDelta({ dx: 0, dy: 0 });
        }
      } else if (hitTrace && (!hitEl || hitTrace.dist < 0.7)) {
        // Select and move trace (respecting layer lock!)
        onSelectTrace({ signal: hitTrace.signal, wireId: hitTrace.wireId });
        onSelectSignal(hitTrace.signal);
        onSelectElement(null);
        if (isLayerLocked(hitTrace.layer)) return;
        const inGroup = groupedTraces.some((gt) => gt.signal === hitTrace.signal && gt.wireId === hitTrace.wireId);
        if (inGroup) {
          startDraggingFullGroup();
        } else {
          setDraggingEls([]);
          setDraggingTraces([{ signal: hitTrace.signal, wireId: hitTrace.wireId }]);
          setDraggingExtra(EMPTY_GROUPED_BOARD_EXTRA);
          setDragOriginWorld({ x: snappedX, y: snappedY });
          setDragDelta({ dx: 0, dy: 0 });
        }
      } else if (hitEl) {
        onSelectElement(hitEl.name);
        onSelectTrace(null);
        if (hitEl.locked) return;
        const inGroup = groupedEls.includes(hitEl.name);
        if (inGroup) {
          startDraggingFullGroup();
        } else {
          setDraggingEls([hitEl.name]);
          setDraggingTraces([]);
          setDraggingExtra(EMPTY_GROUPED_BOARD_EXTRA);
          setDragOriginWorld({ x: snappedX, y: snappedY });
          setDragDelta({ dx: 0, dy: 0 });
        }
      } else if (hitVia && !isLayerLocked(18)) {
        const inGroup = groupedExtra.vias.some((gv) => gv.signal === hitVia.signal && gv.viaId === hitVia.viaId);
        if (inGroup) {
          startDraggingFullGroup();
        } else {
          setDraggingEls([]);
          setDraggingTraces([]);
          setDraggingExtra({
            ...EMPTY_GROUPED_BOARD_EXTRA,
            vias: [{ signal: hitVia.signal, viaId: hitVia.viaId }],
          });
          setDragOriginWorld({ x: snappedX, y: snappedY });
          setDragDelta({ dx: 0, dy: 0 });
        }
      } else if (hitSignalPoly) {
        const inGroup = groupedExtra.signalPolygons.some(
          (gp) => gp.signal === hitSignalPoly.signal && gp.polygonId === hitSignalPoly.polygonId
        );
        if (inGroup) {
          startDraggingFullGroup();
        } else {
          setDraggingEls([]);
          setDraggingTraces([]);
          setDraggingExtra({
            ...EMPTY_GROUPED_BOARD_EXTRA,
            signalPolygons: [{ signal: hitSignalPoly.signal, polygonId: hitSignalPoly.polygonId }],
          });
          setDragOriginWorld({ x: snappedX, y: snappedY });
          setDragDelta({ dx: 0, dy: 0 });
        }
      } else if (hitPlain && !isLayerLocked(hitPlain.layer)) {
        const inGroup =
          (hitPlain.kind === 'wire' && groupedExtra.plainWires.includes(hitPlain.id)) ||
          (hitPlain.kind === 'rect' && groupedExtra.plainRects.includes(hitPlain.id)) ||
          (hitPlain.kind === 'circle' && groupedExtra.plainCircles.includes(hitPlain.id)) ||
          (hitPlain.kind === 'polygon' && groupedExtra.plainPolygons.includes(hitPlain.id));
        if (inGroup) {
          startDraggingFullGroup();
        } else {
          setDraggingEls([]);
          setDraggingTraces([]);
          setDraggingExtra({
            ...EMPTY_GROUPED_BOARD_EXTRA,
            plainWires: hitPlain.kind === 'wire' ? [hitPlain.id] : [],
            plainRects: hitPlain.kind === 'rect' ? [hitPlain.id] : [],
            plainCircles: hitPlain.kind === 'circle' ? [hitPlain.id] : [],
            plainPolygons: hitPlain.kind === 'polygon' ? [hitPlain.id] : [],
          });
          setDragOriginWorld({ x: snappedX, y: snappedY });
          setDragDelta({ dx: 0, dy: 0 });
        }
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
      if (hitVia) {
        onSelectTrace(null);
        onSelectElement(null);
        onSelectSignal(hitVia.signal);
        setSelectedBoardText(null);
        if (activeTool === 'info') onOpenViaProperties?.(hitVia.signal, hitVia.viaId);
        else if (isolateModeActive) onToggleIsolatedSignal?.(hitVia.signal, 'only');
        return;
      }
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
      } else if (hitBoardText) {
        setSelectedBoardText(hitBoardText.target);
        if (hitBoardText.elementName) {
          onSelectElement(hitBoardText.elementName);
        } else {
          onSelectElement(null);
        }
        onSelectTrace(null);
        onSelectSignal(null);
      } else if (hitEl) {
        setSelectedBoardText(null);
        onSelectElement(hitEl.name);
        onSelectTrace(null);
        onSelectSignal(null);
        setGroupedEls([]);
        setGroupedTraces([]);
      } else if (hitPad && hitPad.signal) {
        setSelectedBoardText(null);
        onSelectSignal(hitPad.signal);
        onSelectElement(hitPad.element);
        onSelectTrace(null);
      } else if (hitAirwire && hitAirwire.signal) {
        setSelectedBoardText(null);
        onSelectSignal(hitAirwire.signal);
        if (isolateModeActive && onToggleIsolatedSignal) {
          onToggleIsolatedSignal(hitAirwire.signal, 'only');
        }
      } else {
        setSelectedBoardText(null);
        // Click-drag on empty canvas opens AutoCAD Window/Crossing box!
        setGroupBoxStart({ x: raw.wx, y: raw.wy });
        setGroupBoxEnd({ x: raw.wx, y: raw.wy });
      }
      return;
    }

    if (activeTool === 'route') {
      const tx = hitPad ? hitPad.x : bendStyle === 6 ? raw.wx : snappedX;
      const ty = hitPad ? hitPad.y : bendStyle === 6 ? raw.wy : snappedY;
      if (!routeStart) {
        const sigName = hitPad?.signal || hitTrace?.signal || highlightedSignalName || 'GND';
        const sigRules = resolveSignalRules(project, sigName, routeConfig);
        // Automatically adopt per-signal rules (width, layer lock, 45° no-90° bend style)
        if (sigRules.hasOverride || sigRules.netClassId !== 0 || sigRules.diffPair) {
          onChangeTraceWidth(sigRules.widthMm);
        }
        let nextLayer = routingLayer;
        if (sigRules.routingLayers && sigRules.routingLayers.length > 0 && !sigRules.routingLayers.includes(routingLayer)) {
          nextLayer = sigRules.routingLayers[0];
          onChangeRoutingLayer(nextLayer);
        } else if (sigRules.allowedLayers === 'top' && routingLayer !== 1) {
          nextLayer = 1;
          onChangeRoutingLayer(1);
        } else if (sigRules.allowedLayers === 'bottom' && routingLayer !== 16) {
          nextLayer = 16;
          onChangeRoutingLayer(16);
        }
        if (sigRules.noRightAngles && (bendStyle === 0 || bendStyle === 4)) {
          setBendStyle(1);
        }
        const effWidth =
          sigRules.hasOverride || sigRules.netClassId !== 0 || sigRules.diffPair
            ? sigRules.widthMm
            : traceWidthMm;
        onSelectSignal(sigName);
        setRouteStart({ x: tx, y: ty, signal: sigName });
        setRouteTangent(null);
        // In Bend 6 (Hand-Drawn), arm freehand pen drawing in case user drags!
        if (bendStyle === 6) {
          setFreehandDraw({
            signal: sigName,
            layer: nextLayer,
            width: effWidth,
            rawPts: [{ x: tx, y: ty }],
            isDragging: false,
            startClientX: e.clientX,
            startClientY: e.clientY,
          });
        }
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

        const segs = computeCurvedBendSegments(routeStart.x, routeStart.y, tx, ty, effBend, routeTangent);
        if (!onAddTraceSegmentsBatch(routeStart.signal, segs, effLayer, effWidth)) return;
        if (hitPad && hitPad.signal === routeStart.signal) {
          setRouteStart(null);
          setRouteTangent(null);
          setFreehandDraw(null);
        } else {
          setRouteStart({ x: tx, y: ty, signal: routeStart.signal });
          setRouteTangent(segs.length > 0 ? getWireEndTangent(segs[segs.length - 1]) : null);
          if (effBend === 6) {
            setFreehandDraw({
              signal: routeStart.signal,
              layer: effLayer,
              width: effWidth,
              rawPts: [{ x: tx, y: ty }],
              isDragging: false,
              startClientX: e.clientX,
              startClientY: e.clientY,
            });
          }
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

    if (activeTool === 'add') {
      if (isBoardOnly) {
        if (pendingAddPart) {
          onPlaceBoardElement?.(snappedX, snappedY, pendingAddRot);
        } else {
          onOpenAddDialog?.();
        }
      }
      return;
    }

    if (activeTool === 'signal') {
      if (isBoardOnly && hitPad) {
        if (!signalStartPad) {
          setSignalStartPad({ element: hitPad.element, pad: hitPad.pad, x: hitPad.x, y: hitPad.y });
        } else {
          if (signalStartPad.element !== hitPad.element || signalStartPad.pad !== hitPad.pad) {
            onConnectBoardPads?.(
              { element: signalStartPad.element, pad: signalStartPad.pad },
              { element: hitPad.element, pad: hitPad.pad }
            );
          }
          setSignalStartPad(null);
        }
      } else if (!hitPad) {
        setSignalStartPad(null);
      }
      return;
    }

    if (activeTool === 'delete' && hitBoardText && !isLayerLocked(hitBoardText.layer)) {
      deleteBoardTextTarget(hitBoardText.target);
      setSelectedBoardText(null);
      return;
    }

    if ((activeTool === 'ripup' || activeTool === 'delete') && hitTrace) {
      if (isLayerLocked(hitTrace.layer)) return;
      onRipupTrace(hitTrace.signal, hitTrace.wireId);
      if (selectedTrace?.wireId === hitTrace.wireId) onSelectTrace(null);
      return;
    }

    if (activeTool === 'delete') {
      const hitPlain = findNearestPlainShape(raw.wx, raw.wy);
      if (hitPlain && !isLayerLocked(hitPlain.layer) && onDeleteBoardPlainShape) {
        onDeleteBoardPlainShape(hitPlain.kind, hitPlain.id);
        return;
      }
      if (hitEl && onDeleteBoardElement) {
        onDeleteBoardElement(hitEl.name);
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

  const handleMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    // CRITICAL: Releasing right mouse button (e.button === 2, e.g. after rotating a component)
    // or middle mouse button must NEVER interrupt or drop an active drag!
    if ((e.button === 1 || e.button === 0) && isPanning) {
      setIsPanning(false);
      panStartRef.current = null;
      return;
    }
    if (e.button !== 0) {
      return;
    }
    if (justCommittedDragRef.current) {
      justCommittedDragRef.current = false;
      return;
    }
    if (polygonHandle) {
      if (Math.abs(dragDelta.dx) > 0.001 || Math.abs(dragDelta.dy) > 0.001) {
        onMoveElementsAndTracesGroup([], [], polygonHandleMoves(polygonHandle, dragDelta.dx, dragDelta.dy));
        setPolygonHandle(null); setDragOriginWorld(null); setDragDelta({ dx: 0, dy: 0 });
      }
      return;
    }

    if (freehandDraw) {
      if (freehandDraw.isDragging && freehandDraw.rawPts.length >= 2) {
        const lastRaw = freehandDraw.rawPts[freehandDraw.rawPts.length - 1];
        const endPad = findNearestPad(lastRaw.x, lastRaw.y);
        const finalPts =
          endPad && Math.hypot(endPad.x - lastRaw.x, endPad.y - lastRaw.y) < 1.2
            ? [...freehandDraw.rawPts, { x: endPad.x, y: endPad.y }]
            : freehandDraw.rawPts;
        const segs = fitFreehandStrokeToArcs(finalPts, 0.24);
        if (segs.length > 0) {
          if (!onAddTraceSegmentsBatch(freehandDraw.signal, segs, freehandDraw.layer, freehandDraw.width)) {
            setFreehandDraw(null);
            return;
          }
          const lastSeg = segs[segs.length - 1];
          if (endPad && endPad.signal === freehandDraw.signal) {
            setRouteStart(null);
            setRouteTangent(null);
          } else {
            setRouteStart({ x: lastSeg.x2, y: lastSeg.y2, signal: freehandDraw.signal });
            setRouteTangent(getWireEndTangent(lastSeg));
          }
        }
      }
      setFreehandDraw(null);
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
        setGroupedExtra(EMPTY_GROUPED_BOARD_EXTRA);
        onSelectElement(null);
        onSelectTrace(null);
        onSelectSignal(null);
      } else {
        // AutoCAD Window (Left->Right: fully enclosed) vs Crossing (Right->Left: touches/intersects)
        const isCrossing = groupBoxEnd.x < groupBoxStart.x;
        const selRect = normalizeRect(groupBoxStart.x, groupBoxStart.y, groupBoxEnd.x, groupBoxEnd.y);

        const matchedEls = project.board.elements
          .filter((el) => {
            if (el.locked || !isLayerVisible(el.mirrored ? 16 : 1) || isLayerLocked(el.mirrored ? 16 : 1)) return false;
            const bbox = getBoardElementBBox(el, libraries);
            return isCrossing ? boxIntersectsRect(bbox, selRect) : boxInsideRect(bbox, selRect);
          })
          .map((el) => el.name);
        const matchedElSet = new Set(matchedEls);

        const matchedTraces: SelectedBoardTrace[] = [];
        const matchedSignalPolygons: { signal: string; polygonId: string }[] = [];
        const matchedVias: { signal: string; viaId: string }[] = [];
        const wireMatchesRect = (wire: EagleWire, crossing = isCrossing) => {
          const points = computeEagleArcPoints(wire.x1, wire.y1, wire.x2, wire.y2, wire.curve, 64);
          return crossing
            ? points.some((point, index) => index > 0 && segmentIntersectsRect(points[index - 1].x, points[index - 1].y, point.x, point.y, selRect))
            : points.every(point => pointInRect(point.x, point.y, selRect));
        };

        const polygonMatchesRect = (vertices: { x: number; y: number }[]) => {
          if (vertices.length < 3) return false;
          let minX = Infinity;
          let maxX = -Infinity;
          let minY = Infinity;
          let maxY = -Infinity;
          for (const v of vertices) {
            if (v.x < minX) minX = v.x;
            if (v.x > maxX) maxX = v.x;
            if (v.y < minY) minY = v.y;
            if (v.y > maxY) maxY = v.y;
          }
          const pBox = { minX, minY, maxX, maxY };
          if (!isCrossing) return boxInsideRect(pBox, selRect);
          if (boxInsideRect(pBox, selRect)) return true;
          for (let i = 0; i < vertices.length; i++) {
            const a = vertices[i];
            const b = vertices[(i + 1) % vertices.length];
            if (segmentIntersectsRect(a.x, a.y, b.x, b.y, selRect)) return true;
          }
          return false;
        };

        for (const sig of project.board.signals) {
          for (const w of sig.wires) {
            if (!isLayerVisible(w.layer) || isLayerLocked(w.layer)) continue;
            const hit = wireMatchesRect(w);
            if (hit) matchedTraces.push({ signal: sig.name, wireId: w.id });
          }
          for (const poly of sig.polygons) {
            if (!isLayerVisible(poly.layer) || isLayerLocked(poly.layer)) continue;
            if (polygonMatchesRect(poly.vertices)) {
              matchedSignalPolygons.push({ signal: sig.name, polygonId: poly.id });
            }
          }
          if (isLayerVisible(18) && !isLayerLocked(18)) {
            for (const v of sig.vias) {
              const r = v.diameter / 2;
              const vBox = { minX: v.x - r, maxX: v.x + r, minY: v.y - r, maxY: v.y + r };
              if (isCrossing ? boxIntersectsRect(vBox, selRect) : boxInsideRect(vBox, selRect)) {
                matchedVias.push({ signal: sig.name, viaId: v.id });
              }
            }
          }
        }

        // Plain texts + smashed attributes
        const matchedTexts: SelectedBoardText[] = [];
        for (const pt of project.board.plainTexts) {
          if (!isLayerVisible(pt.layer) || isLayerLocked(pt.layer)) continue;
          const localBox = estimateRichTextHitBoxMm(pt);
          const tBox = {
            minX: pt.x + localBox.minX,
            maxX: pt.x + localBox.maxX,
            minY: pt.y + localBox.minY,
            maxY: pt.y + localBox.maxY,
          };
          if (isCrossing ? boxIntersectsRect(tBox, selRect) : boxInsideRect(tBox, selRect)) {
            matchedTexts.push({ kind: 'plain', textId: pt.id });
          }
        }
        for (const el of project.board.elements) {
          if (el.locked || matchedElSet.has(el.name) || !el.smashed || !el.attributes) continue;
          for (const attr of el.attributes) {
            if (!isLayerVisible(attr.layer) || isLayerLocked(attr.layer)) continue;
            if (pointInRect(attr.x, attr.y, selRect)) {
              matchedTexts.push({ kind: 'attribute', elementName: el.name, attrName: attr.name });
            }
          }
        }

        // Plain wires, rects, circles, polygons, holes
        const matchedPlainWires: string[] = [];
        for (const pw of project.board.plainWires) {
          if (!isLayerVisible(pw.layer) || isLayerLocked(pw.layer)) continue;
          // Don't accidentally grab the outer board Dimension (layer 20) boundary unless fully inside the selection box
          const isOuterDim =
            pw.layer === 20 &&
            Math.hypot(pw.x2 - pw.x1, pw.y2 - pw.y1) >= Math.min(project.board.widthMm, project.board.heightMm) * 0.75;
          const hit = wireMatchesRect(pw, isCrossing && !isOuterDim);
          if (hit) matchedPlainWires.push(pw.id);
        }

        const matchedPlainRects: string[] = [];
        for (const [index, pr] of (project.board.plainRects || []).entries()) {
          if (!isLayerVisible(pr.layer) || isLayerLocked(pr.layer)) continue;
          if (polygonMatchesRect(boardRectangleVertices(pr))) {
            matchedPlainRects.push(pr.id || `bpr_${index}`);
          }
        }

        const matchedPlainCircles: string[] = [];
        for (const [index, pc] of (project.board.plainCircles || []).entries()) {
          if (!isLayerVisible(pc.layer) || isLayerLocked(pc.layer)) continue;
          const cBox = {
            minX: pc.x - pc.radius,
            maxX: pc.x + pc.radius,
            minY: pc.y - pc.radius,
            maxY: pc.y + pc.radius,
          };
          if (isCrossing ? boxIntersectsRect(cBox, selRect) : boxInsideRect(cBox, selRect)) {
            matchedPlainCircles.push(pc.id || `bpc_${index}`);
          }
        }

        const matchedPlainPolygons: string[] = [];
        for (const pp of project.board.plainPolygons || []) {
          if (!isLayerVisible(pp.layer) || isLayerLocked(pp.layer)) continue;
          if (polygonMatchesRect(pp.vertices)) {
            matchedPlainPolygons.push(pp.id);
          }
        }

        const matchedHoles: string[] = [];
        if (isLayerVisible(45) && !isLayerLocked(45)) {
          for (const h of project.board.holes) {
            const r = h.drill / 2;
            const hBox = { minX: h.x - r, maxX: h.x + r, minY: h.y - r, maxY: h.y + r };
            if (isCrossing ? boxIntersectsRect(hBox, selRect) : boxInsideRect(hBox, selRect)) {
              matchedHoles.push(h.id);
            }
          }
        }

        const nextExtra: GroupedBoardExtra = {
          texts: matchedTexts,
          signalPolygons: matchedSignalPolygons,
          plainWires: matchedPlainWires,
          plainRects: matchedPlainRects,
          plainCircles: matchedPlainCircles,
          plainPolygons: matchedPlainPolygons,
          vias: matchedVias,
          holes: matchedHoles,
        };
        const extraTotal = countBoardExtra(nextExtra);

        setGroupedEls(matchedEls);
        setGroupedTraces(matchedTraces);
        setGroupedExtra(nextExtra);

        if (matchedEls.length === 1 && matchedTraces.length === 0 && extraTotal === 0) {
          onSelectElement(matchedEls[0]);
          onSelectTrace(null);
        } else if (matchedEls.length === 0 && matchedTraces.length === 1 && extraTotal === 0) {
          onSelectTrace(matchedTraces[0]);
          onSelectSignal(matchedTraces[0].signal);
          onSelectElement(null);
        } else if (matchedEls.length > 0 || matchedTraces.length > 0 || extraTotal > 0) {
          if (activeTool === 'group') onSelectTool('move');
        }
      }
      setGroupBoxStart(null);
      setGroupBoxEnd(null);
      return;
    }

    if (draggingBoardText) {
      // Only commit and drop on mouseUp if user actually dragged (allows click-move-click with right-click rotate!)
      if (Math.abs(dragDelta.dx) > 0.001 || Math.abs(dragDelta.dy) > 0.001) {
        onMoveBoardText?.(draggingBoardText, dragDelta.dx, dragDelta.dy);
        setDraggingBoardText(null);
        setDragOriginWorld(null);
        setDragDelta({ dx: 0, dy: 0 });
      }
      return;
    }

    if (draggingEls.length > 0 || draggingTraces.length > 0 || countBoardExtra(draggingExtra) > 0) {
      // Only commit and drop on mouseUp if user actually dragged (allows click-move-click with right-click rotate!)
      if (Math.abs(dragDelta.dx) > 0.001 || Math.abs(dragDelta.dy) > 0.001) {
        const extraCount = countBoardExtra(draggingExtra);
        onMoveElementsAndTracesGroup(
          draggingEls.map((name) => ({ name, dx: dragDelta.dx, dy: dragDelta.dy })),
          draggingTraces.map((t) => ({ signal: t.signal, wireId: t.wireId, dx: dragDelta.dx, dy: dragDelta.dy })),
          extraCount > 0 ? buildBoardExtraMoves(draggingExtra, dragDelta.dx, dragDelta.dy) : undefined
        );
        setDraggingEls([]);
        setDraggingTraces([]);
        setDraggingExtra(EMPTY_GROUPED_BOARD_EXTRA);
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
    const nextScale = Math.max(1.0, Math.min(120, camera.scale * factor));
    setCamera({
      scale: nextScale,
      offsetX: sx - before.wx * nextScale,
      offsetY: sy + before.wy * nextScale,
    });
  };

  const groupedExtraCount = countBoardExtra(groupedExtra);
  const hasGroupSelection = groupedEls.length > 0 || groupedTraces.length > 0 || groupedExtraCount > 0;
  const availableSignalNames = useMemo(() => {
    const names = new Set<string>(['GND', '+3V3', '+5V', 'VCC']);
    for (const s of project.board.signals) names.add(s.name);
    return Array.from(names);
  }, [project.board.signals]);

  return (
    <div className="flex flex-1 min-h-0 overflow-hidden">
      {/* Left 2-Column EAGLE Classic PCB Tool Palette (No Scrolling!) */}
      <aside className="w-[78px] bg-[#1E2229] border-r border-[#2E3440] p-1.5 flex flex-col gap-1.5 overflow-y-auto shrink-0 select-none">
        {isBoardOnly && (
          <>
            <div className="grid grid-cols-2 gap-1">
              <button
                onClick={() => {
                  setSignalStartPad(null);
                  setRouteStart(null);
                  onSelectTool('add');
                  onOpenAddDialog?.();
                }}
                title="ADD (A) — Vložit součástku (pouzdro) přímo na desku bez schématu"
                className={`w-8 h-8 rounded flex items-center justify-center transition-colors shrink-0 border ${
                  activeTool === 'add'
                    ? 'bg-amber-500 border-amber-300 text-black'
                    : 'bg-amber-500/15 border-amber-500/40 text-amber-300 hover:bg-amber-500/30 hover:text-white'
                }`}
              >
                <PlusCircle className="w-4 h-4" />
              </button>
              <button
                onClick={() => {
                  setRouteStart(null);
                  onCancelPendingPart?.();
                  onSelectTool('signal');
                }}
                title="SIGNAL — Propojit dva pady elektrickým signálem (Airwire) přímo na desce"
                className={`w-8 h-8 rounded flex items-center justify-center transition-colors shrink-0 border ${
                  activeTool === 'signal'
                    ? 'bg-amber-500 border-amber-300 text-black'
                    : 'bg-amber-500/15 border-amber-500/40 text-amber-300 hover:bg-amber-500/30 hover:text-white'
                }`}
              >
                <Cable className="w-4 h-4" />
              </button>
            </div>
            <div className="h-px bg-amber-500/30 my-0.5 shrink-0" />
          </>
        )}

        <div className="grid grid-cols-2 gap-1">
          {BOARD_TOOLS.map((tool) => {
            const Icon = tool.icon;
            const isActive = activeTool === tool.id;
            return (
              <button
                key={tool.id}
                onClick={() => {
                  setRouteStart(null);
                  setSignalStartPad(null);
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
      <div className="relative flex-1 flex flex-col min-w-0 min-h-0">
        {/* Main 2-Row Top Parameter Bar (EAGLE Route / Via / Clearance / Ground Plane / AutoRouter controls — No horizontal scrollbar!) */}
        <div className="bg-[#1B1F26] border-b border-[#2E3440] px-3 py-1.5 flex flex-col gap-1.5 text-xs shrink-0 select-none">
          {/* ROW 1: Copper Layers (1–16) + Dim/Isolate/Solo + Bend Styles (0..6 Hand-Drawn) + Unit (mm/mil) + Airwires + Group Selection */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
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

              {/* Bend Style (0..4 standard + 5 Curved Arc + 6 Hand-Drawn Organic) */}
              <div className="flex items-center gap-1">
                {BEND_STYLES.map((b) => {
                  const isActive = bendStyle === b.style;
                  const isHandDrawn = b.style === 6;
                  return (
                    <button
                      key={b.style}
                      onClick={() => {
                        setBendStyle(b.style);
                        if (b.style === 6) {
                          onChangeRouteConfig({ traceStyle: 'hand_drawn' });
                        } else if (b.style === 5 && routeConfig.traceStyle === 'standard') {
                          onChangeRouteConfig({ traceStyle: 'rounded' });
                        }
                      }}
                      title={`${b.title} (Pravý klik při routování)`}
                      className={`${isHandDrawn ? 'px-1.5 h-6 gap-1' : 'w-6 h-6'} rounded flex items-center justify-center border transition-colors ${
                        isActive
                          ? isHandDrawn
                            ? 'bg-amber-600/85 border-amber-300 text-white shadow'
                            : 'bg-[#2E7DDF] border-[#58A6FF] text-white'
                          : isHandDrawn
                            ? 'bg-amber-950/35 border-amber-500/40 text-amber-300 hover:bg-amber-900/50 hover:text-white'
                            : 'bg-[#252A34] border-[#343B47] text-[#A5AEBD] hover:text-white'
                      }`}
                    >
                      <svg viewBox="0 0 15 15" className="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                        <path d={b.path} />
                      </svg>
                      {b.label && <span className="text-[10px] font-semibold whitespace-nowrap">{b.label}</span>}
                    </button>
                  );
                })}
              </div>

              {onToggleBoardGridUnit && (
                <>
                  <div className="h-4 w-px bg-[#2E3440]" />
                  <button
                    type="button"
                    onClick={onToggleBoardGridUnit}
                    title="Přepnout jednotky desky a parametrů tras (mm ↔ mil)"
                    className="px-2 py-0.5 rounded bg-[#252A34] hover:bg-[#2E7DDF] border border-[#384152] text-sky-300 hover:text-white font-mono-cad text-[11px] font-semibold whitespace-nowrap transition-colors"
                  >
                    Jednotky: {project.board.grid.unit === 'mil' ? 'mil (1/1000″)' : 'mm'}
                  </button>
                </>
              )}

              <div className="h-4 w-px bg-[#2E3440]" />

              <span className="text-[#94A3B8] font-mono-cad whitespace-nowrap">
                Airwires:{' '}
                <strong className={analysisPending || analysisError || airwires.length > 0 ? 'text-amber-400' : currentAnalysis ? 'text-emerald-400' : 'text-[#8B95A5]'}>
                  {airwireCountLabel}
                </strong>
              </span>

              {hasGroupSelection && (
                <>
                  <div className="absolute bottom-8 left-3 right-3 z-20 flex flex-wrap items-center gap-2 bg-[#161A22]/95 border border-sky-500/40 rounded px-2 py-1 text-sky-300 font-mono-cad">
                    <span>
                      Výběr: {groupedEls.length} souč., {groupedTraces.length} tras
                      {groupedExtra.texts.length > 0 ? `, ${groupedExtra.texts.length} textů` : ''}
                      {groupedExtra.signalPolygons.length + groupedExtra.plainPolygons.length > 0
                        ? `, ${groupedExtra.signalPolygons.length + groupedExtra.plainPolygons.length} polygonů`
                        : ''}
                      {groupedExtra.plainWires.length +
                        groupedExtra.plainRects.length +
                        groupedExtra.plainCircles.length +
                        groupedExtra.vias.length +
                        groupedExtra.holes.length >
                      0
                        ? `, ${
                            groupedExtra.plainWires.length +
                            groupedExtra.plainRects.length +
                            groupedExtra.plainCircles.length +
                            groupedExtra.vias.length +
                            groupedExtra.holes.length
                          } tvarů/via`
                        : ''}
                    </span>
                    {groupedTraces.length > 0 && (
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
                    )}
                    {(groupedTraces.length > 0 || groupedExtraCount > 0 || (isBoardOnly && groupedEls.length > 0)) && (
                      <button
                        onClick={() => {
                          for (const attrText of groupedExtra.texts.filter((t) => t.kind === 'attribute')) {
                            deleteBoardTextTarget(attrText);
                          }
                          onDeleteTracesGroup(groupedTraces, {
                            elementNames: isBoardOnly ? groupedEls : undefined,
                            plainTextIds: groupedExtra.texts
                              .filter((t): t is { kind: 'plain'; textId: string } => t.kind === 'plain')
                              .map((t) => t.textId),
                            signalPolygons: groupedExtra.signalPolygons,
                            plainWires: groupedExtra.plainWires,
                            plainRects: groupedExtra.plainRects,
                            plainCircles: groupedExtra.plainCircles,
                            plainPolygons: groupedExtra.plainPolygons,
                            vias: groupedExtra.vias,
                            holes: groupedExtra.holes,
                          });
                          setGroupedTraces([]);
                          setGroupedExtra(EMPTY_GROUPED_BOARD_EXTRA);
                          if (isBoardOnly) setGroupedEls([]);
                        }}
                        className="text-[11px] text-red-300 hover:text-red-200 underline"
                      >
                        Smazat/Ripup
                      </button>
                    )}
                    <button
                      onClick={() => {
                        setGroupedEls([]);
                        setGroupedTraces([]);
                        setGroupedExtra(EMPTY_GROUPED_BOARD_EXTRA);
                      }}
                      className="text-[11px] text-[#94A3B8] hover:text-white underline"
                    >
                      Zrušit
                    </button>
                  </div>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {/* Dimension / Keepout / Restrict Line & Zone Types Button */}
              <button
                onClick={() => {
                  setShowDrawLayersPanel((v) => !v);
                  setShowGroundPlanePanel(false);
                  setShowAutorouterPanel(false);
                }}
                title="Typy čar a zón pro desku & AutoRouter: 20 Dimension, 41 tRestrict, 42 bRestrict, 43 vRestrict, 39/40 Keepout, 46 Milling, 21 tPlace"
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium whitespace-nowrap border transition-colors ${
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
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium whitespace-nowrap border transition-colors ${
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
                  className="inline-flex items-center gap-1 px-2 py-0.5 bg-[#252A34] hover:bg-emerald-800/80 text-emerald-300 hover:text-white text-xs font-medium whitespace-nowrap transition-colors"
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
                  className={`px-1.5 py-0.5 border-l border-emerald-600/40 text-xs transition-colors ${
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
                className="px-2 py-0.5 bg-[#252A34] hover:bg-red-900/70 text-[#C5CCD6] hover:text-red-200 rounded text-xs whitespace-nowrap transition-colors"
              >
                Ripup ;
              </button>
              <button
                onClick={() => setRealisticPreview((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded text-xs font-medium whitespace-nowrap transition-colors ${
                  realisticPreview
                    ? 'bg-emerald-700 text-white'
                    : 'bg-[#252A34] text-[#C5CCD6] hover:bg-[#313846]'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                {realisticPreview ? 'CAD pohled' : 'Náhled DPS'}
              </button>
              <button aria-pressed={showCopperLabels} title="Názvy signálů na trasách, čísla padů a vrstvy prokovů podle přiblížení" onClick={() => setShowCopperLabels(value => !value)} className={`px-2 py-0.5 rounded text-xs ${showCopperLabels ? 'bg-[#2E7DDF] text-white' : 'bg-[#252A34] text-[#C5CCD6]'}`}>Popisky mědi</button>
              <button onClick={() => { setDrawLayer(201); setPolygonDrawMode('zone'); setShowDrawLayersPanel(true); setShowGroundPlanePanel(false); onSelectTool('polygon'); }} className="px-2 py-0.5 rounded text-xs bg-[#252A34] text-amber-200" title="Nakreslit limits1; další oblasti limits2–5 vyberete ve vrstvě kreslení">Pravidla oblasti</button>
            </div>
          </div>

          {/* ROW 2: Width + Clear + Via Drill/Dia/Shape + Routing Grid (0.05..0.50mm) + USB-C Fine-Pitch Preset + Net Classes */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#262B36]">
            <div className="flex flex-wrap items-center gap-2">
              {/* EAGLE Trace Width (Preset + Custom Input in mm or mil) */}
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
                    <option value="custom">
                      Vlastní ({traceWidthMm} mm / {Number((traceWidthMm / 0.0254).toFixed(1))} mil)
                    </option>
                  )}
                </select>
                <input
                  type="number"
                  step={project.board.grid.unit === 'mil' ? '0.5' : '0.01'}
                  min={project.board.grid.unit === 'mil' ? '3' : '0.08'}
                  max={project.board.grid.unit === 'mil' ? '200' : '5.0'}
                  value={
                    project.board.grid.unit === 'mil'
                      ? Number((traceWidthMm / 0.0254).toFixed(2))
                      : Number(traceWidthMm.toFixed(4))
                  }
                  onChange={(e) => {
                    const raw = parseFloat(e.target.value);
                    if (!Number.isFinite(raw)) return;
                    const val = project.board.grid.unit === 'mil' ? Number((raw * 0.0254).toFixed(4)) : raw;
                    if (val >= 0.05 && val <= 10) {
                      onChangeTraceWidth(val);
                      onChangeRouteConfig({ traceWidthMm: val });
                    }
                  }}
                  title={`Vlastní šířka trasy v ${project.board.grid.unit === 'mil' ? 'mil' : 'mm'}`}
                  className="w-14 bg-[#14171D] border border-[#343B47] rounded px-1.5 py-0.5 text-[#E6E9EF] font-mono-cad text-[11px] focus:outline-none focus:border-[#2E7DDF]"
                />
                <span className="text-[10px] font-mono-cad text-[#8B95A5]">
                  {project.board.grid.unit === 'mil' ? 'mil' : 'mm'}
                </span>
              </div>

              {/* Clearance */}
              <div className="flex items-center gap-1" title="Izolační odstup tras (Clearance) pro AutoRouter a DRC">
                <span className="text-[#8B95A5] whitespace-nowrap">Clear:</span>
                <select
                  value={routeConfig.clearanceMm}
                  onChange={(e) => onChangeRouteConfig({ clearanceMm: parseFloat(e.target.value) })}
                  className="bg-[#14171D] border border-[#343B47] rounded px-1.5 py-0.5 text-[#E6E9EF] font-mono-cad text-[11px] focus:outline-none focus:border-[#2E7DDF]"
                >
                  <option value={0.08}>0.08 mm (3.15 mil — HDI)</option>
                  <option value={0.1}>0.10 mm (4 mil — USB-C)</option>
                  <option value={0.127}>0.127 mm (5 mil)</option>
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
                    const minDia = Number(Math.max(drill * 1.8, drill + 0.2).toFixed(2));
                    onChangeRouteConfig({
                      viaDrillMm: drill,
                      viaDiameterMm: Math.max(routeConfig.viaDiameterMm, minDia),
                    });
                  }}
                  title="Vrtání prokovu (Via Drill)"
                  className="bg-[#14171D] border border-[#343B47] rounded px-1 py-0.5 text-[#E6E9EF] font-mono-cad text-[11px] focus:outline-none focus:border-[#2E7DDF]"
                >
                  <option value={0.15}>⌀0.15 (6 mil)</option>
                  <option value={0.2}>⌀0.20 (8 mil)</option>
                  <option value={0.25}>⌀0.25 (10 mil)</option>
                  <option value={0.3}>⌀0.30 (12 mil)</option>
                  <option value={0.35}>⌀0.35 (14 mil)</option>
                  <option value={0.4}>⌀0.40 (16 mil)</option>
                  <option value={0.5}>⌀0.50 (20 mil)</option>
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
                  <option value={0.35}>0.35 mm (14 mil)</option>
                  <option value={0.45}>0.45 mm (18 mil)</option>
                  <option value={0.55}>0.55 mm (22 mil)</option>
                  <option value={0.65}>0.65 mm (26 mil)</option>
                  <option value={0.7}>0.70 mm (28 mil)</option>
                  <option value={0.8}>0.80 mm (31 mil)</option>
                  <option value={0.9}>0.90 mm (35 mil)</option>
                  <option value={1.0}>1.00 mm (39 mil)</option>
                  <option value={1.27}>1.27 mm (50 mil)</option>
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

              {/* Quick Routing Grid Selector (0.05 mm / 2 mil .. 0.50 mm) */}
              <div className="flex items-center gap-1" title="Routovací mřížka AutoRouteru (lze nastavit jemněji než 0.20 mm až na 0.05 mm / 2 mil)">
                <span className="text-[#8B95A5] whitespace-nowrap">Route Grid:</span>
                <select
                  value={routeConfig.routingGridMm}
                  onChange={(e) => onChangeRouteConfig({ routingGridMm: parseFloat(e.target.value) })}
                  className="bg-[#14171D] border border-[#343B47] rounded px-1.5 py-0.5 text-cyan-300 font-mono-cad text-[11px] focus:outline-none focus:border-[#2E7DDF]"
                >
                  <option value={0.05}>0.05 mm (2 mil)</option>
                  <option value={0.0635}>0.0635 mm (2.5 mil)</option>
                  <option value={0.08}>0.08 mm (3.15 mil)</option>
                  <option value={0.1}>0.10 mm (4 mil — USB-C)</option>
                  <option value={0.127}>0.127 mm (5 mil)</option>
                  <option value={0.15}>0.15 mm (6 mil)</option>
                  <option value={0.2}>0.20 mm (8 mil)</option>
                  <option value={0.25}>0.25 mm (9.8 mil)</option>
                  <option value={0.254}>0.254 mm (10 mil)</option>
                  <option value={0.35}>0.35 mm (Standard)</option>
                  <option value={0.5}>0.50 mm (20 mil)</option>
                </select>
                <button
                  type="button"
                  onClick={() => {
                    onChangeTraceWidth(0.127);
                    onChangeRouteConfig({
                      routingGridMm: 0.1,
                      clearanceMm: 0.1,
                      traceWidthMm: 0.127,
                      viaDrillMm: 0.2,
                      viaDiameterMm: 0.45,
                      effort: 'high',
                    });
                  }}
                  title="Jedním kliknutím nastavit parametry pro 16-pin USB-C / Fine-Pitch SMD (0.50 mm rozteč plošek): Grid 0.10 mm (4 mil), Clear 0.10 mm (4 mil), Width 0.127 mm (5 mil), Via 0.20/0.45 mm"
                  className="px-2 py-0.5 rounded bg-cyan-900/50 hover:bg-cyan-800/75 border border-cyan-500/50 text-cyan-200 font-mono-cad text-[10px] font-semibold whitespace-nowrap transition-colors"
                >
                  USB-C 0.5mm
                </button>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              {onOpenNetClasses && (
                <button
                  onClick={() => onOpenNetClasses(highlightedSignalName)}
                  title="EAGLE Net Classes, tloušťky jednotlivých tras (např. VBUS_5V = 0.50mm), zákaz 90° úhlů, zamčení vrstvy, prokovy a diferenciální páry (příkaz CLASS)"
                  className="px-2 py-0.5 rounded bg-[#252A34] hover:bg-[#323A49] border border-[#3B4454] text-sky-300 hover:text-sky-200 font-medium whitespace-nowrap flex items-center gap-1 transition-colors"
                >
                  <Settings2 className="w-3 h-3" />
                  Net Classes (CLASS)
                </button>
              )}
            </div>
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
                  const opt = drawLayerOptions.find((o) => o.layer === val);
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
                  : drawLayerOptions.find((o) => o.layer === drawLayer)?.hint || ''}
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
              <span className="text-[#8B95A5]">Polygon → signál GND → Ratsnest. Výplň i propojení se přepočítají po spuštění Ratsnestu.</span>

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

              <div className="flex items-center gap-1" title="Krok routovací mřížky A* algoritmu (lze nastavit jemněji než 0.20 mm až na 0.05 mm / 2 mil)">
                <span className="text-[#8B95A5]">Routing Grid:</span>
                <select
                  value={routeConfig.routingGridMm}
                  onChange={(e) => onChangeRouteConfig({ routingGridMm: parseFloat(e.target.value) })}
                  className="bg-[#12151B] border border-[#343B47] rounded px-1.5 py-0.5 text-white font-mono-cad text-[11px]"
                >
                  <option value={0.05}>0.05 mm (2 mil — HDI)</option>
                  <option value={0.0635}>0.0635 mm (2.5 mil)</option>
                  <option value={0.08}>0.08 mm (3.15 mil)</option>
                  <option value={0.1}>0.10 mm (4 mil — USB-C)</option>
                  <option value={0.127}>0.127 mm (5 mil)</option>
                  <option value={0.15}>0.15 mm (6 mil)</option>
                  <option value={0.2}>0.20 mm (8 mil)</option>
                  <option value={0.25}>0.25 mm (Jemný)</option>
                  <option value={0.254}>0.254 mm (10 mil)</option>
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
                  <option value="ultra">Ultra (12 var)</option>
                </select>
              </div>
              <div className="flex items-center gap-1" title="Styl geometrie měděných tras AutoRouteru">
                <span className="text-[#8B95A5]">Styl tras:</span>
                <select
                  value={routeConfig.traceStyle || 'standard'}
                  onChange={(e) =>
                    onChangeRouteConfig({
                      traceStyle: e.target.value as EagleRouteConfig['traceStyle'],
                    })
                  }
                  className={`bg-[#12151B] border rounded px-1.5 py-0.5 font-mono-cad text-[11px] ${
                    routeConfig.traceStyle === 'hand_drawn'
                      ? 'border-amber-500/70 text-amber-300'
                      : 'border-[#343B47] text-white'
                  }`}
                >
                  <option value="standard">Standard (45°/90°)</option>
                  <option value="rounded">Zaoblené oblouky</option>
                  <option value="hand_drawn">Hand-Drawn (Ručně kreslené)</option>
                </select>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {onConvertBoardToHandDrawn && (
                <button
                  onClick={() =>
                    onConvertBoardToHandDrawn(
                      routeConfig.traceStyle === 'rounded' ? 'rounded' : 'hand_drawn'
                    )
                  }
                  title="Okamžitě převést stávající měděné trasy na desce do zaobleného Hand-Drawn vzhledu (s kontrolou rozestupů)"
                  className="px-2.5 py-1 bg-amber-950/60 hover:bg-amber-800/70 text-amber-200 hover:text-white border border-amber-500/50 rounded font-medium text-xs whitespace-nowrap transition-colors"
                >
                  Zaoblit stávající (Hand-Drawn)
                </button>
              )}
              <button
                onClick={onOpenAutorouterModal}
                className="px-3 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded font-medium text-xs whitespace-nowrap transition-colors shadow"
              >
                Varianty &amp; PathFinder ({airwireCountLabel} airwires)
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
          {analysisPending && <div role="status" className="absolute z-10 top-2 left-2 right-2 pointer-events-none text-xs text-sky-200 bg-[#1E2229]/95 border border-sky-600/50 rounded px-3 py-2">Počítám měď a spoje na pozadí… Desku můžete dál prohlížet.</div>}
          {analysisError && <div role="alert" className="absolute z-10 top-2 left-2 right-2 text-xs text-red-200 bg-[#1E2229]/95 border border-red-600/50 rounded px-3 py-2">Výpočet desky selhal: {analysisError}</div>}
          {(copperResult.errors.length > 0 || copperResult.warnings.length > 0) && <div role="status" className="absolute z-10 top-2 left-2 right-2 pointer-events-none text-xs text-amber-200 bg-[#1E2229]/95 border border-amber-600/50 rounded px-3 py-2">{[...copperResult.errors, ...copperResult.warnings].join(' ')}</div>}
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

          {isBoardOnly && activeTool === 'add' && pendingAddPart && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 bg-[#1E2229]/95 border border-amber-400 px-4 py-1.5 rounded text-xs text-white flex items-center gap-3 shadow-lg">
              <span>
                ADD NA DESKU <strong className="font-mono-cad text-amber-300">{pendingAddPart.deviceset.name}</strong>{' '}
                ({resolveDeviceVariant(pendingAddPart.deviceset, pendingAddPart.deviceName).packageName}) · Úhel {pendingAddRot}° · Klik = vložit · Pravý klik = otočit 90° · Esc = konec
              </span>
            </div>
          )}

          {isBoardOnly && activeTool === 'signal' && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 bg-[#1E2229]/95 border border-amber-400 px-4 py-1.5 rounded text-xs text-white flex items-center gap-3 shadow-lg">
              <span>
                {signalStartPad ? (
                  <>
                    SIGNAL z <strong className="font-mono-cad text-amber-300">{signalStartPad.element}.{signalStartPad.pad}</strong> — klikněte na cílový pad (Pravý klik / Esc = zrušit)
                  </>
                ) : (
                  'SIGNAL (Airwire) — klikněte na první pad a poté na druhý pad pro elektrické propojení na desce'
                )}
              </span>
            </div>
          )}

          {activeTool === 'route' && routeStart && (
            <div className={`absolute top-3 left-1/2 -translate-x-1/2 bg-[#1E2229]/95 border ${bendStyle === 6 ? 'border-amber-400' : 'border-[#2E7DDF]'} px-4 py-1.5 rounded text-xs text-white flex items-center gap-3 shadow-lg`}>
              <span>
                ROUTE <strong className="font-mono-cad text-amber-300">{routeStart.signal}</strong> · Vrstva{' '}
                {getCopperLayerName(routingLayer)} · Šířka {traceWidthMm} mm ·{' '}
                {bendStyle === 6
                  ? 'Hand-Drawn (klik = plynulý oblouk · podržet & táhnout = kreslení volnou rukou · Pravý klik = styl · Mezerník = Via · Esc = konec)'
                  : bendStyle === 5
                    ? 'Zaoblený oblouk (Pravý klik = styl · Mezerník = Via · Esc = konec)'
                    : `Bend ${bendStyle} (Pravý klik = ohyb · Mezerník = Via + přepnout vrstvu · Esc = konec)`}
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
                {contextMenu.via ? `Prokov ${contextMenu.via.signal}` : contextMenu.signalPolygon ? `Polygon ${contextMenu.signalPolygon.signal}` : contextMenu.boardText
                  ? contextMenu.boardText.kind === 'plain'
                    ? 'Text na desce (Rich Text)'
                    : `Popisek součástky (${contextMenu.boardTextLabel || contextMenu.elementName})`
                  : contextMenu.plainTextId
                  ? 'Text na desce (Rich Text)'
                  : contextMenu.trace && !contextMenu.elementName
                  ? `Trasa ${contextMenu.trace.signal} (${getCopperLayerName(contextMenu.trace.layer)})`
                  : contextMenu.plainShape
                  ? `Objekt (${resolvePlainLayerStyle(contextMenu.plainShape.layer).label})`
                  : `Pouzdro ${contextMenu.elementName}${contextMenu.isLocked ? ' (Zamčeno)' : ''}`}
              </div>
              {contextMenu.via && <button disabled={isLayerLocked(18)} className="w-full px-3 py-1.5 text-left text-[#A6CFFF] hover:bg-[#2E7DDF] hover:text-white disabled:opacity-40" onClick={() => {
                onOpenViaProperties?.(contextMenu.via!.signal, contextMenu.via!.viaId); setContextMenu(null);
              }}>Vlastnosti prokovu…</button>}
              {contextMenu.primitive && <>
                <button disabled={isLayerLocked(contextMenu.primitive.layer)} className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] disabled:opacity-40" onClick={() => {
                  onSelectTool('move'); setContextMenu(null);
                }}>Posunout (M; Ctrl = celý polygon)</button>
                <button disabled={isLayerLocked(contextMenu.primitive.layer)} className="w-full px-3 py-1.5 text-left hover:bg-red-700 text-red-300 disabled:opacity-40" onClick={() => {
                  deletePrimitive(contextMenu.primitive!); setContextMenu(null);
                }}>{contextMenu.primitive.target.kind === 'polygon' ? 'Smazat polygon' : contextMenu.primitive.target.kind === 'via' ? 'Smazat prokov' : contextMenu.primitive.target.kind === 'hole' ? 'Smazat otvor' : 'Smazat objekt'}</button>
              </>}
              {onOpenPolygonProperties && (contextMenu.signalPolygon || contextMenu.plainShape?.kind === 'polygon') && <button disabled={!!contextMenu.primitive && isLayerLocked(contextMenu.primitive.layer)} onClick={() => {
                if (contextMenu.signalPolygon) onOpenPolygonProperties(contextMenu.signalPolygon.polygonId, contextMenu.signalPolygon.signal);
                else if (contextMenu.plainShape) onOpenPolygonProperties(contextMenu.plainShape.id);
                setContextMenu(null);
              }} className="w-full px-3 py-1.5 text-left text-[#A6CFFF] hover:bg-[#2E7DDF] hover:text-white disabled:opacity-40">Vlastnosti polygonu…</button>}
              {(contextMenu.boardText || contextMenu.plainTextId) && (
                <>
                  {contextMenu.plainTextId && onEditBoardPlainText && (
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
                        const target: SelectedBoardText =
                          contextMenu.boardText || { kind: 'plain', textId: contextMenu.plainTextId! };
                        setContextMenu(null);
                        onRotateBoardText(target);
                      }}
                      className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white"
                    >
                      Otočit text o 90°
                    </button>
                  )}
                  <div className="h-px bg-[#2E3440] my-1" />
                  <button
                    onClick={() => {
                      const target: SelectedBoardText =
                        contextMenu.boardText || { kind: 'plain', textId: contextMenu.plainTextId! };
                      setContextMenu(null);
                      deleteBoardTextTarget(target);
                      setSelectedBoardText(null);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-red-700 text-red-300 hover:text-white"
                  >
                    {contextMenu.boardText?.kind === 'attribute'
                      ? `Smazat popisek (${contextMenu.boardTextLabel || '>NAME'})`
                      : 'Smazat text (DELETE)'}
                  </button>
                  {contextMenu.elementName && <div className="h-px bg-[#2E3440] my-1" />}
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
                  {onDeleteBoardPlainShape && !contextMenu.primitive && (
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
                  {onOpenFootprint && <button onClick={() => { const name = contextMenu.elementName!; setContextMenu(null); onOpenFootprint(name); }} className="w-full px-3 py-1.5 text-left text-[#A6CFFF] hover:bg-[#2E7DDF] hover:text-white">Pouzdro / vlastní footprint…</button>}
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
                  {onOpenPartAttachments && (
                    <button
                      onClick={() => {
                        const el = contextMenu.elementName!;
                        setContextMenu(null);
                        onSelectElement(el);
                        onOpenPartAttachments(el);
                      }}
                      className="w-full px-3 py-1.5 text-left text-cyan-300 hover:bg-[#2E7DDF] hover:text-white"
                    >
                      Soubory součástky (.bin / .jed / .pld)...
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
                  {isBoardOnly && onDeleteBoardElement && (
                    <>
                      <div className="h-px bg-[#2E3440] my-1" />
                      <button
                        onClick={() => {
                          const el = contextMenu.elementName!;
                          setContextMenu(null);
                          onDeleteBoardElement(el);
                        }}
                        className="w-full px-3 py-1.5 text-left hover:bg-red-700 text-red-300 hover:text-white"
                      >
                        Smazat součástku z desky (DELETE)
                      </button>
                    </>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
