import type { EaglePadTransition } from '../types/eagle';

export const PAD_TRANSITION_COMMENT = 'PCBCraft-pad-transition:';
export const DEFAULT_PAD_TRANSITION: EaglePadTransition = { style: 'direct', lengthMm: 0.6 };

export function parsePadTransition(value: unknown): EaglePadTransition {
  if (!value || typeof value !== 'object' || !('style' in value) ||
    (value.style !== 'direct' && value.style !== 'teardrop' && value.style !== 'rounded' && value.style !== 'taper') ||
    !('lengthMm' in value) || typeof value.lengthMm !== 'number' || !Number.isFinite(value.lengthMm) ||
    value.lengthMm < 0.05 || value.lengthMm > 5) {
    throw new Error('Neplatný přechod vodiče na pad (délka 0,05–5 mm).');
  }
  return { style: value.style, lengthMm: value.lengthMm };
}
