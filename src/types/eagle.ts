export type GridUnit = 'mm' | 'inch' | 'mil';

export type EditorMode = 'control-panel' | 'schematic' | 'board' | 'library';

export type WireBendStyle = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export type AutorouterTraceStyle = 'standard' | 'rounded' | 'hand_drawn';
// 0: 90° H-then-V, 1: 45° Diag-then-Ortho, 2: Free straight, 3: 45° Ortho-then-Diag, 4: 90° V-then-H

export interface SelectedBoardTrace {
  signal: string;
  wireId: string;
}

export interface SelectedSchematicWire {
  netName: string;
  wireId: string;
}

export type SelectedBoardText =
  | { kind: 'plain'; textId: string }
  | { kind: 'attribute'; elementName: string; attrName: string };

export type SchematicTool =
  | 'info'
  | 'pan'
  | 'zoom'
  | 'show'
  | 'group'
  | 'move'
  | 'copy'
  | 'rotate'
  | 'mirror'
  | 'delete'
  | 'add'
  | 'invoke'
  | 'net'
  | 'wire'
  | 'junction'
  | 'label'
  | 'name'
  | 'value'
  | 'text'
  | 'measure';

export type BoardTool =
  | 'info'
  | 'pan'
  | 'zoom'
  | 'show'
  | 'group'
  | 'add'
  | 'signal'
  | 'move'
  | 'rotate'
  | 'mirror'
  | 'smash'
  | 'lock'
  | 'delete'
  | 'route'
  | 'ripup'
  | 'via'
  | 'hole'
  | 'wire'
  | 'rect'
  | 'circle'
  | 'polygon'
  | 'text'
  | 'name'
  | 'value'
  | 'measure';

export interface EagleLayer {
  number: number;
  name: string;
  color: string;
  fill: number;
  visible: boolean;
  active: boolean;
  locked?: boolean;
  custom?: boolean;
}

export interface BoardLayerPreset {
  id: string;
  name: string;
  visibleLayers: number[];
  builtIn?: boolean;
}

export interface EagleGrid {
  distance: number; // in mm internally
  unit: GridUnit;
  display: boolean;
  style: 'lines' | 'dots';
  multiple: number;
  altDistance: number;
}

export interface EagleWire {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width: number;
  layer: number;
  curve?: number;
  sheet?: number;
}

export interface EagleRect {
  id?: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  layer: number;
  rot?: number;
}

export interface EagleCircle {
  id?: string;
  x: number;
  y: number;
  radius: number;
  width: number;
  layer: number;
}

export interface EagleText {
  id: string;
  x: number;
  y: number;
  size: number;
  layer: number;
  value: string;
  rot?: number;
  mirrored?: boolean;
  sheet?: number;
  font?: 'vector' | 'proportional' | 'fixed';
  bold?: boolean;
  italic?: boolean;
  align?: 'left' | 'center' | 'right';
  lineSpacing?: number; // multiplier, e.g. 1.35
  color?: string; // optional override color hex
}

export interface EagleElementAttribute {
  name: string; // e.g. 'NAME' | 'VALUE'
  x: number;
  y: number;
  size: number;
  layer: number;
  rot?: number;
  mirrored?: boolean;
  display?: 'value' | 'off';
}

export interface EaglePin {
  name: string;
  x: number;
  y: number;
  length: 'point' | 'short' | 'middle' | 'long';
  direction: 'nc' | 'in' | 'out' | 'io' | 'oc' | 'pwr' | 'pas' | 'hiz' | 'sup';
  rot: number; // 0, 90, 180, 270
  visible?: 'off' | 'pad' | 'pin' | 'both';
}

export interface EagleSymbol {
  name: string;
  wires: EagleWire[];
  rects: EagleRect[];
  circles: EagleCircle[];
  texts: EagleText[];
  pins: EaglePin[];
}

export interface EagleSmd {
  name: string;
  x: number;
  y: number;
  dx: number;
  dy: number;
  layer: number; // 1 Top, 16 Bottom
  roundness?: number;
  rot?: number;
}

export interface EaglePad {
  name: string;
  x: number;
  y: number;
  drill: number;
  diameter: number;
  /** True when EAGLE leaves diameter to board Restring; false for explicit library diameter. */
  diameterAuto?: boolean;
  shape?: 'round' | 'square' | 'octagon' | 'long';
  rot?: number;
}

export interface EagleHole {
  id: string;
  x: number;
  y: number;
  drill: number;
}

export interface EaglePackage {
  name: string;
  description?: string;
  wires: EagleWire[];
  rects: EagleRect[];
  circles: EagleCircle[];
  texts: EagleText[];
  smds: EagleSmd[];
  pads: EaglePad[];
  holes: EagleHole[];
}

export interface EagleConnect {
  gate: string;
  pin: string;
  pad: string;
}

export interface EagleDeviceGate {
  name: string;
  symbol: string;
  x: number;
  y: number;
  addlevel?: string;
}

export interface EagleDeviceVariant {
  name: string;
  packageName: string;
  connects: EagleConnect[];
  technologies?: string[];
}

export interface EagleDeviceSet {
  name: string;
  prefix: string;
  description: string;
  userValue?: boolean;
  symbolName: string;
  packageName: string;
  defaultValue?: string;
  connects: EagleConnect[];
  gates?: EagleDeviceGate[];
  variants?: EagleDeviceVariant[];
}

export interface EagleLibrary {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  builtIn?: boolean;
  sourceRepo?: string;
  symbols: Record<string, EagleSymbol>;
  packages: Record<string, EaglePackage>;
  devicesets: Record<string, EagleDeviceSet>;
  updatedAt?: string;
}

// Schematic Entities
export type PartAttachmentKind = 'rom_bin' | 'gal_jed' | 'pld_logic' | 'firmware_hex' | 'datasheet' | 'other';

export interface EaglePartAttachment {
  id: string;
  fileName: string;
  kind: PartAttachmentKind;
  mimeType: string;
  sizeBytes: number;
  /** Base64 or UTF-8 text payload (up to 48 KB stored inline in project XML) */
  encoding: 'base64' | 'utf8';
  data: string;
  /** 16-bit programmer checksum (SUM16, e.g. "0x4A9C") */
  checksum16: string;
  /** 32-bit CRC32 hex string (e.g. "0x8F12A304") */
  crc32: string;
  /** Optional target device or memory address note (e.g. "27C256 @ 0x8000-0xFFFF" or "GAL16V8D") */
  targetNote?: string;
  updatedAt: string;
}

export interface EaglePart {
  name: string; // e.g. R1, U1, C3
  library: string;
  deviceset: string;
  device: string; // EAGLE device variant name (may be empty)
  value: string;
  /** Attached binary ROM images (.bin/.hex), GAL/PLD definitions (.jed/.pld), or notes */
  attachments?: EaglePartAttachment[];
}

export interface EagleInstance {
  id: string;
  part: string;
  gate: string;
  x: number;
  y: number;
  rot: number; // 0, 90, 180, 270
  mirrored?: boolean;
  sheet?: number; // 1-indexed EAGLE schematic sheet number
}

export interface EagleJunction {
  id: string;
  x: number;
  y: number;
}

export interface EagleLabel {
  id: string;
  x: number;
  y: number;
  size: number;
  layer: number;
  rot?: number;
  xref?: boolean;
}

export interface EagleNetSegment {
  id: string;
  wires: EagleWire[];
  junctions: EagleJunction[];
  labels: EagleLabel[];
  pinrefs: { part: string; gate: string; pin: string }[];
  sheet?: number; // 1-indexed EAGLE schematic sheet number
}

export interface EagleNet {
  name: string;
  netClass: number;
  segments: EagleNetSegment[];
}

export interface EagleSheetMeta {
  number: number; // 1-indexed
  description: string;
  group?: string;
  color?: string;
  notes?: string;
}

export interface EagleSchematic {
  grid: EagleGrid;
  sheets?: EagleSheetMeta[];
  parts: EaglePart[];
  instances: EagleInstance[];
  nets: EagleNet[];
  plainWires: EagleWire[];
  plainTexts: EagleText[];
}

// Board Entities
export interface EagleElement {
  id: string;
  name: string; // matches part.name in schematic (F/B annotation!)
  library: string;
  packageName: string;
  value: string;
  x: number;
  y: number;
  rot: number;
  mirrored: boolean; // true = Bottom layer (MR0..270)
  locked?: boolean;
  smashed?: boolean;
  attributes?: EagleElementAttribute[];
}

export interface EagleVia {
  id: string;
  x: number;
  y: number;
  drill: number;
  diameter: number;
  extent: string; // e.g. "1-16"
  shape?: 'round' | 'octagon' | 'square';
}

export interface EaglePolygon {
  id: string;
  layer: number;
  width: number;
  isolate: number;
  pour?: 'solid' | 'hatch' | 'cutout';
  thermals?: boolean;
  orphans?: boolean;
  spacing?: number;
  rank?: number;
  vertices: { x: number; y: number }[];
  routingRules?: {
    noVias: boolean;
    minWidthMm?: number;
    traceStyle?: AutorouterTraceStyle;
    traceDirection?: 'horizontal' | 'vertical';
  };
}

export type AutorouterEffort = 'low' | 'medium' | 'high' | 'ultra';

export interface EagleRouteConfig {
  traceWidthMm: number;
  powerTraceWidthMm?: number; // Wider traces for GND/VCC/+3V3/+5V power nets
  clearanceMm: number;
  viaDrillMm: number;
  viaDiameterMm: number;
  viaShape: 'round' | 'octagon' | 'square';
  routingGridMm: number;
  topDirection: '-' | '|' | '*' | 'any' | 'horizontal' | 'vertical' | 'off';
  bottomDirection: '-' | '|' | '*' | 'any' | 'vertical' | 'horizontal' | 'off';
  activeCopperLayers?: number[]; // Active copper layers 1..16 for AutoRouter (default [1, 16])
  layerDirections?: Record<number, '-' | '|' | '*' | 'off'>; // Preferred direction per copper layer 1..16
  viaCost: number;
  effort?: AutorouterEffort;
  maxThreads?: number; // Parallel Web Worker count (0 / undefined = auto navigator.hardwareConcurrency)
  ripupExisting?: boolean;
  skipPolygonNets?: boolean;
  respectBoardOutline?: boolean;
  optimizeTraces?: boolean;
  /** Expensive, opt-in last pass for a few remaining two-layer connections. */
  wholeBoardRecovery?: boolean;
  traceStyle?: AutorouterTraceStyle;
  handDrawnCurvature?: number; // 0.2..1.0 organic rounding / bowing intensity
}

export type UnroutedRootCause =
  | 'pin_pitch_clearance'
  | 'layer_locked'
  | 'max_vias_zero'
  | 'restrict_keepout'
  | 'dense_pin_escape'
  | 'routing_grid_coarse'
  | 'board_outline_oob'
  | 'congested_channel';

export interface AutorouterUnroutedDiagnostic {
  signal: string;
  netClassId: number;
  netClassName: string;
  fromPin: string;
  toPin: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  lengthMm: number;
  causeCode: UnroutedRootCause;
  causeTitle: string;
  causeDetail: string;
  suggestedFix: string;
  blockerSignals: string[];
}

export type AutorouterQuickFixAction =
  | 'reduce_grid'
  | 'reduce_clearance'
  | 'reduce_trace_width'
  | 'enable_ultra_effort'
  | 'unlock_signal_layers'
  | 'add_inner_layers'
  | 'enable_ripup_all';

export interface AutorouterRecommendation {
  id: string;
  priority: 'high' | 'medium' | 'low';
  title: string;
  description: string;
  impactLabel: string;
  action?: AutorouterQuickFixAction;
  actionPayload?: {
    routingGridMm?: number;
    clearanceMm?: number;
    traceWidthMm?: number;
    viaDrillMm?: number;
    viaDiameterMm?: number;
    effort?: AutorouterEffort;
    activeCopperLayers?: number[];
    ripupExisting?: boolean;
  };
}

export interface AutorouterDiagnosticReport {
  generatedAt: string;
  routingGrid?: { requestedMm: number; actualMm: number; cellsPerLayer: number; layers: number };
  preFlightConflicts: RuleViolation[];
  postRouteCopperViolations: RuleViolation[];
  remainingAirwires?: EagleAirwire[];
  drcSanitizedCount: number;
  drcNeckdownCount: number;
  unroutedDiagnostics: AutorouterUnroutedDiagnostic[];
  recommendations: AutorouterRecommendation[];
  summaryText: string;
}

export interface AutorouterVariantResult {
  id: string;
  label: string;
  topDirection: string;
  bottomDirection: string;
  strategy: string;
  routedCount: number;
  unroutedCount: number;
  totalAirwires: number;
  completionPct: number;
  viaCount: number;
  totalLengthMm: number;
  ripupIterations: number;
  elapsedMs: number;
  status: 'queued' | 'running' | 'done' | 'stopped';
  error?: string;
  phaseLabel?: string;
  passLabels?: string[];
  project?: EagleProject;
  drcCopperViolations?: number;
  report?: AutorouterDiagnosticReport;
}

export interface EaglePolygonConfig {
  signalName: string;
  layer: number; // 1..16 copper layer
  isolateMm: number;
  widthMm: number;
  pour: 'solid' | 'hatch';
  thermals: boolean;
  orphans: boolean;
  spacingMm: number;
  rank: number;
}

export interface EagleSignal {
  name: string;
  netClass?: number;
  contactrefs: { element: string; pad: string }[];
  wires: EagleWire[]; // routed copper traces (layer 1 or 16)
  vias: EagleVia[];
  polygons: EaglePolygon[];
}

export interface EagleRoutingAnchor { x: number; y: number; layers: number[] }

export interface EagleAirwire {
  signal: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Optional, electrically connected anchors for the two distinct copper islands. */
  routingAnchors?: { start: EagleRoutingAnchor[]; end: EagleRoutingAnchor[] };
}

export interface EagleClearanceMatrix {
  wireWireMm: number;       // mdWireWire — vodič ↔ vodič
  wirePadMm: number;        // mdWirePad — vodič ↔ THT pad
  wireViaMm: number;        // mdWireVia — vodič ↔ prokov (via)
  padPadMm: number;         // mdPadPad — THT pad ↔ THT pad
  padViaMm: number;         // mdPadVia — THT pad ↔ prokov (via)
  viaViaMm: number;         // mdViaVia — prokov ↔ prokov (různé signály)
  smdWireMm: number;        // SMD pad ↔ vodič (v EAGLE mdWirePad / SMD)
  smdPadMm: number;         // mdSmdPad — SMD pad ↔ THT pad
  smdViaMm: number;         // mdSmdVia — SMD pad ↔ prokov (via)
  smdSmdMm: number;         // mdSmdSmd — SMD pad ↔ SMD pad
  drillClearanceMm: number; // mdDrill — měď ↔ vrtaný otvor (hole)
  sameSignalViaViaMm: number; // mdViaViaSameLayer — stejný signál via ↔ via
}

export interface EagleDrcSettings {
  minClearanceMm: number;
  minTraceWidthMm: number;
  minDrillMm: number;
  boardEdgeClearanceMm: number;
  annularRingMm?: number;
  layerSetup?: string;
  druName?: string;
  druDescription?: string;
  clearanceMatrix?: Partial<EagleClearanceMatrix>;
  eagleParams?: Record<string, string>;
}

export type AllowedRoutingLayer = 'both' | 'top' | 'bottom';

export type NetClassType =
  | 'standard'
  | 'power'
  | 'high-speed'
  | 'rf-microstrip'
  | 'rf-cpwg'
  | 'analog-sensitive'
  | 'analog-power';

export type PadTransitionStyle = 'direct' | 'teardrop' | 'rounded' | 'taper';

export interface EaglePadTransition {
  style: PadTransitionStyle;
  lengthMm: number; // Maximum extension beyond the contact edge
}

export interface EagleNetClass {
  id: number; // 0 = default, 1 = power, 2 = highspeed, etc. (matches EAGLE <class number="...">)
  name: string;
  padTransition?: EaglePadTransition; // Optional copper reinforcement at trace ends
  classType?: NetClassType; // Semantic class specialization (RF Microstrip, CPWG, Analog Low-Noise, etc.)
  widthMm: number; // Trace width in mm (e.g. 0.50 mm for VBUS_5V / Power, 0.36 mm for 50Ω RF)
  clearanceMm: number; // Copper clearance in mm
  viaDrillMm: number; // Minimum via drill diameter in mm
  viaDiameterMm: number; // Minimum via outer diameter in mm
  allowedLayers: AllowedRoutingLayer; // 'both' | 'top' | 'bottom'
  routingLayers?: number[]; // Optional explicit copper layer numbers 1..16 (e.g. [2], [3], [1, 2])
  noRightAngles: boolean; // Forbid sharp 90° bends (enforce 45° / 135° chamfered corners)
  highSpeed?: boolean; // Prioritize short clean paths & length matching
  lengthToleranceMm?: number; // Allowed length mismatch in mm for high-speed group
  // --- RF Controlled Impedance & Waveguide Parameters ---
  targetImpedanceOhm?: number; // Target characteristic impedance Z0 (e.g. 50 Ω or 75 Ω)
  substrateEr?: number; // Dielectric constant εr (FR4 ≈ 4.4, Rogers RO4350B ≈ 3.48, Isola ≈ 3.8)
  substrateHeightMm?: number; // Dielectric height H to reference plane in mm (e.g. 0.20 mm 4L or 1.6 mm 2L)
  copperThicknessMm?: number; // Copper foil thickness t in mm (1 oz = 0.035 mm, 2 oz = 0.070 mm)
  coplanarGapMm?: number; // CPWG gap from RF signal edge to coplanar ground in mm
  maxVias?: number; // Maximum allowed vias on signal (0 = strictly single-layer planar RF / Hi-Z)
  rfKeepoutClearanceMm?: number; // Extra clearance from foreign non-GND signals (e.g. 3W rule)
  referenceLayer?: number; // Expected continuous GND/AGND reference plane layer (1..16)
  viaFenceEnabled?: boolean; // AutoRouter places flanking GND stitching vias along RF trace
  viaFencePitchMm?: number; // Spacing between adjacent stitching vias along trace (mm)
  viaFenceOffsetMm?: number; // Perpendicular distance from trace edge to via center (mm)
  viaFenceNet?: string; // Net name assigned to RF stitching vias (default 'GND')
  // --- Analog Low-Noise / Hi-Z / Audio & Star-Ground Parameters ---
  guardTraceEnabled?: boolean; // AutoRouter wraps sensitive analog trace with flanking AGND/GND guard tracks
  guardTraceNet?: string; // Net name for guard traces (e.g. 'AGND' or 'GND')
  guardTraceGapMm?: number; // Edge-to-edge gap between sensitive trace and guard track (mm)
  guardTraceWidthMm?: number; // Width of generated guard track (mm)
  analogIsolationMm?: number; // Minimum isolation from noisy/digital/power signals (mm)
  maxLengthMm?: number; // Maximum allowed total copper length (mm) for Hi-Z / feedback / XTAL nets
  starGround?: boolean; // Prefer direct low-impedance star-point routing
  currentCapacityA?: number; // Continuous current rating (A) for IPC-2221 trace width & DRC validation
}

export interface EagleNetRuleOverride {
  signalName: string;
  netClassId?: number; // Assigned class id (overrides schematic netClass)
  classType?: NetClassType;
  widthMm?: number; // Exact trace width override (e.g. VBUS_5V = 0.50 mm)
  clearanceMm?: number;
  viaDrillMm?: number;
  viaDiameterMm?: number;
  allowedLayers?: AllowedRoutingLayer;
  routingLayers?: number[]; // Explicit copper layers 1..16 for AutoRouter (e.g. GND -> [2], +5V -> [3])
  noRightAngles?: boolean;
  highSpeed?: boolean;
  lengthGroup?: string; // e.g. 'SPI_BUS', 'DATA_BUS', 'DDR' — match all nets in same group
  targetLengthMm?: number; // Optional explicit target length in mm
  lengthToleranceMm?: number; // Allowed ±tolerance in mm (default 0.5 mm)
  targetImpedanceOhm?: number;
  maxVias?: number;
  rfKeepoutClearanceMm?: number;
  referenceLayer?: number;
  viaFenceEnabled?: boolean;
  guardTraceEnabled?: boolean;
  analogIsolationMm?: number;
  maxLengthMm?: number;
  starGround?: boolean;
  currentCapacityA?: number;
}

export interface EagleDifferentialPair {
  id: string;
  name: string; // e.g. 'USB_DATA', 'ETH_TX'
  posSignal: string; // e.g. 'USB_DP'
  negSignal: string; // e.g. 'USB_DM'
  widthMm: number; // Individual trace width (e.g. 0.254 mm)
  gapMm: number; // Edge-to-edge coupling gap between P and N (e.g. 0.20 mm)
  maxSkewMm: number; // Max allowed |len(P) - len(N)| skew before auto-meander (e.g. 0.50 mm)
  allowedLayers: AllowedRoutingLayer;
  routingLayers?: number[];
  noRightAngles: boolean;
  viaDrillMm?: number;
  viaDiameterMm?: number;
}

export interface ResolvedSignalRules {
  signalName: string;
  netClassId: number;
  netClassName: string;
  classType: NetClassType;
  widthMm: number;
  clearanceMm: number;
  effectiveClearanceMm: number; // max(clearanceMm, rfKeepoutClearanceMm, analogIsolationMm)
  viaDrillMm: number;
  viaDiameterMm: number;
  allowedLayers: AllowedRoutingLayer;
  routingLayers?: number[]; // Explicit copper layers 1..16 if constrained by user (undefined = all active copper layers)
  noRightAngles: boolean;
  highSpeed: boolean;
  lengthGroup?: string;
  targetLengthMm?: number;
  lengthToleranceMm: number;
  diffPair?: EagleDifferentialPair;
  diffPairRole?: 'pos' | 'neg';
  hasOverride: boolean;
  hasExplicitClass: boolean;
  // RF & Analog resolved parameters
  targetImpedanceOhm?: number;
  substrateEr?: number;
  substrateHeightMm?: number;
  copperThicknessMm?: number;
  coplanarGapMm?: number;
  maxVias?: number;
  rfKeepoutClearanceMm?: number;
  referenceLayer?: number;
  viaFenceEnabled: boolean;
  viaFencePitchMm: number;
  viaFenceOffsetMm: number;
  viaFenceNet: string;
  guardTraceEnabled: boolean;
  guardTraceNet: string;
  guardTraceGapMm: number;
  guardTraceWidthMm: number;
  analogIsolationMm?: number;
  maxLengthMm?: number;
  starGround: boolean;
  currentCapacityA?: number;
}

export interface EagleBoard {
  grid: EagleGrid;
  widthMm: number;
  heightMm: number;
  plainWires: EagleWire[]; // Layer 20 board outline, Milling, Restrict/Keepout & silkscreen lines
  plainRects?: EagleRect[]; // Layer 41/42/43 Restrict, 39/40 Keepout, 21/22 silkscreen rectangles
  plainCircles?: EagleCircle[]; // Layer 20/46/41/42/43/39/40/21 circles
  plainPolygons?: EaglePolygon[]; // Layer 41/42/43 Restrict, 39/40 Keepout, 46 Milling polygons
  plainTexts: EagleText[];
  holes: EagleHole[];
  elements: EagleElement[];
  signals: EagleSignal[];
  drc: EagleDrcSettings;
}

export interface EagleProject {
  id: string;
  name: string;
  description: string;
  eagleVersion: string;
  /**
   * True (or undefined) = standard EAGLE paired project (.sch + .brd locked via Forward/Back Annotation).
   * False = standalone Board-only project (.brd without .sch, allowing direct component/signal authoring on PCB).
   */
  hasSchematic?: boolean;
  schematic: EagleSchematic;
  board: EagleBoard;
  netClasses?: EagleNetClass[];
  /** Symmetric CLASS × CLASS minimum clearance matrix in mm, keyed by `${minId}:${maxId}` */
  classClearanceMatrix?: Record<string, number>;
  netRuleOverrides?: Record<string, EagleNetRuleOverride>;
  diffPairs?: EagleDifferentialPair[];
  gitRepo?: string;
  gitBranch?: string;
  gitPath?: string;
  gitLastCommitSha?: string;
  lastEditedByDevice?: string;
  revision: number;
  updatedAt: string;
}

export interface RuleViolation {
  id: string;
  severity: 'error' | 'warning';
  code: string;
  message: string;
  x?: number;
  y?: number;
  targetName?: string;
  /** Concrete copper participants, used to repair only newly routed objects. */
  copperObjects?: Array<{ signal: string; kind: 'wire' | 'via'; id: string }>;
}

export type GitProvider = 'github' | 'gitlab' | 'gitea';
export type GitAuthMode = 'oauth' | 'pat';

export interface GitRepoConfig {
  provider: GitProvider;
  serverUrl: string;
  owner: string;
  repo: string;
  branch: string;
  basePath: string;
  authorName: string;
  authorEmail: string;
  authMode: GitAuthMode;
  autoSync: boolean;
  lastSyncSha?: string;
}

export interface UserGitCredentials {
  provider: GitProvider;
  serverUrl: string;
  accessToken: string;
  tokenHint: string;
}

export interface GitCommitInfo {
  sha: string;
  shortSha: string;
  message: string;
  author: string;
  date: string;
  url: string;
}

export interface GitHubUser {
  login: string;
  name: string | null;
  avatar_url: string;
  provider?: GitProvider;
  serverUrl?: string;
}

export interface GitHubRepoSummary {
  full_name: string;
  name: string;
  owner: string;
  default_branch: string;
  private: boolean;
  html_url: string;
  updated_at: string;
}

export const STANDARD_EAGLE_LAYERS: EagleLayer[] = [
  { number: 1, name: 'Top', color: '#CC2929', fill: 1, visible: true, active: true },
  { number: 2, name: 'Route2', color: '#D97706', fill: 1, visible: true, active: true },
  { number: 3, name: 'Route3', color: '#059669', fill: 1, visible: true, active: true },
  { number: 4, name: 'Route4', color: '#7C3AED', fill: 1, visible: true, active: true },
  { number: 5, name: 'Route5', color: '#DB2777', fill: 1, visible: true, active: true },
  { number: 6, name: 'Route6', color: '#0891B2', fill: 1, visible: true, active: true },
  { number: 7, name: 'Route7', color: '#65A30D', fill: 1, visible: true, active: true },
  { number: 8, name: 'Route8', color: '#EA580C', fill: 1, visible: true, active: true },
  { number: 9, name: 'Route9', color: '#9333EA', fill: 1, visible: true, active: true },
  { number: 10, name: 'Route10', color: '#0D9488', fill: 1, visible: true, active: true },
  { number: 11, name: 'Route11', color: '#E11D48', fill: 1, visible: true, active: true },
  { number: 12, name: 'Route12', color: '#4F46E5', fill: 1, visible: true, active: true },
  { number: 13, name: 'Route13', color: '#CA8A04', fill: 1, visible: true, active: true },
  { number: 14, name: 'Route14', color: '#16A34A', fill: 1, visible: true, active: true },
  { number: 15, name: 'Route15', color: '#0284C7', fill: 1, visible: true, active: true },
  { number: 16, name: 'Bottom', color: '#2952CC', fill: 1, visible: true, active: true },
  { number: 17, name: 'Pads', color: '#1FA65A', fill: 1, visible: true, active: true },
  { number: 18, name: 'Vias', color: '#1FA65A', fill: 1, visible: true, active: true },
  { number: 19, name: 'Unrouted', color: '#EAB308', fill: 1, visible: true, active: true },
  { number: 20, name: 'Dimension', color: '#FACC15', fill: 1, visible: true, active: true },
  { number: 21, name: 'tPlace', color: '#D4D8DF', fill: 1, visible: true, active: true },
  { number: 22, name: 'bPlace', color: '#5EA3B8', fill: 1, visible: true, active: true },
  { number: 23, name: 'tOrigins', color: '#9CA3AF', fill: 1, visible: true, active: true },
  { number: 24, name: 'bOrigins', color: '#64748B', fill: 1, visible: false, active: true },
  { number: 25, name: 'tNames', color: '#C5CCD6', fill: 1, visible: true, active: true },
  { number: 26, name: 'bNames', color: '#6D92A8', fill: 1, visible: true, active: true },
  { number: 27, name: 'tValues', color: '#8F9AA8', fill: 1, visible: false, active: true },
  { number: 28, name: 'bValues', color: '#607B8B', fill: 1, visible: false, active: true },
  { number: 29, name: 'tStop', color: '#8C3B3B', fill: 3, visible: false, active: true },
  { number: 30, name: 'bStop', color: '#3B568C', fill: 6, visible: false, active: true },
  { number: 31, name: 'tCream', color: '#9CA3AF', fill: 4, visible: false, active: true },
  { number: 32, name: 'bCream', color: '#64748B', fill: 5, visible: false, active: true },
  { number: 39, name: 'tKeepout', color: '#F59E0B', fill: 4, visible: true, active: true },
  { number: 40, name: 'bKeepout', color: '#A855F7', fill: 5, visible: true, active: true },
  { number: 41, name: 'tRestrict', color: '#F43F5E', fill: 10, visible: true, active: true },
  { number: 42, name: 'bRestrict', color: '#3B82F6', fill: 10, visible: true, active: true },
  { number: 43, name: 'vRestrict', color: '#10B981', fill: 10, visible: true, active: true },
  { number: 45, name: 'Holes', color: '#E5E7EB', fill: 1, visible: true, active: true },
  { number: 46, name: 'Milling', color: '#22D3EE', fill: 1, visible: true, active: true },
  { number: 48, name: 'Document', color: '#94A3B8', fill: 1, visible: true, active: true },
  { number: 49, name: 'Reference', color: '#94A3B8', fill: 1, visible: true, active: true },
  { number: 51, name: 'tDocu', color: '#94A3B8', fill: 1, visible: true, active: true },
  { number: 52, name: 'bDocu', color: '#64748B', fill: 1, visible: true, active: true },
  { number: 91, name: 'Nets', color: '#1F9E4A', fill: 1, visible: true, active: true },
  { number: 92, name: 'Busses', color: '#2563EB', fill: 1, visible: true, active: true },
  { number: 93, name: 'Pins', color: '#22C55E', fill: 1, visible: true, active: true },
  { number: 94, name: 'Symbols', color: '#B91C1C', fill: 1, visible: true, active: true },
  { number: 95, name: 'Names', color: '#6B7280', fill: 1, visible: true, active: true },
  { number: 96, name: 'Values', color: '#6B7280', fill: 1, visible: true, active: true },
  { number: 97, name: 'Info', color: '#94A3B8', fill: 1, visible: true, active: true },
  ...Array.from({ length: 5 }, (_, i) => ({ number: 201 + i, name: `limits${i + 1}`, color: '#FBBF24', fill: 4, visible: true, active: true, custom: true })),
];

export interface BoardDrawLayerOption {
  layer: number;
  code: string;
  label: string;
  shortLabel: string;
  group: 'outline' | 'keepout' | 'silkscreen';
  color: string;
  defaultWidthMm: number;
  hint: string;
}

export const BOARD_DRAW_LAYER_OPTIONS: BoardDrawLayerOption[] = [
  {
    layer: 20,
    code: '20 Dimension',
    label: '20 Dimension (Obrys desky)',
    shortLabel: '20 Dimension',
    group: 'outline',
    color: '#FACC15',
    defaultWidthMm: 0.15,
    hint: 'Obrys DPS a výřezy — AutoRouter drží trasy uvnitř obrysu',
  },
  {
    layer: 46,
    code: '46 Milling',
    label: '46 Milling (Frézovaný výřez)',
    shortLabel: '46 Milling',
    group: 'outline',
    color: '#22D3EE',
    defaultWidthMm: 0.2,
    hint: 'Vnitřní výřez/drážka — blokuje Top, Bottom i prokovy',
  },
  {
    layer: 41,
    code: '41 tRestrict',
    label: '41 tRestrict (Zákaz tras Top)',
    shortLabel: '41 tRestrict',
    group: 'keepout',
    color: '#F43F5E',
    defaultWidthMm: 0.2,
    hint: 'Zakázaná zóna mědi na vrstvě 1 Top pro AutoRouter i GND plochu',
  },
  {
    layer: 42,
    code: '42 bRestrict',
    label: '42 bRestrict (Zákaz tras Bot)',
    shortLabel: '42 bRestrict',
    group: 'keepout',
    color: '#3B82F6',
    defaultWidthMm: 0.2,
    hint: 'Zakázaná zóna mědi na vrstvě 16 Bottom pro AutoRouter i GND plochu',
  },
  {
    layer: 43,
    code: '43 vRestrict',
    label: '43 vRestrict (Zákaz prokovů Via)',
    shortLabel: '43 vRestrict',
    group: 'keepout',
    color: '#10B981',
    defaultWidthMm: 0.2,
    hint: 'Zakázaná zóna pro prokovy (Vias) — trasy mohou projít, prokov ne',
  },
  {
    layer: 39,
    code: '39 tKeepout',
    label: '39 tKeepout (Keepout Top)',
    shortLabel: '39 tKeepout',
    group: 'keepout',
    color: '#F59E0B',
    defaultWidthMm: 0.15,
    hint: 'Zóna zákazu součástek / anténní keepout na vrstvě Top',
  },
  {
    layer: 40,
    code: '40 bKeepout',
    label: '40 bKeepout (Keepout Bot)',
    shortLabel: '40 bKeepout',
    group: 'keepout',
    color: '#A855F7',
    defaultWidthMm: 0.15,
    hint: 'Zóna zákazu součástek / keepout na vrstvě Bottom',
  },
  {
    layer: 21,
    code: '21 tPlace',
    label: '21 tPlace (Horní potisk)',
    shortLabel: '21 tPlace',
    group: 'silkscreen',
    color: '#D4D8DF',
    defaultWidthMm: 0.15,
    hint: 'Bílý horní potisk součástek (Silkscreen Top)',
  },
  {
    layer: 22,
    code: '22 bPlace',
    label: '22 bPlace (Spodní potisk)',
    shortLabel: '22 bPlace',
    group: 'silkscreen',
    color: '#5EA3B8',
    defaultWidthMm: 0.15,
    hint: 'Spodní potisk součástek (Silkscreen Bottom)',
  },
  {
    layer: 51,
    code: '51 tDocu',
    label: '51 tDocu (Dokumentace Top)',
    shortLabel: '51 tDocu',
    group: 'silkscreen',
    color: '#94A3B8',
    defaultWidthMm: 0.12,
    hint: 'Technická dokumentace a mechanické rozměry Top',
  },
  {
    layer: 52,
    code: '52 bDocu',
    label: '52 bDocu (Dokumentace Bot)',
    shortLabel: '52 bDocu',
    group: 'silkscreen',
    color: '#64748B',
    defaultWidthMm: 0.12,
    hint: 'Technická dokumentace Bottom',
  },
  {
    layer: 48,
    code: '48 Document',
    label: '48 Document (Dokumentace)',
    shortLabel: '48 Document',
    group: 'silkscreen',
    color: '#94A3B8',
    defaultWidthMm: 0.15,
    hint: 'Obecné výkresové poznámky a kóty',
  },
];
