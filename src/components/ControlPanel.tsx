import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  Cpu,
  Download,
  FileCode2,
  FolderKanban,
  FolderUp,
  GitBranch,
  Layers,
  Plus,
  Search,
  Trash2,
  Upload,
  Wrench,
} from 'lucide-react';
import type { EagleDeviceSet, EagleLibrary, EagleProject, GitRepoConfig } from '../types/eagle';
import type { CloudProjectMeta } from '../services/firebase';
import { drawDeviceSymbolPreview, drawPackageFootprintPreview } from '../engine/eaglePreview';

interface ControlPanelProps {
  currentProject: EagleProject;
  cloudProjects: CloudProjectMeta[];
  libraries: EagleLibrary[];
  gitConfig: GitRepoConfig | null;
  isAuthenticated: boolean;
  onOpenProject: (projectId: string) => void;
  onCreateNewProject: (name: string, description: string) => void;
  onDeleteProject: (projectId: string) => void;
  onSwitchToSchematic: () => void;
  onSwitchToBoard: () => void;
  onToggleLibrary: (libId: string) => void;
  onOpenLibraryEditor: (libId: string) => void;
  onCreateNewLibrary: () => void;
  onDeleteLibrary: (libId: string) => void;
  onImportEagleFiles: (files: FileList | File[]) => void;
  onExportLibraryXml: (lib: EagleLibrary) => void;
  onOpenGitModal: (focus?: 'projects' | 'libraries') => void;
  onOpenCamModal: () => void;
  onQuickPushLibraryToGit: (lib: EagleLibrary) => void;
  onQuickPushProjectToGit: () => void;
}

type TreeSelection =
  | { kind: 'project'; id: string }
  | { kind: 'library'; id: string }
  | { kind: 'git' }
  | { kind: 'cam' };

export const ControlPanel: React.FC<ControlPanelProps> = ({
  currentProject,
  cloudProjects,
  libraries,
  gitConfig,
  isAuthenticated,
  onOpenProject,
  onCreateNewProject,
  onDeleteProject,
  onSwitchToSchematic,
  onSwitchToBoard,
  onToggleLibrary,
  onOpenLibraryEditor,
  onCreateNewLibrary,
  onDeleteLibrary,
  onImportEagleFiles,
  onExportLibraryXml,
  onOpenGitModal,
  onOpenCamModal,
  onQuickPushLibraryToGit,
  onQuickPushProjectToGit,
}) => {
  const allFilesInputRef = useRef<HTMLInputElement>(null);
  const projectFilesInputRef = useRef<HTMLInputElement>(null);
  const libraryFilesInputRef = useRef<HTMLInputElement>(null);

  const [expanded, setExpanded] = useState({ projects: true, libraries: true, git: true });
  const [expandedLibIds, setExpandedLibIds] = useState<Record<string, boolean>>({});
  const [selection, setSelection] = useState<TreeSelection>({ kind: 'project', id: currentProject.id });
  const [selectedDeviceName, setSelectedDeviceName] = useState<string>('');
  const [libSearch, setLibSearch] = useState<string>('');
  const [creatingProject, setCreatingProject] = useState(false);
  const [newProjName, setNewProjName] = useState('');
  const [newProjDesc, setNewProjDesc] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);

  const symPreviewRef = useRef<HTMLCanvasElement>(null);
  const pkgPreviewRef = useRef<HTMLCanvasElement>(null);

  const selectedLibrary = selection.kind === 'library' ? libraries.find((l) => l.id === selection.id) : null;
  const selectedCloudProj =
    selection.kind === 'project' ? cloudProjects.find((p) => p.id === selection.id) : null;

  const sortedLibraryDevices = useMemo(() => {
    if (!selectedLibrary) return [] as EagleDeviceSet[];
    const q = libSearch.trim().toLowerCase();
    return Object.values(selectedLibrary.devicesets)
      .filter(
        (ds) =>
          !q ||
          ds.name.toLowerCase().includes(q) ||
          ds.description.toLowerCase().includes(q) ||
          ds.packageName.toLowerCase().includes(q) ||
          ds.symbolName.toLowerCase().includes(q)
      )
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  }, [selectedLibrary, libSearch]);

  const previewDevice: EagleDeviceSet | null = useMemo(() => {
    if (!selectedLibrary) return null;
    if (selectedDeviceName && selectedLibrary.devicesets[selectedDeviceName]) {
      return selectedLibrary.devicesets[selectedDeviceName];
    }
    return sortedLibraryDevices[0] || Object.values(selectedLibrary.devicesets)[0] || null;
  }, [selectedLibrary, selectedDeviceName, sortedLibraryDevices]);

  useEffect(() => {
    if (!selectedLibrary || !previewDevice) return;
    if (symPreviewRef.current) {
      drawDeviceSymbolPreview(symPreviewRef.current, selectedLibrary, previewDevice, false);
    }
    if (pkgPreviewRef.current) {
      const pkg = selectedLibrary.packages[previewDevice.packageName];
      drawPackageFootprintPreview(pkgPreviewRef.current, pkg, previewDevice.packageName);
    }
  }, [selectedLibrary, previewDevice]);

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProjName.trim()) return;
    onCreateNewProject(newProjName.trim(), newProjDesc.trim() || 'Autodesk EAGLE 9.6.2 projekt');
    setNewProjName('');
    setNewProjDesc('');
    setCreatingProject(false);
  };

  const handleFileSelection = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      onImportEagleFiles(e.target.files);
      e.target.value = '';
    }
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!isDragOver) setIsDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setIsDragOver(false);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onImportEagleFiles(e.dataTransfer.files);
    }
  };

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative flex flex-1 min-h-0 bg-[#181B20] overflow-hidden"
    >
      {/* Hidden File Inputs for Native Autodesk EAGLE Uploads */}
      <input
        ref={allFilesInputRef}
        type="file"
        accept=".sch,.brd,.lbr,.epf,.xml"
        multiple
        className="hidden"
        onChange={handleFileSelection}
      />
      <input
        ref={projectFilesInputRef}
        type="file"
        accept=".sch,.brd,.epf,.xml"
        multiple
        className="hidden"
        onChange={handleFileSelection}
      />
      <input
        ref={libraryFilesInputRef}
        type="file"
        accept=".lbr,.xml"
        multiple
        className="hidden"
        onChange={handleFileSelection}
      />

      {/* Full-Panel Drag & Drop Overlay */}
      {isDragOver && (
        <div className="absolute inset-0 z-50 bg-[#0F172A]/85 backdrop-blur-xs border-2 border-dashed border-[#58A6FF] m-3 rounded-xl flex flex-col items-center justify-center gap-3 pointer-events-none">
          <FolderUp className="w-12 h-12 text-[#58A6FF]" />
          <div className="text-lg font-display font-semibold text-white">
            Pusťte soubory z Autodesk EAGLE pro nahrání
          </div>
          <div className="text-xs font-mono-cad text-[#94A3B8]">
            Podporováno: projekty (.sch, .brd, .epf) a knihovny (.lbr)
          </div>
        </div>
      )}

      {/* Left Authentic EAGLE Control Panel Tree */}
      <aside className="w-[340px] bg-[#1D2128] border-r border-[#2E3440] flex flex-col min-h-0 shrink-0">
        <div className="px-3 py-2.5 border-b border-[#2E3440] flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[#C5CCD6] truncate">Control Panel — Strom zdrojů</span>
          <button
            onClick={() => allFilesInputRef.current?.click()}
            title="Nahrát vlastní projekty (.sch, .brd, .epf) nebo knihovny (.lbr) z Autodesk EAGLE"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-white bg-[#2E7DDF] hover:bg-[#3A8BEE] rounded transition-colors shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            Nahrát z EAGLE
          </button>
        </div>

        <div className="flex-1 overflow-y-auto py-2 px-1.5 space-y-1 text-xs select-none">
          {/* Projects Branch */}
          <div>
            <div className="flex items-center justify-between px-1.5 py-1 rounded hover:bg-[#262C36]">
              <button
                onClick={() => setExpanded((e) => ({ ...e, projects: !e.projects }))}
                className="flex items-center gap-1.5 font-semibold text-[#E6E9EF] flex-1 text-left"
              >
                {expanded.projects ? <ChevronDown className="w-3.5 h-3.5 text-[#8B95A5]" /> : <ChevronRight className="w-3.5 h-3.5 text-[#8B95A5]" />}
                <FolderKanban className="w-3.5 h-3.5 text-[#58A6FF]" />
                <span>Projects ({Math.max(1, cloudProjects.length)})</span>
              </button>
              <div className="flex items-center gap-0.5">
                <button
                  onClick={() => projectFilesInputRef.current?.click()}
                  title="Nahrát vlastní projekt z EAGLE (.sch / .brd / .epf)"
                  className="p-1 text-[#58A6FF] hover:text-white hover:bg-[#313846] rounded transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => setCreatingProject(true)}
                  title="Vytvořit nový EAGLE projekt"
                  className="p-1 text-[#8B95A5] hover:text-white hover:bg-[#313846] rounded transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {expanded.projects && (
              <div className="pl-5 mt-0.5 space-y-0.5">
                {/* Active project if not yet in cloud list */}
                {!cloudProjects.some((p) => p.id === currentProject.id) && (
                  <button
                    onClick={() => setSelection({ kind: 'project', id: currentProject.id })}
                    className={`w-full flex items-center justify-between px-2 py-1.5 rounded text-left transition-colors ${
                      selection.kind === 'project' && selection.id === currentProject.id
                        ? 'bg-[#2E7DDF]/25 text-white'
                        : 'text-[#C5CCD6] hover:bg-[#262C36]'
                    }`}
                  >
                    <span className="truncate font-mono-cad">{currentProject.name}</span>
                    <span className="text-[11px] text-emerald-400 shrink-0 ml-2">aktivní</span>
                  </button>
                )}

                {cloudProjects.map((proj) => (
                  <button
                    key={proj.id}
                    onClick={() => setSelection({ kind: 'project', id: proj.id })}
                    onDoubleClick={() => onOpenProject(proj.id)}
                    className={`w-full flex items-center justify-between px-2 py-1.5 rounded text-left transition-colors ${
                      selection.kind === 'project' && selection.id === proj.id
                        ? 'bg-[#2E7DDF]/25 text-white'
                        : 'text-[#C5CCD6] hover:bg-[#262C36]'
                    }`}
                  >
                    <span className="truncate font-mono-cad">{proj.name}</span>
                    {proj.id === currentProject.id && (
                      <span className="text-[11px] text-emerald-400 shrink-0 ml-2">otevřen</span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Libraries Branch — with authentic EAGLE Green Active Dot! */}
          <div>
            <div className="flex items-center justify-between px-1.5 py-1 rounded hover:bg-[#262C36]">
              <button
                onClick={() => setExpanded((e) => ({ ...e, libraries: !e.libraries }))}
                className="flex items-center gap-1.5 font-semibold text-[#E6E9EF] flex-1 text-left"
              >
                {expanded.libraries ? <ChevronDown className="w-3.5 h-3.5 text-[#8B95A5]" /> : <ChevronRight className="w-3.5 h-3.5 text-[#8B95A5]" />}
                <BookOpen className="w-3.5 h-3.5 text-amber-400" />
                <span>Libraries ({libraries.length})</span>
              </button>
              <div className="flex items-center gap-0.5">
                <button
                  onClick={() => libraryFilesInputRef.current?.click()}
                  title="Nahrát vlastní knihovnu z EAGLE (.lbr)"
                  className="p-1 text-amber-400 hover:text-white hover:bg-[#313846] rounded transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={onCreateNewLibrary}
                  title="Vytvořit novou knihovnu .lbr"
                  className="p-1 text-[#8B95A5] hover:text-white hover:bg-[#313846] rounded transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {expanded.libraries && (
              <div className="pl-3 mt-0.5 space-y-0.5">
                {libraries.map((lib) => {
                  const isSel = selection.kind === 'library' && selection.id === lib.id;
                  const isLibOpen = Boolean(expandedLibIds[lib.id]);
                  const libDevices = Object.values(lib.devicesets).sort((a, b) =>
                    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
                  );
                  return (
                    <div key={lib.id}>
                      <div
                        className={`flex items-center justify-between px-1.5 py-1 rounded transition-colors ${
                          isSel ? 'bg-[#2E7DDF]/25 text-white' : 'text-[#C5CCD6] hover:bg-[#262C36]'
                        }`}
                      >
                        <button
                          onClick={() =>
                            setExpandedLibIds((prev) => ({ ...prev, [lib.id]: !prev[lib.id] }))
                          }
                          className="p-0.5 text-[#8B95A5] hover:text-white shrink-0"
                          title={isLibOpen ? 'Sbalit součástky' : 'Rozbalit součástky v knihovně'}
                        >
                          {isLibOpen ? (
                            <ChevronDown className="w-3 h-3" />
                          ) : (
                            <ChevronRight className="w-3 h-3" />
                          )}
                        </button>
                        <button
                          onClick={() => {
                            setSelection({ kind: 'library', id: lib.id });
                            setLibSearch('');
                          }}
                          onDoubleClick={() => onOpenLibraryEditor(lib.id)}
                          className="flex items-center gap-1.5 flex-1 min-w-0 text-left ml-0.5"
                        >
                          <FileCode2 className="w-3.5 h-3.5 text-[#8B95A5] shrink-0" />
                          <span className="truncate font-mono-cad">{lib.name}</span>
                          {!lib.builtIn && <span className="text-[10px] text-[#58A6FF] shrink-0">vlastní</span>}
                          <span className="text-[10px] text-[#64748B] shrink-0">({libDevices.length})</span>
                        </button>

                        {/* Classic Autodesk EAGLE Library Use Toggle (Green/Gray) */}
                        <button
                          onClick={() => onToggleLibrary(lib.id)}
                          title={lib.enabled ? 'Knihovna aktivní v ADD dialogu (kliknutím deaktivovat)' : 'Knihovna neaktivní (kliknutím aktivovat)'}
                          className="ml-1 px-1.5 py-0.5 rounded text-[10px] font-mono-cad shrink-0 border border-transparent hover:border-[#475569]"
                        >
                          <span className={lib.enabled ? 'text-emerald-400 font-semibold' : 'text-[#64748B]'}>
                            {lib.enabled ? 'USE' : 'OFF'}
                          </span>
                        </button>
                      </div>

                      {isLibOpen && (
                        <div className="pl-6 mt-0.5 space-y-0.5 border-l border-[#2B313C] ml-3">
                          {libDevices.map((ds) => {
                            const isDevSel = isSel && previewDevice?.name === ds.name;
                            return (
                              <button
                                key={ds.name}
                                onClick={() => {
                                  setSelection({ kind: 'library', id: lib.id });
                                  setSelectedDeviceName(ds.name);
                                }}
                                onDoubleClick={() => onOpenLibraryEditor(lib.id)}
                                className={`w-full flex items-center justify-between px-2 py-0.5 rounded text-left font-mono-cad text-[11px] transition-colors ${
                                  isDevSel
                                    ? 'bg-[#2E7DDF] text-white'
                                    : 'text-[#A5AEBD] hover:bg-[#262C36] hover:text-white'
                                }`}
                              >
                                <span className="truncate">{ds.name}</span>
                                {ds.gates && ds.gates.length > 1 && (
                                  <span className={`text-[9px] shrink-0 ml-1 ${isDevSel ? 'text-white/80' : 'text-amber-400'}`}>
                                    {ds.gates.length}G
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Git Repository Branch */}
          <div>
            <button
              onClick={() => setSelection({ kind: 'git' })}
              className={`w-full flex items-center gap-1.5 px-1.5 py-1.5 rounded font-semibold text-left transition-colors ${
                selection.kind === 'git' ? 'bg-[#2E7DDF]/25 text-white' : 'text-[#E6E9EF] hover:bg-[#262C36]'
              }`}
            >
              <GitBranch className="w-3.5 h-3.5 text-emerald-400" />
              <span>Git Sync &amp; Repozitář</span>
            </button>
          </div>

          {/* CAM Processor Branch */}
          <div>
            <button
              onClick={() => setSelection({ kind: 'cam' })}
              className={`w-full flex items-center gap-1.5 px-1.5 py-1.5 rounded font-semibold text-left transition-colors ${
                selection.kind === 'cam' ? 'bg-[#2E7DDF]/25 text-white' : 'text-[#E6E9EF] hover:bg-[#262C36]'
              }`}
            >
              <Wrench className="w-3.5 h-3.5 text-[#94A3B8]" />
              <span>CAM Jobs (Gerber / Excellon)</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Right Contextual Detail & Workspace Pane */}
      <main className="flex-1 min-w-0 overflow-y-auto p-6">
        {creatingProject ? (
          <form onSubmit={handleCreateSubmit} className="max-w-xl bg-[#20252E] border border-[#303744] rounded-lg p-6 space-y-4">
            <h2 className="font-display text-lg font-semibold text-white">Nový projekt Autodesk EAGLE</h2>
            <p className="text-sm text-[#9AA5B4]">
              Vytvoří spárovanou dvojici <span className="font-mono-cad text-[#E6E9EF]">.sch</span> a{' '}
              <span className="font-mono-cad text-[#E6E9EF]">.brd</span> s aktivní Forward/Back anotací.
            </p>
            <div className="space-y-3">
              <div>
                <label className="block text-xs text-[#9AA5B4] mb-1">Název projektu</label>
                <input
                  type="text"
                  required
                  value={newProjName}
                  onChange={(e) => setNewProjName(e.target.value)}
                  placeholder="např. STM32_MotorController"
                  className="w-full bg-[#15181E] border border-[#343B47] rounded px-3 py-2 text-sm text-white font-mono-cad focus:outline-none focus:border-[#2E7DDF]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#9AA5B4] mb-1">Technický popis</label>
                <input
                  type="text"
                  value={newProjDesc}
                  onChange={(e) => setNewProjDesc(e.target.value)}
                  placeholder="Dvouvrstvá řídicí deska s CAN-FD a USB-C"
                  className="w-full bg-[#15181E] border border-[#343B47] rounded px-3 py-2 text-sm text-white focus:outline-none focus:border-[#2E7DDF]"
                />
              </div>
            </div>
            <div className="flex items-center gap-3 pt-2">
              <button
                type="submit"
                className="px-4 py-2 bg-[#2E7DDF] hover:bg-[#3A8BEE] text-white text-xs font-medium rounded transition-colors"
              >
                Vytvořit projekt
              </button>
              <button
                type="button"
                onClick={() => setCreatingProject(false)}
                className="px-4 py-2 bg-[#2A303C] hover:bg-[#363E4D] text-[#C5CCD6] text-xs font-medium rounded transition-colors"
              >
                Zrušit
              </button>
            </div>
          </form>
        ) : selection.kind === 'project' ? (
          <div className="max-w-4xl space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-[#2B313C]">
              <div>
                <div className="text-xs text-[#8B95A5] mb-1">
                  Projekt EAGLE {currentProject.eagleVersion} · Forward/Back Annotation aktivní
                </div>
                <h1 className="font-display text-2xl font-bold text-white font-mono-cad">
                  {selectedCloudProj ? selectedCloudProj.name : currentProject.name}
                </h1>
                <p className="text-sm text-[#A5AEBD] mt-1">
                  {selectedCloudProj ? selectedCloudProj.description : currentProject.description}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {selectedCloudProj && selectedCloudProj.id !== currentProject.id ? (
                  <button
                    onClick={() => onOpenProject(selectedCloudProj.id)}
                    className="px-4 py-2 bg-[#2E7DDF] hover:bg-[#3A8BEE] text-white text-xs font-medium rounded transition-colors"
                  >
                    Načíst projekt do editoru
                  </button>
                ) : (
                  <>
                    <button
                      onClick={onSwitchToSchematic}
                      className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#2E7DDF] hover:bg-[#3A8BEE] text-white text-xs font-medium rounded transition-colors"
                    >
                      <Cpu className="w-3.5 h-3.5" />
                      Otevřít Schéma (.sch)
                    </button>
                    <button
                      onClick={onSwitchToBoard}
                      className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#252B36] hover:bg-[#303846] text-white text-xs font-medium rounded border border-[#384152] transition-colors"
                    >
                      <Layers className="w-3.5 h-3.5" />
                      Otevřít Desku (.brd)
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Project Metrics Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div className="bg-[#1F242D] border border-[#2E3440] rounded-lg p-4">
                <div className="text-xs text-[#8B95A5]">Součástky (Parts)</div>
                <div className="text-xl font-semibold text-white font-mono-cad mt-1">
                  {selectedCloudProj ? selectedCloudProj.partCount : currentProject.schematic.parts.length}
                </div>
              </div>
              <div className="bg-[#1F242D] border border-[#2E3440] rounded-lg p-4">
                <div className="text-xs text-[#8B95A5]">Sítě / Signály (Nets)</div>
                <div className="text-xl font-semibold text-white font-mono-cad mt-1">
                  {selectedCloudProj ? selectedCloudProj.netCount : currentProject.schematic.nets.length}
                </div>
              </div>
              <div className="bg-[#1F242D] border border-[#2E3440] rounded-lg p-4">
                <div className="text-xs text-[#8B95A5]">Rozměry DPS</div>
                <div className="text-xl font-semibold text-white font-mono-cad mt-1">
                  {currentProject.board.widthMm} × {currentProject.board.heightMm} mm
                </div>
              </div>
              <div className="bg-[#1F242D] border border-[#2E3440] rounded-lg p-4">
                <div className="text-xs text-[#8B95A5]">Git synchronizace</div>
                <div className="text-sm font-medium text-white font-mono-cad mt-2 truncate">
                  {gitConfig?.owner && gitConfig?.repo ? `${gitConfig.owner}/${gitConfig.repo}` : 'Nespárováno'}
                </div>
              </div>
            </div>

            {/* Prominent Native Autodesk EAGLE Upload Panel (Projects + Libraries) */}
            <div className="bg-[#1C222D] border border-dashed border-[#3B4A62] rounded-lg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-lg bg-[#2E7DDF]/15 border border-[#2E7DDF]/40 flex items-center justify-center shrink-0">
                  <FolderUp className="w-5 h-5 text-[#58A6FF]" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-white">
                    Nahrát vlastní projekty a knihovny z původního Autodesk EAGLE
                  </h2>
                  <p className="text-xs text-[#9AA5B4] mt-0.5">
                    Vyberte z disku soubory <span className="font-mono-cad text-[#E6E9EF]">.sch</span>,{' '}
                    <span className="font-mono-cad text-[#E6E9EF]">.brd</span>,{' '}
                    <span className="font-mono-cad text-[#E6E9EF]">.epf</span> nebo knihovny{' '}
                    <span className="font-mono-cad text-[#E6E9EF]">.lbr</span> — případně je sem přetáhněte myší.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  onClick={() => projectFilesInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#2E7DDF] hover:bg-[#3A8BEE] text-white text-xs font-medium rounded transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Nahrát projekt (.sch / .brd)
                </button>
                <button
                  onClick={() => libraryFilesInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#283040] hover:bg-[#333E52] border border-[#3E4C63] text-amber-300 text-xs font-medium rounded transition-colors"
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  Nahrát knihovny (.lbr)
                </button>
              </div>
            </div>

            {/* Project Files Table (Authentic EAGLE Project Directory View) */}
            <div className="bg-[#1F242D] border border-[#2E3440] rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-[#2E3440] flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#E6E9EF]">Soubory projektu (EAGLE 9.x XML)</span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={onQuickPushProjectToGit}
                    className="inline-flex items-center gap-1.5 px-3 py-1 bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-medium rounded transition-colors"
                  >
                    <GitBranch className="w-3.5 h-3.5" />
                    Nahrát projekt na Git
                  </button>
                  <button
                    onClick={onOpenCamModal}
                    className="inline-flex items-center gap-1.5 px-3 py-1 bg-[#2A303C] hover:bg-[#353D4B] text-[#E6E9EF] text-xs font-medium rounded transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    CAM / Export XML
                  </button>
                  {selectedCloudProj && isAuthenticated && (
                    <button
                      onClick={() => onDeleteProject(selectedCloudProj.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-red-950/60 hover:bg-red-900/70 text-red-300 text-xs rounded transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <table className="w-full text-xs">
                <thead className="bg-[#181C23] text-[#8B95A5]">
                  <tr>
                    <th className="text-left px-4 py-2 font-medium">Soubor</th>
                    <th className="text-left px-4 py-2 font-medium">Typ</th>
                    <th className="text-left px-4 py-2 font-medium">Stav</th>
                    <th className="text-right px-4 py-2 font-medium">Akce</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#2A303B]">
                  <tr className="hover:bg-[#252B36]/60">
                    <td className="px-4 py-2.5 font-mono-cad text-white">{currentProject.name}.sch</td>
                    <td className="px-4 py-2.5 text-[#9AA5B4]">EAGLE Schematic XML</td>
                    <td className="px-4 py-2.5 text-emerald-400">F/B Konzistentní</td>
                    <td className="px-4 py-2.5 text-right">
                      <button onClick={onSwitchToSchematic} className="text-[#58A6FF] hover:underline">
                        Otevřít
                      </button>
                    </td>
                  </tr>
                  <tr className="hover:bg-[#252B36]/60">
                    <td className="px-4 py-2.5 font-mono-cad text-white">{currentProject.name}.brd</td>
                    <td className="px-4 py-2.5 text-[#9AA5B4]">EAGLE 2-Layer Board XML</td>
                    <td className="px-4 py-2.5 text-emerald-400">F/B Konzistentní</td>
                    <td className="px-4 py-2.5 text-right">
                      <button onClick={onSwitchToBoard} className="text-[#58A6FF] hover:underline">
                        Otevřít
                      </button>
                    </td>
                  </tr>
                  <tr className="hover:bg-[#252B36]/60">
                    <td className="px-4 py-2.5 font-mono-cad text-white">eagle.epf</td>
                    <td className="px-4 py-2.5 text-[#9AA5B4]">EAGLE Project Configuration</td>
                    <td className="px-4 py-2.5 text-[#9AA5B4]">Připraveno k exportu</td>
                    <td className="px-4 py-2.5 text-right">
                      <button onClick={onOpenCamModal} className="text-[#58A6FF] hover:underline">
                        Exportovat
                      </button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        ) : selection.kind === 'library' && selectedLibrary ? (
          <div className="max-w-4xl space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-[#2B313C]">
              <div>
                <div className="text-xs text-[#8B95A5] mb-1">
                  {selectedLibrary.builtIn ? 'Vestavěná moderní knihovna EAGLE' : 'Uživatelská cloudová knihovna (.lbr)'}
                  {' · '}
                  {selectedLibrary.enabled ? 'Aktivní (USE)' : 'Neaktivní'}
                </div>
                <h1 className="font-display text-2xl font-bold text-white font-mono-cad">{selectedLibrary.name}</h1>
                <p className="text-sm text-[#A5AEBD] mt-1">{selectedLibrary.description}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => onOpenLibraryEditor(selectedLibrary.id)}
                  className="px-4 py-2 bg-[#2E7DDF] hover:bg-[#3A8BEE] text-white text-xs font-medium rounded transition-colors"
                >
                  Otevřít v Library Editoru
                </button>
                <button
                  onClick={() => libraryFilesInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#283040] hover:bg-[#333E52] border border-[#3E4C63] text-amber-300 text-xs font-medium rounded transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Nahrát vlastní .lbr
                </button>
                <button
                  onClick={() => onQuickPushLibraryToGit(selectedLibrary)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-medium rounded transition-colors"
                >
                  <GitBranch className="w-3.5 h-3.5" />
                  Nahrát knihovnu na Git
                </button>
                <button
                  onClick={() => onExportLibraryXml(selectedLibrary)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#262C36] hover:bg-[#323946] text-[#E6E9EF] text-xs font-medium rounded transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  Stáhnout .lbr
                </button>
                {!selectedLibrary.builtIn && (
                  <button
                    onClick={() => onDeleteLibrary(selectedLibrary.id)}
                    className="p-2 bg-red-950/60 hover:bg-red-900/70 text-red-300 rounded transition-colors"
                    title="Odstranit knihovnu"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Authentic Autodesk EAGLE Dual Preview (Symbol + Footprint) */}
            {previewDevice && (
              <div className="bg-[#1F242D] border border-[#2E3440] rounded-lg p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-mono-cad text-sm font-semibold text-white">{previewDevice.name}</div>
                    <div className="text-xs text-[#9AA5B4]">{previewDevice.description}</div>
                  </div>
                  <div className="flex items-center gap-3 text-[11px] font-mono-cad text-[#94A3B8]">
                    <span>Prefix: <strong className="text-white">{previewDevice.prefix}</strong></span>
                    {previewDevice.gates && previewDevice.gates.length > 1 && (
                      <span className="text-amber-300">{previewDevice.gates.length} brány (multi-gate)</span>
                    )}
                    {previewDevice.variants && previewDevice.variants.length > 1 && (
                      <span className="text-emerald-300">{previewDevice.variants.length} pouzdra</span>
                    )}
                    <span>Spojení: <strong className="text-white">{previewDevice.connects.length}</strong></span>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <div className="text-[11px] text-[#8B95A5] mb-1 font-mono-cad">
                      Symbol{previewDevice.gates && previewDevice.gates.length > 1 ? `y (${previewDevice.gates.map((g) => g.symbol).join(', ')})` : `: ${previewDevice.symbolName}`}
                    </div>
                    <canvas
                      ref={symPreviewRef}
                      width={420}
                      height={200}
                      className="w-full h-[200px] rounded border border-[#2E3440]"
                    />
                  </div>
                  <div>
                    <div className="text-[11px] text-[#8B95A5] mb-1 font-mono-cad">
                      Footprint (Package): {previewDevice.packageName || 'Bez pouzdra'}
                    </div>
                    <canvas
                      ref={pkgPreviewRef}
                      width={420}
                      height={200}
                      className="w-full h-[200px] rounded border border-[#2E3440]"
                    />
                  </div>
                </div>
              </div>
            )}

            <div className="bg-[#1F242D] border border-[#2E3440] rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-[#2E3440] flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#E6E9EF]">
                  Součástky (Devicesets) v knihovně ({sortedLibraryDevices.length}
                  {libSearch.trim() ? ` / ${Object.keys(selectedLibrary.devicesets).length}` : ''})
                </span>
                <div className="relative w-64 max-w-full">
                  <Search className="w-3.5 h-3.5 text-[#8B95A5] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={libSearch}
                    onChange={(e) => setLibSearch(e.target.value)}
                    placeholder="Filtrovat součástky..."
                    className="w-full bg-[#15181E] border border-[#343B47] rounded pl-8 pr-2.5 py-1 text-xs text-white focus:outline-none focus:border-[#2E7DDF]"
                  />
                </div>
              </div>
              <div className="max-h-[420px] overflow-y-auto">
                <table className="w-full text-xs">
                  <thead className="bg-[#181C23] text-[#8B95A5] sticky top-0 z-10">
                    <tr>
                      <th className="text-left px-4 py-2 font-medium">Device</th>
                      <th className="text-left px-4 py-2 font-medium">Prefix</th>
                      <th className="text-left px-4 py-2 font-medium">Symbol / Brány</th>
                      <th className="text-left px-4 py-2 font-medium">Footprint (Package)</th>
                      <th className="text-left px-4 py-2 font-medium">Popis</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#2A303B]">
                    {sortedLibraryDevices.map((ds) => {
                      const isRowSel = previewDevice?.name === ds.name;
                      const gateCount = ds.gates?.length || 1;
                      return (
                        <tr
                          key={ds.name}
                          onClick={() => setSelectedDeviceName(ds.name)}
                          onDoubleClick={() => onOpenLibraryEditor(selectedLibrary.id)}
                          className={`cursor-pointer transition-colors ${
                            isRowSel ? 'bg-[#2E7DDF]/25' : 'hover:bg-[#252B36]/60'
                          }`}
                        >
                          <td className="px-4 py-2 font-mono-cad text-white font-medium">{ds.name}</td>
                          <td className="px-4 py-2 font-mono-cad text-[#9AA5B4]">{ds.prefix}</td>
                          <td className="px-4 py-2 font-mono-cad text-red-300">
                            {ds.symbolName}
                            {gateCount > 1 && (
                              <span className="ml-1.5 text-[10px] text-amber-300">({gateCount}× gate)</span>
                            )}
                          </td>
                          <td className="px-4 py-2 font-mono-cad text-emerald-300">
                            {ds.packageName || '—'}
                            {ds.variants && ds.variants.length > 1 && (
                              <span className="ml-1.5 text-[10px] text-[#8B95A5]">(+{ds.variants.length - 1})</span>
                            )}
                          </td>
                          <td className="px-4 py-2 text-[#A5AEBD] max-w-[260px] truncate">{ds.description}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Quick Upload Strip for Additional .lbr Libraries */}
            <div className="bg-[#1C222D] border border-dashed border-[#3B4A62] rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-[#A5AEBD]">
                Máte vlastní knihovny z původního Autodesk EAGLE (<span className="font-mono-cad text-white">.lbr</span>)? Nahrajte je přímo do cloudu nebo je přetáhněte do tohoto okna.
              </div>
              <button
                onClick={() => libraryFilesInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#2E7DDF] hover:bg-[#3A8BEE] text-white text-xs font-medium rounded transition-colors shrink-0"
              >
                <Upload className="w-3.5 h-3.5" />
                Vybrat .lbr z disku
              </button>
            </div>
          </div>
        ) : selection.kind === 'git' ? (
          <div className="max-w-3xl space-y-5">
            <h1 className="font-display text-2xl font-bold text-white">Git Synchronizace projektů a knihoven</h1>
            <p className="text-sm text-[#A5AEBD]">
              Každý uživatel má vlastní izolované nastavení Gitu (GitHub, GitLab, Gitea/Forgejo nebo vlastní server) pro obousměrnou synchronizaci všech EAGLE projektů (<span className="font-mono-cad">.sch</span>, <span className="font-mono-cad">.brd</span>, <span className="font-mono-cad">.epf</span>) i uživatelských knihoven (<span className="font-mono-cad">libraries/*.lbr</span>) mezi zařízeními.
            </p>
            <div className="bg-[#1F242D] border border-[#2E3440] rounded-lg p-5 space-y-3">
              <div className="text-xs text-[#8B95A5]">Aktuálně spárovaný repozitář</div>
              <div className="font-mono-cad text-base text-white">
                {gitConfig?.owner && gitConfig?.repo
                  ? `${gitConfig.provider ? `${gitConfig.provider.toUpperCase()} · ` : ''}${gitConfig.owner}/${gitConfig.repo} (${gitConfig.branch})`
                  : 'Zatím není spárován žádný repozitář'}
              </div>
              <div className="flex items-center gap-3 pt-2">
                <button
                  onClick={() => onOpenGitModal('projects')}
                  className="px-4 py-2 bg-[#2E7DDF] hover:bg-[#3A8BEE] text-white text-xs font-medium rounded transition-colors"
                >
                  Otevřít moje nastavení Gitu a synchronizaci
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="max-w-3xl space-y-5">
            <h1 className="font-display text-2xl font-bold text-white">CAM Processor &amp; Výrobní podklady</h1>
            <p className="text-sm text-[#A5AEBD]">
              Generujte výrobní podklady Gerber RS-274X (.GTL, .GBL, .GTO, .GKO), vrtací soubor Excellon (.DRL), rozpisku BOM (.CSV) a nativní EAGLE XML soubory pro JLCPCB, PCBWay nebo Eurocircuits.
            </p>
            <button
              onClick={onOpenCamModal}
              className="px-4 py-2 bg-[#2E7DDF] hover:bg-[#3A8BEE] text-white text-xs font-medium rounded transition-colors"
            >
              Spustit CAM Processor
            </button>
          </div>
        )}
      </main>
    </div>
  );
};
