import type { EagleDrcSettings, EagleRouteConfig } from '../types/eagle';

export interface ParsedEagleDruResult {
  name: string;
  description: string;
  drc: EagleDrcSettings;
  suggestedRouteConfig: Partial<EagleRouteConfig>;
  layerSetup: string;
  activeCopperLayers: number[];
  rawParams: Record<string, string>;
}

export interface ResolvedEagleDruConstraints {
  activeCopperLayers: number[];
  minTraceWidthMm: number;
  minDrillMm: number;
  boardEdgeClearanceMm: number;
  minAnnularRingMm: number;
  maxAnnularRingMm: number;
  rvPadTop: number;
  rvPadInner: number;
  rvPadBottom: number;
  rvViaOuter: number;
  rvViaInner: number;
  rlMinPadTopMm: number;
  rlMinPadInnerMm: number;
  rlMinPadBottomMm: number;
  rlMinViaOuterMm: number;
  rlMinViaInnerMm: number;
  rlMaxPadTopMm: number;
  rlMaxPadInnerMm: number;
  rlMaxPadBottomMm: number;
  rlMaxViaOuterMm: number;
  rlMaxViaInnerMm: number;
  mnLayersViaInSmd: number;
  msBlindViaRatio: number;
  mdDrillClearanceMm: number;
  mdViaViaSameLayerMm: number;
}

export interface EagleDruPreset {
  id: string;
  name: string;
  manufacturer: string;
  badge: string;
  description: string;
  layerSetup: string;
  activeCopperLayers: number[];
  drc: EagleDrcSettings;
  suggestedRouteConfig: Partial<EagleRouteConfig>;
}

/**
 * Converts an Autodesk EAGLE DRU dimensional token (e.g. "6mil", "0.15mm", "24mil", "0.035mm")
 * into millimeters.
 */
export function parseDruLengthToMm(raw: string | undefined, fallbackMm: number): number {
  if (!raw) return fallbackMm;
  const trimmed = raw.trim().split(/\s+/)[0] || '';
  const match = trimmed.match(/^([+-]?\d+(?:\.\d+)?)\s*(mil|mm|inch|in|mic|um)?$/i);
  if (!match) return fallbackMm;
  const val = parseFloat(match[1]);
  if (!Number.isFinite(val) || val < 0) return fallbackMm;
  const unit = (match[2] || 'mm').toLowerCase();
  switch (unit) {
    case 'mil':
      return Number((val * 0.0254).toFixed(4));
    case 'inch':
    case 'in':
      return Number((val * 25.4).toFixed(4));
    case 'mic':
    case 'um':
      return Number((val * 0.001).toFixed(4));
    case 'mm':
    default:
      return Number(val.toFixed(4));
  }
}

/**
 * Extracts active copper layers (1..16) from an EAGLE `layerSetup` expression
 * such as `(1*16)`, `(1*2+15*16)`, `((1*2)+(15*16))`, `(1*2*3*4*15*16)`, etc.
 */
export function parseLayerSetupLayers(layerSetup: string | undefined): number[] {
  if (!layerSetup) return [1, 16];
  const matches = layerSetup.match(/\b(\d{1,2})\b/g);
  if (!matches) return [1, 16];
  const set = new Set<number>();
  for (const m of matches) {
    const n = parseInt(m, 10);
    if (n >= 1 && n <= 16) set.add(n);
  }
  if (!set.has(1)) set.add(1);
  if (!set.has(16)) set.add(16);
  return Array.from(set).sort((a, b) => a - b);
}

export function resolveEagleDruConstraints(drc: EagleDrcSettings | undefined): ResolvedEagleDruConstraints {
  const params = drc?.eagleParams || {};
  const baseClearance = drc?.minClearanceMm ?? 0.15;
  const matrix = drc?.clearanceMatrix || {};
  const ratio = (key: string, fallback: number) => {
    const parsed = parseFloat(params[key] || '');
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
  };
  const integer = (key: string, fallback: number) => {
    const parsed = parseInt(params[key] || '', 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
  };
  const length = (key: string, fallback: number) =>
    parseDruLengthToMm(params[key], fallback);

  const minAnnularRingMm = length('rlMinViaOuter', drc?.annularRingMm ?? 0.15);
  const maxAnnularRingMm = length('rlMaxViaOuter', 0.508);
  return {
    activeCopperLayers: parseLayerSetupLayers(drc?.layerSetup),
    minTraceWidthMm: drc?.minTraceWidthMm ?? length('msWidth', 0.15),
    minDrillMm: drc?.minDrillMm ?? length('msDrill', 0.3),
    boardEdgeClearanceMm: drc?.boardEdgeClearanceMm ?? length('mdCopperDimension', 0.3),
    minAnnularRingMm,
    maxAnnularRingMm,
    rvPadTop: ratio('rvPadTop', 0.25),
    rvPadInner: ratio('rvPadInner', 0.25),
    rvPadBottom: ratio('rvPadBottom', 0.25),
    rvViaOuter: ratio('rvViaOuter', 0.25),
    rvViaInner: ratio('rvViaInner', 0.25),
    rlMinPadTopMm: length('rlMinPadTop', drc?.annularRingMm ?? 0.15),
    rlMinPadInnerMm: length('rlMinPadInner', drc?.annularRingMm ?? 0.15),
    rlMinPadBottomMm: length('rlMinPadBottom', drc?.annularRingMm ?? 0.15),
    rlMinViaOuterMm: minAnnularRingMm,
    rlMinViaInnerMm: length('rlMinViaInner', drc?.annularRingMm ?? 0.15),
    rlMaxPadTopMm: length('rlMaxPadTop', 0.508),
    rlMaxPadInnerMm: length('rlMaxPadInner', 0.508),
    rlMaxPadBottomMm: length('rlMaxPadBottom', 0.508),
    rlMaxViaOuterMm: maxAnnularRingMm,
    rlMaxViaInnerMm: length('rlMaxViaInner', 0.508),
    mnLayersViaInSmd: integer('mnLayersViaInSmd', 2),
    msBlindViaRatio: ratio('msBlindViaRatio', 0.5),
    mdDrillClearanceMm: matrix.drillClearanceMm ?? length('mdDrill', Math.max(0.25, baseClearance)),
    mdViaViaSameLayerMm: matrix.sameSignalViaViaMm ?? length('mdViaViaSameLayer', Math.max(0.2, baseClearance)),
  };
}

/**
 * Strip HTML tags (`<b>`, `<p>`, `<br>`) and unescape basic entities from EAGLE `description[en]` strings.
 */
function cleanDruDescription(raw: string): string {
  return raw
    .replace(/\\n/g, ' ')
    .replace(/<br\s*\/?>/gi, ' — ')
    .replace(/<\/p>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parses an Autodesk EAGLE `.dru` (Design Rules) file into `EagleDrcSettings` and
 * suggested AutoRouter constraints (`EagleRouteConfig`).
 */
export function parseEagleDruFile(content: string, fileName = 'custom.dru'): ParsedEagleDruResult {
  const rawParams: Record<string, string> = {};
  const lines = content.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//') || line.startsWith(';')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim();
    rawParams[key] = val;
  }

  const rawDesc =
    rawParams['description[cs]'] ||
    rawParams['description[en]'] ||
    rawParams['description[de]'] ||
    rawParams['description'] ||
    '';
  const cleanedDesc = rawDesc ? cleanDruDescription(rawDesc) : `Načteno ze souboru ${fileName}`;

  // Parse individual Autodesk EAGLE Clearance Matrix parameters (md*)
  const baseClrFallback = 0.1524;
  const mdWireWire = parseDruLengthToMm(rawParams['mdWireWire'], baseClrFallback);
  const mdWirePad = parseDruLengthToMm(rawParams['mdWirePad'], mdWireWire);
  const mdWireVia = parseDruLengthToMm(rawParams['mdWireVia'], mdWireWire);
  const mdPadPad = parseDruLengthToMm(rawParams['mdPadPad'], mdWirePad);
  const mdPadVia = parseDruLengthToMm(rawParams['mdPadVia'], mdWireVia);
  const mdViaVia = parseDruLengthToMm(rawParams['mdViaVia'], mdWireVia);
  const mdSmdPad = parseDruLengthToMm(rawParams['mdSmdPad'], mdWirePad);
  const mdSmdVia = parseDruLengthToMm(rawParams['mdSmdVia'], mdWireVia);
  const mdSmdSmd = parseDruLengthToMm(rawParams['mdSmdSmd'], mdWireWire);
  const mdDrill = parseDruLengthToMm(rawParams['mdDrill'], Math.max(0.25, mdWirePad));
  const mdViaViaSameLayer = parseDruLengthToMm(rawParams['mdViaViaSameLayer'], Math.max(0.2032, mdViaVia));

  const clearanceCandidates = [
    rawParams['mdWireWire'],
    rawParams['mdWirePad'],
    rawParams['mdWireVia'],
    rawParams['mdPadPad'],
    rawParams['mdPadVia'],
    rawParams['mdViaVia'],
    rawParams['mdSmdPad'],
    rawParams['mdSmdVia'],
    rawParams['mdSmdSmd'],
  ]
    .filter(Boolean)
    .map((v) => parseDruLengthToMm(v, baseClrFallback))
    .filter((v) => v > 0);

  const minClearanceMm =
    clearanceCandidates.length > 0
      ? Number(Math.min(...clearanceCandidates).toFixed(4))
      : baseClrFallback;

  const minTraceWidthMm = parseDruLengthToMm(rawParams['msWidth'], 0.1524);
  const minDrillMm = parseDruLengthToMm(rawParams['msDrill'], 0.3);
  const boardEdgeClearanceMm = parseDruLengthToMm(rawParams['mdCopperDimension'], 0.3);
  const annularRingMm = parseDruLengthToMm(
    rawParams['rlMinViaOuter'] || rawParams['rlMinPadTop'],
    0.15
  );

  const layerSetup = rawParams['layerSetup'] || '(1*16)';
  const activeCopperLayers = parseLayerSetupLayers(layerSetup);

  const druBaseName = fileName.replace(/\.dru$/i, '');
  const viaDiameterMm = Number(Math.max(minDrillMm + 2 * annularRingMm, minDrillMm + 0.25).toFixed(3));
  const recommendedTraceMm = Number(Math.max(minTraceWidthMm, 0.2).toFixed(3));
  const recommendedPowerMm = Number(Math.max(recommendedTraceMm * 1.6, 0.35).toFixed(3));

  const drc: EagleDrcSettings = {
    minClearanceMm,
    minTraceWidthMm,
    minDrillMm,
    boardEdgeClearanceMm,
    annularRingMm,
    layerSetup,
    druName: druBaseName,
    druDescription: cleanedDesc.slice(0, 220),
    eagleParams: rawParams,
    clearanceMatrix: {
      wireWireMm: mdWireWire,
      wirePadMm: mdWirePad,
      wireViaMm: mdWireVia,
      padPadMm: mdPadPad,
      padViaMm: mdPadVia,
      viaViaMm: mdViaVia,
      smdWireMm: mdWirePad,
      smdPadMm: mdSmdPad,
      smdViaMm: mdSmdVia,
      smdSmdMm: mdSmdSmd,
      drillClearanceMm: mdDrill,
      sameSignalViaViaMm: mdViaViaSameLayer,
    },
  };

  const suggestedRouteConfig: Partial<EagleRouteConfig> = {
    clearanceMm: minClearanceMm,
    traceWidthMm: minTraceWidthMm,
    powerTraceWidthMm: recommendedPowerMm,
    viaDrillMm: minDrillMm,
    viaDiameterMm,
    activeCopperLayers,
  };

  return {
    name: druBaseName,
    description: cleanedDesc,
    drc,
    suggestedRouteConfig,
    layerSetup,
    activeCopperLayers,
    rawParams,
  };
}

/**
 * Serializes current DRC & AutoRouter settings into a standard Autodesk EAGLE `.dru` file
 * that can be saved to disk and opened directly in desktop EAGLE / Fusion 360 Electronics.
 */
export function serializeEagleDruFile(
  drc: EagleDrcSettings,
  routeConfig?: Partial<EagleRouteConfig>,
  title = 'EAGLE Cloud EDA Design Rules'
): string {
  const clearMm = drc.minClearanceMm ?? 0.15;
  const cm = drc.clearanceMatrix;
  const ww = cm?.wireWireMm ?? clearMm;
  const wp = cm?.wirePadMm ?? clearMm;
  const wv = cm?.wireViaMm ?? clearMm;
  const pp = cm?.padPadMm ?? clearMm;
  const pv = cm?.padViaMm ?? clearMm;
  const vv = cm?.viaViaMm ?? clearMm;
  const sp = cm?.smdPadMm ?? clearMm;
  const sv = cm?.smdViaMm ?? clearMm;
  const ss = cm?.smdSmdMm ?? clearMm;
  const dr = cm?.drillClearanceMm ?? Math.max(0.25, clearMm);
  const vvs = cm?.sameSignalViaViaMm ?? Math.max(0.2032, vv);
  const widthMm = drc.minTraceWidthMm ?? 0.15;
  const drillMm = drc.minDrillMm ?? 0.3;
  const edgeMm = drc.boardEdgeClearanceMm ?? 0.3;
  const ringMm = drc.annularRingMm ?? 0.15;
  const layerSetup =
    drc.layerSetup ||
    (routeConfig?.activeCopperLayers && routeConfig.activeCopperLayers.length > 2
      ? `(${routeConfig.activeCopperLayers.join('*')})`
      : '(1*16)');

  const generated = [
    `description[cs] = <b>${drc.druName || title}</b>\\n<p>${drc.druDescription || 'Exportováno z EAGLE Cloud EDA.'}</p>`,
    `description[en] = <b>${drc.druName || title}</b>\\n<p>${drc.druDescription || 'Exported from EAGLE Cloud EDA.'}</p>`,
    `layerSetup = ${layerSetup}`,
    `mtCopper = 0.035mm 0.035mm 0.035mm 0.035mm 0.035mm 0.035mm 0.035mm 0.035mm 0.035mm 0.035mm 0.035mm 0.035mm 0.035mm 0.035mm 0.035mm 0.035mm`,
    `mtIsolate = 0.2mm 1.065mm 0.2mm 0.15mm 0.2mm 0.15mm 0.2mm 0.15mm 0.2mm 0.15mm 0.2mm 0.15mm 0.2mm 0.15mm 0.2mm`,
    `mdWireWire = ${ww}mm`,
    `mdWirePad = ${wp}mm`,
    `mdWireVia = ${wv}mm`,
    `mdPadPad = ${pp}mm`,
    `mdPadVia = ${pv}mm`,
    `mdViaVia = ${vv}mm`,
    `mdSmdPad = ${sp}mm`,
    `mdSmdVia = ${sv}mm`,
    `mdSmdSmd = ${ss}mm`,
    `mdViaViaSameLayer = ${vvs}mm`,
    `mnLayersViaInSmd = 2`,
    `mdCopperDimension = ${edgeMm}mm`,
    `mdDrill = ${dr}mm`,
    `mdSmdStop = 0mil`,
    `msWidth = ${widthMm}mm`,
    `msDrill = ${drillMm}mm`,
    `msMicroVia = 9.99mm`,
    `msBlindViaRatio = 0.500000`,
    `rvPadTop = 0.250000`,
    `rvPadInner = 0.250000`,
    `rvPadBottom = 0.250000`,
    `rvViaOuter = 0.250000`,
    `rvViaInner = 0.250000`,
    `rvMicroViaOuter = 0.250000`,
    `rvMicroViaInner = 0.250000`,
    `rlMinPadTop = ${ringMm}mm`,
    `rlMaxPadTop = 20mil`,
    `rlMinPadInner = ${ringMm}mm`,
    `rlMaxPadInner = 20mil`,
    `rlMinPadBottom = ${ringMm}mm`,
    `rlMaxPadBottom = 20mil`,
    `rlMinViaOuter = ${ringMm}mm`,
    `rlMaxViaOuter = 20mil`,
    `rlMinViaInner = ${ringMm}mm`,
    `rlMaxViaInner = 20mil`,
    `psTop = -1`,
    `psBottom = -1`,
    `psFirst = -1`,
    `psElongationLong = 100`,
    `psElongationOffset = 100`,
    `mvStopFrame = 1.000000`,
    `mvCreamFrame = 0.000000`,
    `mlMinStopFrame = 2mil`,
    `mlMaxStopFrame = 2mil`,
    `mlMinCreamFrame = 0mil`,
    `mlMaxCreamFrame = 0mil`,
    `mlViaStopLimit = 0.45mm`,
    `srRoundness = 0.000000`,
    `srMinRoundness = 0mil`,
    `srMaxRoundness = 0mil`,
    `slThermalIsolate = 10mil`,
    `slThermalsForVias = 0`,
    `dpMaxLengthDifference = 10mm`,
    `dpGapFactor = 2.500000`,
    `checkAngle = 0`,
    `checkFont = 1`,
    `checkRestrict = 1`,
    `checkStop = 0`,
    `checkValues = 0`,
    `checkNames = 1`,
    `checkWireStubs = 1`,
    `checkPolygonWidth = 0`,
    `useDiameter = 13`,
    `maxErrors = 50`,
    '',
  ].join('\n');
  if (!drc.eagleParams) return generated;

  const params: Record<string, string> = {};
  for (const line of generated.split('\n')) {
    const separator = line.indexOf('=');
    if (separator > 0) params[line.slice(0, separator).trim()] = line.slice(separator + 1).trim();
  }
  Object.assign(params, drc.eagleParams);

  const lengths: Record<string, number> = {
    mdWireWire: ww, mdWirePad: wp, mdWireVia: wv, mdPadPad: pp,
    mdPadVia: pv, mdViaVia: vv, mdSmdPad: sp, mdSmdVia: sv,
    mdSmdSmd: ss, mdViaViaSameLayer: vvs, mdCopperDimension: edgeMm,
    mdDrill: dr, msWidth: widthMm, msDrill: drillMm, rlMinViaOuter: ringMm,
  };
  for (const [key, value] of Object.entries(lengths)) {
    const original = drc.eagleParams[key];
    if (original === undefined || parseDruLengthToMm(original, NaN) !== value) {
      params[key] = `${value}mm`;
    }
  }
  if (drc.layerSetup && drc.layerSetup !== drc.eagleParams.layerSetup) params.layerSetup = drc.layerSetup;
  return Object.entries(params).map(([key, value]) => `${key} = ${value}`).join('\n') + '\n';
}

export const EAGLE_DRU_PRESETS: EagleDruPreset[] = [
  {
    id: 'jlcpcb-2l-5mil',
    name: 'JLCPCB 2-Layer Standard (5mil / 0.127mm)',
    manufacturer: 'JLCPCB',
    badge: '5/5 mil · Drill 0.3mm',
    description: 'Oficiální JLCPCB 2vrstvý profil: min. šířka/mezera 0.127 mm (5 mil), vrtání 0.30 mm, odstup od hrany 0.30 mm.',
    layerSetup: '(1*16)',
    activeCopperLayers: [1, 16],
    drc: {
      minClearanceMm: 0.127,
      minTraceWidthMm: 0.127,
      minDrillMm: 0.3,
      boardEdgeClearanceMm: 0.3,
      annularRingMm: 0.13,
      layerSetup: '(1*16)',
      druName: 'JLCPCB-2Layer-5mil.dru',
      druDescription: 'JLCPCB 2-Layer Standard (5mil trace/space, 0.3mm via drill)',
    },
    suggestedRouteConfig: {
      clearanceMm: 0.15,
      traceWidthMm: 0.2,
      powerTraceWidthMm: 0.4,
      viaDrillMm: 0.3,
      viaDiameterMm: 0.6,
      activeCopperLayers: [1, 16],
    },
  },
  {
    id: 'jlcpcb-4l-3.5mil',
    name: 'JLCPCB 4-Layer Controlled Impedance (3.5mil / 0.09mm)',
    manufacturer: 'JLCPCB 4L',
    badge: '3.5/3.5 mil · Drill 0.2mm',
    description: 'JLCPCB 4vrstvý stackup JLC04161H-7628 (Top, GND L2, PWR L3, Bot): min. šířka/mezera 0.09 mm, via 0.20/0.45 mm.',
    layerSetup: '(1*2+15*16)',
    activeCopperLayers: [1, 2, 15, 16],
    drc: {
      minClearanceMm: 0.09,
      minTraceWidthMm: 0.09,
      minDrillMm: 0.2,
      boardEdgeClearanceMm: 0.25,
      annularRingMm: 0.125,
      layerSetup: '(1*2+15*16)',
      druName: 'JLCPCB-4Layer-JLC7628.dru',
      druDescription: 'JLCPCB 4-Layer Multi-Layer Stackup (3.5mil trace/space, 0.2mm micro-drill)',
    },
    suggestedRouteConfig: {
      clearanceMm: 0.127,
      traceWidthMm: 0.15,
      powerTraceWidthMm: 0.35,
      viaDrillMm: 0.2,
      viaDiameterMm: 0.45,
      activeCopperLayers: [1, 2, 15, 16],
    },
  },
  {
    id: 'pcbway-standard-6mil',
    name: 'PCBWay Standard (6mil / 0.15mm)',
    manufacturer: 'PCBWay',
    badge: '6/6 mil · Drill 0.3mm',
    description: 'Standardní výrobní profil PCBWay bez příplatku: šířka spoje a izolační mezera 0.15 mm (6 mil), vrtání 0.30 mm.',
    layerSetup: '(1*16)',
    activeCopperLayers: [1, 16],
    drc: {
      minClearanceMm: 0.15,
      minTraceWidthMm: 0.15,
      minDrillMm: 0.3,
      boardEdgeClearanceMm: 0.4,
      annularRingMm: 0.15,
      layerSetup: '(1*16)',
      druName: 'PCBWay-Standard-6mil.dru',
      druDescription: 'PCBWay Standard 6mil Design Rules (0.15mm trace/clearance, 0.3mm drill)',
    },
    suggestedRouteConfig: {
      clearanceMm: 0.15,
      traceWidthMm: 0.2,
      powerTraceWidthMm: 0.4,
      viaDrillMm: 0.3,
      viaDiameterMm: 0.6,
      activeCopperLayers: [1, 16],
    },
  },
  {
    id: 'oshpark-2l-6mil',
    name: 'OSH Park 2-Layer ENIG (6mil / 10mil Drill)',
    manufacturer: 'OSH Park',
    badge: '6/6 mil · Drill 0.254mm',
    description: 'Oficiální OSH Park 2-Layer DRU: fialová maska ENIG, 6 mil (0.1524 mm) šířka/mezera, 10 mil (0.254 mm) vrtání.',
    layerSetup: '(1*16)',
    activeCopperLayers: [1, 16],
    drc: {
      minClearanceMm: 0.1524,
      minTraceWidthMm: 0.1524,
      minDrillMm: 0.254,
      boardEdgeClearanceMm: 0.381,
      annularRingMm: 0.127,
      layerSetup: '(1*16)',
      druName: 'OSHPark-2Layer.dru',
      druDescription: 'OSH Park 2-Layer Design Rules (6mil trace/space, 10mil drill, 15mil edge)',
    },
    suggestedRouteConfig: {
      clearanceMm: 0.16,
      traceWidthMm: 0.2,
      powerTraceWidthMm: 0.4,
      viaDrillMm: 0.3,
      viaDiameterMm: 0.6,
      activeCopperLayers: [1, 16],
    },
  },
  {
    id: 'eagle-default-8mil',
    name: 'Autodesk EAGLE Default (default.dru — 8mil)',
    manufacturer: 'EAGLE',
    badge: '8/8 mil · Drill 0.35mm',
    description: 'Klasický výchozí soubor default.dru z Autodesk EAGLE (8 mil = 0.2032 mm mezera/šířka, 0.35 mm vrtání).',
    layerSetup: '(1*16)',
    activeCopperLayers: [1, 16],
    drc: {
      minClearanceMm: 0.2032,
      minTraceWidthMm: 0.2032,
      minDrillMm: 0.35,
      boardEdgeClearanceMm: 0.5,
      annularRingMm: 0.2,
      layerSetup: '(1*16)',
      druName: 'default.dru',
      druDescription: 'Autodesk EAGLE Default Design Rules (8mil trace/space, 0.35mm drill)',
    },
    suggestedRouteConfig: {
      clearanceMm: 0.21,
      traceWidthMm: 0.254,
      powerTraceWidthMm: 0.5,
      viaDrillMm: 0.35,
      viaDiameterMm: 0.75,
      activeCopperLayers: [1, 16],
    },
  },
  {
    id: 'diy-cnc-etching-12mil',
    name: 'Domácí výroba — Fotocesta / Toner / CNC (12mil / 0.30mm)',
    manufacturer: 'DIY / CNC',
    badge: '12/12 mil · Drill 0.6mm',
    description: 'Volnější pravidla pro domácí leptání, fotocestu nebo CNC gravírování: min. šířka/mezera 0.30 mm, vrtání 0.60 mm.',
    layerSetup: '(1*16)',
    activeCopperLayers: [1, 16],
    drc: {
      minClearanceMm: 0.3,
      minTraceWidthMm: 0.3,
      minDrillMm: 0.6,
      boardEdgeClearanceMm: 0.8,
      annularRingMm: 0.3,
      layerSetup: '(1*16)',
      druName: 'DIY-Etching-CNC-12mil.dru',
      druDescription: 'DIY Etching & CNC Isolation Milling (0.30mm trace/space, 0.60mm drill)',
    },
    suggestedRouteConfig: {
      clearanceMm: 0.3,
      traceWidthMm: 0.4,
      powerTraceWidthMm: 0.7,
      viaDrillMm: 0.6,
      viaDiameterMm: 1.2,
      activeCopperLayers: [1, 16],
    },
  },
];
