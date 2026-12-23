import assert from 'node:assert/strict';
import test from 'node:test';
import { getDeviceVariants, resolveDeviceVariant, updateDeviceVariant } from '../src/engine/deviceVariants.ts';
import { findDeviceSet, findPackage, mergePlacementLibraries, runErc, syncSchematicToBoard } from '../src/engine/eagleCadOps.ts';
import { serializeLibraryToXml, serializeSchematicToXml } from '../src/engine/eagleXml.ts';
import { createSampleProject } from '../src/data/sampleProject.ts';
import { createCustomFootprintLibrary, validateCustomFootprint } from '../src/engine/customFootprints.ts';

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

test('ERC reports disconnected power separately from single-pin nets', () => {
  const { library, project } = fixture();
  library.symbols.HEADER.pins[0].direction = 'pwr';
  assert.deepEqual(runErc(project, [library]).map(v => v.code), ['ERC-W01', 'ERC-W01']);
  project.schematic.nets = [];
  assert.deepEqual(runErc(project, [library]).map(v => [v.code, v.targetName]), [['ERC-E02', 'J1']]);
});

test('catalog indexes preserve library precedence, case-insensitive lookup and immutable footprint edits', () => {
  const { library } = fixture();
  const builtIn = { ...library, builtIn: true };
  const custom = { ...structuredClone(library), id: 'custom' };
  const libraries = [builtIn, custom];
  assert.equal(findPackage(libraries, 'PINHEAD', 'straight'), custom.packages.STRAIGHT);
  assert.equal(findPackage(libraries, 'not-installed', 'ANGLED'), custom.packages.ANGLED);
  assert.equal(findPackage(libraries, 'pinhead', 'NEW'), undefined);
  const replacement = { ...custom.packages.STRAIGHT, name: 'NEW' };
  const edited = { ...custom, packages: { ...custom.packages, STRAIGHT: replacement, NEW: replacement } };
  assert.equal(findPackage([builtIn, edited], 'pinhead.lbr', 'NEW'), replacement);
  assert.equal(findPackage([builtIn, edited], 'pinhead.lbr', 'STRAIGHT'), replacement);
  assert.equal(findPackage([builtIn], 'pinhead', 'STRAIGHT'), builtIn.packages.STRAIGHT);
});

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

test('virtual footprints keep gate-qualified multi-pad maps, original variants and project-local geometry', () => {
  const { ds, library, project } = fixture();
  const before = structuredClone(library);
  const pkg = structuredClone(library.packages.ANGLED);
  pkg.pads[0].x = 12.5;
  const connects = [{ gate: 'A', pin: '1', pad: '1 2' }, { gate: 'B', pin: '1', pad: '2' }];
  const custom = createCustomFootprintLibrary(library, ds, pkg, connects, 'test');
  const customDs = Object.values(custom.devicesets)[0];
  const variant = resolveDeviceVariant(customDs);
  assert.equal(variant.name, 'CUSTOM');
  assert.deepEqual(customDs.variants.slice(1), ds.variants);
  assert.equal(custom.packages[variant.packageName].pads[0].x, 12.5);
  assert.deepEqual(library, before);
  project.schematic.parts[0] = { ...project.schematic.parts[0], library: custom.name, deviceset: customDs.name, device: variant.name };
  project.schematic.parts.push({ ...project.schematic.parts[0], name: 'J2', library: 'pinhead', deviceset: ds.name, device: '/90' });
  project.schematic.parts.push({ ...project.schematic.parts[0], name: 'J3', library: 'missing-library', deviceset: ds.name, device: '/90' });
  const synced = syncSchematicToBoard(project, [custom, library]);
  assert.equal(synced.board.elements[0].packageName, variant.packageName);
  assert.equal(synced.board.elements[1].packageName, 'ANGLED');
  assert.equal(synced.board.elements[2].packageName, 'ANGLED');
  assert.deepEqual(synced.board.signals[0].contactrefs, [{ element: 'J1', pad: '1' }, { element: 'J1', pad: '2' }]);
  const xml = serializeSchematicToXml(synced, [custom, library]);
  assert.match(xml, /library="virtual_test".*device="CUSTOM"/);
  assert.match(xml, /<connect gate="A" pin="1" pad="1 2"\/>/);
  assert.match(xml, /name="ANGLED_CUSTOM"/);
  assert.match(xml, /x="12.5"/);
});

test('virtual footprints reject incomplete or invalid mappings without mutating their source', () => {
  const { ds, library } = fixture();
  const pkg = library.packages.STRAIGHT;
  for (const connects of [[], [{ gate: 'A', pin: '1', pad: 'missing' }], [
    { gate: 'A', pin: '1', pad: '1' }, { gate: 'A', pin: '1', pad: '2' }, { gate: 'B', pin: '1', pad: '2' },
  ]]) {
    assert.ok(validateCustomFootprint(library, ds, pkg, connects).length);
    assert.throws(() => createCustomFootprintLibrary(library, ds, pkg, connects, 'bad'));
  }
  assert.ok(validateCustomFootprint(library, ds, { ...pkg, pads: [{ ...pkg.pads[0], x: NaN }] }, ds.connects).length);
});

test('placement lists merge embedded and installed libraries without duplicate names or losing USE settings', () => {
  const { library, ds } = fixture();
  const builtin = { ...structuredClone(library), id: 'builtin', builtIn: true };
  builtin.devicesets.EXTRA = { ...structuredClone(ds), name: 'EXTRA' };
  const embedded = { ...structuredClone(library), id: 'embedded', name: 'PINHEAD', packages: { ANGLED: library.packages.ANGLED } };
  embedded.devicesets[ds.name].description = 'Project-specific pinout';
  const before = structuredClone([builtin, embedded]);
  const active = [{ ...builtin, enabled: false }];
  const merged = mergePlacementLibraries([embedded, builtin], active);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].enabled, false);
  assert.equal(findDeviceSet(merged, 'pinhead', ds.name, 'A', '/90').deviceset.description, 'Project-specific pinout');
  assert.equal(findDeviceSet(merged, 'pinhead', 'EXTRA', 'A', '').pkg.name, 'STRAIGHT');
  assert.deepEqual([builtin, embedded], before);
});
