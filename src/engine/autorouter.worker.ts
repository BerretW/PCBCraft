import type { EagleLibrary, EagleProject, EagleRouteConfig } from '../types/eagle';
import { solveSingleVariant, type VariantSpec } from './smartAutorouter';

export interface AutorouterWorkerRequest {
  index: number;
  project: EagleProject;
  libraries: EagleLibrary[];
  config: EagleRouteConfig;
  spec: VariantSpec;
}

export interface AutorouterWorkerResponse {
  index: number;
  elapsedMs: number;
  result?: ReturnType<typeof solveSingleVariant>;
  error?: string;
}

self.onmessage = (event: MessageEvent<AutorouterWorkerRequest>) => {
  const { index, project, libraries, config, spec } = event.data;
  const t0 = performance.now();
  try {
    const result = solveSingleVariant(project, libraries, config, spec);
    const elapsedMs = Math.round(performance.now() - t0);
    const response: AutorouterWorkerResponse = { index, elapsedMs, result };
    self.postMessage(response);
  } catch (err) {
    const elapsedMs = Math.round(performance.now() - t0);
    const response: AutorouterWorkerResponse = {
      index,
      elapsedMs,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(response);
  }
};
