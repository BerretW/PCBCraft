import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { importPair } from '../tests/support/roundtrip-core.mjs';
import { parseBoardXml, parseLibraryXml, serializeBoardToXml } from '../src/engine/eagleXml.ts';
import { analyzeDrc, autorouteBoard, computeAirwires } from '../src/engine/eagleCadOps.ts';
import { collectCopperContacts, computeCopperPours, COPPER_SCALE } from '../src/engine/copperPour.ts';
import { BoardCanvas } from '../src/components/BoardCanvas.tsx';
import { SchematicCanvas } from '../src/components/SchematicCanvas.tsx';
import { STANDARD_EAGLE_LAYERS } from '../src/types/eagle.ts';
import { loadProjectFromCloud, saveProjectToCloud } from '../src/services/backend.ts';

let big, pico, inputs, libraryXml, routeProject, root, props, lastCursor, seq = 0;
const check = (ok, message) => { if (!ok) throw Error(message); };
const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
export function setInputs(pairs) { inputs = pairs; }
export function importBig() {
  big = importPair(inputs[1]);
  check(big.project.schematic.parts.length === 139 && big.project.board.signals.length === 151, 'Partial Project65 import');
}
export function setup() {
  pico = importPair(inputs[0]);
  const doc = new DOMParser().parseFromString(inputs[1].sch, 'application/xml');
  libraryXml = [...doc.querySelectorAll('schematic > libraries > library')].map(node => node.outerHTML);
  const p = big.project, sig = p.board.signals.find(s => s.name === 'N$6');
  const elements = p.board.elements.filter(el => sig.contactrefs.some(ref => ref.element === el.name));
  routeProject = { ...p, board: { ...p.board, elements, signals: [{ ...sig, wires: [], vias: [] }] } };
  check(computeAirwires(routeProject.board, big.b.embeddedLibraries).length === 1, 'Router fixture must start disconnected');
  const style = document.createElement('style');
  style.textContent = 'div:has(>canvas){position:relative;width:960px;height:600px} canvas{display:block}';
  document.head.append(style);
  root = createRoot(document.getElementById('root'));
  props = { project: big.project, libraries: big.libraries, layers: STANDARD_EAGLE_LAYERS, activeSheet: 1,
    activeTool: 'move', readOnly: true, routingLayer: 1, traceWidthMm: 0.254, routeConfig: {}, polygonConfig: {},
    drcViolations: [], ercViolations: [], zoomCommand: { seq: 0, action: 'fit' },
    onCursorMove: () => { lastCursor++; } };
}
export function libraries() {
  const count = libraryXml.reduce((n, text) => n + Object.keys(parseLibraryXml(text).packages).length, 0);
  check(count === 608, `Expected 608 source packages, got ${count}`);
}

export function pour() {
  const r = computeCopperPours(pico.project.board, pico.b.embeddedLibraries, pico.project);
  check(!r.errors.length && r.pours.length === 2 && r.pours.every(p => p.islands.length && p.signal === 'GND'),
    `Copper result: ${JSON.stringify([r.errors, r.pours.map(p => [p.signal,p.layer,p.islands.length])])}`);
  // Clipper contours and their holes have opposite orientations.
  const area2 = ring => ring.reduce((sum, a, i) => {
    const b = ring[(i + 1) % ring.length];
    return sum + a.X * b.Y - b.X * a.Y;
  }, 0);
  return r.pours.map(p => ({ signal: p.signal, layer: p.layer, islands: p.islands.length,
    areaMm2: Number((Math.abs(p.islands.flat().reduce((sum, ring) => sum + area2(ring), 0)) /
      (2 * COPPER_SCALE ** 2)).toFixed(2)) }));
}
export function drc() {
  const r = analyzeDrc(pico.project, pico.b.embeddedLibraries);
  const byCode = {};
  for (const { severity, code } of r.violations) {
    const key = `${severity}:${code}`;
    byCode[key] = (byCode[key] || 0) + 1;
  }
  return { violations: r.violations.length, airwires: r.airwires.length,
    byCode: Object.fromEntries(Object.entries(byCode).sort(([a], [b]) => a.localeCompare(b))) };
}
function routeOnce() {
  return autorouteBoard(routeProject, big.b.embeddedLibraries, { effort: 'low', routingGridMm: 0.635,
    activeCopperLayers: [1,16], traceWidthMm: 0.1524, clearanceMm: 0.1524 });
}
export function route() {
  const libs = big.b.embeddedLibraries;
  const result = routeOnce();
  const net = result.project.board.signals[0];
  const finalAirwires = computeAirwires(result.project.board, libs, undefined, result.project).length;
  const drc = analyzeDrc(result.project, libs);
  check(result.unroutedCount === 0 && net.wires.length > 0 &&
    finalAirwires === 0, 'Reroute did not connect N$6');
  return {
    routed: result.routedCount,
    airwires: finalAirwires,
    wires: net.wires.length,
    vias: result.viaCount,
    totalLengthMm: result.totalLengthMm,
    ripupIterations: result.ripupIterations,
    drcViolations: drc.violations.length,
  };
}
// Independent geometry/roundtrip check, outside the timed benchmark.
export function routeEvidence() {
  const libs = big.b.embeddedLibraries;
  const result = routeOnce();
  const net = result.project.board.signals[0];
  const before = analyzeDrc(result.project, libs);
  const reopened = parseBoardXml(serializeBoardToXml(result.project, libs));
  const project = { ...result.project, board: reopened.board, netClasses: reopened.netClasses,
    classClearanceMatrix: reopened.classClearanceMatrix };
  const after = analyzeDrc(project, reopened.embeddedLibraries);
  return {
    wires: net.wires, vias: net.vias,
    padLayers: collectCopperContacts(result.project.board, libs)
      .filter(c => c.signal === net.name && c.padKey).map(c => ({ pad: c.padKey, x: c.x, y: c.y, layers: c.layers })),
    airwires: before.airwires.length, drc: before.violations.length,
    reimportAirwires: after.airwires.length, reimportDrc: after.violations.length,
  };
}
export const save = () => saveProjectToCloud('bench', big.project, big.libraries);
export async function sync() {
  const loaded = await loadProjectFromCloud('bench', 'benchmark');
  check(loaded.parsedSchematic?.parts.length === 139 && loaded.parsedBoard?.signals.length === 151, 'Partial sync');
}

function render(which) {
  const Component = which === 'schematic' ? SchematicCanvas : BoardCanvas;
  const highlight = (++seq % 2) ? 'GND' : null;
  flushSync(() => root.render(<Component {...props} highlightedSignalName={highlight} highlightedNetName={highlight} />));
}
export async function mount(which) {
  render(which);
  await frame();
  await frame();
  const canvas = document.querySelector('canvas');
  check(canvas?.width === 960 && canvas.height === 600, 'Canvas did not mount at the fixed viewport');
  const ctx = canvas.getContext('2d');
  const data = new Uint32Array(ctx.getImageData(0, 0, canvas.width, canvas.height).data.buffer);
  check(new Set(data).size > 16, 'Blank canvas');
  // Confirm the component actually redraws; timing a no-op React render is misleading.
  let strokes = 0;
  const stroke = ctx.stroke.bind(ctx);
  ctx.stroke = (...args) => { strokes++; return stroke(...args); };
  render(which);
  ctx.stroke = stroke;
  check(strokes > 0, `No ${which} redraw on highlight change`);
}
export const redrawSchematic = () => render('schematic');
export const redrawBoard = () => render('board');
export async function pointer() {
  const canvas = document.querySelector('canvas'), rect = canvas.getBoundingClientRect();
  lastCursor = 0;
  canvas.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: rect.x + 400 + (++seq % 2), clientY: rect.y + 300 }));
  await frame();
  await frame();
  check(lastCursor > 0, 'Board pointer handler did not run');
}
