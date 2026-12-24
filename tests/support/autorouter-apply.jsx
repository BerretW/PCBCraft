import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { AutorouterModal } from '../../src/components/AutorouterModal.tsx';
import { createSampleProject } from '../../src/data/sampleProject.ts';
import { resolveLegalAutorouterConfig } from '../../src/engine/netRules.ts';

// IIFE test bundling has no import.meta.url. Supply a local base for the
// mocked worker URL only, without contacting any network service.
const NativeURL = globalThis.URL;
globalThis.URL = class extends NativeURL {
  constructor(url, base) {
    super(url, base ?? (String(url).endsWith('autorouter.worker.ts') ? location.href : undefined));
  }
};

let root;
let applied = 0;
export function mount(mode) {
  const project = createSampleProject();
  project.board.elements = [];
  project.board.signals = [];
  project.board.plainWires = [
    { id: '1', layer: 20, x1: 0, y1: 0, x2: 40, y2: 0, width: 0 },
    { id: '2', layer: 20, x1: 40, y1: 0, x2: 40, y2: 40, width: 0 },
    { id: '3', layer: 20, x1: 40, y1: 40, x2: 0, y2: 40, width: 0 },
    { id: '4', layer: 20, x1: 0, y1: 40, x2: 0, y2: 0, width: 0 },
  ];
  project.board.plainRects = [];
  project.board.plainCircles = [];
  project.board.plainPolygons = [];
  project.board.holes = [];
  const config = resolveLegalAutorouterConfig(project, {
    effort: 'low', topDirection: 'any', bottomDirection: 'off', ripupExisting: true, maxThreads: 1,
  });
  const result = {
    project, routedCount: 0, unroutedCount: 1, totalAirwires: 1, viaCount: 0, totalLengthMm: 0, ripupIterations: 0,
    drcCopperViolations: mode === 'unsafe' ? 1 : 0,
    report: { generatedAt: '', preFlightConflicts: [], postRouteCopperViolations: [], drcSanitizedCount: 0,
      drcNeckdownCount: 0, unroutedDiagnostics: [], recommendations: [], summaryText: 'Test fixture' },
  };
  // Only the worker result is simulated; the real modal, async worker dispatcher
  // and Apply action decide whether the result may reach the board editor.
  globalThis.Worker = class {
    postMessage({ index }) {
      queueMicrotask(() => {
        this.onmessage({ data: { type: 'progress', index, elapsedMs: 1, progress: { ...result, phaseLabel: 'Test preview' } } });
        this.onmessage({ data: mode === 'stopped'
          ? { type: 'error', index, elapsedMs: 2, error: 'Test worker failure' }
          : { type: 'done', index, elapsedMs: 2, result } });
      });
    }
    terminate() {}
  };
  if (!root) root = createRoot(document.getElementById('root'));
  applied = 0;
  flushSync(() => root.render(<AutorouterModal key={mode} open project={project} libraries={[]} routeConfig={config}
    onChangeRouteConfig={() => {}} onApplyRoutedProject={() => { applied++; }} onClose={() => {}} />));
}
export function appliedCount() { return applied; }
