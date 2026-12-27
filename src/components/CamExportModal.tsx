import React, { useMemo, useRef, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  Download,
  Factory,
  FileCode2,
  FolderOpen,
  Layers,
  Table2,
  X,
} from 'lucide-react';
import type { EagleLibrary, EagleProject } from '../types/eagle';
import {
  STACKUP_PRESETS,
  getCopperLayerName,
  getUsedCopperLayers,
} from '../engine/boardLayerOps';
import {
  serializeBoardToXml,
  serializeProjectEpf,
  serializeSchematicToXml,
} from '../engine/eagleXml';
import {
  buildFabCamArchiveFiles,
  generateBomCsv,
  generateExcellonDrill,
  generateGerberLayer,
  generateJlcpcbBomCsv,
  generateJlcpcbCplCsv,
  generatePcbwayBomCsv,
  generatePcbwayCentroidCsv,
  type FabCamVendor,
} from '../engine/eagleCadOps';
import { createZipBlob } from '../engine/zipBuilder';
import { MAX_EAGLE_CAM_BYTES, validateEagleCamFile } from '../engine/eagleCam';

interface CamExportModalProps {
  open: boolean;
  project: EagleProject;
  libraries: EagleLibrary[];
  onClose: () => void;
}

function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function downloadText(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  downloadBlob(filename, new Blob([content], { type: mime }));
}

export const CamExportModal: React.FC<CamExportModalProps> = ({
  open,
  project,
  libraries,
  onClose,
}) => {
  const detectedCopperLayers = useMemo(
    () => getUsedCopperLayers(project.board),
    [project.board]
  );

  const [selectedStackup, setSelectedStackup] = useState<'auto' | string>('auto');
  const [lastExportMsg, setLastExportMsg] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [camFile, setCamFile] = useState<{ name: string; content: string } | null>(null);
  const camInputRef = useRef<HTMLInputElement | null>(null);

  const camValidationError = useMemo(() => {
    if (!camFile) return null;
    try {
      validateEagleCamFile(camFile.content);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : 'CAM soubor není platný.';
    }
  }, [camFile]);

  const exportCopperLayers = useMemo(() => {
    if (selectedStackup === 'auto') return detectedCopperLayers;
    const preset = STACKUP_PRESETS.find((p) => p.id === selectedStackup);
    return preset ? preset.layers : detectedCopperLayers;
  }, [selectedStackup, detectedCopperLayers]);

  if (!open) return null;

  const slug = project.name.replace(/[^a-zA-Z0-9._\-]/g, '_') || 'eagle_project';
  const handleLoadCamFile = async (file: File | undefined) => {
    if (!file) return;
    setExportError(null);
    setLastExportMsg(null);
    try {
      if (file.size > MAX_EAGLE_CAM_BYTES) {
        throw new Error('CAM soubor je příliš velký (maximum je 1 MiB).');
      }
      const content = await file.text();
      validateEagleCamFile(content);
      setCamFile({ name: file.name, content });
      setLastExportMsg(`Načten CAM soubor ${file.name}.`);
    } catch (error) {
      console.error('CAM import failed:', error);
      setExportError(error instanceof Error ? error.message : 'Načtení CAM souboru selhalo.');
    }
  };
  const exportSafely = (action: () => void) => {
    setExportError(null);
    try { action(); } catch (error) {
      console.error('CAM export failed:', error);
      setExportError(error instanceof Error ? error.message : 'Výrobní export selhal.');
      setLastExportMsg(null);
    }
  };

  const handleDownloadFabZip = (vendor: FabCamVendor) => {
    const files = buildFabCamArchiveFiles(project, libraries, vendor, exportCopperLayers);
    const zipBlob = createZipBlob(files.map((f) => ({ name: f.name, content: f.content })));
    const vendorTag = vendor === 'jlcpcb' ? 'JLCPCB' : 'PCBWay';
    const filename = `${slug}_${vendorTag}_${exportCopperLayers.length}L_Gerbers.zip`;
    downloadBlob(filename, zipBlob);
    setLastExportMsg(
      `Exportováno ${filename} (${files.length} výrobních souborů, ${exportCopperLayers.length} měděných vrstev).`
    );
  };

  const handleDownloadFabBundleAll = (vendor: FabCamVendor) => {
    const vendorTag = vendor === 'jlcpcb' ? 'JLCPCB' : 'PCBWay';
    const gerberFiles = buildFabCamArchiveFiles(project, libraries, vendor, exportCopperLayers);
    const bomFile =
      vendor === 'jlcpcb'
        ? { name: `${slug}_JLCPCB_BOM.csv`, content: generateJlcpcbBomCsv(project) }
        : { name: `${slug}_PCBWay_BOM.csv`, content: generatePcbwayBomCsv(project, libraries) };
    const cplFile =
      vendor === 'jlcpcb'
        ? { name: `${slug}_JLCPCB_CPL.csv`, content: generateJlcpcbCplCsv(project) }
        : { name: `${slug}_PCBWay_Centroid.csv`, content: generatePcbwayCentroidCsv(project) };

    const zipBlob = createZipBlob([
      ...gerberFiles.map((f) => ({ name: `gerbers/${f.name}`, content: f.content })),
      bomFile,
      cplFile,
    ]);
    const filename = `${slug}_${vendorTag}_Complete_PCBA.zip`;
    downloadBlob(filename, zipBlob);
    setLastExportMsg(
      `Exportován kompletní PCBA balík ${filename} (Gerbery + BOM + Pick&Place CPL).`
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
      <div className="w-full max-w-4xl bg-[#1E2229] border border-[#343B47] rounded-lg shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        <div className="px-5 py-3.5 bg-[#16191F] border-b border-[#2E3440] flex items-center justify-between">
          <div>
            <h2 className="font-display text-sm font-semibold text-white">
              CAM Processor — JLCPCB, PCBWay, Gerber RS-274X (1–16 vrstev) &amp; EAGLE XML
            </h2>
            <p className="text-[11px] text-[#8B95A5]">
              Připravené výrobní profily s 1-klik ZIP exportem Gerberů, NC vrtání (Excellon), BOM a osazovacích souřadnic (CPL)
            </p>
          </div>
          <button onClick={onClose} className="text-[#8B95A5] hover:text-white p-1">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 text-xs">
          {exportError && <p role="alert" className="px-3 py-2 rounded border border-red-500/60 text-red-200">{exportError}</p>}
          {lastExportMsg && (
            <div className="px-3.5 py-2 rounded bg-emerald-950/60 border border-emerald-600/50 text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{lastExportMsg}</span>
            </div>
          )}

          <section className="bg-[#16191F] border border-[#2E3440] rounded p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-semibold text-white">CAM úloha EAGLE (.cam)</h3>
                <p className="text-[11px] text-[#9AA5B4]">
                  Načtení, úprava všech parametrů a uložení JSON formátu EAGLE 9.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  ref={camInputRef}
                  type="file"
                  accept=".cam,application/json"
                  className="hidden"
                  onChange={(event) => {
                    void handleLoadCamFile(event.target.files?.[0]);
                    event.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => camInputRef.current?.click()}
                  className="px-3 py-1.5 bg-[#2E7DDF] hover:bg-[#3A8BEE] text-white rounded flex items-center gap-1.5"
                >
                  <FolderOpen className="w-3.5 h-3.5" /> Načíst .cam
                </button>
                <button
                  type="button"
                  disabled={!camFile || Boolean(camValidationError)}
                  onClick={() => {
                    if (!camFile) return;
                    downloadText(camFile.name, camFile.content, 'application/json;charset=utf-8');
                    setLastExportMsg(`Staženo ${camFile.name}.`);
                  }}
                  className="px-3 py-1.5 bg-[#232A36] hover:bg-[#2E3746] border border-[#364052] text-[#D5DCE6] rounded flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Download className="w-3.5 h-3.5" /> Uložit .cam
                </button>
              </div>
            </div>
            <p className="text-amber-300 text-[11px]">
              Načtená úloha se zatím nepoužívá pro výrobní export níže. Změny nejsou součástí projektu; uložte je do .cam.
              Kontroluje se pouze JSON a základní struktura úlohy, nikoli správnost všech nastavení.
            </p>
            {camFile && (
              <>
                <label htmlFor="eagle-cam-content" className="block text-[#D5DCE6]">
                  Parametry souboru {camFile.name}
                </label>
                <textarea
                  id="eagle-cam-content"
                  spellCheck={false}
                  value={camFile.content}
                  onChange={(event) => setCamFile({ ...camFile, content: event.target.value })}
                  className="w-full min-h-56 p-2 rounded bg-[#0F1218] border border-[#343E50] text-[#E6E9EF] font-mono-cad text-[11px]"
                />
                {camValidationError && <p role="alert" className="text-red-300">{camValidationError}</p>}
              </>
            )}
          </section>

          {/* Stackup selector for CAM output */}
          <div className="bg-[#16191F] border border-[#2E3440] rounded p-3 flex flex-wrap items-center justify-between gap-2.5">
            <div>
              <div className="font-semibold text-white">Počet měděných vrstev ve výrobním exportu</div>
              <div className="text-[11px] text-[#8B95A5]">
                Detekováno na desce: <span className="font-mono-cad text-sky-300">{detectedCopperLayers.map((l) => `L${l}`).join(', ')}</span>
              </div>
            </div>
            <div className="flex items-center gap-1 flex-wrap">
              <button
                type="button"
                onClick={() => setSelectedStackup('auto')}
                className={`px-2.5 py-1 rounded border text-[11px] font-mono-cad ${
                  selectedStackup === 'auto'
                    ? 'bg-emerald-900/50 border-emerald-500 text-white'
                    : 'bg-[#1D232E] border-[#303846] text-[#9AA5B4] hover:text-white'
                }`}
              >
                Auto ({detectedCopperLayers.length}L)
              </button>
              {STACKUP_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedStackup(p.id)}
                  className={`px-2.5 py-1 rounded border text-[11px] font-mono-cad ${
                    selectedStackup === p.id
                      ? 'bg-sky-900/50 border-sky-400 text-white'
                      : 'bg-[#1D232E] border-[#303846] text-[#9AA5B4] hover:text-white'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* Predefined Fab House Export Profiles: JLCPCB & PCBWay */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 font-semibold text-white">
              <Factory className="w-4 h-4 text-emerald-400" />
              <span>Předdefinované výrobní profily (JLCPCB &amp; PCBWay)</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {/* JLCPCB Card */}
              <div className="bg-[#16191F] border border-sky-700/50 rounded-lg p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-sky-300">JLCPCB Production Profile</div>
                    <div className="text-[11px] text-[#9AA5B4] mt-0.5">
                      RS-274X 4:4 Metric · .GTL/.GBL{exportCopperLayers.length > 2 ? '/.G2L..' : ''} · .GTS/.GBS · .GTO/.GBO · .GTP/.GBP · .GKO · .XLN Drill
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-sky-950/70 border border-sky-600/40 text-sky-300 font-mono-cad text-[10px]">
                    {exportCopperLayers.length}L
                  </span>
                </div>

                <div className="space-y-1.5">
                  <button
                    type="button"
                    onClick={() => exportSafely(() => handleDownloadFabZip('jlcpcb'))}
                    className="w-full flex items-center justify-between px-3 py-2 bg-sky-700 hover:bg-sky-600 text-white rounded font-semibold transition-colors"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Archive className="w-4 h-4" />
                      Stáhnout JLCPCB Gerber ZIP (.zip)
                    </span>
                    <Download className="w-3.5 h-3.5" />
                  </button>

                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        downloadText(`${slug}_JLCPCB_BOM.csv`, generateJlcpcbBomCsv(project), 'text/csv;charset=utf-8');
                        setLastExportMsg(`Staženo ${slug}_JLCPCB_BOM.csv`);
                      }}
                      className="flex items-center justify-between px-2.5 py-1.5 bg-[#202632] hover:bg-[#2A3242] border border-[#343E50] rounded text-[#E6E9EF]"
                    >
                      <span>JLCPCB BOM (.csv)</span>
                      <Download className="w-3.5 h-3.5 text-sky-400" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        downloadText(`${slug}_JLCPCB_CPL.csv`, generateJlcpcbCplCsv(project), 'text/csv;charset=utf-8');
                        setLastExportMsg(`Staženo ${slug}_JLCPCB_CPL.csv (Pick & Place)`);
                      }}
                      className="flex items-center justify-between px-2.5 py-1.5 bg-[#202632] hover:bg-[#2A3242] border border-[#343E50] rounded text-[#E6E9EF]"
                    >
                      <span>JLCPCB CPL (.csv)</span>
                      <Download className="w-3.5 h-3.5 text-sky-400" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => exportSafely(() => handleDownloadFabBundleAll('jlcpcb'))}
                    className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 bg-[#1B222E] hover:bg-[#242E3E] border border-sky-800/60 text-sky-200 rounded text-[11px]"
                  >
                    <Archive className="w-3.5 h-3.5" />
                    Kompletní PCBA balík (Gerbers + BOM + CPL v 1 ZIP)
                  </button>
                </div>
              </div>

              {/* PCBWay Card */}
              <div className="bg-[#16191F] border border-emerald-700/50 rounded-lg p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-emerald-300">PCBWay Production Profile</div>
                    <div className="text-[11px] text-[#9AA5B4] mt-0.5">
                      RS-274X 4:4 Metric · .GTL/.GBL{exportCopperLayers.length > 2 ? '/.G2L..' : ''} · .GTS/.GBS · .GTO/.GBO · .GTP/.GBP · .GML · .TXT Drill
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-emerald-950/70 border border-emerald-600/40 text-emerald-300 font-mono-cad text-[10px]">
                    {exportCopperLayers.length}L
                  </span>
                </div>

                <div className="space-y-1.5">
                  <button
                    type="button"
                    onClick={() => exportSafely(() => handleDownloadFabZip('pcbway'))}
                    className="w-full flex items-center justify-between px-3 py-2 bg-emerald-700 hover:bg-emerald-600 text-white rounded font-semibold transition-colors"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Archive className="w-4 h-4" />
                      Stáhnout PCBWay Gerber ZIP (.zip)
                    </span>
                    <Download className="w-3.5 h-3.5" />
                  </button>

                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        downloadText(
                          `${slug}_PCBWay_BOM.csv`,
                          generatePcbwayBomCsv(project, libraries),
                          'text/csv;charset=utf-8'
                        );
                        setLastExportMsg(`Staženo ${slug}_PCBWay_BOM.csv`);
                      }}
                      className="flex items-center justify-between px-2.5 py-1.5 bg-[#202632] hover:bg-[#2A3242] border border-[#343E50] rounded text-[#E6E9EF]"
                    >
                      <span>PCBWay BOM (.csv)</span>
                      <Download className="w-3.5 h-3.5 text-emerald-400" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        downloadText(
                          `${slug}_PCBWay_Centroid.csv`,
                          generatePcbwayCentroidCsv(project),
                          'text/csv;charset=utf-8'
                        );
                        setLastExportMsg(`Staženo ${slug}_PCBWay_Centroid.csv`);
                      }}
                      className="flex items-center justify-between px-2.5 py-1.5 bg-[#202632] hover:bg-[#2A3242] border border-[#343E50] rounded text-[#E6E9EF]"
                    >
                      <span>Centroid PNP (.csv)</span>
                      <Download className="w-3.5 h-3.5 text-emerald-400" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => exportSafely(() => handleDownloadFabBundleAll('pcbway'))}
                    className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 bg-[#1B222E] hover:bg-[#242E3E] border border-emerald-800/60 text-emerald-200 rounded text-[11px]"
                  >
                    <Archive className="w-3.5 h-3.5" />
                    Kompletní PCBA balík (Gerbers + BOM + Centroid v 1 ZIP)
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Native EAGLE 9.6.2 XML */}
          <div className="space-y-2">
            <div className="flex items-center gap-2 font-semibold text-white">
              <FileCode2 className="w-4 h-4 text-[#58A6FF]" />
              <span>Projekt EAGLE 9.6.2 XML</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                disabled={project.hasSchematic === false}
                onClick={() => {
                  if (project.hasSchematic === false) return;
                  downloadText(`${slug}.sch`, serializeSchematicToXml(project, libraries), 'application/xml');
                }}
                title={
                  project.hasSchematic === false
                    ? 'Tento projekt je samostatná deska bez schématu (.brd)'
                    : `Stáhnout schéma ${slug}.sch`
                }
                className={`flex items-center justify-between px-3 py-2.5 border rounded text-left ${
                  project.hasSchematic === false
                    ? 'bg-[#12151B] border-[#252B36] opacity-50 cursor-not-allowed'
                    : 'bg-[#16191F] hover:bg-[#262C36] border-[#2E3440]'
                }`}
              >
                <div>
                  <div className="font-mono-cad text-white font-medium">
                    {project.hasSchematic === false ? 'Bez schématu' : `${slug}.sch`}
                  </div>
                  <div className="text-[11px] text-[#8B95A5]">
                    {project.hasSchematic === false ? 'Samostatná deska (.brd)' : 'Schéma XML'}
                  </div>
                </div>
                <Download className="w-4 h-4 text-[#58A6FF]" />
              </button>
              <button
                onClick={() =>
                  downloadText(`${slug}.brd`, serializeBoardToXml(project, libraries), 'application/xml')
                }
                className="flex items-center justify-between px-3 py-2.5 bg-[#16191F] hover:bg-[#262C36] border border-[#2E3440] rounded text-left"
              >
                <div>
                  <div className="font-mono-cad text-white font-medium">{slug}.brd</div>
                  <div className="text-[11px] text-[#8B95A5]">Deska DPS XML{project.netClasses?.some(cls => cls.padTransition && cls.padTransition.style !== 'direct') ? ' · Přechody pouze pro PCBCraft; pro výrobu použijte Gerber.' : ''}</div>
                </div>
                <Download className="w-4 h-4 text-[#58A6FF]" />
              </button>
              <button
                onClick={() => downloadText('eagle.epf', serializeProjectEpf(project))}
                className="flex items-center justify-between px-3 py-2.5 bg-[#16191F] hover:bg-[#262C36] border border-[#2E3440] rounded text-left"
              >
                <div>
                  <div className="font-mono-cad text-white font-medium">eagle.epf</div>
                  <div className="text-[11px] text-[#8B95A5]">Konfigurace projektu</div>
                </div>
                <Download className="w-4 h-4 text-[#58A6FF]" />
              </button>
            </div>
          </div>

          {/* Individual Gerber RS-274X & Excellon Layers */}
          <div className="space-y-2">
            <div className="flex items-center gap-2 font-semibold text-white">
              <Layers className="w-4 h-4 text-amber-400" />
              <span>Jednotlivé vrstvy Gerber RS-274X &amp; Excellon Drill</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-1.5">
              {exportCopperLayers.map((lNum) => {
                const ext = lNum === 1 ? 'GTL' : lNum === 16 ? 'GBL' : `G${lNum}L`;
                return (
                  <button
                    key={`copper_${lNum}`}
                    onClick={() => exportSafely(() => downloadText(`${slug}.${ext}`, generateGerberLayer(project, libraries, lNum)))}
                    className="flex items-center justify-between px-2.5 py-2 bg-[#16191F] hover:bg-[#262C36] border border-[#2E3440] rounded text-left"
                  >
                    <span className="font-mono-cad text-[#E6E9EF] truncate text-[11px]">
                      {getCopperLayerName(lNum)} (.{ext})
                    </span>
                    <Download className="w-3 h-3 text-emerald-400 shrink-0 ml-1" />
                  </button>
                );
              })}
              {[
                { label: 'Top Mask (.GTS)', file: `${slug}.GTS`, gen: () => generateGerberLayer(project, libraries, 29) },
                { label: 'Bot Mask (.GBS)', file: `${slug}.GBS`, gen: () => generateGerberLayer(project, libraries, 30) },
                { label: 'Top Silk (.GTO)', file: `${slug}.GTO`, gen: () => generateGerberLayer(project, libraries, 21) },
                { label: 'Bot Silk (.GBO)', file: `${slug}.GBO`, gen: () => generateGerberLayer(project, libraries, 22) },
                { label: 'Top Paste (.GTP)', file: `${slug}.GTP`, gen: () => generateGerberLayer(project, libraries, 31) },
                { label: 'Bot Paste (.GBP)', file: `${slug}.GBP`, gen: () => generateGerberLayer(project, libraries, 32) },
                { label: 'Outline (.GKO)', file: `${slug}.GKO`, gen: () => generateGerberLayer(project, libraries, 20) },
                { label: 'NC Drill (.XLN)', file: `${slug}.XLN`, gen: () => generateExcellonDrill(project, libraries) },
              ].map((item) => (
                <button
                  key={item.file}
                  onClick={() => downloadText(item.file, item.gen())}
                  className="flex items-center justify-between px-2.5 py-2 bg-[#16191F] hover:bg-[#262C36] border border-[#2E3440] rounded text-left"
                >
                  <span className="font-mono-cad text-[#E6E9EF] truncate text-[11px]">{item.label}</span>
                  <Download className="w-3 h-3 text-amber-400 shrink-0 ml-1" />
                </button>
              ))}
            </div>
          </div>

          {/* Standard BOM CSV */}
          <div className="flex items-center justify-between pt-2 border-t border-[#2E3440]">
            <div className="flex items-center gap-2 text-[#9AA5B4]">
              <Table2 className="w-4 h-4 text-amber-400" />
              <span>
                Obecná rozpiska (BOM) —{' '}
                {project.hasSchematic === false ? project.board.elements.length : project.schematic.parts.length}{' '}
                součástek
              </span>
            </div>
            <button
              onClick={() => downloadText(`${slug}_BOM.csv`, generateBomCsv(project), 'text/csv;charset=utf-8')}
              className="inline-flex items-center gap-2 px-3.5 py-1.5 bg-[#262C36] hover:bg-[#323A47] border border-[#384152] text-white rounded"
            >
              <Download className="w-3.5 h-3.5" />
              Stáhnout obecný BOM (.csv)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
