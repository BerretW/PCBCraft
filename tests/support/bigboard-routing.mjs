import { parseBoardXml, serializeBoardToXml } from '../../src/engine/eagleXml.ts';
import { analyzeDrc } from '../../src/engine/eagleCadOps.ts';
import { buildAutorouterVariants, solveSingleVariant, newRoutingViolations } from '../../src/engine/smartAutorouter.ts';
import { resolveLegalAutorouterConfig, resolveSignalRules } from '../../src/engine/netRules.ts';

// Use the full BigBoard fixture and its DRU. Keep the attached routing as a
// reference, but strip wires/vias for the reproduction. No EAGLE install needed.
export function routeBigBoard(xml, { effort = 'medium', variantIndex = 0, routingGridMm = 0.254, viaCost = 14, deferPolygons = false, skipPolygonNets = false, backbone = false, optimizeTraces = true, wholeBoardRecovery = false, resumeXml } = {}) {
  const b = parseBoardXml(xml);
  const reference = {
    id: 'bigboard', name: 'BigBoard v11-2-2', description: '', eagleVersion: '9.6.2',
    revision: 1, updatedAt: '', hasSchematic: false,
    schematic: { grid: b.board.grid, sheets: [], parts: [], instances: [], nets: [], plainWires: [], plainTexts: [] },
    board: b.board, netClasses: b.netClasses, classClearanceMatrix: b.classClearanceMatrix,
  };
  const libs = b.embeddedLibraries;
  const clean = {
    ...reference, board: { ...reference.board, signals: reference.board.signals.map(s => ({ ...s, wires: [], vias: [], polygons: deferPolygons ? [] : s.polygons })) },
  };
  const resumed = resumeXml ? parseBoardXml(resumeXml) : undefined;
  const input = resumed ? {...reference, board: {...reference.board, signals: clean.board.signals.map(s => {
    const previous = resumed.board.signals.find(p => p.name === s.name);
    if (!previous || (previous.netClass ?? 0) !== (s.netClass ?? 0) || JSON.stringify(previous.contactrefs) !== JSON.stringify(s.contactrefs)) throw Error('Resume board netlist differs for ' + s.name);
    return {...s, wires: previous.wires, vias: previous.vias};
  })}} : clean;
  console.log('Parsed full BigBoard; measuring unrouted fixture before starting solver');
  const before = analyzeDrc(clean, libs);
  console.log('Preflight: ' + before.airwires.length + ' airwires');
  const cfg = resolveLegalAutorouterConfig(clean, {
    effort, routingGridMm, traceWidthMm: 0.1524, powerTraceWidthMm: 0.381,
    clearanceMm: clean.board.drc.minClearanceMm, viaDrillMm: 0.381, viaDiameterMm: 0.7874,
    viaShape: 'round', viaCost, topDirection: '|', bottomDirection: '-',
    activeCopperLayers: [1,16], ripupExisting: false, skipPolygonNets,
    respectBoardOutline: true, optimizeTraces, wholeBoardRecovery,
  });
  const spec = buildAutorouterVariants(cfg)[variantIndex];
  if (backbone && spec) spec.ordering = "backbone-first";
  if (!spec) throw Error('Unknown variant index');
  let nextLog = 0;
  if (resumed && JSON.stringify(resumed.board.elements.map(e=>[e.name,e.library,e.packageName,e.x,e.y,e.rot,e.mirrored])) !==
    JSON.stringify(reference.board.elements.map(e=>[e.name,e.library,e.packageName,e.x,e.y,e.rot,e.mirrored]))) {
    throw Error('Resume board placement differs from BigBoard fixture');
  }
  const result = solveSingleVariant(input, libs, cfg, spec, snap => {
    if (snap.elapsedMs < nextLog) return;
    nextLog = snap.elapsedMs + 5000;
    console.log(JSON.stringify({ elapsedMs: snap.elapsedMs, phase: snap.phaseLabel, routed: snap.routedCount, total: snap.totalAirwires, vias: snap.viaCount }));
  });
  const after = analyzeDrc(result.project, libs);
  // In diagnostic trace-only mode the original polygon definitions are restored for the export;
  // the reported DRC and connectivity refer to the unpoured copper only.
  const exportProject = deferPolygons ? { ...result.project, board: { ...result.project.board, signals: result.project.board.signals.map((s, i) => ({...s, polygons: reference.board.signals[i].polygons})) } } : result.project;
  const outputXml = serializeBoardToXml(exportProject, libs);
  const reimport = parseBoardXml(outputXml);
  const reopened = { ...result.project, board: deferPolygons ? {...reimport.board, signals: reimport.board.signals.map(s => ({...s, polygons: []}))} : reimport.board, netClasses: reimport.netClasses, classClearanceMatrix: reimport.classClearanceMatrix };
  const reopenedAnalysis = analyzeDrc(reopened, reimport.embeddedLibraries);
  const ruleAudit = reopened.board.signals.reduce((result, s) => {
    const r = resolveSignalRules(reopened,s.name);
    result.narrowWires += s.wires.filter(w=>w.width+0.00005<r.widthMm).length;
    result.smallDrills += s.vias.filter(v=>v.drill+0.00005<r.viaDrillMm).length;
    return result;
  },{narrowWires:0,smallDrills:0});
  return {
    ruleAudit, outputXml, deferPolygons, skipPolygonNets, backbone, optimizeTraces, wholeBoardRecovery, resumed: Boolean(resumed), effort, variant: spec.id, routingGridMm, viaCost,
    elements: reference.board.elements.length,
    signals: reference.board.signals.length,
    reference: {
      contactrefConnections: reference.board.signals.reduce((n,sig) => n + Math.max(0, sig.contactrefs.length - 1), 0),
      vias: reference.board.signals.reduce((n,sig) => n + sig.vias.length, 0),
      lengthMm: Number(reference.board.signals.reduce((n,sig) => n + sig.wires.reduce((m,w) => m + Math.hypot(w.x2-w.x1,w.y2-w.y1),0),0).toFixed(2)),
    },
    before: before.airwires.length,
    after: after.airwires.length,
    newDrc: newRoutingViolations(before.violations, after.violations).length,
    solverNewDrc: result.drcCopperViolations,
    unrouted: after.airwires,
    diagnostic: result.report?.unroutedDiagnostics,
    routingGrid: result.report?.routingGrid,
    beforeDrc: before.violations.filter(v => v.code !== 'DRC-AIRWIRE').length,
    vias: result.viaCount,
    lengthMm: result.totalLengthMm,
    reimportAirwires: reopenedAnalysis.airwires.length,
    reimportNewDrc: newRoutingViolations(before.violations, reopenedAnalysis.violations).length,
    reimportNewViolations: newRoutingViolations(before.violations, reopenedAnalysis.violations),
    newViolations: newRoutingViolations(before.violations, after.violations),
  };
}
