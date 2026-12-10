/// <reference lib="webworker" />
import type { EagleLibrary, EagleProject, EagleRouteConfig } from '../types/eagle';
import { solveSingleVariant, type VariantSpec } from './smartAutorouter';

export interface AutorouterWorkerRequest {
  index: number;
  project: EagleProject;
  libraries: EagleLibrary[];
  config: EagleRouteConfig;
  spec: VariantSpec;
}

self.onmessage = (e: MessageEvent<AutorouterWorkerRequest>) => {
  const { index, project, libraries, config, spec } = e.data;
  const t0 = performance.now();
  try {
    const result = solveSingleVariant(project, libraries, config, spec, (progress) => {
      const elapsedMs = Math.max(1, Math.round(performance.now() - t0));
      self.postMessage({
        type: 'progress',
        index,
        elapsedMs,
        progress,
      });
    });
    const elapsedMs = Math.max(1, Math.round(performance.now() - t0));
    self.postMessage({
      type: 'done',
      index,
      elapsedMs,
      result,
    });
  } catch (err) {
    const elapsedMs = Math.max(1, Math.round(performance.now() - t0));
    self.postMessage({
      type: 'error',
      index,
      elapsedMs,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
