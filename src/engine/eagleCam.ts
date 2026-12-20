export const MAX_EAGLE_CAM_BYTES = 1024 * 1024;

export function validateEagleCamFile(content: string): void {
  if (new TextEncoder().encode(content).length > MAX_EAGLE_CAM_BYTES) {
    throw new Error('CAM soubor je příliš velký (maximum je 1 MiB).');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(content.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('CAM soubor není platný JSON. Starší textový formát CAM zatím není podporován.');
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    Array.isArray(parsed) ||
    !('type' in parsed) ||
    parsed.type !== 'EAGLE CAM job' ||
    !('outputs' in parsed) ||
    !Array.isArray(parsed.outputs)
  ) {
    throw new Error('Soubor neobsahuje CAM úlohu EAGLE s polem outputs.');
  }
}
