import type { EagleAirwire, EagleLibrary, EagleProject } from '../types/eagle';
import type { computeCopperPours } from './copperPour';
import { findPackage } from './eagleCadOps';

export interface BoardAnalysisResult {
  copper: ReturnType<typeof computeCopperPours>;
  airwires: EagleAirwire[];
}

export interface BoardAnalysisRequest {
  project: EagleProject;
  libraries: EagleLibrary[];
}

export type BoardAnalysisMessage =
  | { type: 'done'; result: BoardAnalysisResult }
  | { type: 'error'; error: string };

export async function analyzeBoardInWorker(
  project: EagleProject, libraries: EagleLibrary[], signal: AbortSignal
): Promise<BoardAnalysisResult> {
  signal.throwIfAborted();
  const used = new Map<string, EagleLibrary>();
  for (const element of project.board.elements) {
    const pkg = findPackage(libraries, element.library, element.packageName);
    if (!pkg) continue;
    let library = used.get(element.library);
    if (!library) {
      library = { id: element.library, name: element.library, description: '', enabled: true, packages: {}, symbols: {}, devicesets: {} };
      used.set(element.library, library);
    }
    library.packages = { ...library.packages, [element.packageName]: pkg };
  }
  const worker = new Worker(new URL('./boardAnalysis.worker.ts', import.meta.url), { type: 'module' });
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      worker.terminate();
      signal.removeEventListener('abort', abort);
    };
    const fail = (error: Error) => { cleanup(); reject(error); };
    const abort = () => fail(new DOMException('Výpočet desky byl zrušen.', 'AbortError'));
    signal.addEventListener('abort', abort, { once: true });
    worker.onmessage = ({ data }: MessageEvent<BoardAnalysisMessage>) => {
      if (data.type === 'error') fail(new Error(data.error));
      else { cleanup(); resolve(data.result); }
    };
    worker.onerror = event => {
      event.preventDefault();
      fail(new Error(event.message || 'Výpočet desky na pozadí selhal.'));
    };
    worker.onmessageerror = () => fail(new Error('Výsledek výpočtu desky se nepodařilo načíst.'));
    try {
      worker.postMessage({ project, libraries: [...used.values()] } satisfies BoardAnalysisRequest);
    } catch (error) {
      fail(error instanceof Error ? error : new Error(String(error)));
    }
  });
}
