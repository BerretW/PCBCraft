import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Cloud,
  Download,
  GitBranch,
  Grid3X3,
  Hand,
  LogIn,
  LogOut,
  Redo2,
  Save,
  ScanSearch,
  Terminal,
  Undo2,
  ZoomIn,
  ZoomOut,
  Maximize2,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type { EagleProject, EditorMode, GitRepoConfig } from '../types/eagle';

interface TopBarProps {
  mode: EditorMode;
  onChangeMode: (mode: EditorMode) => void;
  project: EagleProject;
  user: User | null;
  cloudSyncState: 'local' | 'saving' | 'synced' | 'error';
  gitConfig: GitRepoConfig | null;
  cursorCoords: { x: number; y: number };
  altPressed: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onOpenGridDialog: () => void;
  onOpenLayerDialog: () => void;
  onOpenDrcDialog: () => void;
  onOpenNetClasses: () => void;
  onRunErc: () => void;
  onRunRatsnest: () => void;
  onRunAutorouter: () => void;
  onRipupAll: () => void;
  onOpenAddDialog: () => void;
  onZoomAction: (action: 'in' | 'out' | 'fit') => void;
  activeNavTool?: 'pan' | 'zoom' | null;
  onSelectNavTool?: (tool: 'pan' | 'zoom') => void;
  onExecuteCommand: (cmd: string) => void;
  onManualSave: () => void;
  onOpenGitModal: () => void;
  onOpenCamModal: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
}

type MenuKey = 'file' | 'edit' | 'view' | 'tools' | 'library' | null;

export const TopBar: React.FC<TopBarProps> = ({
  mode,
  onChangeMode,
  project,
  user,
  cloudSyncState,
  gitConfig,
  cursorCoords,
  altPressed,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onOpenGridDialog,
  onOpenLayerDialog,
  onOpenDrcDialog,
  onOpenNetClasses,
  onRunErc,
  onRunRatsnest,
  onRunAutorouter,
  onRipupAll,
  onOpenAddDialog,
  onZoomAction,
  activeNavTool,
  onSelectNavTool,
  onExecuteCommand,
  onManualSave,
  onOpenGitModal,
  onOpenCamModal,
  onSignIn,
  onSignOut,
}) => {
  const [cmdInput, setCmdInput] = useState('');
  const [openMenu, setOpenMenu] = useState<MenuKey>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    window.addEventListener('mousedown', onDocClick);
    return () => window.removeEventListener('mousedown', onDocClick);
  }, []);

  const handleCmdSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!cmdInput.trim()) return;
    onExecuteCommand(cmdInput.trim());
    setCmdInput('');
  };

  const activeGrid = mode === 'board' ? project.board.grid : project.schematic.grid;
  const formatCoord = (mm: number) => {
    if (activeGrid.unit === 'inch') return (mm / 25.4).toFixed(3);
    if (activeGrid.unit === 'mil') return (mm / 0.0254).toFixed(1);
    return mm.toFixed(2);
  };

  const runMenuAction = (fn: () => void) => {
    setOpenMenu(null);
    fn();
  };

  return (
    <div className="shrink-0 select-none">
      {/* Primary Top Bar: Clean 3-Zone Contract */}
      <header className="h-11 bg-[#14171D] border-b border-[#2A303B] px-4 flex items-center justify-between gap-8">
        <button
          onClick={() => onChangeMode('control-panel')}
          className="font-display text-sm font-bold tracking-tight text-white whitespace-nowrap shrink-0 hover:text-[#58A6FF] transition-colors"
        >
          EAGLE Cloud
        </button>

        <nav className="flex items-center gap-6 text-xs font-medium overflow-x-auto">
          {(
            [
              { id: 'control-panel', label: 'Control Panel' },
              { id: 'schematic', label: 'Schematic' },
              { id: 'board', label: 'Board' },
              { id: 'library', label: 'Library' },
            ] as { id: EditorMode; label: string }[]
          ).map((item) => (
            <button
              key={item.id}
              onClick={() => onChangeMode(item.id)}
              className={`py-3 border-b-2 whitespace-nowrap shrink-0 transition-colors ${
                mode === item.id
                  ? 'border-[#2E7DDF] text-white'
                  : 'border-transparent text-[#94A3B8] hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          {user ? (
            <div className="flex items-center gap-3 text-xs">
              <span className="hidden lg:inline text-[#94A3B8] truncate max-w-[160px] font-mono-cad">
                {user.displayName || user.email}
              </span>
              <button
                onClick={onSignOut}
                className="inline-flex items-center gap-1.5 px-3 py-1 bg-[#222731] hover:bg-[#2E3543] text-[#E6E9EF] rounded text-xs font-medium whitespace-nowrap shrink-0 transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
                Odhlásit
              </button>
            </div>
          ) : (
            <button
              onClick={onSignIn}
              className="inline-flex items-center gap-1.5 px-3.5 py-1 bg-[#2E7DDF] hover:bg-[#3A8BEE] text-white rounded text-xs font-medium whitespace-nowrap shrink-0 transition-colors"
            >
              <LogIn className="w-3.5 h-3.5" />
              Přihlásit se
            </button>
          )}
        </div>
      </header>

      {/* Authentic Autodesk EAGLE Classic Desktop Menu Bar (File, Edit, View, Tools, Library) */}
      <div
        ref={menuRef}
        className="h-7 bg-[#1A1E26] border-b border-[#282E3A] px-2 flex items-center justify-between text-[11px] relative z-30"
      >
        <div className="flex items-center gap-0.5">
          {/* FILE */}
          <div className="relative">
            <button
              onClick={() => setOpenMenu(openMenu === 'file' ? null : 'file')}
              className={`px-2.5 py-1 rounded-xs transition-colors ${
                openMenu === 'file' ? 'bg-[#2E7DDF] text-white' : 'text-[#C5CCD6] hover:bg-[#282F3B] hover:text-white'
              }`}
            >
              File
            </button>
            {openMenu === 'file' && (
              <div className="absolute left-0 top-full mt-0.5 w-56 bg-[#1E222A] border border-[#363E4D] rounded shadow-xl py-1 text-xs">
                <button onClick={() => runMenuAction(() => onChangeMode('control-panel'))} className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white flex justify-between">
                  <span>Control Panel / Nový projekt</span>
                </button>
                <button onClick={() => runMenuAction(onManualSave)} className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white flex justify-between">
                  <span>Save to Cloud</span><span className="text-[#8B95A5] font-mono-cad">Ctrl+S</span>
                </button>
                <div className="h-px bg-[#2E3440] my-1" />
                <button onClick={() => runMenuAction(onOpenGitModal)} className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white">
                  Git Sync (Push / Pull)...
                </button>
                <button onClick={() => runMenuAction(onOpenCamModal)} className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white">
                  CAM Processor / Export XML...
                </button>
              </div>
            )}
          </div>

          {/* EDIT */}
          <div className="relative">
            <button
              onClick={() => setOpenMenu(openMenu === 'edit' ? null : 'edit')}
              className={`px-2.5 py-1 rounded-xs transition-colors ${
                openMenu === 'edit' ? 'bg-[#2E7DDF] text-white' : 'text-[#C5CCD6] hover:bg-[#282F3B] hover:text-white'
              }`}
            >
              Edit
            </button>
            {openMenu === 'edit' && (
              <div className="absolute left-0 top-full mt-0.5 w-52 bg-[#1E222A] border border-[#363E4D] rounded shadow-xl py-1 text-xs">
                <button onClick={() => runMenuAction(onUndo)} disabled={!canUndo} className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white disabled:opacity-40 flex justify-between">
                  <span>Undo</span><span className="text-[#8B95A5] font-mono-cad">Ctrl+Z</span>
                </button>
                <button onClick={() => runMenuAction(onRedo)} disabled={!canRedo} className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white disabled:opacity-40 flex justify-between">
                  <span>Redo</span><span className="text-[#8B95A5] font-mono-cad">Ctrl+Y</span>
                </button>
                <div className="h-px bg-[#2E3440] my-1" />
                <button onClick={() => runMenuAction(() => onExecuteCommand('GROUP'))} className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white flex justify-between">
                  <span>Group Selection</span><span className="text-[#8B95A5] font-mono-cad">G</span>
                </button>
                <button onClick={() => runMenuAction(() => onExecuteCommand('MOVE'))} className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white flex justify-between">
                  <span>Move</span><span className="text-[#8B95A5] font-mono-cad">M</span>
                </button>
                <button onClick={() => runMenuAction(() => onExecuteCommand('ROTATE'))} className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white flex justify-between">
                  <span>Rotate</span><span className="text-[#8B95A5] font-mono-cad">R</span>
                </button>
                <button onClick={() => runMenuAction(() => onExecuteCommand('MIRROR'))} className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white flex justify-between">
                  <span>Mirror</span><span className="text-[#8B95A5] font-mono-cad">F</span>
                </button>
                <button onClick={() => runMenuAction(() => onExecuteCommand('DELETE'))} className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white flex justify-between">
                  <span>Delete</span><span className="text-[#8B95A5] font-mono-cad">D</span>
                </button>
                <div className="h-px bg-[#2E3440] my-1" />
                <button onClick={() => runMenuAction(onOpenNetClasses)} className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white flex justify-between">
                  <span>Net Classes &amp; Diff Pairs...</span><span className="text-[#8B95A5] font-mono-cad">CLASS</span>
                </button>
              </div>
            )}
          </div>

          {/* VIEW */}
          <div className="relative">
            <button
              onClick={() => setOpenMenu(openMenu === 'view' ? null : 'view')}
              className={`px-2.5 py-1 rounded-xs transition-colors ${
                openMenu === 'view' ? 'bg-[#2E7DDF] text-white' : 'text-[#C5CCD6] hover:bg-[#282F3B] hover:text-white'
              }`}
            >
              View
            </button>
            {openMenu === 'view' && (
              <div className="absolute left-0 top-full mt-0.5 w-56 bg-[#1E222A] border border-[#363E4D] rounded shadow-xl py-1 text-xs">
                <button onClick={() => runMenuAction(onOpenGridDialog)} className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white flex justify-between">
                  <span>Grid Settings...</span><span className="text-[#8B95A5] font-mono-cad">F6</span>
                </button>
                <button onClick={() => runMenuAction(onOpenLayerDialog)} className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white">
                  Layer Settings (DISPLAY)...
                </button>
                <div className="h-px bg-[#2E3440] my-1" />
                <button onClick={() => runMenuAction(() => onZoomAction('fit'))} className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white flex justify-between">
                  <span>Zoom to Fit</span><span className="text-[#8B95A5] font-mono-cad">F2</span>
                </button>
                <button onClick={() => runMenuAction(() => onZoomAction('in'))} className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white flex justify-between">
                  <span>Zoom In</span><span className="text-[#8B95A5] font-mono-cad">F3</span>
                </button>
                <button onClick={() => runMenuAction(() => onZoomAction('out'))} className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white flex justify-between">
                  <span>Zoom Out</span><span className="text-[#8B95A5] font-mono-cad">F4</span>
                </button>
                {onSelectNavTool && (
                  <>
                    <div className="h-px bg-[#2E3440] my-1" />
                    <button onClick={() => runMenuAction(() => onSelectNavTool('pan'))} className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white flex justify-between">
                      <span>Ručička (Posun pohledu)</span><span className="text-[#8B95A5] font-mono-cad">Q</span>
                    </button>
                    <button onClick={() => runMenuAction(() => onSelectNavTool('zoom'))} className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white flex justify-between">
                      <span>Lupa — Přiblížit oblast</span><span className="text-[#8B95A5] font-mono-cad">Z</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          {/* TOOLS */}
          <div className="relative">
            <button
              onClick={() => setOpenMenu(openMenu === 'tools' ? null : 'tools')}
              className={`px-2.5 py-1 rounded-xs transition-colors ${
                openMenu === 'tools' ? 'bg-[#2E7DDF] text-white' : 'text-[#C5CCD6] hover:bg-[#282F3B] hover:text-white'
              }`}
            >
              Tools
            </button>
            {openMenu === 'tools' && (
              <div className="absolute left-0 top-full mt-0.5 w-60 bg-[#1E222A] border border-[#363E4D] rounded shadow-xl py-1 text-xs">
                <button onClick={() => runMenuAction(onRunErc)} className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white">
                  ERC — Electrical Rule Check
                </button>
                <button onClick={() => runMenuAction(onOpenDrcDialog)} className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white">
                  DRC — Design Rules &amp; Rozměry...
                </button>
                <button onClick={() => runMenuAction(onOpenNetClasses)} className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white">
                  Net Classes &amp; Diff Pairs (CLASS)...
                </button>
                <div className="h-px bg-[#2E3440] my-1" />
                <button onClick={() => runMenuAction(onRunRatsnest)} className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white">
                  Ratsnest (Přepočítat airwires)
                </button>
                <button onClick={() => runMenuAction(onRunAutorouter)} className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white">
                  AutoRouter (2-Layer Top/Bot)
                </button>
                <button onClick={() => runMenuAction(onRipupAll)} className="w-full px-3 py-1.5 text-left hover:bg-red-700 hover:text-white text-red-300">
                  Ripup All Traces (RIPUP ;)
                </button>
              </div>
            )}
          </div>

          {/* LIBRARY */}
          <div className="relative">
            <button
              onClick={() => setOpenMenu(openMenu === 'library' ? null : 'library')}
              className={`px-2.5 py-1 rounded-xs transition-colors ${
                openMenu === 'library' ? 'bg-[#2E7DDF] text-white' : 'text-[#C5CCD6] hover:bg-[#282F3B] hover:text-white'
              }`}
            >
              Library
            </button>
            {openMenu === 'library' && (
              <div className="absolute left-0 top-full mt-0.5 w-56 bg-[#1E222A] border border-[#363E4D] rounded shadow-xl py-1 text-xs">
                <button onClick={() => runMenuAction(onOpenAddDialog)} className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white flex justify-between">
                  <span>Add Part...</span><span className="text-[#8B95A5] font-mono-cad">A</span>
                </button>
                <button onClick={() => runMenuAction(() => onChangeMode('library'))} className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white">
                  Open Library Editor (.lbr)
                </button>
                <button onClick={() => runMenuAction(onOpenGitModal)} className="w-full px-3 py-1.5 text-left hover:bg-[#2E7DDF] hover:text-white">
                  Nahrát / Stáhnout knihovny z Gitu...
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Right side of menu bar: active file & F/B annotation status */}
        <div className="hidden sm:flex items-center gap-3 text-[#8B95A5] font-mono-cad pr-2">
          <span>{project.name}.{mode === 'board' ? 'brd' : 'sch'}</span>
          <span>·</span>
          <span className="text-emerald-400">F/B Sync Active</span>
        </div>
      </div>

      {/* Authentic EAGLE Action Toolbar + Command Line */}
      <div className="h-9 bg-[#1B1F27] border-b border-[#2E3440] px-2.5 flex items-center justify-between gap-2.5 text-xs">
        <div className="flex items-center gap-1 shrink-0">
          <button
            onClick={onUndo}
            disabled={!canUndo}
            title="Undo (Ctrl+Z)"
            className="p-1.5 rounded text-[#C5CCD6] hover:bg-[#2A303C] disabled:opacity-35 transition-colors"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onRedo}
            disabled={!canRedo}
            title="Redo (Ctrl+Y)"
            className="p-1.5 rounded text-[#C5CCD6] hover:bg-[#2A303C] disabled:opacity-35 transition-colors"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>

          <div className="h-4 w-px bg-[#2E3440] mx-0.5" />

          <button
            onClick={() => onChangeMode(mode === 'board' ? 'schematic' : 'board')}
            title="Přepnout Schéma ↔ Deska (SCH/BRD)"
            className="inline-flex items-center gap-1 px-2 py-1 bg-[#252B36] hover:bg-[#313947] border border-[#384152] text-white rounded font-mono-cad whitespace-nowrap transition-colors"
          >
            <ArrowLeftRight className="w-3.5 h-3.5 text-[#58A6FF]" />
            {mode === 'board' ? 'SCH' : 'BRD'}
          </button>

          {(mode === 'schematic' || mode === 'board') && (
            <>
              <div className="h-4 w-px bg-[#2E3440] mx-0.5" />
              <button
                onClick={onOpenGridDialog}
                title="Grid Settings (F6) — držte Alt pro jemnou mřížku"
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#222731] hover:bg-[#2E3543] text-[#E6E9EF] font-mono-cad text-[11px] whitespace-nowrap transition-colors"
              >
                <Grid3X3 className={`w-3.5 h-3.5 ${activeGrid.display ? 'text-[#58A6FF]' : 'text-[#64748B]'}`} />
                <span>
                  {altPressed
                    ? `ALT ${Number((activeGrid.altDistance || 0).toFixed(4))}`
                    : Number((activeGrid.distance || 0).toFixed(4))}{' '}
                  mm
                </span>
              </button>

              <button onClick={() => onZoomAction('fit')} title="Zoom Fit (F2)" className="p-1.5 rounded text-[#C5CCD6] hover:bg-[#2A303C]">
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
              <button onClick={() => onZoomAction('in')} title="Zoom In (F3)" className="p-1.5 rounded text-[#C5CCD6] hover:bg-[#2A303C]">
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button onClick={() => onZoomAction('out')} title="Zoom Out (F4)" className="p-1.5 rounded text-[#C5CCD6] hover:bg-[#2A303C]">
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              {onSelectNavTool && (
                <>
                  <button
                    onClick={() => onSelectNavTool('zoom')}
                    title="Lupa — Označit oblast pro přiblížení na celé okno (Z)"
                    className={`p-1.5 rounded transition-colors ${
                      activeNavTool === 'zoom'
                        ? 'bg-[#2E7DDF] text-white'
                        : 'text-[#C5CCD6] hover:bg-[#2A303C] hover:text-white'
                    }`}
                  >
                    <ScanSearch className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => onSelectNavTool('pan')}
                    title="Ručička — Posun pohledu tažením myší / touchpadem (Q)"
                    className={`p-1.5 rounded transition-colors ${
                      activeNavTool === 'pan'
                        ? 'bg-[#2E7DDF] text-white'
                        : 'text-[#C5CCD6] hover:bg-[#2A303C] hover:text-white'
                    }`}
                  >
                    <Hand className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </>
          )}
        </div>

        {/* Center: Authentic Autodesk EAGLE Command Line */}
        <form onSubmit={handleCmdSubmit} className="flex-1 max-w-md hidden md:flex items-center">
          <div className="relative w-full">
            <Terminal className="w-3.5 h-3.5 text-[#8B95A5] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={cmdInput}
              onChange={(e) => setCmdInput(e.target.value)}
              placeholder="CMD: ADD, GROUP, MOVE, NET, ROUTE, CLASS, POLYGON, AUTO, DRC, GRID..."
              className="w-full bg-[#12151B] border border-[#303744] focus:border-[#2E7DDF] rounded pl-8 pr-3 py-1 text-xs text-white font-mono-cad placeholder:text-[#64748B] focus:outline-none"
            />
          </div>
        </form>

        {/* Right: Coordinates, Save, Git, CAM */}
        <div className="flex items-center gap-1.5 shrink-0">
          {(mode === 'schematic' || mode === 'board') && (
            <div
              className={`hidden xl:block font-mono-cad text-[11px] px-2 py-1 rounded border whitespace-nowrap ${
                altPressed
                  ? 'bg-amber-950/40 border-amber-600/60 text-amber-300'
                  : 'bg-[#14171D] border-[#2C323E] text-[#A5AEBD]'
              }`}
            >
              ({formatCoord(cursorCoords.x)} {formatCoord(cursorCoords.y)}) {activeGrid.unit}
            </div>
          )}

          <button
            onClick={onManualSave}
            title="Uložit do cloudu (Ctrl+S)"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-[#252B36] hover:bg-[#313947] text-[#E6E9EF] rounded whitespace-nowrap transition-colors"
          >
            {cloudSyncState === 'synced' ? (
              <Cloud className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Save className="w-3.5 h-3.5 text-[#58A6FF]" />
            )}
            <span className="hidden sm:inline">
              {cloudSyncState === 'saving'
                ? 'Ukládám...'
                : cloudSyncState === 'synced'
                ? 'Cloud OK'
                : 'Uložit'}
            </span>
          </button>

          <button
            onClick={onOpenGitModal}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-emerald-800/80 hover:bg-emerald-700 text-white rounded whitespace-nowrap transition-colors"
          >
            <GitBranch className="w-3.5 h-3.5" />
            <span>{gitConfig?.repo ? gitConfig.repo : 'Git Sync'}</span>
          </button>

          <button
            onClick={onOpenCamModal}
            className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#252B36] hover:bg-[#313947] text-[#E6E9EF] rounded whitespace-nowrap transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">CAM</span>
          </button>
        </div>
      </div>
    </div>
  );
};
