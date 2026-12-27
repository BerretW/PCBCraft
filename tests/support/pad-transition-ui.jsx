import React from 'react';
import { createRoot } from 'react-dom/client';
import { NetClassesModal } from '../../src/components/NetClassesModal.tsx';
import { createSampleProject } from '../../src/data/sampleProject.ts';
import { getProjectNetClasses } from '../../src/engine/netRules.ts';

let project = createSampleProject();
const base = getProjectNetClasses(project)[0];
project = { ...project, netClasses: [{ ...base, id: 0, name: 'Default' }, { ...base, id: 1, name: 'Power' }] };
const root = createRoot(document.getElementById('root'));
let version = 0;
export const saved = () => project.netClasses.map(cls => cls.padTransition || null);
export function mount() {
  root.render(<NetClassesModal key={++version} open initialTab="classes" project={project}
    routeConfig={{ traceWidthMm: 0.254, clearanceMm: 0.2, viaDrillMm: 0.4, viaDiameterMm: 0.8 }}
    onSaveRules={payload => { project = { ...project, ...payload }; }} onClose={() => root.render(null)} />);
}
