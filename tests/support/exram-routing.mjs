import { parseBoardXml, serializeBoardToXml } from '../../src/engine/eagleXml.ts';
import { analyzeDrc } from '../../src/engine/eagleCadOps.ts';
import { buildAutorouterVariants, solveSingleVariant, newRoutingViolations } from '../../src/engine/smartAutorouter.ts';
import { resolveLegalAutorouterConfig, resolveSignalRules } from '../../src/engine/netRules.ts';

// Use the actual placed board and DRU from #23. Keep the attached routing as a
// reference, but strip wires/vias for the reproduction. No EAGLE install needed.
export function routeExram(xml, { effort = 'low', variantIndex = 0, routingGridMm = 0.35, viaCost = 14 } = {}) {
  const b = parseBoardXml(xml);
  const reference = {
    id: 'issue-23', name: 'EXRAM issue 23', description: '', eagleVersion: '9.6.2',
    revision: 1, updatedAt: '', hasSchematic: false,
    schematic: { grid: b.board.grid, sheets: [], parts: [], instances: [], nets: [], plainWires: [], plainTexts: [] },
    board: b.board, netClasses: b.netClasses, classClearanceMatrix: b.classClearanceMatrix,
  };
  const libs = b.embeddedLibraries;
  const clean = {
    ...reference, board: { ...reference.board, signals: reference.board.signals.map(s => ({ ...s, wires: [], vias: [] })) },
  };
  const original = analyzeDrc(reference, libs);
  const before = analyzeDrc(clean, libs);
  const cfg = resolveLegalAutorouterConfig(clean, {
    effort, routingGridMm, traceWidthMm: 0.254, powerTraceWidthMm: 0.4,
    clearanceMm: clean.board.drc.minClearanceMm, viaDrillMm: 0.35, viaDiameterMm: 0.7,
    viaShape: 'round', viaCost, topDirection: '-', bottomDirection: '|',
    activeCopperLayers: [1,16], ripupExisting: false, skipPolygonNets: false,
    respectBoardOutline: true, optimizeTraces: true,
  });
  const spec = buildAutorouterVariants(cfg)[variantIndex];
  if (!spec) throw Error('Unknown variant index');
  const result = solveSingleVariant(clean, libs, cfg, spec);
  const after = analyzeDrc(result.project, libs);
  const reimport = parseBoardXml(serializeBoardToXml(result.project, libs));
  const reopened = { ...result.project, board: reimport.board, netClasses: reimport.netClasses, classClearanceMatrix: reimport.classClearanceMatrix };
  const reopenedAnalysis = analyzeDrc(reopened, reimport.embeddedLibraries);
  const widthsAndDrills = (p) => p.board.signals.reduce((counts, signal) => {
    const rules = resolveSignalRules(p, signal.name);
    counts.narrowWires += signal.wires.filter(w => w.width + 0.00005 < rules.widthMm).length;
    counts.smallDrills += signal.vias.filter(v => v.drill + 0.00005 < rules.viaDrillMm).length;
    return counts;
  }, { narrowWires: 0, smallDrills: 0 });
  return {
    ruleAudit: widthsAndDrills(result.project),
    reimportRuleAudit: widthsAndDrills(reopened),
    effort, variant: spec.id, routingGridMm, viaCost,
    elements: reference.board.elements.length,
    signals: reference.board.signals.length,
    reference: {
      airwires: original.airwires.length,
      vias: reference.board.signals.reduce((n,sig) => n + sig.vias.length, 0),
      lengthMm: Number(reference.board.signals.reduce((n,sig) => n + sig.wires.reduce((m,w) => m + Math.hypot(w.x2-w.x1,w.y2-w.y1),0),0).toFixed(2)),
    },
    before: before.airwires.length,
    after: after.airwires.length,
    newDrc: newRoutingViolations(before.violations, after.violations).length,
    solverNewDrc: result.drcCopperViolations,
    unrouted: after.airwires,
    diagnostic: result.report?.unroutedDiagnostics,
    vias: result.viaCount,
    lengthMm: result.totalLengthMm,
    reimportAirwires: reopenedAnalysis.airwires.length,
    reimportNewDrc: newRoutingViolations(before.violations, reopenedAnalysis.violations).length,
  };
}
