import type { EagleConnect, EagleDeviceSet, EagleLibrary, EaglePackage } from '../types/eagle';
import { getDeviceVariants } from './deviceVariants';

export function getFootprintPins(library: EagleLibrary, deviceset: EagleDeviceSet) {
  const gates = deviceset.gates?.length ? deviceset.gates : [{ name: 'G$1', symbol: deviceset.symbolName }];
  return gates.flatMap((gate) => (library.symbols[gate.symbol]?.pins || []).map((pin) => ({
    gate: gate.name, pin: pin.name, optional: pin.direction === 'nc',
  })));
}

export function validateCustomFootprint(library: EagleLibrary, deviceset: EagleDeviceSet, pkg: EaglePackage, connects: EagleConnect[]): string[] {
  const errors: string[] = [];
  const pins = getFootprintPins(library, deviceset);
  const pads = [...pkg.pads, ...pkg.smds];
  const padNames = new Set(pads.map((pad) => pad.name));
  const gates = deviceset.gates?.length ? deviceset.gates : [{ symbol: deviceset.symbolName }];
  if (gates.some((gate) => gate.symbol && !library.symbols[gate.symbol])) errors.push('Chybí symbol některého hradla v knihovně.');
  if (!pads.length) errors.push('Pouzdro nemá žádné pady.');
  if (padNames.size !== pads.length) errors.push('Názvy padů musí být jedinečné.');
  if (pads.some((pad) => !pad.name.trim() || /\s/.test(pad.name) || !Number.isFinite(pad.x) || !Number.isFinite(pad.y))) {
    errors.push('Každý pad musí mít název bez mezer a platné souřadnice.');
  }
  if (pkg.pads.some((pad) => !Number.isFinite(pad.drill) || pad.drill <= 0 || !Number.isFinite(pad.diameter) || pad.diameter < 0) ||
    pkg.smds.some((pad) => !Number.isFinite(pad.dx) || pad.dx <= 0 || !Number.isFinite(pad.dy) || pad.dy <= 0)) errors.push('Rozměry padů nejsou platné.');
  for (const pin of pins) {
    const mappings = connects.filter((connect) => connect.gate === pin.gate && connect.pin === pin.pin);
    if (!pin.optional && !mappings.length) errors.push(`Namapujte pin ${pin.gate}.${pin.pin}.`);
    if (mappings.length > 1) errors.push(`Pin ${pin.gate}.${pin.pin} má duplicitní mapování.`);
  }
  if (connects.some((connect) => !pins.some((pin) => pin.gate === connect.gate && pin.pin === connect.pin) ||
    !connect.pad.trim() || connect.pad.trim().split(/\s+/).some((pad) => !padNames.has(pad)))) {
    errors.push('Mapování odkazuje na neexistující pin nebo pad.');
  }
  return errors;
}

export function createCustomFootprintLibrary(
  library: EagleLibrary, deviceset: EagleDeviceSet, pkg: EaglePackage, connects: EagleConnect[], identity: string
): EagleLibrary {
  const errors = validateCustomFootprint(library, deviceset, pkg, connects);
  if (errors.length) throw new Error(errors.join(' '));
  if (!/^[a-zA-Z0-9_]+$/.test(identity)) throw new Error('Neplatný identifikátor virtuálního footprintu.');
  const name = `virtual_${identity}`;
  let packageName = `${pkg.name}_CUSTOM`;
  while (library.packages[packageName]) packageName += '_';
  const originalVariants = getDeviceVariants(deviceset);
  let variantName = 'CUSTOM';
  while (originalVariants.some((variant) => variant.name === variantName)) variantName += '_';
  const customDevice: EagleDeviceSet = {
    ...structuredClone(deviceset),
    name: `${deviceset.name}_VIRTUAL_${identity}`,
    packageName,
    connects: structuredClone(connects),
    variants: [{ name: variantName, packageName, connects: structuredClone(connects), technologies: [''] }, ...structuredClone(originalVariants)],
  };
  const symbolNames = new Set((deviceset.gates?.length ? deviceset.gates.map((gate) => gate.symbol) : [deviceset.symbolName]));
  return {
    id: `lib_${name}`, name, enabled: true, builtIn: false,
    description: `Projektový footprint ${deviceset.name} z ${library.name}, pouzdro ${pkg.name}.`,
    symbols: structuredClone(Object.fromEntries(Object.entries(library.symbols).filter(([symbol]) => symbolNames.has(symbol)))),
    packages: {
      ...structuredClone(Object.fromEntries(Object.entries(library.packages).filter(([packageName]) => originalVariants.some((variant) => variant.packageName === packageName)))),
      [packageName]: { ...structuredClone(pkg), name: packageName },
    },
    devicesets: { [customDevice.name]: customDevice },
  };
}
