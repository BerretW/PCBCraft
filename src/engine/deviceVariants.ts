import type { EagleDeviceSet, EagleDeviceVariant } from '../types/eagle';

export function getDeviceVariantLabel(deviceset: EagleDeviceSet, variant: EagleDeviceVariant): string {
  return deviceset.name.includes('?') ? deviceset.name.replace('?', variant.name) : `${deviceset.name}${variant.name}`;
}

export function getDeviceVariants(deviceset: EagleDeviceSet): EagleDeviceVariant[] {
  return deviceset.variants?.length
    ? deviceset.variants
    : [{ name: '', packageName: deviceset.packageName, connects: deviceset.connects, technologies: [deviceset.defaultValue || ''] }];
}

export function resolveDeviceVariant(deviceset: EagleDeviceSet, deviceName?: string): EagleDeviceVariant {
  const variants = getDeviceVariants(deviceset);
  // Older projects stored the package name in <part device="..."> instead of the variant name.
  return variants.find((variant) => variant.name === deviceName)
    ?? variants.find((variant) => deviceName !== undefined && variant.packageName === deviceName)
    ?? variants.find((variant) => variant.packageName === deviceset.packageName)
    ?? variants[0];
}

export function updateDeviceVariant(
  deviceset: EagleDeviceSet,
  name: string,
  update: Partial<Pick<EagleDeviceVariant, 'packageName' | 'connects'>>
): EagleDeviceSet {
  const primary = resolveDeviceVariant(deviceset);
  const variants = getDeviceVariants(deviceset).map((variant) => variant.name === name ? { ...variant, ...update } : variant);
  const updatedPrimary = variants.find((variant) => variant.name === primary.name)!;
  return { ...deviceset, variants, packageName: updatedPrimary.packageName, connects: updatedPrimary.connects };
}
