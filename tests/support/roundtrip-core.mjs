import * as xml from '../../src/engine/eagleXml.ts';
import { validateEagleCamFile } from '../../src/engine/eagleCam.ts';
import { parseEagleDruFile, serializeEagleDruFile } from '../../src/engine/eagleDru.ts';
import { boardOutline, COPPER_SCALE } from '../../src/engine/copperPour.ts';

export function importPair({ name, sch, brd }) {
  const s = xml.parseSchematicXml(sch);
  const b = xml.parseBoardXml(brd);
  const project = { name, id: 'benchmark', description: '', eagleVersion: '9.6.2', revision: 1,
    schematic: s.schematic, board: b.board, netClasses: b.netClasses, classClearanceMatrix: b.classClearanceMatrix };
  return { project, s, b, libraries: [...s.embeddedLibraries, ...b.embeddedLibraries] };
}

function same(label, expected, actual) {
  // Keep the failure useful even when a fixture contains tens of thousands of records.
  if (JSON.stringify(expected) !== JSON.stringify(actual)) {
    if (expected && actual && typeof expected === 'object' && typeof actual === 'object' &&
      Array.isArray(expected) === Array.isArray(actual)) {
      const keys = new Set([...Object.keys(expected), ...Object.keys(actual)]);
      for (const key of keys) {
        if (Object.hasOwn(expected, key) !== Object.hasOwn(actual, key))
          throw Error(`${label}.${key}: field missing from ${Object.hasOwn(expected, key) ? 'actual' : 'expected'} data`);
        same(`${label}.${key}`, expected[key], actual[key]);
      }
      return;
    }
    throw Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function stable(value) {
  return JSON.parse(JSON.stringify(value, (k, v) =>
    (k === 'id' && typeof v === 'string') || k === 'updatedAt' ? undefined :
    typeof v === 'number' ? Number(v.toFixed(4)) : v));
}

// Independent source-XML oracles catch a parser that drops the same data on both imports.
// Preserve net/segment/sheet and library/deviceset/device ownership, not just totals.
function sourceRecords(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw Error('Malformed XML');
  const records = [];
  // Resolve the original placed part before applying the editor's name-based
  // merge below. An overlapping definition must not silently rewire a placed part.
  const libs = [...doc.querySelectorAll('schematic > libraries > library')];
  for (const part of doc.querySelectorAll('schematic > parts > part')) {
    const named = libs.filter(lib => lib.getAttribute('name') === part.getAttribute('library'));
    const library = named.find(lib => lib.getAttribute('urn') === part.getAttribute('library_urn')) ||
      (named.length === 1 && named[0]);
    const ds = [...(library?.querySelectorAll('deviceset') || [])]
      .find(ds => ds.getAttribute('name') === part.getAttribute('deviceset'));
    const variant = [...(ds?.querySelectorAll('devices > device') || [])]
      .find(v => v.getAttribute('name') === part.getAttribute('device'));
    if (!variant) throw Error(`Cannot resolve device for ${part.getAttribute('name')}`);
    const connects = [...variant.querySelectorAll('connect')].map(c =>
      JSON.stringify(['gate','pin','pad'].map(k => c.getAttribute(k)))).sort();
    records.push(JSON.stringify(['placed device', part.getAttribute('name'), variant.getAttribute('package'), connects]));
  }
  // Normalize portable aliases, not package definitions. Managed and local
  // libraries with the same name must retain both sets of footprints.
  for (const lib of doc.querySelectorAll('libraries > library[urn]')) {
    lib.setAttribute('name', lib.getAttribute('name') + '__' + lib.getAttribute('urn').replace(/[^a-zA-Z0-9_-]/g, '_'));
  }
  for (const ref of doc.querySelectorAll('part[library_urn], element[library_urn]')) {
    ref.setAttribute('library', ref.getAttribute('library') + '__' + ref.getAttribute('library_urn').replace(/[^a-zA-Z0-9_-]/g, '_'));
  }
  function add(selector, attrs, owners) {
    for (const node of doc.querySelectorAll(selector)) {
      const key = owners.map(([tag, attr]) => node.closest(tag)?.getAttribute(attr));
      const sheet = node.closest('sheet'), seg = node.closest('segment');
      if (sheet) key.push([...sheet.parentElement.children].indexOf(sheet));
      if (seg) key.push([...seg.parentElement.querySelectorAll(':scope > segment')].indexOf(seg));
      const values = attrs.split(' ').map(attr => {
        const v = node.getAttribute(attr);
        if (attr === 'rot') return v || 'R0';
        if (attr === 'class' || attr === 'curve') return Number(v || 0);
        if (/^(x|y|x1|x2|y1|y2|width|drill|dx|dy)$/.test(attr)) return Number(Number(v).toFixed(4));
        return v;
      });
      records.push(JSON.stringify([selector, key, values]));
    }
  }
  const lib = [['library','name']], pkg = [...lib,['package','name']], sym = [...lib,['symbol','name']];
  const dev = [...lib,['deviceset','name']], net = [['net','name']], sig = [['signal','name']];
  add('parts > part', 'name library deviceset device', []);
  add('instances > instance', 'part gate x y rot', []);
  add('elements > element', 'name library package value x y rot', []);
  add('nets > net', 'name class', []);
  add('segment > pinref', 'part gate pin', net);
  add('segment > wire', 'x1 y1 x2 y2 width layer', net);
  add('signals > signal', 'name class', []);
  add('signal > contactref', 'element pad', sig);
  add('signal > wire:not([layer="19"])', 'x1 y1 x2 y2 width layer curve', sig);
  add('signal > via', 'x y extent drill', sig);
  for (const poly of doc.querySelectorAll('signal > polygon')) {
    const vertices = [...poly.querySelectorAll('vertex')].map(v =>
      ['x','y'].map(coord => Number(Number(v.getAttribute(coord)).toFixed(4))));
    records.push(JSON.stringify(['polygon',poly.closest('signal').getAttribute('name'),
      Number(poly.getAttribute('layer')), Number(poly.getAttribute('width')), vertices]));
  }
  add('plain > wire', 'x1 y1 x2 y2 width layer curve', []);
  add('package > wire[layer="20"]', 'x1 y1 x2 y2 width layer curve', pkg);
  add('package > pad', 'name x y drill rot', pkg);
  add('package > smd', 'name x y dx dy layer rot', pkg);
  add('symbol > pin', 'name x y rot', sym);
  add('gates > gate', 'name symbol x y', dev);
  add('devices > device', 'name package', dev);
  add('connects > connect', 'gate pin pad', [...dev,['device','name']]);
  return records.sort();
}

export function roundtrip(pair) {
  const { project, s, b } = importPair(pair);
  const sch = xml.serializeSchematicToXml({ ...project, netClasses: s.netClasses,
    classClearanceMatrix: s.classClearanceMatrix }, s.embeddedLibraries);
  const brd = xml.serializeBoardToXml(project, b.embeddedLibraries);
  const s2 = xml.parseSchematicXml(sch), b2 = xml.parseBoardXml(brd);
  for (const [tag, before, after] of [['schematic',pair.sch,sch],['board',pair.brd,brd]]) {
    same(`${tag} XML semantic records`, sourceRecords(before), sourceRecords(after));
  }
  same('schematic', stable(s.schematic), stable(s2.schematic));
  const { drc, ...geometry } = b.board, { drc: drc2, ...geometry2 } = b2.board;
  same('board', stable(geometry), stable(geometry2));
  // Raw design-rule strings can use equivalent dimensional units or gain exporter defaults.
  const { eagleParams, ...rules } = drc, { eagleParams: params2, ...rules2 } = drc2;
  same('DRC model', stable(rules), stable(rules2));
  for (const key of Object.keys(eagleParams)) {
    same(`board DRC ${key}`, eagleParams[key], params2[key]);
  }
  for (const [doc, before, after] of [['schematic',s,s2],['board',b,b2]]) {
    same(`${doc} classes`, stable(before.netClasses), stable(after.netClasses));
    same(`${doc} clearances`, before.classClearanceMatrix, after.classClearanceMatrix);
  }
  const outline = boardOutline(b2.board, b2.embeddedLibraries, false).flat();
  if (!outline.length) throw Error('Missing closed physical board outline');
  const size = ['X','Y'].map(k => (Math.max(...outline.map(p => p[k])) - Math.min(...outline.map(p => p[k]))) / COPPER_SCALE);
  return { size, sheets: s2.schematic.sheets.length, parts: s2.schematic.parts.length,
    elements: b2.board.elements.length, signals: b2.board.signals.length,
    traces: b2.board.signals.reduce((n,sig) => n + sig.wires.length, 0),
    vias: b2.board.signals.reduce((n,sig) => n + sig.vias.length, 0) };
}

export function druRoundtrip({ name, text }) {
  const first = parseEagleDruFile(text, name);
  const second = parseEagleDruFile(serializeEagleDruFile(first.drc), name);
  const { eagleParams, druDescription, ...rules } = first.drc;
  const { eagleParams: params, druDescription: description2, ...rules2 } = second.drc;
  same('DRU', stable(rules), stable(rules2));
  for (const key of Object.keys(eagleParams)) same(`DRU ${key}`, eagleParams[key], params[key]);
  return second.activeCopperLayers;
}

export function camSettings(text) {
  validateEagleCamFile(text);
  return JSON.parse(text).outputs.flatMap(group => group.outputs || [])
    .filter(output => output.filename_format).map(output => [output.filename_format, output.layers]);
}

export function standaloneLibraries(sch) {
  const nodes = new DOMParser().parseFromString(sch, 'application/xml').querySelectorAll('schematic > libraries > library');
  let devices = 0;
  for (const node of nodes) {
    const first = xml.parseLibraryXml(node.outerHTML);
    const exported = xml.serializeLibraryToXml(first);
    const second = xml.parseLibraryXml(exported);
    same(first.name, sourceRecords(node.outerHTML), sourceRecords(exported));
    for (const [name, ds] of Object.entries(first.devicesets)) {
      const next = second.devicesets[name];
      same(`${first.name}.${name}.uservalue`, ds.userValue, next.userValue);
      for (const variant of ds.variants || []) {
        const v = next.variants.find(item => item.name === variant.name);
        same(`${first.name}.${name}.${variant.name}.technologies`, variant.technologies?.length
          ? variant.technologies : [''], v?.technologies);
        devices++;
      }
    }
  }
  return { libraries: nodes.length, devices };
}

export function padTransitionRoundtrip(pair) {
  const { project, libraries } = importPair(pair);
  project.netClasses[0].padTransition = { style: 'teardrop', lengthMm: 0.59 };
  const board = xml.parseBoardXml(xml.serializeBoardToXml(project, libraries));
  const schematic = xml.parseSchematicXml(xml.serializeSchematicToXml(project, libraries));
  return [board.netClasses[0].padTransition, schematic.netClasses[0].padTransition];
}
