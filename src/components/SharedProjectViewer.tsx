import React, { useEffect, useState } from 'react';
import { getPublicSharedProject } from '../services/backend';
import type { EagleLibrary, EagleProject } from '../types/eagle';
import { SchematicCanvas } from './SchematicCanvas';
import { VariantBoardPreview } from './VariantBoardPreview';

const noEdit = () => {};

export function SharedProjectViewer({ token }: { token: string }) {
  const [data, setData] = useState<{ project: EagleProject; libraries: EagleLibrary[] } | null>(null);
  const [error, setError] = useState('');
  const [mode, setMode] = useState<'board' | 'schematic'>('board');
  const [sheet, setSheet] = useState(1);
  const [zoom, setZoom] = useState<{ action: 'in' | 'out' | 'fit'; seq: number }>({ action: 'fit', seq: 0 });

  useEffect(() => {
    let active = true;
    void getPublicSharedProject(token).then(({ meta, files }) => {
      if (!files.parsedBoard) throw new Error('Sdílený projekt neobsahuje soubor desky.');
      if (!active) return;
      setData({
        project: {
          id: meta.id, name: meta.name, description: meta.description, eagleVersion: meta.eagleVersion,
          hasSchematic: files.hasSchematic, revision: files.revision, updatedAt: meta.updatedAt,
          board: files.parsedBoard,
          schematic: files.parsedSchematic || {
            grid: files.parsedBoard.grid, sheets: [], parts: [], instances: [], nets: [], plainWires: [], plainTexts: [],
          },
          netClasses: files.netClasses, classClearanceMatrix: files.classClearanceMatrix,
        },
        libraries: files.embeddedLibraries,
      });
    }).catch((reason) => {
      if (active) setError(reason instanceof Error ? reason.message : 'Projekt se nepodařilo načíst.');
    });
    return () => { active = false; };
  }, [token]);

  if (!data || error) {
    return <main className="grid h-screen place-items-center bg-[#181B20] p-6 text-white"><div role={error ? 'alert' : 'status'}>{error || 'Načítám sdílený projekt…'} {error && <a href="/" className="underline">Přihlásit se</a>}</div></main>;
  }
  const { project, libraries } = data;
  return (
    <main className="flex h-screen flex-col bg-[#181B20] text-white">
      <header className="flex flex-wrap items-center gap-4 border-b border-[#343E52] p-4">
        <h1 className="font-semibold">{project.name}</h1>
        <span className="text-sm text-[#9AA5B4]">Pouze prohlížení</span>
        <button onClick={() => setMode('board')} aria-pressed={mode === 'board'} className="rounded bg-[#303846] px-3 py-1">Deska</button>
        {project.hasSchematic && <button onClick={() => setMode('schematic')} aria-pressed={mode === 'schematic'} className="rounded bg-[#303846] px-3 py-1">Schéma</button>}
        <a href="/" className="ml-auto text-sm text-[#58A6FF]">Přihlásit se do aplikace</a>
      </header>
      {mode === 'board' ? (
        <div className="min-h-0 flex-1 overflow-auto p-3">
          <VariantBoardPreview project={project} libraries={libraries} variantLabel={project.name} variantStrategy="Sdílený projekt pouze k prohlížení" />
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3 p-3">
            <label>List <select aria-label="List schématu" className="bg-[#303846]" value={sheet} onChange={(event) => setSheet(Number(event.target.value))}>
              {(project.schematic.sheets || [{ number: 1, description: 'Schéma' }]).map((item) => <option key={item.number} value={item.number}>{item.number}: {item.description}</option>)}
            </select></label>
            {(['in', 'out', 'fit'] as const).map((action) => (
              <button key={action} onClick={() => setZoom((current) => ({ action, seq: current.seq + 1 }))} className="rounded bg-[#303846] px-3 py-1">
                {action === 'in' ? 'Přiblížit' : action === 'out' ? 'Oddálit' : 'Celé schéma'}
              </button>
            ))}
            <span className="text-xs text-[#9AA5B4]">Tažením posunete pohled, kolečkem přiblížíte.</span>
          </div>
          <SchematicCanvas
            readOnly project={project} libraries={libraries} activeSheet={sheet} onSelectSheet={setSheet}
            activeTool="pan" onSelectTool={noEdit} altPressed={false}
            selectedPartName={null} selectedNetWire={null} highlightedNetName={null}
            pendingAddPart={null} ercViolations={[]} zoomCommand={zoom} onCursorMove={noEdit}
            onAddSheet={noEdit} onRenameSheet={noEdit} onUpdateSheetMeta={noEdit} onReorderSheet={noEdit}
            onDuplicateSheet={noEdit} onDeleteSheet={noEdit} onMovePartsToSheet={noEdit}
            onSelectPart={noEdit} onSelectNetWire={noEdit} onSelectNet={noEdit}
            onPlacePendingPart={noEdit} onCancelPendingPart={noEdit} onQuickAddSupply={noEdit}
            onMoveInstancesAndWiresGroup={noEdit} onRotateInstance={noEdit} onMirrorInstance={noEdit}
            onDeletePart={noEdit} onDeleteSelectionGroup={noEdit} onCopyPart={noEdit}
            onRenamePartPrompt={noEdit} onEditValuePrompt={noEdit} onAddNetWire={noEdit}
            onAddPlainWire={noEdit} onDeleteNetWire={noEdit} onAddJunction={noEdit}
            onAddNetLabel={noEdit} onAddPlainText={noEdit} onOpenAddDialog={noEdit} onRunErc={noEdit}
          />
        </>
      )}
    </main>
  );
}
