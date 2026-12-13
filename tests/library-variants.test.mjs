import assert from 'node:assert/strict';
import test from 'node:test';
import { getDeviceVariants, resolveDeviceVariant, updateDeviceVariant } from '../src/engine/deviceVariants.ts';
import { findDeviceSet, syncSchematicToBoard } from '../src/engine/eagleCadOps.ts';
import { serializeLibraryToXml, serializeSchematicToXml } from '../src/engine/eagleXml.ts';
import { createSampleProject } from '../src/data/sampleProject.ts';

function fixture(device = '/90') {
  const symbol = { name: 'HEADER', wires: [], rects: [], circles: [], texts: [],
    pins: [{ name: '1', x: 0, y: 0, length: 'short', direction: 'pas', rot: 0 }] };
  const pkg = (name) => ({ name, wires: [], rects: [], circles: [], texts: [], smds: [], holes: [],
    pads: ['1', '2'].map((name, x) => ({ name, x, y: 0, drill: 1, diameter: 2 })) });
  const connects = (a, b) => [{ gate: 'A', pin: '1', pad: a }, { gate: 'B', pin: '1', pad: b }];
  const ds = {
    name: 'PINHD-1X2', prefix: 'J', description: 'Header variants', symbolName: 'HEADER',
    packageName: 'STRAIGHT', connects: connects('1', '2'),
    gates: ['A', 'B'].map((name) => ({ name, symbol: 'HEADER', x: 0, y: 0 })),
    variants: [
      { name: '', packageName: 'STRAIGHT', connects: connects('1', '2') },
      { name: '/90', packageName: 'ANGLED', connects: connects('2', '1'), technologies: ['T'] },
      { name: 'ALT', packageName: 'ANGLED', connects: connects('1 2', '2') },
      { name: 'SCHEMATIC', packageName: '', connects: [] },
      { name: 'UNMAPPED', packageName: 'ANGLED', connects: [] },
    ],
  };
  const library = { id: 'test-library', name: 'pinhead.lbr', description: '', enabled: true,
    symbols: { HEADER: symbol }, packages: { STRAIGHT: pkg('STRAIGHT'), ANGLED: pkg('ANGLED') },
    devicesets: { [ds.name]: ds } };
  const project = createSampleProject();
  project.schematic.parts = [{ name: 'J1', library: 'pinhead', deviceset: ds.name, device, value: 'Header' }];
  project.schematic.instances = ['A', 'B'].map((gate) => ({ id: gate, part: 'J1', gate, x: 0, y: 0, rot: 0 }));
  project.schematic.nets = ['A', 'B'].map((gate) => ({ name: gate, netClass: 0, segments: [
    { id: gate, wires: [], junctions: [], labels: [], pinrefs: [{ part: 'J1', gate, pin: '1' }] },
  ] }));
  project.board.elements = [{ id: 'original', name: 'J1', library: 'pinhead', packageName: 'STRAIGHT',
    value: 'Header', x: 42, y: 24, rot: 90, mirrored: true }];
  project.board.signals = [];
  return { ds, library, project };
}

test('named variants select the matching footprint and gate-qualified pinout', () => {
  const { ds, library, project } = fixture();
  assert.equal(findDeviceSet([library], 'pinhead', ds.name, 'A', '/90').pkg.name, 'ANGLED');
  const synced = syncSchematicToBoard(project, [library]);
  assert.deepEqual(synced.board.elements, [{ ...project.board.elements[0], packageName: 'ANGLED' }]);
  assert.deepEqual(synced.board.signals.map((net) => net.contactrefs), [
    [{ element: 'J1', pad: '2' }], [{ element: 'J1', pad: '1' }],
  ]);
  assert.equal(resolveDeviceVariant(ds, 'ALT').name, 'ALT');
  assert.equal(resolveDeviceVariant(ds, '').packageName, 'STRAIGHT');
});

test('empty mappings and schematic-only variants never borrow the default pinout or footprint', () => {
  const { library, project } = fixture('UNMAPPED');
  const unmapped = syncSchematicToBoard(project, [library]);
  assert.deepEqual(unmapped.board.signals.map((net) => net.contactrefs), [[], []]);
  project.schematic.parts[0].device = 'SCHEMATIC';
  const schematicOnly = syncSchematicToBoard(project, [library]);
  assert.deepEqual(schematicOnly.board.elements, []);
  assert.deepEqual(schematicOnly.board.signals.map((net) => net.contactrefs), [[], []]);
});

test('one pin may map to multiple pads, but never to the same pin on a different gate', () => {
  const { library, project } = fixture('ALT');
  project.schematic.nets.push({ name: 'UNKNOWN_GATE', netClass: 0, segments: [
    { id: 'missing', wires: [], junctions: [], labels: [], pinrefs: [{ part: 'J1', gate: 'MISSING', pin: '1' }] },
  ] });
  const synced = syncSchematicToBoard(project, [library]);
  assert.deepEqual(synced.board.signals[0].contactrefs, [{ element: 'J1', pad: '1' }, { element: 'J1', pad: '2' }]);
  assert.deepEqual(synced.board.signals[2].contactrefs, []);
});

test('editing one variant preserves sibling mappings and both library and schematic export identifiers', () => {
  const { ds, library, project } = fixture();
  const connects = [{ gate: 'A', pin: '1', pad: '1' }];
  const updated = updateDeviceVariant(ds, '/90', { connects });
  assert.deepEqual(updated.variants[0], ds.variants[0]);
  assert.deepEqual(updated.variants[1].connects, connects);
  assert.deepEqual(updated.variants[1].technologies, ['T']);
  assert.deepEqual(updated.connects, ds.connects);
  assert.deepEqual(ds.variants[1].connects, fixture().ds.variants[1].connects);
  library.devicesets[ds.name] = updated;
  const xml = serializeLibraryToXml(library);
  assert.match(xml, /<device name="\/90" package="ANGLED">/);
  assert.match(xml, /<connect gate="A" pin="1" pad="1"\/>/);
  assert.match(serializeSchematicToXml(project, [library]), /<part name="J1" library="pinhead" deviceset="PINHD-1X2" device="\/90"/);
  const primary = updateDeviceVariant(ds, '', { packageName: 'ANGLED', connects });
  assert.equal(primary.packageName, 'ANGLED');
  assert.deepEqual(primary.connects, connects);
});

test('legacy package-name selections and libraries without explicit variants remain usable', () => {
  const { ds, library, project } = fixture('ANGLED');
  assert.equal(resolveDeviceVariant(ds, 'ANGLED').name, '/90');
  assert.equal(syncSchematicToBoard(project, [library]).board.elements[0].packageName, 'ANGLED');
  const legacy = { ...ds, variants: undefined, defaultValue: 'HEADER' };
  assert.equal(resolveDeviceVariant(legacy, 'STRAIGHT').packageName, 'STRAIGHT');
  assert.equal(getDeviceVariants(legacy)[0].name, '');
  const updated = updateDeviceVariant(legacy, '', { connects: [] });
  assert.match(serializeLibraryToXml({ ...library, devicesets: { [ds.name]: updated } }), /<technology name="HEADER"\/>/);
});
