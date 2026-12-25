import { parseBoardXml } from '../../src/engine/eagleXml.ts';
import { analyzeDrc } from '../../src/engine/eagleCadOps.ts';
import { resolveSignalRules } from '../../src/engine/netRules.ts';
import { newRoutingViolations } from '../../src/engine/smartAutorouter.ts';
export function verifyBigBoard(originalXml, routedXml, traceOnly = false) {
  function parse(xml, blank = false) {
    const b = parseBoardXml(xml);
    const project = {
      id: 'bigboard', name: 'BigBoard', description: '', eagleVersion: '9.6.2',
      revision: 1, updatedAt: '', hasSchematic: false,
      schematic: { grid: b.board.grid, sheets: [], parts: [], instances: [], nets: [], plainWires: [], plainTexts: [] },
      board: { ...b.board, signals: b.board.signals.map(s => ({ ...s,
        wires: blank ? [] : s.wires, vias: blank ? [] : s.vias, polygons: traceOnly ? [] : s.polygons,
      })) }, netClasses: b.netClasses, classClearanceMatrix: b.classClearanceMatrix,
    };
    return { project, libs: b.embeddedLibraries };
  }
  const clean = parse(originalXml, true);
  const routed = parse(routedXml);
  const placement = p => p.board.elements.map(e => [e.name,e.library,e.packageName,e.x,e.y,e.rot,e.mirrored]);
  const nets = p => p.board.signals.map(s => [s.name, s.netClass ?? 0, s.contactrefs]);
  if (JSON.stringify(placement(clean.project)) !== JSON.stringify(placement(routed.project))) {
    throw Error('Routed board placement or footprint identity differs from reference');
  }
  if (JSON.stringify(nets(clean.project)) !== JSON.stringify(nets(routed.project))) {
    throw Error('Routed netlist differs from reference');
  }
  console.log('Checking clean fixture');
  const before = analyzeDrc(clean.project, clean.libs);
  console.log('Checking routed fixture');
  const after = analyzeDrc(routed.project, routed.libs);
  let tooNarrow = 0, tooSmallDrill = 0;
  let vias = 0, segments = 0;
  for (const sig of routed.project.board.signals) {
    vias += sig.vias.length;
    segments += sig.wires.length;
    const r = resolveSignalRules(routed.project, sig.name);
    tooNarrow += sig.wires.filter(w => w.width + 0.00005 < r.widthMm).length;
    tooSmallDrill += sig.vias.filter(v => v.drill + 0.00005 < r.viaDrillMm).length;
  }
  return { before: before.airwires.length, remaining: after.airwires.length, vias, segments, tooNarrow, tooSmallDrill,
    preflight: before.violations.filter(v=>v.code!=='DRC-AIRWIRE'),
    newViolations: newRoutingViolations(before.violations, after.violations),
    remainingSignals: [...new Set(after.airwires.map(a=>a.signal))] };
}
