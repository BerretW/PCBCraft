import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { resolveDeviceVariant } from './engine/deviceVariants';
import { createCustomFootprintLibrary } from './engine/customFootprints';
import { FootprintDialog, type FootprintRequest } from './components/FootprintDialog';
import { PolygonDialog, type PolygonTarget } from './components/PolygonDialog';
import { ViaDialog, type ViaTarget } from './components/ViaDialog';
import { validateVia } from './engine/copperPour';
import { analyzeBoardInWorker, type BoardAnalysisResult } from './engine/boardAnalysis';
import { boardPrimitiveLayer, transformBoardPrimitives, type BoardPrimitiveRef } from './engine/boardInteraction';
import { findViaRoutingRegion, isLimitsLayer, regionalMinWidth } from './engine/routingRegions';
import { AuthDialog } from './components/AuthDialog';
import { ShareProjectDialog } from './components/ShareProjectDialog';
import { STANDARD_EAGLE_LIBRARIES } from './data/standardLibraries';
import { createSampleProject, SAMPLE_PROJECT_TEMPLATES } from './data/sampleProject';
import {
  findPackage,
  findDeviceSet,
  mergePlacementLibraries,
  collectBoardRestrictZones,
  findTraceRestrictZone,
  findViaRestrictZone,
  getDefaultElementAttributeTemplates,
  getNextPartName,
  moveBoardGroupContinuous,
  moveSchematicGroupContinuous,
  resizeBoardOutline,
  runDrc,
  runErc,
  syncSchematicToBoard,
  transformPoint,
  type BoardExtraGroupMoves,
  type SchematicExtraGroupMoves,
} from './engine/eagleCadOps';
import { runSmartAutorouterAsync } from './engine/smartAutorouter';
import {
  decodeEagleFileBuffer,
  parseBoardXml,
  parseLibraryXml,
  parseSchematicXml,
  serializeBoardToXml,
  serializeLibraryToXml,
  serializeProjectEpf,
  serializeSchematicToXml,
} from './engine/eagleXml';
import { resolveSignalRules } from './engine/netRules';
import { parseEagleDruFile, parseLayerSetupLayers } from './engine/eagleDru';
import {
  deleteCloudLibrary,
  deleteProjectFromCloud,
  deleteUserGitCredentials,
  getDeviceId,
  getUserGitCredentials,
  loadProjectFromCloud,
  saveLibraryToCloud,
  saveProjectToCloud,
  saveUserGitConfig,
  saveUserGitCredentials,
  signOutUser,
  subscribeProjectFiles,
  subscribeUserGitConfig,
  subscribeUserLibraries,
  subscribeUserProjects,
  toggleCloudLibraryEnabled,
  updateProjectGitMeta,
  type AuthUser,
  type CloudProjectMeta,
} from './services/backend';
import {
  checkRemoteHead,
  connectGitWithToken,
  disconnectGit,
  getGitAuthStatus,
  pullFilesFromGit,
  pushFilesToGit,
} from './services/gitSync';
import {
  BUILTIN_BOARD_LAYER_PRESETS,
  getCopperLayerName,
  loadCustomLayerPresets,
  saveCustomLayerPresets,
} from './engine/boardLayerOps';
import { applyHandDrawnStyleToBoard, type CurvedSegmentSpec } from './engine/handDrawnTraces';
import {
  STANDARD_EAGLE_LAYERS,
  type BoardLayerPreset,
  type BoardTool,
  type EagleConnect,
  type EagleDeviceSet,
  type EagleDifferentialPair,
  type EagleDrcSettings,
  type EagleGrid,
  type EagleLayer,
  type EagleLibrary,
  type EagleNetClass,
  type EagleNetRuleOverride,
  type EaglePackage,
  type EaglePartAttachment,
  type EaglePolygonConfig,
  type EagleProject,
  type EagleRouteConfig,
  type EagleSheetMeta,
  type EagleText,
  type EditorMode,
  type GitProvider,
  type GitRepoConfig,
  type RuleViolation,
  type SchematicTool,
  type SelectedBoardText,
  type SelectedBoardTrace,
  type SelectedSchematicWire,
} from './types/eagle';
import { TopBar } from './components/TopBar';
import { ControlPanel } from './components/ControlPanel';
import { SchematicCanvas } from './components/SchematicCanvas';
import { BoardCanvas } from './components/BoardCanvas';
import { LibraryEditor } from './components/LibraryEditor';
import { InspectorPanel } from './components/InspectorPanel';
import { AddPartDialog } from './components/AddPartDialog';
import { GitSyncModal } from './components/GitSyncModal';
import { CamExportModal } from './components/CamExportModal';
import { LayerDialog } from './components/LayerDialog';
import { GridDialog } from './components/GridDialog';
import { DrcDialog } from './components/DrcDialog';
import { AutorouterModal } from './components/AutorouterModal';
import { NetClassesModal } from './components/NetClassesModal';
import { RichTextModal, type RichTextFormValues } from './components/RichTextModal';
import { InvokeGateModal } from './components/InvokeGateModal';
import { PartAttachmentModal } from './components/PartAttachmentModal';

interface PromptDialogState {
  title: string;
  label: string;
  initialValue: string;
  onConfirm: (value: string) => void;
}

function createEmptySchematic(name: string): EagleProject['schematic'] {
  return {
    grid: { distance: 2.54, unit: 'mm', display: true, style: 'lines', multiple: 1, altDistance: 1.27 },
    sheets: [{ number: 1, description: 'Hlavní zapojení' }],
    parts: [],
    instances: [],
    nets: [],
    plainWires: [
      { id: 'f1', x1: -10, y1: -50, x2: 145, y2: -50, width: 0.254, layer: 94 },
      { id: 'f2', x1: 145, y1: -50, x2: 145, y2: 55, width: 0.254, layer: 94 },
      { id: 'f3', x1: 145, y1: 55, x2: -10, y2: 55, width: 0.254, layer: 94 },
      { id: 'f4', x1: -10, y1: 55, x2: -10, y2: -50, width: 0.254, layer: 94 },
    ],
    plainTexts: [{ id: 't1', x: 95, y: -46, size: 2.2, layer: 94, value: (name || 'DESIGN').toUpperCase() }],
  };
}

function createEmptyBoard(widthMm = 60, heightMm = 40): EagleProject['board'] {
  return {
    grid: { distance: 1.27, unit: 'mm', display: true, style: 'lines', multiple: 1, altDistance: 0.254 },
    widthMm,
    heightMm,
    plainWires: [
      { id: 'd1', x1: 0, y1: 0, x2: widthMm, y2: 0, width: 0.15, layer: 20 },
      { id: 'd2', x1: widthMm, y1: 0, x2: widthMm, y2: heightMm, width: 0.15, layer: 20 },
      { id: 'd3', x1: widthMm, y1: heightMm, x2: 0, y2: heightMm, width: 0.15, layer: 20 },
      { id: 'd4', x1: 0, y1: heightMm, x2: 0, y2: 0, width: 0.15, layer: 20 },
    ],
    plainTexts: [],
    holes: [],
    elements: [],
    signals: [],
    drc: { minClearanceMm: 0.2, minTraceWidthMm: 0.15, minDrillMm: 0.3, boardEdgeClearanceMm: 0.5 },
  };
}

export default function App({ initialUser }: { initialUser: AuthUser }) {
  // Authentication & Cloud State
  const [user, setUser] = useState<AuthUser | null>(initialUser);
  const [cloudProjects, setCloudProjects] = useState<CloudProjectMeta[]>([]);
  const [cloudLibraries, setCloudLibraries] = useState<EagleLibrary[]>([]);
  const [projectEmbeddedLibraries, setProjectEmbeddedLibraries] = useState<EagleLibrary[]>([]);
  const [builtInLibraries, setBuiltInLibraries] = useState<EagleLibrary[]>(STANDARD_EAGLE_LIBRARIES);
  const [gitConfig, setGitConfig] = useState<GitRepoConfig | null>(null);
  const [cloudSyncState, setCloudSyncState] = useState<'local' | 'saving' | 'synced' | 'error'>('local');
  const [projectLoadingName, setProjectLoadingName] = useState<string | null>(null);
  const openRequestSeqRef = useRef<number>(0);

  // Active CAD Project & Undo/Redo Stack
  const [project, setProject] = useState<EagleProject>(() => createSampleProject());
  const [historyPast, setHistoryPast] = useState<EagleProject[]>([]);
  const [historyFuture, setHistoryFuture] = useState<EagleProject[]>([]);
  const [ratsnestAnalysis, setRatsnestAnalysis] = useState<{
    project: EagleProject;
    libraries: EagleLibrary[];
    controller?: AbortController;
    pending: boolean;
    result?: BoardAnalysisResult;
    error?: string;
  } | null>(null);

  // Editor View & Tools
  const [mode, setMode] = useState<EditorMode>('control-panel');
  const [activeSheet, setActiveSheet] = useState<number>(1);
  const [schematicTool, setSchematicTool] = useState<SchematicTool>('move');
  const [boardTool, setBoardTool] = useState<BoardTool>('move');
  const [routingLayer, setRoutingLayer] = useState<number>(1);
  const [routeConfig, setRouteConfig] = useState<EagleRouteConfig>({
    traceWidthMm: 0.254,
    powerTraceWidthMm: 0.4,
    clearanceMm: 0.2,
    viaDrillMm: 0.35,
    viaDiameterMm: 0.7,
    viaShape: 'round',
    routingGridMm: 0.254,
    topDirection: '-',
    bottomDirection: '|',
    viaCost: 14,
    effort: 'medium',
    ripupExisting: false,
    skipPolygonNets: false,
    respectBoardOutline: true,
    optimizeTraces: true,
  });
  const [polygonConfig, setPolygonConfig] = useState<EaglePolygonConfig>({
    signalName: 'GND',
    layer: 16,
    widthMm: 0.254,
    isolateMm: 0.3048,
    spacingMm: 0.8,
    pour: 'solid',
    thermals: true,
    orphans: false,
    rank: 1,
  });
  const traceWidthMm = routeConfig.traceWidthMm;
  const setTraceWidthMm = useCallback((w: number) => {
    setRouteConfig((prev) => ({ ...prev, traceWidthMm: w }));
  }, []);
  const handleUpdateRouteConfig = useCallback((updates: Partial<EagleRouteConfig>) => {
    setRouteConfig((prev) => ({ ...prev, ...updates }));
  }, []);
  const handleUpdatePolygonConfig = useCallback((updates: Partial<EaglePolygonConfig>) => {
    setPolygonConfig((prev) => ({ ...prev, ...updates }));
  }, []);
  const [layers, setLayers] = useState<EagleLayer[]>(STANDARD_EAGLE_LAYERS);
  const [soloLayerNum, setSoloLayerNum] = useState<number | null>(null);
  const preSoloVisibilityRef = useRef<Map<number, boolean> | null>(null);
  const [dimInactiveLayers, setDimInactiveLayers] = useState<boolean>(false);
  const [customLayerPresets, setCustomLayerPresets] = useState<BoardLayerPreset[]>(() => loadCustomLayerPresets());
  const [activeLibraryId, setActiveLibraryId] = useState<string>(STANDARD_EAGLE_LIBRARIES[0].id);

  // Selection, Placement & Diagnostics
  const [selectedPartName, setSelectedPartName] = useState<string | null>(null);
  const [selectedBoardTrace, setSelectedBoardTrace] = useState<SelectedBoardTrace | null>(null);
  const [selectedSchematicWire, setSelectedSchematicWire] = useState<SelectedSchematicWire | null>(null);
  const [highlightedNetName, setHighlightedNetName] = useState<string | null>(null);
  const [isolatedSignals, setIsolatedSignals] = useState<string[]>([]);
  const [isolateModeActive, setIsolateModeActive] = useState<boolean>(false);
  const [savedTokenHint, setSavedTokenHint] = useState<string | null>(null);
  const [pendingAddPart, setPendingAddPart] = useState<{
    library: EagleLibrary;
    deviceset: EagleDeviceSet;
    deviceName?: string;
    existingPartName?: string;
    gateName?: string;
  } | null>(null);
  const [invokeModalPart, setInvokeModalPart] = useState<string | null>(null);
  const [pendingInvokeGate, setPendingInvokeGate] = useState<{
    partName: string;
    gateName: string;
    libraryName: string;
    devicesetName: string;
    deviceName?: string;
    value: string;
  } | null>(null);
  const [richTextModal, setRichTextModal] = useState<{
    mode: 'schematic' | 'board';
    editingId: string | null;
    x: number;
    y: number;
    initialValues: Partial<EagleText>;
  } | null>(null);
  const [cursorCoords, setCursorCoords] = useState({ x: 0, y: 0 });
  const [ercViolations, setErcViolations] = useState<RuleViolation[]>([]);
  const [drcViolations, setDrcViolations] = useState<RuleViolation[]>([]);
  const [altPressed, setAltPressed] = useState(false);
  const [zoomCommand, setZoomCommand] = useState<{ action: 'in' | 'out' | 'fit'; seq: number }>({
    action: 'fit',
    seq: 0,
  });

  // Modals & Toast Feedback
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [footprintRequest, setFootprintRequest] = useState<FootprintRequest | null>(null);
  const [polygonTarget, setPolygonTarget] = useState<PolygonTarget | null>(null);
  const [viaTarget, setViaTarget] = useState<ViaTarget | null>(null);
  const [gitModalOpen, setGitModalOpen] = useState(false);
  const [gitModalTab, setGitModalTab] = useState<'settings' | 'push' | 'pull' | 'history'>('push');
  const [camModalOpen, setCamModalOpen] = useState(false);
  const [layerDialogOpen, setLayerDialogOpen] = useState(false);
  const [gridDialogOpen, setGridDialogOpen] = useState(false);
  const [drcDialogOpen, setDrcDialogOpen] = useState(false);
  const [autorouterModalOpen, setAutorouterModalOpen] = useState(false);
  const [netClassesModalOpen, setNetClassesModalOpen] = useState(false);
  const [netClassesInitialTab, setNetClassesInitialTab] = useState<'nets' | 'classes' | 'diffpairs' | 'matrix'>('nets');
  const [netClassesFocusSignal, setNetClassesFocusSignal] = useState<string | null>(null);
  const [attachmentModalState, setAttachmentModalState] = useState<{
    partName: string;
    attachmentId?: string;
  } | null>(null);
  const [quickRoutingHud, setQuickRoutingHud] = useState<{
    label: string;
    phase: string;
    pct: number;
    routed: number;
    total: number;
    vias: number;
    activeThreads: number;
  } | null>(null);
  const quickRouteAbortRef = useRef<AbortController | null>(null);
  const [promptDialog, setPromptDialog] = useState<PromptDialogState | null>(null);
  const [promptValue, setPromptValue] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [authDialogOpen, setAuthDialogOpen] = useState(false);
  const [sharingProjectId, setSharingProjectId] = useState<string | null>(null);

  const isRemoteUpdateRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
  }, []);
  const lastSavedRevisionRef = useRef<number>(1);
  const deviceId = useMemo(() => getDeviceId(), []);

  const allLibraries = useMemo(() => {
    const map = new Map<string, EagleLibrary>();
    for (const l of builtInLibraries) map.set(l.id, l);
    for (const l of cloudLibraries) map.set(l.id, l);
    return Array.from(map.values());
  }, [builtInLibraries, cloudLibraries]);

  // Editor libraries prioritize project-embedded libraries first, then user cloud libraries, then built-in defaults
  const editorLibraries = useMemo(() => {
    const map = new Map<string, EagleLibrary>();
    for (const l of projectEmbeddedLibraries) map.set(l.id, l);
    for (const l of cloudLibraries) map.set(l.id, l);
    for (const l of builtInLibraries) map.set(l.id, l);
    return Array.from(map.values());
  }, [projectEmbeddedLibraries, cloudLibraries, builtInLibraries]);
  const placementLibraries = useMemo(() => mergePlacementLibraries(editorLibraries, allLibraries), [editorLibraries, allLibraries]);
  const currentRatsnestAnalysis =
    ratsnestAnalysis?.project === project && ratsnestAnalysis.libraries === editorLibraries ? ratsnestAnalysis : null;
  const ratsnestController = useRef<AbortController | null>(null);
  useEffect(() => () => { ratsnestController.current?.abort(); }, [project.board, editorLibraries, user?.uid, mode]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 3600);
  }, []);

  // =========================================================================
  // Server authentication & persisted workspace subscriptions
  // =========================================================================
  const uid = user?.uid;

  useEffect(() => {
    if (!uid) return;
    const unsubGit = subscribeUserGitConfig(uid, setGitConfig, (error) => {
      console.error('Git settings sync failed:', error);
    });
    const unsubProjects = subscribeUserProjects(uid, setCloudProjects, (error) => {
      console.error('Project sync failed:', error);
      setCloudSyncState('error');
    });
    const unsubLibs = subscribeUserLibraries(uid, setCloudLibraries, (error) => {
      console.error('Library sync failed:', error);
      showToast('Knihovny se nepodařilo načíst ze serveru');
    });

    let cancelled = false;
    void (async () => {
      try {
        await disconnectGit();
        if (cancelled) return;
        const creds = await getUserGitCredentials(uid);
        if (cancelled) return;
        if (creds) {
          setSavedTokenHint(creds.tokenHint);
          await connectGitWithToken({
            provider: creds.provider,
            serverUrl: creds.serverUrl,
            token: creds.accessToken,
          });
        } else {
          setSavedTokenHint(null);
        }
      } catch (error) {
        if (!cancelled) {
          console.error('Failed restoring Git credentials:', error);
          showToast('Uložené přihlašovací údaje ke Gitu se nepodařilo načíst');
        }
      }
    })();

    return () => {
      cancelled = true;
      unsubGit();
      unsubProjects();
      unsubLibs();
    };
  }, [uid, showToast]);

  // Scope the local starter project ID per signed-in user to avoid cross-user document ID collisions
  useEffect(() => {
    if (!uid) return;
    setProject((prev) =>
      prev.id === 'proj_esp32_sensor_node'
        ? { ...prev, id: `proj_esp32_sensor_node_${uid.slice(0, 12)}` }
        : prev
    );
  }, [uid]);

  const isCurrentProjectInCloud = useMemo(
    () => cloudProjects.some((p) => p.id === project.id && p.syncedToServer),
    [cloudProjects, project.id]
  );

  // Poll persisted project files so edits from another active session appear automatically
  // Subscribe only after this account can access the project.
  useEffect(() => {
    if (!uid || !project.id || !isCurrentProjectInCloud) return;
    const subscribedId = project.id;
    const unsub = subscribeProjectFiles(uid, subscribedId, (remote) => {
      if (remote.projectId !== subscribedId) return;
      // Ignore echoes of our own device's write
      if (remote.updatedByDevice === deviceId && remote.revision <= lastSavedRevisionRef.current) {
        return;
      }
      if (remote.embeddedLibraries.length > 0) {
        setProjectEmbeddedLibraries(remote.embeddedLibraries);
      }
      if (!remote.parsedSchematic && !remote.parsedBoard) return;

      isRemoteUpdateRef.current = true;
      lastSavedRevisionRef.current = remote.revision;

      const remoteHasSch = remote.hasSchematicFile && Boolean(remote.parsedSchematic);
      setProject((prev) => {
        if (prev.id !== subscribedId) return prev;
        return {
          ...prev,
          revision: remote.revision,
          hasSchematic: remoteHasSch ? true : remote.hasBoardFile ? false : prev.hasSchematic,
          schematic: remoteHasSch && remote.parsedSchematic
            ? remote.parsedSchematic
            : remote.hasBoardFile && !remote.hasSchematicFile
            ? createEmptySchematic(prev.name)
            : prev.schematic,
          board: remote.parsedBoard || prev.board,
          netClasses: remote.netClasses && remote.netClasses.length > 0 ? remote.netClasses : prev.netClasses,
          classClearanceMatrix: remote.classClearanceMatrix || prev.classClearanceMatrix,
          lastEditedByDevice: remote.updatedByDevice,
          updatedAt: new Date().toISOString(),
        };
      });
      if (!remoteHasSch && remote.hasBoardFile) {
        setMode((cur) => (cur === 'schematic' ? 'board' : cur));
      }
      setCloudSyncState('synced');
      if (remote.updatedByDevice && remote.updatedByDevice !== deviceId) {
        showToast('Projekt synchronizován v reálném čase z jiného zařízení');
      }
      window.setTimeout(() => {
        isRemoteUpdateRef.current = false;
      }, 200);
    }, (error) => {
      console.error('Shared project polling failed:', error);
      setCloudSyncState('error');
    });
    return unsub;
  }, [uid, project.id, isCurrentProjectInCloud, deviceId, showToast]);

  // Real-Time Git Remote Head Polling when Auto-Sync is enabled
  useEffect(() => {
    if (!gitConfig?.autoSync || !gitConfig.owner || !gitConfig.repo) return;
    const interval = window.setInterval(async () => {
      try {
        const head = await checkRemoteHead(
          gitConfig.owner,
          gitConfig.repo,
          gitConfig.branch || 'main',
          gitConfig.provider || 'github',
          gitConfig.serverUrl
        );
        if (head && gitConfig.lastSyncSha && head.sha !== gitConfig.lastSyncSha) {
          const pulled = await pullFilesFromGit({
            provider: gitConfig.provider || 'github',
            serverUrl: gitConfig.serverUrl,
            owner: gitConfig.owner,
            repo: gitConfig.repo,
            branch: gitConfig.branch || 'main',
            basePath: gitConfig.basePath,
          });
          if (pulled.files.length > 0) {
            handleGitPullImported({
              headSha: pulled.headSha,
              files: pulled.files,
              repoLabel: `${gitConfig.owner}/${gitConfig.repo}`,
            });
            if (uid) {
              await saveUserGitConfig(uid, { ...gitConfig, lastSyncSha: pulled.headSha });
            }
          }
        }
      } catch {
        // silent background poll
      }
    }, 25000);
    return () => window.clearInterval(interval);
  }, [gitConfig, uid]);

  // =========================================================================
  // Project Mutation Helper with Undo/Redo + Debounced Cloud & Git Auto-Sync
  // =========================================================================
  const triggerCloudAndGitSave = useCallback(
    async (targetProject: EagleProject, libs: EagleLibrary[]) => {
      if (!uid) return;
      setCloudSyncState('saving');
      try {
        lastSavedRevisionRef.current = targetProject.revision;
        await saveProjectToCloud(uid, targetProject, libs);
        setCloudSyncState('synced');

        // Optional real-time Git Auto-Sync commit if paired & user's Git account connected
        if (gitConfig?.autoSync && gitConfig.owner && gitConfig.repo) {
          const gitStatus = await getGitAuthStatus();
          if (gitStatus.connected) {
            const prefix = (gitConfig.basePath || '').replace(/^\/+|\/+$/g, '');
            const joinPath = (p: string) => (prefix ? `${prefix}/${p}` : p);
            const slug = targetProject.name.replace(/[^a-zA-Z0-9._\-]/g, '_') || 'project';
            const files: { path: string; content: string }[] = [];
            if (targetProject.hasSchematic !== false) {
              files.push({
                path: joinPath(`projects/${slug}/${slug}.sch`),
                content: serializeSchematicToXml(targetProject, libs),
              });
            }
            files.push(
              { path: joinPath(`projects/${slug}/${slug}.brd`), content: serializeBoardToXml(targetProject, libs) },
              { path: joinPath(`projects/${slug}/eagle.epf`), content: serializeProjectEpf(targetProject) }
            );
            const res = await pushFilesToGit({
              provider: gitConfig.provider || 'github',
              serverUrl: gitConfig.serverUrl,
              owner: gitConfig.owner,
              repo: gitConfig.repo,
              branch: gitConfig.branch || 'main',
              message: `Auto-sync ${targetProject.name} (rev ${targetProject.revision})`,
              authorName: gitConfig.authorName || undefined,
              authorEmail: gitConfig.authorEmail || undefined,
              files,
            });
            await saveUserGitConfig(uid, { ...gitConfig, lastSyncSha: res.sha });
            await updateProjectGitMeta(targetProject.id, `${gitConfig.owner}/${gitConfig.repo}`, gitConfig.branch || 'main', prefix, res.sha);
          }
        }
      } catch (err) {
        console.error('Auto-save failed:', err);
        setCloudSyncState('error');
      }
    },
    [uid, gitConfig]
  );

  const mutateProject = useCallback(
    (updater: (prev: EagleProject) => EagleProject, recordHistory = true, saveLibraries?: EagleLibrary[]) => {
      setProject((prev) => {
        if (recordHistory) {
          setHistoryPast((past) => [...past.slice(-29), prev]);
          setHistoryFuture([]);
        }
        const nextRaw = updater(prev);
        const next: EagleProject = {
          ...nextRaw,
          revision: (prev.revision || 1) + 1,
          updatedAt: new Date().toISOString(),
        };

        if (uid && !isRemoteUpdateRef.current) {
          if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
          setCloudSyncState('saving');
          saveTimerRef.current = window.setTimeout(() => {
            void triggerCloudAndGitSave(next, saveLibraries || editorLibraries);
          }, 1400);
        }
        return next;
      });
    },
    [uid, editorLibraries, triggerCloudAndGitSave]
  );

  const handleUndo = useCallback(() => {
    setHistoryPast((past) => {
      if (past.length === 0) return past;
      const previous = past[past.length - 1];
      setHistoryFuture((fut) => [project, ...fut.slice(0, 29)]);
      mutateProject(() => previous, false);
      return past.slice(0, -1);
    });
  }, [project, mutateProject]);

  const handleRedo = useCallback(() => {
    setHistoryFuture((fut) => {
      if (fut.length === 0) return fut;
      const next = fut[0];
      setHistoryPast((past) => [...past.slice(-29), project]);
      mutateProject(() => next, false);
      return fut.slice(1);
    });
  }, [project, mutateProject]);

  const triggerZoom = useCallback((action: 'in' | 'out' | 'fit') => {
    setZoomCommand((prev) => ({ action, seq: prev.seq + 1 }));
  }, []);

  // Global Autodesk EAGLE keyboard shortcuts & Alt fine-grid modifier tracking
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Alt') {
        setAltPressed(true);
      }

      const isSaveShortcut = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's';
      if (!isSaveShortcut && (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.closest('[role="dialog"]')))) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (isSaveShortcut) {
        e.preventDefault();
        if (uid) {
          void triggerCloudAndGitSave(project, editorLibraries);
          showToast('Projekt uložen do cloudu');
        } else {
          showToast('Pro ukládání do cloudu se nejprve přihlaste');
        }
        return;
      }

      if (e.key === 'F2') {
        e.preventDefault();
        triggerZoom('fit');
        return;
      }
      if (e.key === 'F3') {
        e.preventDefault();
        triggerZoom('in');
        return;
      }
      if (e.key === 'F4') {
        e.preventDefault();
        triggerZoom('out');
        return;
      }
      if (e.key === 'F6' && (mode === 'schematic' || mode === 'board')) {
        e.preventDefault();
        setGridDialogOpen(true);
        return;
      }

      // Fast sheet stepping for 20+ sheet schematics (Alt+Left / Alt+Right or PageUp / PageDown)
      if (
        mode === 'schematic' &&
        !addDialogOpen &&
        !gitModalOpen &&
        !camModalOpen &&
        !layerDialogOpen &&
        !gridDialogOpen &&
        !drcDialogOpen &&
        !autorouterModalOpen &&
        !netClassesModalOpen &&
        !promptDialog
      ) {
        const sheetCount = Math.max(1, project.schematic.sheets?.length || 1);
        if ((e.altKey && e.key === 'ArrowLeft') || (!e.ctrlKey && !e.metaKey && e.key === 'PageUp')) {
          e.preventDefault();
          setActiveSheet((cur) => Math.max(1, cur - 1));
          return;
        }
        if ((e.altKey && e.key === 'ArrowRight') || (!e.ctrlKey && !e.metaKey && e.key === 'PageDown')) {
          e.preventDefault();
          setActiveSheet((cur) => Math.min(sheetCount, cur + 1));
          return;
        }
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (
        addDialogOpen ||
        gitModalOpen ||
        camModalOpen ||
        layerDialogOpen ||
        gridDialogOpen ||
        drcDialogOpen ||
        autorouterModalOpen ||
        netClassesModalOpen ||
        richTextModal ||
        invokeModalPart ||
        promptDialog
      ) {
        return;
      }

      if (e.key === 'Escape') {
        if (pendingInvokeGate) {
          setPendingInvokeGate(null);
          return;
        }
        if (pendingAddPart) {
          setPendingAddPart(null);
          return;
        }
      }

      const key = e.key.toLowerCase();
      if (mode === 'schematic') {
        if (key === 'a') {
          e.preventDefault();
          setAddDialogOpen(true);
        } else if (key === 'i') setSchematicTool('info');
        else if (key === 'q') setSchematicTool('pan');
        else if (key === 'z') setSchematicTool('zoom');
        else if (key === 's') setSchematicTool('show');
        else if (key === 'g') setSchematicTool('group');
        else if (key === 'm') setSchematicTool('move');
        else if (key === 'c') setSchematicTool('copy');
        else if (key === 'f') setSchematicTool('mirror');
        else if (key === 'r' && !pendingAddPart && !pendingInvokeGate) setSchematicTool('rotate');
        else if (key === 'd') setSchematicTool('delete');
        else if (key === 'k') setSchematicTool('invoke');
        else if (key === 'n') setSchematicTool('net');
        else if (key === 'w') setSchematicTool('wire');
        else if (key === 'j') setSchematicTool('junction');
        else if (key === 'l') setSchematicTool('label');
        else if (key === 't') setSchematicTool('text');
        else if (key === 'e') setSchematicTool('measure');
      } else if (mode === 'board') {
        if (key === 'i') setBoardTool('info');
        else if (key === 'q') setBoardTool('pan');
        else if (key === 'z') setBoardTool('zoom');
        else if (key === 's') setBoardTool('show');
        else if (key === 'g') setBoardTool('group');
        else if (key === 'm') setBoardTool('move');
        else if (key === 'f') setBoardTool('mirror');
        else if (key === 'r') setBoardTool('rotate');
        else if (key === 'l') setBoardTool('lock');
        else if (key === 'u') setBoardTool('route');
        else if (key === 'k') setBoardTool('ripup');
        else if (key === 'v') setBoardTool('via');
        else if (key === 'p') setBoardTool('polygon');
        else if (key === 'w') setBoardTool('wire');
        else if (key === 'b') setBoardTool('rect');
        else if (key === 'c') setBoardTool('circle');
        else if (key === 'h') setBoardTool('hole');
        else if (key === 'e') setBoardTool('measure');
        else if (key === 'x') setBoardTool('smash');
        else if (key === 'n') setBoardTool('name');
        else if (key === 't') setBoardTool('text');
        else if (key === 'd') setBoardTool('delete');
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Alt') setAltPressed(false);
    };
    const onBlur = () => setAltPressed(false);

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [
    handleUndo,
    handleRedo,
    uid,
    project,
    editorLibraries,
    triggerCloudAndGitSave,
    showToast,
    triggerZoom,
    mode,
    pendingAddPart,
    pendingInvokeGate,
    addDialogOpen,
    gitModalOpen,
    camModalOpen,
    layerDialogOpen,
    gridDialogOpen,
    drcDialogOpen,
    autorouterModalOpen,
    netClassesModalOpen,
    richTextModal,
    invokeModalPart,
    promptDialog,
  ]);

  // =========================================================================
  // Schematic & Board Forward/Back Annotated Operations
  // =========================================================================
  const handleAddSheet = (
    descriptionRaw?: string,
    groupRaw?: string,
    colorRaw?: string,
    _insertAfter?: number
  ) => {
    mutateProject((prev) => {
      const existingSheets: EagleSheetMeta[] =
        prev.schematic.sheets && prev.schematic.sheets.length > 0
          ? prev.schematic.sheets
          : [{ number: 1, description: 'Hlavní zapojení' }];
      const nextNum = Math.max(...existingSheets.map((s) => s.number), 1) + 1;
      const desc = descriptionRaw?.trim() || `List ${nextNum}`;
      const grp = groupRaw?.trim() || undefined;
      const col = colorRaw?.trim() || undefined;
      const nextSheetMeta: EagleSheetMeta = {
        number: nextNum,
        description: desc,
        ...(grp ? { group: grp } : {}),
        ...(col ? { color: col } : {}),
      };
      const nextSheets = [...existingSheets, nextSheetMeta];
      // Add a standard EAGLE frame on the new sheet
      const frameWires = [
        { id: `f_${nextNum}_1`, x1: -10, y1: -50, x2: 145, y2: -50, width: 0.254, layer: 94, sheet: nextNum },
        { id: `f_${nextNum}_2`, x1: 145, y1: -50, x2: 145, y2: 55, width: 0.254, layer: 94, sheet: nextNum },
        { id: `f_${nextNum}_3`, x1: 145, y1: 55, x2: -10, y2: 55, width: 0.254, layer: 94, sheet: nextNum },
        { id: `f_${nextNum}_4`, x1: -10, y1: 55, x2: -10, y2: -50, width: 0.254, layer: 94, sheet: nextNum },
      ];
      setActiveSheet(nextNum);
      showToast(`Vytvořen nový list schématu ${nextNum}/${nextSheets.length}: ${desc}`);
      return {
        ...prev,
        schematic: {
          ...prev.schematic,
          sheets: nextSheets,
          plainWires: [...prev.schematic.plainWires, ...frameWires],
          plainTexts: [
            ...prev.schematic.plainTexts,
            {
              id: `ft_${nextNum}`,
              x: 92,
              y: -46,
              size: 2.0,
              layer: 94,
              value: `${prev.name.toUpperCase()} — SHEET ${nextNum}: ${desc}`,
              sheet: nextNum,
            },
          ],
        },
      };
    });
  };

  const handleRenameSheet = (sheetNumber: number, descriptionRaw: string) => {
    const desc = descriptionRaw.trim();
    if (!desc) return;
    handleUpdateSheetMeta(sheetNumber, { description: desc });
  };

  const handleUpdateSheetMeta = (
    sheetNumber: number,
    updates: { description?: string; group?: string; color?: string; notes?: string }
  ) => {
    mutateProject((prev) => {
      const maxExisting = Math.max(
        1,
        sheetNumber,
        ...(prev.schematic.sheets || []).map((s) => s.number)
      );
      const byNum = new Map<number, EagleSheetMeta>();
      for (const s of prev.schematic.sheets || []) byNum.set(s.number, s);
      const normalized: EagleSheetMeta[] = [];
      for (let num = 1; num <= maxExisting; num++) {
        const cur = byNum.get(num) || { number: num, description: num === 1 ? 'Hlavní zapojení' : `List ${num}` };
        if (num === sheetNumber) {
          normalized.push({
            ...cur,
            description: updates.description !== undefined ? updates.description.trim() || cur.description : cur.description,
            group: updates.group !== undefined ? (updates.group.trim() || undefined) : cur.group,
            color: updates.color !== undefined ? (updates.color.trim() || undefined) : cur.color,
            notes: updates.notes !== undefined ? (updates.notes.trim() || undefined) : cur.notes,
          });
        } else {
          normalized.push(cur);
        }
      }
      return {
        ...prev,
        schematic: {
          ...prev.schematic,
          sheets: normalized,
        },
      };
    });
    showToast(`Metadata listu ${sheetNumber} aktualizována`);
  };

  const handleReorderSheet = (fromSheetNumber: number, toSheetNumber: number) => {
    if (fromSheetNumber === toSheetNumber) return;
    mutateProject((prev) => {
      const existingSheets: EagleSheetMeta[] =
        prev.schematic.sheets && prev.schematic.sheets.length > 0
          ? [...prev.schematic.sheets].sort((a, b) => a.number - b.number)
          : [{ number: 1, description: 'Hlavní zapojení' }];
      const fromIdx = existingSheets.findIndex((s) => s.number === fromSheetNumber);
      const toIdx = existingSheets.findIndex((s) => s.number === toSheetNumber);
      if (fromIdx === -1 || toIdx === -1) return prev;

      const reordered = [...existingSheets];
      const [moved] = reordered.splice(fromIdx, 1);
      reordered.splice(toIdx, 0, moved);

      const sheetRemap = new Map<number, number>();
      const renumberedSheets = reordered.map((s, idx) => {
        sheetRemap.set(s.number, idx + 1);
        return { ...s, number: idx + 1 };
      });
      const remap = (s?: number) => sheetRemap.get(s || 1) || 1;

      setActiveSheet((cur) => remap(cur));
      return {
        ...prev,
        schematic: {
          ...prev.schematic,
          sheets: renumberedSheets,
          instances: prev.schematic.instances.map((i) => ({ ...i, sheet: remap(i.sheet) })),
          plainWires: prev.schematic.plainWires.map((w) => ({ ...w, sheet: remap(w.sheet) })),
          plainTexts: prev.schematic.plainTexts.map((t) => ({ ...t, sheet: remap(t.sheet) })),
          nets: prev.schematic.nets.map((n) => ({
            ...n,
            segments: n.segments.map((seg) => ({
              ...seg,
              sheet: remap(seg.sheet),
              wires: seg.wires.map((w) => ({ ...w, sheet: remap(w.sheet || seg.sheet) })),
            })),
          })),
        },
      };
    });
    showToast(`List ${fromSheetNumber} přesunut na pozici ${toSheetNumber}`);
  };

  const handleDuplicateSheet = (sheetNumber: number) => {
    mutateProject((prev) => {
      const existingSheets: EagleSheetMeta[] =
        prev.schematic.sheets && prev.schematic.sheets.length > 0
          ? [...prev.schematic.sheets].sort((a, b) => a.number - b.number)
          : [{ number: 1, description: 'Hlavní zapojení' }];
      const src = existingSheets.find((s) => s.number === sheetNumber) || {
        number: sheetNumber,
        description: `List ${sheetNumber}`,
      };
      const nextNum = Math.max(...existingSheets.map((s) => s.number), 1) + 1;
      const clonedMeta: EagleSheetMeta = {
        number: nextNum,
        description: `${src.description} (kopie)`,
        ...(src.group ? { group: src.group } : {}),
        ...(src.color ? { color: src.color } : {}),
        ...(src.notes ? { notes: src.notes } : {}),
      };
      const stamp = Date.now().toString(36);
      const clonedWires = prev.schematic.plainWires
        .filter((w) => (w.sheet || 1) === sheetNumber)
        .map((w, idx) => ({ ...w, id: `dup_w_${nextNum}_${stamp}_${idx}`, sheet: nextNum }));
      const clonedTexts = prev.schematic.plainTexts
        .filter((t) => (t.sheet || 1) === sheetNumber)
        .map((t, idx) => ({
          ...t,
          id: `dup_t_${nextNum}_${stamp}_${idx}`,
          sheet: nextNum,
          value: t.value.replace(new RegExp(`SHEET\\s+${sheetNumber}`, 'i'), `SHEET ${nextNum}`),
        }));

      setActiveSheet(nextNum);
      showToast(`List ${sheetNumber} duplikován jako List ${nextNum}: ${clonedMeta.description}`);
      return {
        ...prev,
        schematic: {
          ...prev.schematic,
          sheets: [...existingSheets, clonedMeta],
          plainWires: [...prev.schematic.plainWires, ...clonedWires],
          plainTexts: [...prev.schematic.plainTexts, ...clonedTexts],
        },
      };
    });
  };

  const handleDeleteSheet = (sheetNumber: number) => {
    mutateProject((prev) => {
      const existingSheets: EagleSheetMeta[] =
        prev.schematic.sheets && prev.schematic.sheets.length > 0
          ? prev.schematic.sheets
          : [{ number: 1, description: 'Hlavní zapojení' }];
      if (existingSheets.length <= 1) return prev;

      const removedPartNames = new Set(
        prev.schematic.instances
          .filter((inst) => (inst.sheet || 1) === sheetNumber)
          .map((inst) => inst.part)
      );
      // Keep parts that still have at least one gate instance on another sheet
      for (const inst of prev.schematic.instances) {
        if ((inst.sheet || 1) !== sheetNumber) {
          removedPartNames.delete(inst.part);
        }
      }

      const rawRemainingSheets = existingSheets.filter((s) => s.number !== sheetNumber);
      const sheetRemap = new Map<number, number>();
      const renumberedSheets = rawRemainingSheets.map((s, idx) => {
        sheetRemap.set(s.number, idx + 1);
        return { ...s, number: idx + 1 };
      });
      const remapSheetNum = (s?: number) => sheetRemap.get(s || 1) || 1;

      const cleaned: EagleProject = {
        ...prev,
        schematic: {
          ...prev.schematic,
          sheets: renumberedSheets,
          parts: prev.schematic.parts.filter((p) => !removedPartNames.has(p.name)),
          instances: prev.schematic.instances
            .filter((i) => (i.sheet || 1) !== sheetNumber)
            .map((i) => ({ ...i, sheet: remapSheetNum(i.sheet) })),
          plainWires: prev.schematic.plainWires
            .filter((w) => (w.sheet || 1) !== sheetNumber)
            .map((w) => ({ ...w, sheet: remapSheetNum(w.sheet) })),
          plainTexts: prev.schematic.plainTexts
            .filter((t) => (t.sheet || 1) !== sheetNumber)
            .map((t) => ({ ...t, sheet: remapSheetNum(t.sheet) })),
          nets: prev.schematic.nets
            .map((n) => ({
              ...n,
              segments: n.segments
                .filter((s) => (s.sheet || 1) !== sheetNumber)
                .map((s) => ({
                  ...s,
                  sheet: remapSheetNum(s.sheet),
                  wires: s.wires.map((w) => ({ ...w, sheet: remapSheetNum(w.sheet || s.sheet) })),
                  pinrefs: s.pinrefs.filter((pr) => !removedPartNames.has(pr.part)),
                })),
            }))
            .filter((n) => n.segments.some((s) => s.wires.length > 0 || s.pinrefs.length > 0)),
        },
      };
      setActiveSheet((cur) => Math.max(1, Math.min(cur > sheetNumber ? cur - 1 : cur, renumberedSheets.length)));
      return syncSchematicToBoard(cleaned, editorLibraries);
    });
    showToast(`List ${sheetNumber} byl odstraněn`);
  };

  const handleMovePartsToSheet = (partNames: string[], targetSheet: number) => {
    if (partNames.length === 0) return;
    const partSet = new Set(partNames);
    mutateProject((prev) => ({
      ...prev,
      schematic: {
        ...prev.schematic,
        instances: prev.schematic.instances.map((inst) =>
          partSet.has(inst.part) ? { ...inst, sheet: targetSheet } : inst
        ),
      },
    }));
    setActiveSheet(targetSheet);
    showToast(`Přesunuto ${partNames.length} součástek na list ${targetSheet}`);
  };

  const handlePlacePendingPart = (x: number, y: number, rot: number) => {
    if (!pendingAddPart) return;
    const { library, deviceset, deviceName, existingPartName, gateName } = pendingAddPart;
    const libShort = library.name.replace(/\.lbr$/i, '');
    const allGates =
      deviceset.gates && deviceset.gates.length > 0
        ? deviceset.gates
        : [{ name: 'G$1', symbol: deviceset.symbolName, x: 0, y: 0, addlevel: 'next' as const }];
    const autoGates = allGates.filter((g) => g.addlevel !== 'request');
    const requestGates = allGates.filter((g) => g.addlevel === 'request');

    const partName = existingPartName || getNextPartName(project, deviceset.prefix || 'U');
    const firstGate = gateName || autoGates[0]?.name || allGates[0].name;
    const placedGates = new Set(project.schematic.instances.filter((instance) => instance.part === partName).map((instance) => instance.gate));
    placedGates.add(firstGate);
    const nextAutoGate = autoGates.find((gate) => !placedGates.has(gate.name));
    setPendingAddPart(nextAutoGate
      ? { library, deviceset, deviceName, existingPartName: partName, gateName: nextAutoGate.name }
      : { library, deviceset, deviceName });
    setSelectedPartName(partName);
    mutateProject((prev) => {
      const updatedSch: EagleProject = {
        ...prev,
        schematic: {
          ...prev.schematic,
          parts: existingPartName ? prev.schematic.parts : [
            ...prev.schematic.parts,
            {
              name: partName,
              library: libShort,
              deviceset: deviceset.name,
              device: resolveDeviceVariant(deviceset, deviceName).name,
              value: deviceset.defaultValue || deviceset.name,
            },
          ],
          instances: prev.schematic.instances.some((instance) => instance.part === partName && instance.gate === firstGate)
            ? prev.schematic.instances : [
            ...prev.schematic.instances,
            {
              id: `inst_${partName}_${firstGate}_${Date.now().toString(36)}`,
              part: partName,
              gate: firstGate,
              x,
              y,
              rot,
              sheet: activeSheet,
            },
          ],
        },
      };

      return syncSchematicToBoard(updatedSch, editorLibraries);
    });
    if (nextAutoGate) {
      showToast(`Vložen blok ${partName}${firstGate} — další klik vloží ${partName}${nextAutoGate.name} (Esc = konec)`);
    } else if (requestGates.length > 0) {
      showToast(`Všechny funkční bloky ${partName} vloženy — napájecí blok (${requestGates.map((gate) => gate.name).join(', ')}) vytáhnete nástrojem INVOKE (K)`);
    } else if (existingPartName) {
      showToast(`Všechny bloky ${partName} vloženy`);
    }
  };

  // Direct Board-only authoring (allowed ONLY when project.hasSchematic === false)
  const handlePlaceBoardElement = (x: number, y: number, rot: number) => {
    if (!pendingAddPart) return;
    if (project.hasSchematic !== false) {
      showToast('V projektu se schématem vkládejte součástky ve schématu (F/B Sync je aktivní)');
      return;
    }
    const { library, deviceset, deviceName } = pendingAddPart;
    const libShort = library.name.replace(/\.lbr$/i, '');
    const pkgName = resolveDeviceVariant(deviceset, deviceName).packageName;
    if (!pkgName || pkgName === 'SUPPLY_NONE') {
      showToast(`Součástka ${deviceset.name} nemá DPS pouzdro (napájecí symbol nelze vložit přímo na desku)`);
      return;
    }
    let placedName = '';
    mutateProject((prev) => {
      placedName = getNextPartName(prev, deviceset.prefix || 'U');
      return {
        ...prev,
        board: {
          ...prev.board,
          elements: [
            ...prev.board.elements,
            {
              id: `el_${placedName}_${Date.now().toString(36)}`,
              name: placedName,
              library: libShort,
              packageName: pkgName,
              value: deviceset.defaultValue || deviceset.name,
              x,
              y,
              rot,
              mirrored: false,
            },
          ],
        },
      };
    });
    if (placedName) {
      setSelectedPartName(placedName);
      showToast(`Vloženo pouzdro ${placedName} (${pkgName}) přímo na desku — klikněte pro další nebo Esc pro konec`);
    }
  };

  const handleDeleteBoardElement = (elementName: string) => {
    if (!ensureBoardEditable({ kind: 'element', id: elementName })) return;
    if (project.hasSchematic !== false) {
      showToast(
        `Součástku ${elementName} nelze smazat jen na desce — smažte ji ve schématu (${project.name}.sch), aby zůstala zachována F/B konzistence`
      );
      return;
    }
    mutateProject((prev) => ({
      ...prev,
      board: {
        ...prev.board,
        elements: prev.board.elements.filter((e) => e.name !== elementName),
        signals: prev.board.signals
          .map((sig) => ({
            ...sig,
            contactrefs: sig.contactrefs.filter((c) => c.element !== elementName),
          }))
          .filter((sig) => sig.contactrefs.length > 0 || sig.wires.length > 0 || sig.polygons.length > 0 || sig.vias.length > 0),
      },
    }));
    if (selectedPartName === elementName) setSelectedPartName(null);
    showToast(`Součástka ${elementName} odstraněna z desky`);
  };

  const handleConnectBoardPads = (
    padA: { element: string; pad: string },
    padB: { element: string; pad: string },
    preferredSignalName?: string
  ) => {
    if (project.hasSchematic !== false) {
      showToast('V projektu se schématem vytvářejte elektrické spoje (NET) ve schématu — deska je pevně svázána přes F/B Sync');
      return;
    }
    if (padA.element === padB.element && padA.pad === padB.pad) return;
    let finalSignalName = '';
    mutateProject((prev) => {
      const findSigIdx = (p: { element: string; pad: string }) =>
        prev.board.signals.findIndex((s) => s.contactrefs.some((c) => c.element === p.element && c.pad === p.pad));

      const idxA = findSigIdx(padA);
      const idxB = findSigIdx(padB);

      const nextSignals = prev.board.signals.map((s) => ({
        ...s,
        contactrefs: [...s.contactrefs],
        wires: [...s.wires],
        vias: [...s.vias],
        polygons: [...s.polygons],
      }));

      const addRefIfMissing = (refs: { element: string; pad: string }[], p: { element: string; pad: string }) => {
        if (!refs.some((c) => c.element === p.element && c.pad === p.pad)) {
          refs.push({ element: p.element, pad: p.pad });
        }
      };

      if (idxA >= 0 && idxB >= 0) {
        if (idxA === idxB) {
          finalSignalName = nextSignals[idxA].name;
          return prev;
        }
        // Merge signal B into signal A
        const target = nextSignals[idxA];
        const source = nextSignals[idxB];
        source.contactrefs.forEach((c) => addRefIfMissing(target.contactrefs, c));
        target.wires.push(...source.wires);
        target.vias.push(...source.vias);
        target.polygons.push(...source.polygons);
        nextSignals.splice(idxB, 1);
        finalSignalName = target.name;
      } else if (idxA >= 0) {
        addRefIfMissing(nextSignals[idxA].contactrefs, padB);
        finalSignalName = nextSignals[idxA].name;
      } else if (idxB >= 0) {
        addRefIfMissing(nextSignals[idxB].contactrefs, padA);
        finalSignalName = nextSignals[idxB].name;
      } else {
        const usedNames = new Set(nextSignals.map((s) => s.name.toUpperCase()));
        let sigName = (preferredSignalName || '').trim();
        if (!sigName || usedNames.has(sigName.toUpperCase())) {
          let n = 1;
          while (usedNames.has(`N$${n}`)) n += 1;
          sigName = `N$${n}`;
        }
        nextSignals.push({
          name: sigName,
          contactrefs: [
            { element: padA.element, pad: padA.pad },
            { element: padB.element, pad: padB.pad },
          ],
          wires: [],
          vias: [],
          polygons: [],
        });
        finalSignalName = sigName;
      }

      return {
        ...prev,
        board: {
          ...prev.board,
          signals: nextSignals,
        },
      };
    });
    if (finalSignalName) {
      setHighlightedNetName(finalSignalName);
      showToast(`Spojeno ${padA.element}.${padA.pad} ↔ ${padB.element}.${padB.pad} (signál ${finalSignalName})`);
    }
  };

  const handleOpenInvokeModal = (partName: string) => {
    setInvokeModalPart(partName);
  };

  const handleStartPlaceInvokedGate = (partName: string, gateName: string) => {
    const part = project.schematic.parts.find((p) => p.name === partName);
    if (!part) return;
    setInvokeModalPart(null);
    setPendingAddPart(null);
    setMode('schematic');
    setPendingInvokeGate({
      partName: part.name,
      gateName,
      libraryName: part.library,
      devicesetName: part.deviceset,
      deviceName: part.device,
      value: part.value,
    });
    showToast(`Umístěte blok ${part.name}${gateName} kliknutím ve schématu (R / pravý klik = otočit, Esc = zrušit)`);
  };

  const handlePlaceInvokedGate = (partName: string, gateName: string, x: number, y: number, rot: number) => {
    mutateProject((prev) => {
      const exists = prev.schematic.instances.some((i) => i.part === partName && i.gate === gateName);
      if (exists) return prev;
      const next: EagleProject = {
        ...prev,
        schematic: {
          ...prev.schematic,
          instances: [
            ...prev.schematic.instances,
            {
              id: `inst_${partName}_${gateName}_${Date.now().toString(36)}`,
              part: partName,
              gate: gateName,
              x,
              y,
              rot,
              mirrored: false,
              sheet: activeSheet,
            },
          ],
        },
      };
      return syncSchematicToBoard(next, editorLibraries);
    });
    setSelectedPartName(partName);
    setPendingInvokeGate(null);
    showToast(`Blok ${partName}${gateName} vložen na List ${activeSheet}`);
  };

  const handleQuickAddSupply = (supplyName: '+3V3' | '+5V' | 'GND') => {
    const supplyLib = editorLibraries.find((l) => l.name.toLowerCase().includes('supply1'));
    const ds = supplyLib?.devicesets[supplyName];
    if (supplyLib && ds) {
      setPendingAddPart({ library: supplyLib, deviceset: ds });
      setSchematicTool('add');
    }
  };

  const handleMoveInstancesAndWiresGroup = (
    partMoves: { partName: string; gate?: string; dx: number; dy: number }[],
    wireMoves: { netName: string; wireId: string; dx: number; dy: number }[],
    extraMoves?: SchematicExtraGroupMoves
  ) => {
    mutateProject((prev) =>
      moveSchematicGroupContinuous(prev, editorLibraries, partMoves, wireMoves, false, extraMoves)
    );
  };

  const handleRotateInstance = (partName: string) => {
    mutateProject((prev) => ({
      ...prev,
      schematic: {
        ...prev.schematic,
        instances: prev.schematic.instances.map((i) => (i.part === partName ? { ...i, rot: (i.rot + 90) % 360 } : i)),
      },
    }));
  };

  const handleMirrorInstance = (partName: string) => {
    mutateProject((prev) => ({
      ...prev,
      schematic: {
        ...prev.schematic,
        instances: prev.schematic.instances.map((i) =>
          i.part === partName ? { ...i, mirrored: !i.mirrored } : i
        ),
      },
    }));
  };

  const handleDeleteSelectionGroup = (
    partNames: string[],
    wires: SelectedSchematicWire[],
    extraDeletes?: {
      plainTextIds?: string[];
      plainWireIds?: string[];
      netLabels?: { netName: string; segIdx: number; labelIdx: number }[];
    }
  ) => {
    const delPartSet = new Set(partNames);
    const delWireSet = new Set(wires.map((w) => `${w.netName}::${w.wireId}`));
    const delTextSet = new Set(extraDeletes?.plainTextIds || []);
    const delPlainWireSet = new Set(extraDeletes?.plainWireIds || []);
    const delLabelSet = new Set(
      (extraDeletes?.netLabels || []).map((l) => `${l.netName}::${l.segIdx}::${l.labelIdx}`)
    );
    mutateProject((prev) => {
      const cleaned: EagleProject = {
        ...prev,
        schematic: {
          ...prev.schematic,
          parts: prev.schematic.parts.filter((p) => !delPartSet.has(p.name)),
          instances: prev.schematic.instances.filter((i) => !delPartSet.has(i.part)),
          plainTexts:
            delTextSet.size === 0
              ? prev.schematic.plainTexts
              : prev.schematic.plainTexts.filter((t) => !delTextSet.has(t.id)),
          plainWires:
            delPlainWireSet.size === 0
              ? prev.schematic.plainWires
              : prev.schematic.plainWires.filter((pw) => !delPlainWireSet.has(pw.id)),
          nets: prev.schematic.nets
            .map((n) => ({
              ...n,
              segments: n.segments.map((s, sIdx) => ({
                ...s,
                wires: s.wires.filter((w) => !delWireSet.has(`${n.name}::${w.id}`)),
                pinrefs: s.pinrefs.filter((pr) => !delPartSet.has(pr.part)),
                labels:
                  delLabelSet.size === 0
                    ? s.labels
                    : s.labels.filter((_, lIdx) => !delLabelSet.has(`${n.name}::${sIdx}::${lIdx}`)),
              })),
            }))
            .filter((n) => n.segments.some((s) => s.wires.length > 0 || s.pinrefs.length > 0)),
        },
      };
      return syncSchematicToBoard(cleaned, editorLibraries);
    });
    if (selectedPartName && delPartSet.has(selectedPartName)) setSelectedPartName(null);
    if (selectedSchematicWire && delWireSet.has(`${selectedSchematicWire.netName}::${selectedSchematicWire.wireId}`)) {
      setSelectedSchematicWire(null);
    }
  };

  const handleDeletePart = (partName: string) => {
    handleDeleteSelectionGroup([partName], []);
  };

  const handleRenameNet = (oldName: string, newNameRaw: string) => {
    const newName = newNameRaw.trim();
    if (!newName || newName === oldName) return;
    mutateProject((prev) => {
      const nextNets = prev.schematic.nets.map((n) => (n.name === oldName ? { ...n, name: newName } : n));
      const nextSignals = prev.board.signals.map((s) => (s.name === oldName ? { ...s, name: newName } : s));
      const nextOverrides = { ...(prev.netRuleOverrides || {}) };
      if (nextOverrides[oldName]) {
        nextOverrides[newName] = { ...nextOverrides[oldName], signalName: newName };
        delete nextOverrides[oldName];
      }
      return syncSchematicToBoard(
        {
          ...prev,
          netRuleOverrides: nextOverrides,
          schematic: { ...prev.schematic, nets: nextNets },
          board: { ...prev.board, signals: nextSignals },
        },
        editorLibraries
      );
    });
    if (selectedSchematicWire?.netName === oldName) {
      setSelectedSchematicWire({ ...selectedSchematicWire, netName: newName });
    }
    if (selectedBoardTrace?.signal === oldName) {
      setSelectedBoardTrace({ ...selectedBoardTrace, signal: newName });
    }
    if (highlightedNetName === oldName) setHighlightedNetName(newName);
    setIsolatedSignals((prev) => prev.map((s) => (s === oldName ? newName : s)));
    showToast(`Síť přejmenována: ${oldName} → ${newName}`);
  };

  const handleUpdateSchematicWire = (
    netName: string,
    wireId: string,
    updates: { width?: number; x1?: number; y1?: number; x2?: number; y2?: number }
  ) => {
    mutateProject((prev) => ({
      ...prev,
      schematic: {
        ...prev.schematic,
        nets: prev.schematic.nets.map((n) =>
          n.name !== netName
            ? n
            : {
                ...n,
                segments: n.segments.map((seg) => ({
                  ...seg,
                  wires: seg.wires.map((w) => (w.id === wireId ? { ...w, ...updates } : w)),
                })),
              }
        ),
      },
    }));
  };

  const handleApplyNetWireWidth = (netName: string, width: number) => {
    if (!Number.isFinite(width) || width < 0.05 || width > 10) return;
    mutateProject((prev) => ({
      ...prev,
      schematic: {
        ...prev.schematic,
        nets: prev.schematic.nets.map((n) =>
          n.name !== netName
            ? n
            : {
                ...n,
                segments: n.segments.map((seg) => ({
                  ...seg,
                  wires: seg.wires.map((w) => ({ ...w, width })),
                })),
              }
        ),
      },
    }));
    showToast(`Tloušťka vodičů sítě ${netName} nastavena na ${width} mm`);
  };

  const handleChangePartPackage = (partName: string, deviceOrPackageName: string) => {
    mutateProject((prev) => {
      if (prev.hasSchematic === false) {
        return {
          ...prev,
          board: { ...prev.board, elements: prev.board.elements.map((element) =>
            element.name === partName ? { ...element, packageName: deviceOrPackageName } : element) },
        };
      }
      const next: EagleProject = {
        ...prev,
        schematic: {
          ...prev.schematic,
          parts: prev.schematic.parts.map((p) =>
            p.name === partName ? { ...p, device: deviceOrPackageName } : p
          ),
        },
      };
      return syncSchematicToBoard(next, editorLibraries);
    });
    showToast(`Varianta / pouzdro součástky ${partName} změněno na ${deviceOrPackageName || '(výchozí)'}`);
  };

  const queueAddPart = (library: EagleLibrary, deviceset: EagleDeviceSet, deviceName: string) => {
    setPendingAddPart({ library, deviceset, deviceName });
    setAddDialogOpen(false);
    if (project.hasSchematic === false) {
      setBoardTool('add');
      setMode('board');
    } else {
      setSchematicTool('add');
      setMode('schematic');
    }
  };

  const handleOpenFootprint = (partName: string) => {
    const part = project.schematic.parts.find((candidate) => candidate.name === partName);
    if (project.hasSchematic !== false && part) {
      const source = findDeviceSet(editorLibraries, part.library, part.deviceset, undefined, part.device);
      if (source) {
        setFootprintRequest({ library: source.library, deviceset: source.deviceset, deviceName: part.device, partName });
        return;
      }
    } else {
      const element = project.board.elements.find((candidate) => candidate.name === partName);
      const pkg = element && findPackage(editorLibraries, element.library, element.packageName);
      const library = pkg && editorLibraries.find((lib) => Object.values(lib.packages).includes(pkg));
      if (element && pkg && library) {
        const deviceset: EagleDeviceSet = { name: pkg.name, prefix: '', description: pkg.description || '', symbolName: '', packageName: pkg.name, connects: [] };
        setFootprintRequest({ library, deviceset, deviceName: '', partName });
        return;
      }
    }
    showToast(`Knihovna součástky ${partName} není dostupná. Nejprve ji načtěte.`);
  };

  const handleApplyCustomFootprint = (request: FootprintRequest, pkg: EaglePackage, connects: EagleConnect[]) => {
    const library = createCustomFootprintLibrary(request.library, request.deviceset, pkg, connects, crypto.randomUUID().replace(/-/g, ''));
    const deviceset = Object.values(library.devicesets)[0];
    const variant = resolveDeviceVariant(deviceset);
    const libraries = [library, ...editorLibraries];
    setProjectEmbeddedLibraries((previous) => [...previous, library]);
    if (request.partName) {
      mutateProject((previous) => {
        if (previous.hasSchematic === false) {
          return {
            ...previous,
            board: { ...previous.board, elements: previous.board.elements.map((element) => element.name === request.partName
              ? { ...element, library: library.name, packageName: variant.packageName } : element) },
          };
        }
        return syncSchematicToBoard({
          ...previous,
          schematic: { ...previous.schematic, parts: previous.schematic.parts.map((part) => part.name === request.partName
            ? { ...part, library: library.name, deviceset: deviceset.name, device: variant.name } : part) },
        }, libraries);
      }, true, libraries);
      showToast(`Vlastní footprint součástky ${request.partName} uložen do projektu. Zkontrolujte DRC.`);
    } else queueAddPart(library, deviceset, variant.name);
    setFootprintRequest(null);
  };

  const handleAddSchematicPlainWire = (x1: number, y1: number, x2: number, y2: number, layer = 94) => {
    mutateProject((prev) => ({
      ...prev,
      schematic: {
        ...prev.schematic,
        plainWires: [
          ...prev.schematic.plainWires,
          {
            id: `spw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
            x1,
            y1,
            x2,
            y2,
            width: 0.254,
            layer,
            sheet: activeSheet,
          },
        ],
      },
    }));
  };

  const handleCopyPart = (partName: string) => {
    const srcPart = project.schematic.parts.find((p) => p.name === partName);
    const srcInst = project.schematic.instances.find((i) => i.part === partName);
    if (!srcPart || !srcInst) return;
    const prefixMatch = srcPart.name.match(/^[A-Za-z]+/);
    const prefix = prefixMatch ? prefixMatch[0] : 'U';

    mutateProject((prev) => {
      const nextName = getNextPartName(prev, prefix);
      const next: EagleProject = {
        ...prev,
        schematic: {
          ...prev.schematic,
          parts: [...prev.schematic.parts, { ...srcPart, name: nextName }],
          instances: [
            ...prev.schematic.instances,
            {
              ...srcInst,
              id: `inst_${nextName}_${Date.now().toString(36)}`,
              part: nextName,
              x: srcInst.x + 10.16,
              y: srcInst.y - 5.08,
              sheet: activeSheet,
            },
          ],
        },
      };
      setSelectedPartName(nextName);
      return syncSchematicToBoard(next, editorLibraries);
    });
  };

  const handleUpdatePartProp = (
    partName: string,
    updates: { newName?: string; value?: string; x?: number; y?: number; rot?: number; mirrored?: boolean; locked?: boolean }
  ) => {
    mutateProject((prev) => {
      const targetName = updates.newName?.trim() || partName;
      const renamed = targetName !== partName;

      const nextParts = prev.schematic.parts.map((p) =>
        p.name === partName
          ? { ...p, name: targetName, value: updates.value !== undefined ? updates.value : p.value }
          : p
      );
      const nextInstances = prev.schematic.instances.map((i) =>
        i.part === partName
          ? {
              ...i,
              part: targetName,
              x: mode === 'schematic' && updates.x !== undefined ? updates.x : i.x,
              y: mode === 'schematic' && updates.y !== undefined ? updates.y : i.y,
              rot: mode === 'schematic' && updates.rot !== undefined ? updates.rot : i.rot,
              mirrored: mode === 'schematic' && updates.mirrored !== undefined ? updates.mirrored : i.mirrored,
            }
          : i
      );
      const nextNets = renamed
        ? prev.schematic.nets.map((n) => ({
            ...n,
            segments: n.segments.map((s) => ({
              ...s,
              pinrefs: s.pinrefs.map((pr) => (pr.part === partName ? { ...pr, part: targetName } : pr)),
            })),
          }))
        : prev.schematic.nets;

      const nextElements = prev.board.elements.map((el) =>
        el.name === partName
          ? {
              ...el,
              name: targetName,
              value: updates.value !== undefined ? updates.value : el.value,
              x: mode === 'board' && updates.x !== undefined ? updates.x : el.x,
              y: mode === 'board' && updates.y !== undefined ? updates.y : el.y,
              rot: mode === 'board' && updates.rot !== undefined ? updates.rot : el.rot,
              mirrored: mode === 'board' && updates.mirrored !== undefined ? updates.mirrored : el.mirrored,
              locked: updates.locked !== undefined ? updates.locked : el.locked,
            }
          : el
      );

      const nextSignals = renamed
        ? prev.board.signals.map((sig) => ({
            ...sig,
            contactrefs: sig.contactrefs.map((c) => (c.element === partName ? { ...c, element: targetName } : c)),
          }))
        : prev.board.signals;

      if (renamed) setSelectedPartName(targetName);
      return {
        ...prev,
        schematic: { ...prev.schematic, parts: nextParts, instances: nextInstances, nets: nextNets },
        board: { ...prev.board, elements: nextElements, signals: nextSignals },
      };
    });
  };

  const handleOpenPartAttachments = useCallback((partName: string, attachmentId?: string) => {
    setAttachmentModalState({ partName, attachmentId });
  }, []);

  const handleUpdatePartAttachments = useCallback(
    (partName: string, nextAttachments: EaglePartAttachment[]) => {
      mutateProject((prev) => ({
        ...prev,
        schematic: {
          ...prev.schematic,
          parts: prev.schematic.parts.map((p) =>
            p.name === partName
              ? {
                  ...p,
                  attachments: nextAttachments.length > 0 ? nextAttachments : undefined,
                }
              : p
          ),
        },
      }));
      showToast(
        nextAttachments.length > 0
          ? `Uloženy soubory součástky ${partName} (${nextAttachments.length}× příloha)`
          : `Soubory součástky ${partName} byly odebrány`
      );
    },
    []
  );

  const openInlinePrompt = (title: string, label: string, initialValue: string, onConfirm: (val: string) => void) => {
    setPromptValue(initialValue);
    setPromptDialog({ title, label, initialValue, onConfirm });
  };

  const handleAddNetWire = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    startPin?: { part: string; pin: string },
    endPin?: { part: string; pin: string }
  ) => {
    mutateProject((prev) => {
      const eps = 0.6;
      // Check if endpoint touches an existing net on the same activeSheet
      const targetNetIdx = prev.schematic.nets.findIndex((net) =>
        net.segments.some(
          (seg) =>
            (seg.sheet || 1) === activeSheet &&
            seg.wires.some(
              (w) =>
                (w.sheet || seg.sheet || 1) === activeSheet &&
                (Math.hypot(w.x1 - x1, w.y1 - y1) < eps ||
                  Math.hypot(w.x2 - x1, w.y2 - y1) < eps ||
                  Math.hypot(w.x1 - x2, w.y1 - y2) < eps ||
                  Math.hypot(w.x2 - x2, w.y2 - y2) < eps)
            )
        )
      );

      const newWire = {
        id: `nw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        x1,
        y1,
        x2,
        y2,
        width: 0.1524,
        layer: 91,
        sheet: activeSheet,
      };

      const addedRefs = [startPin, endPin]
        .filter((p): p is { part: string; pin: string } => Boolean(p))
        .map((p) => ({ part: p.part, gate: 'G$1', pin: p.pin }));

      const nextNets = [...prev.schematic.nets];
      if (targetNetIdx >= 0) {
        const net = nextNets[targetNetIdx];
        const segIdx = net.segments.findIndex((s) => (s.sheet || 1) === activeSheet);
        if (segIdx >= 0) {
          const seg = net.segments[segIdx];
          const updatedSegments = [...net.segments];
          updatedSegments[segIdx] = {
            ...seg,
            sheet: activeSheet,
            wires: [...seg.wires, newWire],
            pinrefs: [...seg.pinrefs, ...addedRefs],
          };
          nextNets[targetNetIdx] = { ...net, segments: updatedSegments };
        } else {
          nextNets[targetNetIdx] = {
            ...net,
            segments: [
              ...net.segments,
              {
                id: `seg_${Date.now().toString(36)}`,
                sheet: activeSheet,
                wires: [newWire],
                junctions: [],
                labels: [],
                pinrefs: addedRefs,
              },
            ],
          };
        }
      } else {
        const netName = `N$${nextNets.length + 1}`;
        nextNets.push({
          name: netName,
          netClass: 0,
          segments: [
            {
              id: `seg_${Date.now().toString(36)}`,
              sheet: activeSheet,
              wires: [newWire],
              junctions: [],
              labels: [],
              pinrefs: addedRefs,
            },
          ],
        });
      }

      return syncSchematicToBoard(
        { ...prev, schematic: { ...prev.schematic, nets: nextNets } },
        editorLibraries
      );
    });
  };

  const handleDeleteNetWire = (netName: string, wireId: string) => {
    mutateProject((prev) => {
      const nextNets = prev.schematic.nets
        .map((n) =>
          n.name !== netName
            ? n
            : {
                ...n,
                segments: n.segments.map((s) => ({
                  ...s,
                  wires: s.wires.filter((w) => w.id !== wireId),
                })),
              }
        )
        .filter((n) => n.segments.some((s) => s.wires.length > 0 || s.pinrefs.length > 0));
      return syncSchematicToBoard({ ...prev, schematic: { ...prev.schematic, nets: nextNets } }, editorLibraries);
    });
  };

  const handleAddJunction = (x: number, y: number) => {
    mutateProject((prev) => {
      if (prev.schematic.nets.length === 0) return prev;
      const nextNets = [...prev.schematic.nets];
      // Find the closest net segment on the current sheet
      let targetNetIdx = nextNets.findIndex((n) => n.segments.some((s) => (s.sheet || 1) === activeSheet));
      if (targetNetIdx < 0) targetNetIdx = 0;
      const targetNet = nextNets[targetNetIdx];
      const segIdx = Math.max(
        0,
        targetNet.segments.findIndex((s) => (s.sheet || 1) === activeSheet)
      );
      const seg = targetNet.segments[segIdx];
      if (!seg) return prev;
      const updatedSegments = [...targetNet.segments];
      updatedSegments[segIdx] = {
        ...seg,
        sheet: activeSheet,
        junctions: [...seg.junctions, { id: `j_${Date.now().toString(36)}`, x, y }],
      };
      nextNets[targetNetIdx] = {
        ...targetNet,
        segments: updatedSegments,
      };
      return { ...prev, schematic: { ...prev.schematic, nets: nextNets } };
    });
  };

  const handleAddNetLabel = (x: number, y: number, explicitNetName?: string) => {
    const netName = explicitNetName || highlightedNetName || project.schematic.nets[0]?.name;
    if (!netName) return;
    mutateProject((prev) => ({
      ...prev,
      schematic: {
        ...prev.schematic,
        nets: prev.schematic.nets.map((n) => {
          if (n.name !== netName) return n;
          const segIdx = n.segments.findIndex((s) => (s.sheet || 1) === activeSheet);
          const targetIdx = segIdx >= 0 ? segIdx : 0;
          if (!n.segments[targetIdx]) return n;
          const updatedSegments = [...n.segments];
          updatedSegments[targetIdx] = {
            ...updatedSegments[targetIdx],
            labels: [
              ...updatedSegments[targetIdx].labels,
              { id: `lbl_${Date.now().toString(36)}`, x, y, size: 1.524, layer: 95, xref: true },
            ],
          };
          return { ...n, segments: updatedSegments };
        }),
      },
    }));
  };

  const handleAddPlainText = (x: number, y: number) => {
    setRichTextModal({
      mode: 'schematic',
      editingId: null,
      x: Number(x.toFixed(3)),
      y: Number(y.toFixed(3)),
      initialValues: {
        value: '',
        size: 1.778,
        layer: 97,
        rot: 0,
        font: 'proportional',
        bold: false,
        italic: false,
        align: 'left',
        lineSpacing: 1.35,
        color: '',
      },
    });
  };

  const handleEditSchematicPlainText = (textId: string) => {
    const found = project.schematic.plainTexts.find((t) => t.id === textId);
    if (!found) return;
    setRichTextModal({
      mode: 'schematic',
      editingId: textId,
      x: found.x,
      y: found.y,
      initialValues: found,
    });
  };

  const handleMoveSchematicPlainText = (textId: string, dx: number, dy: number) => {
    if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return;
    mutateProject((prev) => ({
      ...prev,
      schematic: {
        ...prev.schematic,
        plainTexts: prev.schematic.plainTexts.map((t) =>
          t.id === textId ? { ...t, x: Number((t.x + dx).toFixed(4)), y: Number((t.y + dy).toFixed(4)) } : t
        ),
      },
    }));
  };

  const handleRotateSchematicPlainText = (textId: string) => {
    mutateProject((prev) => ({
      ...prev,
      schematic: {
        ...prev.schematic,
        plainTexts: prev.schematic.plainTexts.map((t) =>
          t.id === textId ? { ...t, rot: ((t.rot || 0) + 90) % 360 } : t
        ),
      },
    }));
  };

  const handleDeleteSchematicPlainText = (textId: string) => {
    mutateProject((prev) => ({
      ...prev,
      schematic: {
        ...prev.schematic,
        plainTexts: prev.schematic.plainTexts.filter((t) => t.id !== textId),
      },
    }));
  };

  const handleMoveSchematicNetLabel = (
    netName: string,
    segIdx: number,
    labelIdx: number,
    dx: number,
    dy: number
  ) => {
    if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return;
    mutateProject((prev) => ({
      ...prev,
      schematic: {
        ...prev.schematic,
        nets: prev.schematic.nets.map((n) => {
          if (n.name !== netName) return n;
          return {
            ...n,
            segments: n.segments.map((seg, sIdx) =>
              sIdx !== segIdx
                ? seg
                : {
                    ...seg,
                    labels: seg.labels.map((lbl, lIdx) =>
                      lIdx !== labelIdx
                        ? lbl
                        : {
                            ...lbl,
                            x: Number((lbl.x + dx).toFixed(4)),
                            y: Number((lbl.y + dy).toFixed(4)),
                          }
                    ),
                  }
            ),
          };
        }),
      },
    }));
  };

  const handleRotateSchematicNetLabel = (netName: string, segIdx: number, labelIdx: number) => {
    mutateProject((prev) => ({
      ...prev,
      schematic: {
        ...prev.schematic,
        nets: prev.schematic.nets.map((n) => {
          if (n.name !== netName) return n;
          return {
            ...n,
            segments: n.segments.map((seg, sIdx) =>
              sIdx !== segIdx
                ? seg
                : {
                    ...seg,
                    labels: seg.labels.map((lbl, lIdx) =>
                      lIdx !== labelIdx ? lbl : { ...lbl, rot: ((lbl.rot || 0) + 90) % 360 }
                    ),
                  }
            ),
          };
        }),
      },
    }));
  };

  const handleDeleteSchematicNetLabel = (netName: string, segIdx: number, labelIdx: number) => {
    mutateProject((prev) => ({
      ...prev,
      schematic: {
        ...prev.schematic,
        nets: prev.schematic.nets.map((n) => {
          if (n.name !== netName) return n;
          return {
            ...n,
            segments: n.segments.map((seg, sIdx) =>
              sIdx !== segIdx
                ? seg
                : {
                    ...seg,
                    labels: seg.labels.filter((_, lIdx) => lIdx !== labelIdx),
                  }
            ),
          };
        }),
      },
    }));
  };

  // Board Multi-Signal Isolation handlers
  const handleToggleIsolateMode = useCallback(() => {
    setIsolateModeActive((active) => {
      if (active) {
        setIsolatedSignals([]);
        return false;
      }
      if (highlightedNetName) {
        setIsolatedSignals([highlightedNetName]);
      }
      return true;
    });
  }, [highlightedNetName]);

  const handleToggleIsolatedSignal = useCallback(
    (signalName: string, action: 'toggle' | 'only' | 'remove' = 'toggle') => {
      if (action === 'only') {
        setIsolatedSignals([signalName]);
        setIsolateModeActive(true);
        return;
      }
      if (action === 'remove') {
        setIsolatedSignals((prev) => {
          const next = prev.filter((s) => s !== signalName);
          if (next.length === 0) setIsolateModeActive(false);
          return next;
        });
        return;
      }
      // action === 'toggle'
      if (!isolateModeActive) {
        const seed =
          highlightedNetName && highlightedNetName !== signalName
            ? [highlightedNetName, signalName]
            : [signalName];
        setIsolatedSignals(seed);
        setIsolateModeActive(true);
      } else {
        setIsolatedSignals((prev) => {
          const exists = prev.includes(signalName);
          const next = exists ? prev.filter((s) => s !== signalName) : [...prev, signalName];
          if (next.length === 0) setIsolateModeActive(false);
          return next;
        });
      }
    },
    [isolateModeActive, highlightedNetName]
  );

  const handleClearIsolatedSignals = useCallback(() => {
    setIsolateModeActive(false);
    setIsolatedSignals([]);
  }, []);

  // Board Text, Smashed Attributes & SMASH tool handlers
  const handleAddBoardPlainText = (x: number, y: number, layer = 21) => {
    setRichTextModal({
      mode: 'board',
      editingId: null,
      x: Number(x.toFixed(3)),
      y: Number(y.toFixed(3)),
      initialValues: {
        value: '',
        size: 1.27,
        layer,
        rot: 0,
        font: 'vector',
        bold: false,
        italic: false,
        align: 'left',
        lineSpacing: 1.35,
        color: '',
      },
    });
  };

  const handleEditBoardPlainText = (textId: string) => {
    const found = project.board.plainTexts.find((t) => t.id === textId);
    if (!found) return;
    setRichTextModal({
      mode: 'board',
      editingId: textId,
      x: found.x,
      y: found.y,
      initialValues: found,
    });
  };

  const handleSaveRichText = (values: RichTextFormValues) => {
    if (!richTextModal || !values.value.trim()) {
      setRichTextModal(null);
      return;
    }
    const { mode: targetMode, editingId, x, y } = richTextModal;
    const richFields: Partial<EagleText> = {
      value: values.value,
      size: values.size,
      layer: values.layer,
      rot: values.rot,
      font: values.font,
      bold: values.bold,
      italic: values.italic,
      align: values.align,
      lineSpacing: values.lineSpacing,
      color: values.color || undefined,
    };

    if (targetMode === 'schematic') {
      mutateProject((prev) => ({
        ...prev,
        schematic: {
          ...prev.schematic,
          plainTexts: editingId
            ? prev.schematic.plainTexts.map((t) => (t.id === editingId ? { ...t, ...richFields } : t))
            : [
                ...prev.schematic.plainTexts,
                {
                  id: `pt_${Date.now().toString(36)}`,
                  x,
                  y,
                  size: values.size,
                  layer: values.layer,
                  value: values.value,
                  rot: values.rot,
                  font: values.font,
                  bold: values.bold,
                  italic: values.italic,
                  align: values.align,
                  lineSpacing: values.lineSpacing,
                  color: values.color || undefined,
                  sheet: activeSheet,
                },
              ],
        },
      }));
    } else {
      const mirrored = values.layer === 22 || values.layer === 26 || values.layer === 16;
      mutateProject((prev) => ({
        ...prev,
        board: {
          ...prev.board,
          plainTexts: editingId
            ? prev.board.plainTexts.map((t) =>
                t.id === editingId ? { ...t, ...richFields, mirrored } : t
              )
            : [
                ...prev.board.plainTexts,
                {
                  id: `bpt_${Date.now().toString(36)}`,
                  x,
                  y,
                  size: values.size,
                  layer: values.layer,
                  value: values.value,
                  rot: values.rot,
                  mirrored,
                  font: values.font,
                  bold: values.bold,
                  italic: values.italic,
                  align: values.align,
                  lineSpacing: values.lineSpacing,
                  color: values.color || undefined,
                },
              ],
        },
      }));
    }
    setRichTextModal(null);
  };

  const handleMoveBoardText = (target: SelectedBoardText, dx: number, dy: number) => {
    if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return;
    if (!ensureBoardEditable(boardTextPrimitive(target))) return;
    if (target.kind === 'plain') {
      mutateProject((prev) => ({
        ...prev,
        board: {
          ...prev.board,
          plainTexts: prev.board.plainTexts.map((t) =>
            t.id === target.textId
              ? { ...t, x: Number((t.x + dx).toFixed(4)), y: Number((t.y + dy).toFixed(4)) }
              : t
          ),
        },
      }));
    } else {
      mutateProject((prev) => ({
        ...prev,
        board: {
          ...prev.board,
          elements: prev.board.elements.map((el) => {
            if (el.name !== target.elementName) return el;
            const smashedEl =
              el.smashed && el.attributes && el.attributes.length > 0
                ? el
                : { ...el, smashed: true, attributes: getDefaultElementAttributeTemplates(el, editorLibraries) };
            return {
              ...smashedEl,
              smashed: true,
              attributes: (smashedEl.attributes || []).map((attr) =>
                attr.name.toUpperCase() === target.attrName.toUpperCase()
                  ? { ...attr, x: Number((attr.x + dx).toFixed(4)), y: Number((attr.y + dy).toFixed(4)) }
                  : attr
              ),
            };
          }),
        },
      }));
    }
  };

  const handleRotateBoardText = (target: SelectedBoardText) => {
    if (!ensureBoardEditable(boardTextPrimitive(target))) return;
    if (target.kind === 'plain') {
      mutateProject((prev) => ({
        ...prev,
        board: {
          ...prev.board,
          plainTexts: prev.board.plainTexts.map((t) =>
            t.id === target.textId ? { ...t, rot: ((t.rot || 0) + 90) % 360 } : t
          ),
        },
      }));
    } else {
      mutateProject((prev) => ({
        ...prev,
        board: {
          ...prev.board,
          elements: prev.board.elements.map((el) => {
            if (el.name !== target.elementName) return el;
            const smashedEl =
              el.smashed && el.attributes && el.attributes.length > 0
                ? el
                : { ...el, smashed: true, attributes: getDefaultElementAttributeTemplates(el, editorLibraries) };
            return {
              ...smashedEl,
              smashed: true,
              attributes: (smashedEl.attributes || []).map((attr) =>
                attr.name.toUpperCase() === target.attrName.toUpperCase()
                  ? { ...attr, rot: ((attr.rot || 0) + 90) % 360 }
                  : attr
              ),
            };
          }),
        },
      }));
    }
  };

  const handleDeleteBoardPlainText = (textId: string) => {
    mutateProject((prev) => ({
      ...prev,
      board: {
        ...prev.board,
        plainTexts: prev.board.plainTexts.filter((t) => t.id !== textId),
      },
    }));
  };

  const handleDeleteBoardText = (target: SelectedBoardText) => {
    if (!ensureBoardEditable(boardTextPrimitive(target))) return;
    if (target.kind === 'plain') {
      handleDeleteBoardPlainText(target.textId);
      return;
    }
    mutateProject((prev) => ({
      ...prev,
      board: {
        ...prev.board,
        elements: prev.board.elements.map((el) => {
          if (el.name !== target.elementName) return el;
          const smashedEl =
            el.smashed && el.attributes && el.attributes.length > 0
              ? el
              : { ...el, smashed: true, attributes: getDefaultElementAttributeTemplates(el, editorLibraries) };
          return {
            ...smashedEl,
            smashed: true,
            attributes: (smashedEl.attributes || []).map((attr) =>
              attr.name.toUpperCase() === target.attrName.toUpperCase() ? { ...attr, display: 'off' } : attr
            ),
          };
        }),
      },
    }));
    showToast(`Popisek >${target.attrName} součástky ${target.elementName} byl skryt (Ctrl+Z vrátí zpět)`);
  };

  const handleSmashElement = (elementName: string) => {
    const el = project.board.elements.find((e) => e.name === elementName);
    if (!el) return;
    const pkg = findPackage(editorLibraries, el.library, el.packageName);
    const existingAttrs = el.attributes ? [...el.attributes] : [];
    const hasNameAttr = existingAttrs.some((a) => a.name.toUpperCase() === 'NAME');
    const hasValueAttr = existingAttrs.some((a) => a.name.toUpperCase() === 'VALUE');

    if (el.smashed && hasNameAttr && hasValueAttr) {
      showToast(`Popisky součástky ${elementName} jsou již oddělené — uchopte jejich anchor bod (+) nástrojem MOVE`);
      return;
    }

    const nextAttrs = [...existingAttrs];
    if (!hasNameAttr) {
      const pkgNameTxt = pkg?.texts.find((t) => t.value.trim().toUpperCase() === '>NAME');
      const pos = pkgNameTxt
        ? transformPoint(pkgNameTxt.x, pkgNameTxt.y, el.x, el.y, el.rot, el.mirrored)
        : { x: el.x, y: el.y + 2.2 };
      nextAttrs.push({
        name: 'NAME',
        x: Number(pos.x.toFixed(3)),
        y: Number(pos.y.toFixed(3)),
        size: pkgNameTxt?.size || 1.0,
        layer: el.mirrored ? 26 : 25,
        rot: ((pkgNameTxt?.rot || 0) + el.rot) % 360,
        mirrored: Boolean(el.mirrored),
        display: 'value',
      });
    }
    if (!hasValueAttr) {
      const pkgValTxt = pkg?.texts.find((t) => t.value.trim().toUpperCase() === '>VALUE');
      const pos = pkgValTxt
        ? transformPoint(pkgValTxt.x, pkgValTxt.y, el.x, el.y, el.rot, el.mirrored)
        : { x: el.x, y: el.y - 2.2 };
      nextAttrs.push({
        name: 'VALUE',
        x: Number(pos.x.toFixed(3)),
        y: Number(pos.y.toFixed(3)),
        size: pkgValTxt?.size || 0.9,
        layer: el.mirrored ? 28 : 27,
        rot: ((pkgValTxt?.rot || 0) + el.rot) % 360,
        mirrored: Boolean(el.mirrored),
        display: 'value',
      });
    }

    mutateProject((prev) => ({
      ...prev,
      board: {
        ...prev.board,
        elements: prev.board.elements.map((item) =>
          item.name === elementName ? { ...item, smashed: true, attributes: nextAttrs } : item
        ),
      },
    }));
    showToast(`Součástka ${elementName} rozdělena (SMASH) — popisky >NAME a >VALUE lze přesouvat za jejich anchor bod (+)`);
  };

  // Board-specific mutations
  const canEditBoardPrimitive = (target: BoardPrimitiveRef, board = project.board) => {
    const layer = boardPrimitiveLayer(board, target);
    if (layer === undefined || layers.some(l => l.number === layer && l.locked)) return false;
    if (target.kind === 'element') return !board.elements.find(e => e.name === target.id)?.locked;
    if (target.kind === 'attribute') return !board.elements.find(e => e.name === target.elementName)?.locked;
    return true;
  };
  const ensureBoardEditable = (target: BoardPrimitiveRef) => {
    if (canEditBoardPrimitive(target)) return true;
    showToast('Objekt je zamčený nebo již neexistuje.');
    return false;
  };
  const boardTextPrimitive = (target: SelectedBoardText): BoardPrimitiveRef => target.kind === 'plain'
    ? { kind: 'text', id: target.textId } : { kind: 'attribute', id: target.attrName, elementName: target.elementName };

  const handleMoveElementsAndTracesGroup = (
    elementMoves: { name: string; dx: number; dy: number }[],
    traceMoves: { signal: string; wireId: string; dx: number; dy: number }[],
    extraMoves?: BoardExtraGroupMoves
  ) => {
    mutateProject((prev) => ({
      ...prev,
      board: moveBoardGroupContinuous(prev.board, editorLibraries,
        elementMoves.filter(m => canEditBoardPrimitive({ kind: 'element', id: m.name }, prev.board)),
        traceMoves.filter(m => canEditBoardPrimitive({ kind: 'trace', id: m.wireId, signal: m.signal }, prev.board)), false, [],
        extraMoves && {
          texts: extraMoves.texts?.filter(m => canEditBoardPrimitive(m.target.kind === 'plain' ? { kind: 'text', id: m.target.textId }
            : { kind: 'attribute', id: m.target.attrName, elementName: m.target.elementName }, prev.board)),
          signalPolygons: extraMoves.signalPolygons?.filter(m => canEditBoardPrimitive({ kind: 'polygon', id: m.polygonId, signal: m.signal }, prev.board)),
          plainPolygons: extraMoves.plainPolygons?.filter(m => canEditBoardPrimitive({ kind: 'polygon', id: m.id }, prev.board)),
          plainWires: extraMoves.plainWires?.filter(m => canEditBoardPrimitive({ kind: 'wire', id: m.id }, prev.board)),
          plainRects: extraMoves.plainRects?.filter(m => canEditBoardPrimitive({ kind: 'rect', id: m.id }, prev.board)),
          plainCircles: extraMoves.plainCircles?.filter(m => canEditBoardPrimitive({ kind: 'circle', id: m.id }, prev.board)),
          vias: extraMoves.vias?.filter(m => canEditBoardPrimitive({ kind: 'via', id: m.viaId, signal: m.signal }, prev.board)),
          holes: extraMoves.holes?.filter(m => canEditBoardPrimitive({ kind: 'hole', id: m.id }, prev.board)),
        }),
    }));
  };

  const handleTransformBoardObjects = (targets: BoardPrimitiveRef[], operation: 'rotate' | 'mirror', origin: { x: number; y: number }) => {
    const prepare = (board: EagleProject['board'], selected: BoardPrimitiveRef[]) => ({ ...board, elements: board.elements.map(element =>
      selected.some(target => target.kind === 'attribute' && target.elementName === element.name) && (!element.smashed || !element.attributes?.length)
        ? { ...element, smashed: true, attributes: getDefaultElementAttributeTemplates(element, editorLibraries) } : element) });
    const source = prepare(project.board, targets);
    const transformed = operation === 'mirror' ? transformBoardPrimitives(source, targets, operation, origin) : source;
    const editable = targets.filter(target => canEditBoardPrimitive(target) && canEditBoardPrimitive(target, transformed));
    if (editable.length !== targets.length) showToast('Zamčené objekty nebyly změněny.');
    if (editable.length) mutateProject(previous => ({ ...previous, board: transformBoardPrimitives(prepare(previous.board, editable), editable, operation, origin) }));
  };

  const handleUpdateBoardTrace = (
    signal: string,
    wireId: string,
    updates: { layer?: number; width?: number; x1?: number; y1?: number; x2?: number; y2?: number }
  ) => {
    if (!ensureBoardEditable({ kind: 'trace', id: wireId, signal })) return;
    if (updates.layer !== undefined && layers.some(layer => layer.number === updates.layer && layer.locked)) {
      showToast('Cílová vrstva je zamčená.'); return;
    }
    mutateProject((prev) => ({
      ...prev,
      board: {
        ...prev.board,
        signals: prev.board.signals.map((s) =>
          s.name !== signal
            ? s
            : {
                ...s,
                wires: s.wires.map((w) => (w.id === wireId ? { ...w, ...updates } : w)),
              }
        ),
      },
    }));
  };

  const handleApplySignalTraceWidth = (signalName: string, width: number) => {
    if (!Number.isFinite(width) || width < 0.08 || width > 10) return;
    mutateProject((prev) => ({
      ...prev,
      netRuleOverrides: {
        ...(prev.netRuleOverrides || {}),
        [signalName]: {
          ...(prev.netRuleOverrides?.[signalName] || { signalName }),
          signalName,
          widthMm: width,
        },
      },
      board: {
        ...prev.board,
        signals: prev.board.signals.map((s) =>
          s.name !== signalName
            ? s
            : {
                ...s,
                wires: s.wires.map((w) => layers.some(layer => layer.number === w.layer && layer.locked) ? w : { ...w, width }),
              }
        ),
      },
    }));
    showToast(`Šířka odemčených tras signálu ${signalName} nastavena na ${width} mm`);
  };

  const handleDeleteTracesGroup = (
    traces: SelectedBoardTrace[],
    extraDeletes?: {
      elementNames?: string[];
      plainTextIds?: string[];
      signalPolygons?: { signal: string; polygonId: string }[];
      plainWires?: string[];
      plainRects?: string[];
      plainCircles?: string[];
      plainPolygons?: string[];
      vias?: { signal: string; viaId: string }[];
      holes?: string[];
    }
  ) => {
    const delSet = new Set(traces.filter(t => canEditBoardPrimitive({ kind: 'trace', id: t.wireId, signal: t.signal })).map((t) => `${t.signal}::${t.wireId}`));
    const delPolySet = new Set((extraDeletes?.signalPolygons || []).filter(p => canEditBoardPrimitive({ kind: 'polygon', id: p.polygonId, signal: p.signal })).map((p) => `${p.signal}::${p.polygonId}`));
    const delViaSet = new Set((extraDeletes?.vias || []).filter(v => canEditBoardPrimitive({ kind: 'via', id: v.viaId, signal: v.signal })).map((v) => `${v.signal}::${v.viaId}`));
    const delTextSet = new Set((extraDeletes?.plainTextIds || []).filter(id => canEditBoardPrimitive({ kind: 'text', id })));
    const delPlainWireSet = new Set((extraDeletes?.plainWires || []).filter(id => canEditBoardPrimitive({ kind: 'wire', id })));
    const delPlainRectSet = new Set((extraDeletes?.plainRects || []).filter(id => canEditBoardPrimitive({ kind: 'rect', id })));
    const delPlainCircleSet = new Set((extraDeletes?.plainCircles || []).filter(id => canEditBoardPrimitive({ kind: 'circle', id })));
    const delPlainPolySet = new Set((extraDeletes?.plainPolygons || []).filter(id => canEditBoardPrimitive({ kind: 'polygon', id })));
    const delHoleSet = new Set((extraDeletes?.holes || []).filter(id => canEditBoardPrimitive({ kind: 'hole', id })));
    const delElementSet = new Set(
      project.hasSchematic === false ? (extraDeletes?.elementNames || []).filter(id => canEditBoardPrimitive({ kind: 'element', id })) : []
    );

    mutateProject((prev) => ({
      ...prev,
      board: {
        ...prev.board,
        elements:
          delElementSet.size === 0
            ? prev.board.elements
            : prev.board.elements.filter((el) => !delElementSet.has(el.name)),
        plainTexts:
          delTextSet.size === 0
            ? prev.board.plainTexts
            : prev.board.plainTexts.filter((t) => !delTextSet.has(t.id)),
        plainWires:
          delPlainWireSet.size === 0
            ? prev.board.plainWires
            : prev.board.plainWires.filter((pw) => !delPlainWireSet.has(pw.id)),
        plainRects:
          delPlainRectSet.size === 0 || !prev.board.plainRects
            ? prev.board.plainRects
            : prev.board.plainRects.filter((pr, i) => !delPlainRectSet.has(pr.id || `bpr_${i}`)),
        plainCircles:
          delPlainCircleSet.size === 0 || !prev.board.plainCircles
            ? prev.board.plainCircles
            : prev.board.plainCircles.filter((pc, i) => !delPlainCircleSet.has(pc.id || `bpc_${i}`)),
        plainPolygons:
          delPlainPolySet.size === 0 || !prev.board.plainPolygons
            ? prev.board.plainPolygons
            : prev.board.plainPolygons.filter((pp) => !delPlainPolySet.has(pp.id)),
        holes:
          delHoleSet.size === 0
            ? prev.board.holes
            : prev.board.holes.filter((h) => !delHoleSet.has(h.id)),
        signals: prev.board.signals.map((s) => ({
          ...s,
          contactrefs:
            delElementSet.size === 0
              ? s.contactrefs
              : s.contactrefs.filter((c) => !delElementSet.has(c.element)),
          wires: s.wires.filter((w) => !delSet.has(`${s.name}::${w.id}`)),
          polygons:
            delPolySet.size === 0
              ? s.polygons
              : s.polygons.filter((p) => !delPolySet.has(`${s.name}::${p.id}`)),
          vias:
            delViaSet.size === 0
              ? s.vias
              : s.vias.filter((v) => !delViaSet.has(`${s.name}::${v.id}`)),
        })),
      },
    }));
    if (selectedBoardTrace && delSet.has(`${selectedBoardTrace.signal}::${selectedBoardTrace.wireId}`)) {
      setSelectedBoardTrace(null);
    }
    if (selectedPartName && delElementSet.has(selectedPartName)) {
      setSelectedPartName(null);
    }
  };

  const handleToggleElementLock = (name: string) => {
    mutateProject((prev) => ({
      ...prev,
      board: {
        ...prev.board,
        elements: prev.board.elements.map((e) => (e.name === name ? { ...e, locked: !e.locked } : e)),
      },
    }));
  };

  const handleRotateElement = (name: string) => {
    const element = project.board.elements.find(e => e.name === name);
    if (element) handleTransformBoardObjects([{ kind: 'element', id: name }], 'rotate', element);
  };

  const handleMirrorElement = (name: string) => {
    const element = project.board.elements.find(e => e.name === name);
    if (element) handleTransformBoardObjects([{ kind: 'element', id: name }], 'mirror', element);
  };

  const handleAddTraceSegmentsBatch = (
    signalName: string,
    segments: CurvedSegmentSpec[],
    layer: number,
    width: number
  ) => {
    if (segments.length === 0) return true;
    if (!Number.isFinite(width) || width <= 0 || !Number.isInteger(layer) || layer < 1 || layer > 16 ||
      segments.some((segment) => [segment.x1, segment.y1, segment.x2, segment.y2, segment.curve ?? 0].some((value) => !Number.isFinite(value)))) {
      showToast('Trasa nevložena: zadejte platnou šířku, souřadnice a měděnou vrstvu 1–16.');
      return false;
    }
    const stamp = Date.now().toString(36);
    const newWires = segments
      .filter((segment) => Math.hypot(segment.x2 - segment.x1, segment.y2 - segment.y1) > 0.02)
      .map((segment, index) => ({
        ...segment,
        id: `tr_${stamp}_${index}_${Math.random().toString(36).slice(2, 5)}`,
        width, layer,
        curve: segment.curve && Math.abs(segment.curve) > 0.1 ? segment.curve : undefined,
      }));
    if (newWires.length === 0) return true;
    const zones = collectBoardRestrictZones(project.board, editorLibraries);
    const zone = newWires.map((wire) => findTraceRestrictZone(zones, wire, signalName)).find(Boolean);
    if (zone) {
      showToast(`Trasa nevložena: zakázaná zóna ${zone.layer} ${zone.layerName}.`);
      return false;
    }
    const minRegionWidth = Math.max(...newWires.map(wire => regionalMinWidth(project.board, wire)));
    if (width + 0.00001 < minRegionWidth) { showToast(`Oblast limits vyžaduje šířku trasy nejméně ${minRegionWidth} mm.`); return false; }
    mutateProject((prev) => {
      const exists = prev.board.signals.some((s) => s.name === signalName);
      const nextSignals = exists
        ? prev.board.signals.map((s) => (s.name === signalName ? { ...s, wires: [...s.wires, ...newWires] } : s))
        : [...prev.board.signals, { name: signalName, contactrefs: [], wires: newWires, vias: [], polygons: [] }];
      return { ...prev, board: { ...prev.board, signals: nextSignals } };
    });
    return true;
  };

  const handleConvertBoardToHandDrawn = (style: 'rounded' | 'hand_drawn') => {
    const totalWires = project.board.signals.reduce((acc, s) => acc + s.wires.length, 0);
    if (totalWires === 0) {
      showToast('Na desce zatím nejsou žádné měděné trasy k zaoblení.');
      return;
    }
    const res = applyHandDrawnStyleToBoard(
      project,
      allLibraries,
      routeConfig,
      style,
      routeConfig.handDrawnCurvature ?? 0.78
    );
    mutateProject((prev) => ({
      ...prev,
      board: res.board,
    }));
    showToast(
      style === 'hand_drawn'
        ? `Trasy převedeny do režimu Hand-Drawn (${res.curvedSegmentsCount} zaoblených oblouků · Undo Ctrl+Z)`
        : `Rohy tras zaobleny (${res.curvedSegmentsCount} kruhových oblouků · Undo Ctrl+Z)`
    );
  };

  const handleAddVia = (signalName: string, x: number, y: number) => {
    const rules = resolveSignalRules(project, signalName, routeConfig);
    const diameter = Math.max(routeConfig.viaDiameterMm, rules.viaDiameterMm);
    const drill = Math.max(routeConfig.viaDrillMm, rules.viaDrillMm);
    if (![x, y, diameter, drill].every(Number.isFinite) || drill <= 0 || diameter < drill) {
      showToast('Prokov nevložen: zadejte platné souřadnice, vrtání a vnější průměr.');
      return false;
    }
    const zone = findViaRestrictZone(collectBoardRestrictZones(project.board, editorLibraries), { x, y, diameter }, signalName);
    const region = findViaRoutingRegion(project.board, { x, y, diameter });
    if (region) { showToast(`Prokov nevložen: ${region.zone.layerName} zakazuje via.`); return false; }
    if (zone) {
      showToast(`Prokov nevložen: zakázaná zóna ${zone.layer} ${zone.layerName}.`);
      return false;
    }
    mutateProject((prev) => {
      const via = {
        id: `via_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        x,
        y,
        drill,
        diameter,
        extent: '1-16',
        shape: routeConfig.viaShape,
      };
      const exists = prev.board.signals.some((s) => s.name === signalName);
      const nextSignals = exists
        ? prev.board.signals.map((s) => (s.name === signalName ? { ...s, vias: [...s.vias, via] } : s))
        : [...prev.board.signals, { name: signalName, contactrefs: [], wires: [], vias: [via], polygons: [] }];
      return { ...prev, board: { ...prev.board, signals: nextSignals } };
    });
    return true;
  };

  const handleAddPolygonPour = (vertices: { x: number; y: number }[], layer: number) => {
    const defaultSig = polygonConfig.signalName || highlightedNetName || 'GND';
    const layerLabel = `${layer} ${getCopperLayerName(layer)}`;
    openInlinePrompt(
      'Název signálu pro měděnou plochu (POLYGON / GND Plane)',
      `Signál pro rozlití na vrstvě ${layerLabel} (Isolate: ${polygonConfig.isolateMm} mm, Pour: ${polygonConfig.pour.toUpperCase()}, Thermals: ${polygonConfig.thermals ? 'ON' : 'OFF'})`,
      defaultSig,
      (sigNameRaw) => {
        const sigName = sigNameRaw.trim().toUpperCase() || 'GND';
        setPolygonConfig((prev) => ({ ...prev, signalName: sigName, layer }));
        mutateProject((prev) => {
          const poly = {
            id: `poly_${Date.now().toString(36)}`,
            layer,
            width: polygonConfig.widthMm,
            isolate: polygonConfig.isolateMm,
            pour: polygonConfig.pour,
            thermals: polygonConfig.thermals,
            orphans: polygonConfig.orphans,
            spacing: polygonConfig.spacingMm,
            rank: polygonConfig.rank,
            vertices,
          };
          const exists = prev.board.signals.some((s) => s.name === sigName);
          const nextSignals = exists
            ? prev.board.signals.map((s) => (s.name === sigName ? { ...s, polygons: [...s.polygons, poly] } : s))
            : [...prev.board.signals, { name: sigName, contactrefs: [], wires: [], vias: [], polygons: [poly] }];
          return { ...prev, board: { ...prev.board, signals: nextSignals } };
        });
        showToast(
          `Měděná plocha (${sigName}, ${layerLabel}, Isolate ${polygonConfig.isolateMm} mm) rozlita`
        );
      }
    );
  };

  const handlePourFullBoardGroundPlane = () => {
    const sigName = (polygonConfig.signalName || 'GND').trim().toUpperCase();
    const targetLayer = polygonConfig.layer;

    mutateProject((prev) => {
      const dimWires = prev.board.plainWires.filter((w) => w.layer === 20);
      let minX = 0;
      let minY = 0;
      let maxX = prev.board.widthMm || 60;
      let maxY = prev.board.heightMm || 40;
      if (dimWires.length > 0) {
        minX = Math.min(...dimWires.flatMap((w) => [w.x1, w.x2]));
        minY = Math.min(...dimWires.flatMap((w) => [w.y1, w.y2]));
        maxX = Math.max(...dimWires.flatMap((w) => [w.x1, w.x2]));
        maxY = Math.max(...dimWires.flatMap((w) => [w.y1, w.y2]));
      }
      const inset = Math.max(0.25, prev.board.drc.boardEdgeClearanceMm || 0.4);
      const vertices = [
        { x: Number((minX + inset).toFixed(3)), y: Number((minY + inset).toFixed(3)) },
        { x: Number((maxX - inset).toFixed(3)), y: Number((minY + inset).toFixed(3)) },
        { x: Number((maxX - inset).toFixed(3)), y: Number((maxY - inset).toFixed(3)) },
        { x: Number((minX + inset).toFixed(3)), y: Number((maxY - inset).toFixed(3)) },
      ];
      const poly = {
        id: `poly_gnd_${targetLayer}_${Date.now().toString(36)}`,
        layer: targetLayer,
        width: polygonConfig.widthMm,
        isolate: polygonConfig.isolateMm,
        pour: polygonConfig.pour,
        thermals: polygonConfig.thermals,
        orphans: polygonConfig.orphans,
        spacing: polygonConfig.spacingMm,
        rank: polygonConfig.rank,
        vertices,
      };
      const exists = prev.board.signals.some((s) => s.name === sigName);
      const nextSignals = exists
        ? prev.board.signals.map((s) =>
            s.name === sigName
              ? {
                  ...s,
                  // Replace existing full-board pour on the same layer for this signal so repeated clicks update parameters cleanly
                  polygons: [...s.polygons.filter((p) => !(p.layer === targetLayer && p.id.startsWith(`poly_gnd_${targetLayer}_`))), poly],
                }
              : s
          )
        : [...prev.board.signals, { name: sigName, contactrefs: [], wires: [], vias: [], polygons: [poly] }];
      return { ...prev, board: { ...prev.board, signals: nextSignals } };
    });
    showToast(
      `Ground Plane (${sigName}) rozlita po celé desce na vrstvě ${targetLayer} ${getCopperLayerName(targetLayer)} (Isolate ${polygonConfig.isolateMm} mm)`
    );
  };

  const handleDeletePolygonPour = (signalName: string, polygonId: string) => {
    if (!ensureBoardEditable({ kind: 'polygon', id: polygonId, signal: signalName })) return;
    mutateProject((prev) => ({
      ...prev,
      board: {
        ...prev.board,
        signals: prev.board.signals.map((s) =>
          s.name === signalName ? { ...s, polygons: s.polygons.filter((p) => p.id !== polygonId) } : s
        ),
      },
    }));
    showToast(`Měděná plocha (${signalName}) byla odstraněna`);
  };

  const handleRunRatsnest = async () => {
    ratsnestController.current?.abort();
    const controller = new AbortController();
    ratsnestController.current = controller;
    const analysisProject = project;
    const analysisLibraries = editorLibraries;
    setRatsnestAnalysis({ project: analysisProject, libraries: analysisLibraries, controller, pending: true });
    showToast('Ratsnest: počítám měď a spoje na pozadí…');
    try {
      const { copper: result, airwires } = await analyzeBoardInWorker(analysisProject, analysisLibraries, controller.signal);
      if (controller.signal.aborted) {
        setRatsnestAnalysis(current => current?.controller === controller ? null : current);
        return;
      }
      setRatsnestAnalysis({ project: analysisProject, libraries: analysisLibraries, pending: false, result: { copper: result, airwires } });
      if (result.errors.length || result.warnings.length) showToast([...result.errors, ...result.warnings].join(' '));
      else showToast(`Ratsnest: ${result.pours.reduce((count, pour) => count + pour.islands.length, 0)} měděných oblastí, ${airwires.length} nepropojených spojů.`);
    } catch (error) {
      if (controller.signal.aborted) {
        setRatsnestAnalysis(current => current?.controller === controller ? null : current);
        return;
      }
      console.error('Ratsnest analysis failed:', error);
      const message = error instanceof Error ? error.message : String(error);
      setRatsnestAnalysis({ project: analysisProject, libraries: analysisLibraries, pending: false, error: message });
      showToast(`Ratsnest selhal: ${message}`);
    }
  };

  const handleAddBoardPlainWire = (x1: number, y1: number, x2: number, y2: number, layer = 21, width = 0.15) => {
    const targetLayers = layer === -4142 ? [41, 42] : [layer];
    mutateProject((prev) => ({
      ...prev,
      board: {
        ...prev.board,
        plainWires: [
          ...prev.board.plainWires,
          ...targetLayers.map((l) => ({
            id: `bpw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
            x1,
            y1,
            x2,
            y2,
            width: Math.max(0.05, width),
            layer: l,
          })),
        ],
      },
    }));
  };

  const handleAddBoardPlainRect = (x1: number, y1: number, x2: number, y2: number, layer = 41) => {
    const targetLayers = layer === -4142 ? [41, 42] : [layer];
    mutateProject((prev) => ({
      ...prev,
      board: {
        ...prev.board,
        plainRects: [
          ...(prev.board.plainRects || []),
          ...targetLayers.map((l) => ({
            id: `bpr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
            x1: Math.min(x1, x2),
            y1: Math.min(y1, y2),
            x2: Math.max(x1, x2),
            y2: Math.max(y1, y2),
            layer: l,
          })),
        ],
      },
    }));
  };

  const handleAddBoardPlainCircle = (x: number, y: number, radius: number, layer = 20, width = 0.15) => {
    const targetLayers = layer === -4142 ? [41, 42] : [layer];
    mutateProject((prev) => ({
      ...prev,
      board: {
        ...prev.board,
        plainCircles: [
          ...(prev.board.plainCircles || []),
          ...targetLayers.map((l) => ({
            id: `bpc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
            x,
            y,
            radius: Math.max(0.1, radius),
            width: Math.max(0.05, width),
            layer: l,
          })),
        ],
      },
    }));
  };

  const handleAddBoardPlainPolygon = (vertices: { x: number; y: number }[], layer = 41, width = 0.2) => {
    if (vertices.length < 3) return;
    const targetLayers = layer === -4142 ? [41, 42] : [layer];
    mutateProject((prev) => ({
      ...prev,
      board: {
        ...prev.board,
        plainPolygons: [
          ...(prev.board.plainPolygons || []),
          ...targetLayers.map((l) => ({
            id: `bpp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
            layer: l,
            width: Math.max(0.05, width),
            isolate: 0,
            ...(isLimitsLayer(l) ? { routingRules: { noVias: true } } : {}),
            vertices,
          })),
        ],
      },
    }));
  };

  const handleDeleteBoardPlainShape = (kind: 'wire' | 'rect' | 'circle' | 'polygon', id: string) => {
    if (!ensureBoardEditable({ kind, id })) return;
    mutateProject((prev) => {
      if (kind === 'wire') {
        return {
          ...prev,
          board: { ...prev.board, plainWires: prev.board.plainWires.filter((w) => w.id !== id) },
        };
      }
      if (kind === 'rect') {
        return {
          ...prev,
          board: { ...prev.board, plainRects: (prev.board.plainRects || []).filter((r, idx) => (r.id || `bpr_${idx}`) !== id) },
        };
      }
      if (kind === 'circle') {
        return {
          ...prev,
          board: { ...prev.board, plainCircles: (prev.board.plainCircles || []).filter((c, idx) => (c.id || `bpc_${idx}`) !== id) },
        };
      }
      return {
        ...prev,
        board: { ...prev.board, plainPolygons: (prev.board.plainPolygons || []).filter((p) => p.id !== id) },
      };
    });
  };

  const handleRipupTrace = (signalName: string, wireId: string) => {
    if (!ensureBoardEditable({ kind: 'trace', signal: signalName, id: wireId })) return;
    mutateProject((prev) => ({
      ...prev,
      board: {
        ...prev.board,
        signals: prev.board.signals.map((s) =>
          s.name === signalName ? { ...s, wires: s.wires.filter((w) => w.id !== wireId) } : s
        ),
      },
    }));
  };

  const handleRipupSignal = (signalName: string) => {
    mutateProject((prev) => ({
      ...prev,
      board: {
        ...prev.board,
        signals: prev.board.signals.map((s) => (        s.name === signalName ? { ...s,
          wires: s.wires.filter(w => layers.some(l => l.number === w.layer && l.locked)),
          vias: layers.some(l => l.number === 18 && l.locked) ? s.vias : [],
        } : s)),
      },
    }));
    showToast(`Odemčené spoje signálu ${signalName} byly rozpojeny (RIPUP)`);
  };

  const handleRipupAll = () => {
    mutateProject((prev) => ({
      ...prev,
      board: {
        ...prev.board,
        signals: prev.board.signals.map((s) => ({ ...s,
          wires: s.wires.filter(w => layers.some(l => l.number === w.layer && l.locked)),
          vias: layers.some(l => l.number === 18 && l.locked) ? s.vias : [],
        })),
      },
    }));
    showToast('Odemčené měděné spoje a prokovy odstraněny (RIPUP ;)');
  };

  const handleStopQuickAutorouter = () => {
    quickRouteAbortRef.current?.abort();
  };

  const handleRunAutorouter = async () => {
    if (quickRoutingHud) {
      quickRouteAbortRef.current?.abort();
      return;
    }

    const baseSnapshot = project;
    setMode('board');

    const controller = new AbortController();
    quickRouteAbortRef.current = controller;

    let bestProgressPct = -1;
    let latestPreviewProject: EagleProject | null = null;
    let activeThreadsNow = 1;

    setQuickRoutingHud({
      label: 'PathFinder AutoRouter',
      phase: 'Inicializace Web Workerů…',
      pct: 0,
      routed: 0,
      total: 0,
      vias: 0,
      activeThreads: 1,
    });

    try {
      const results = await runSmartAutorouterAsync(
        baseSnapshot,
        editorLibraries,
        {
          ...routeConfig,
          effort: routeConfig.effort || 'medium',
        },
        {
          signal: controller.signal,
          onActiveThreadsChange: (active) => {
            activeThreadsNow = Math.max(1, active);
          },
          onVariantUpdate: (v) => {
            if (!v.project) return;
            // Stream the leading variant's live PCB routing state directly onto the Board Canvas!
            if (v.completionPct >= bestProgressPct || v.status === 'done') {
              bestProgressPct = v.completionPct;
              latestPreviewProject = v.project;
              setProject(v.project);
              setQuickRoutingHud({
                label: v.label,
                phase: v.status === 'done' ? 'Hotovo' : v.phaseLabel || 'PathFinder',
                pct: v.completionPct,
                routed: v.routedCount,
                total: v.totalAirwires,
                vias: v.viaCount,
                activeThreads: activeThreadsNow,
              });
            }
          },
        }
      );

      const winner = results.find((r) => r.status === 'done' && r.project) || results.find((r) => r.project);
      const finalChosenProject = winner?.project || latestPreviewProject;

      if (!winner || (winner.routedCount === 0 && winner.unroutedCount === 0)) {
        setProject(baseSnapshot);
        showToast('Všechny airwires jsou již propojeny');
        return;
      }

      if (winner.routedCount === 0 && winner.unroutedCount > 0) {
        setProject(baseSnapshot);
        showToast(
          `PathFinder AutoRouter nemohl najít bezkolizní cestu pro ${winner.unroutedCount} spojů (zkuste otevřít Varianty & PathFinder nebo snížit Clearance)`
        );
        return;
      }

      if (finalChosenProject) {
        // Restore baseSnapshot into historyPast and commit finalChosenProject cleanly for Ctrl+Z Undo
        setHistoryPast((h) => [...h.slice(-24), baseSnapshot]);
        setHistoryFuture([]);
        setProject({
          ...finalChosenProject,
          revision: (baseSnapshot.revision || 1) + 1,
          updatedAt: new Date().toISOString(),
        });
      }

      if (winner.unroutedCount > 0) {
        showToast(
          `PathFinder AutoRouter (${winner.label}): ${winner.routedCount}/${winner.totalAirwires} spojů (${winner.completionPct}%), ${winner.viaCount} prokovů (${winner.unroutedCount} zbývá)`
        );
      } else {
        showToast(
          `PathFinder AutoRouter (${winner.label}): 100 % propojeno (${winner.routedCount} spojů, ${winner.viaCount} prokovů, 0 křížení)`
        );
      }
    } finally {
      setQuickRoutingHud(null);
      quickRouteAbortRef.current = null;
    }
  };

  const handleAddHole = (x: number, y: number) => {
    mutateProject((prev) => ({
      ...prev,
      board: {
        ...prev.board,
        holes: [...prev.board.holes, { id: `hole_${Date.now().toString(36)}`, x, y, drill: 3.2 }],
      },
    }));
  };

  const handleApplyGrid = (nextGrid: EagleGrid) => {
    mutateProject(
      (prev) =>
        mode === 'board'
          ? { ...prev, board: { ...prev.board, grid: nextGrid } }
          : { ...prev, schematic: { ...prev.schematic, grid: nextGrid } },
      false
    );
    showToast(`Mřížka nastavena: ${nextGrid.distance} mm (Alt: ${nextGrid.altDistance} mm, ${nextGrid.style})`);
  };

  const handleSaveDrcAndBoardSize = (nextDrc: EagleDrcSettings, nextW: number, nextH: number) => {
    let updatedRef: EagleProject | null = null;
    mutateProject((prev) => {
      const resized = prev.board.widthMm === nextW && prev.board.heightMm === nextH
        ? prev : resizeBoardOutline(prev, nextW, nextH);
      updatedRef = {
        ...resized,
        board: {
          ...resized.board,
          drc: nextDrc,
        },
      };
      return updatedRef;
    });
    const target = updatedRef || project;
    const res = runDrc(target, editorLibraries);
    setDrcViolations(res);
    showToast(`DRC dokončeno (${res.length} nálezů) · Deska ${nextW}×${nextH} mm`);
  };

  const handleOpenNetClasses = (
    focusSignal?: string | null,
    tab: 'nets' | 'classes' | 'diffpairs' | 'matrix' = 'nets'
  ) => {
    setNetClassesInitialTab(tab);
    setNetClassesFocusSignal(tab === 'matrix' ? null : (focusSignal ?? highlightedNetName ?? null));
    setNetClassesModalOpen(true);
  };

  const handleSaveNetRules = (payload: {
    netClasses: EagleNetClass[];
    classClearanceMatrix: Record<string, number>;
    netRuleOverrides: Record<string, EagleNetRuleOverride>;
    diffPairs: EagleDifferentialPair[];
  }) => {
    mutateProject((prev) => ({
      ...prev,
      netClasses: payload.netClasses,
      classClearanceMatrix: payload.classClearanceMatrix,
      netRuleOverrides: payload.netRuleOverrides,
      diffPairs: payload.diffPairs,
      schematic: {
        ...prev.schematic,
        nets: prev.schematic.nets.map((n) => {
          const ov = payload.netRuleOverrides[n.name];
          return ov?.netClassId !== undefined ? { ...n, netClass: ov.netClassId } : n;
        }),
      },
    }));
    const customPairs = Object.keys(payload.classClearanceMatrix || {}).length;
    showToast(
      `Pravidla tras uložena (${payload.netClasses.length} tříd${customPairs > 0 ? `, ${customPairs} párů matice` : ''}, ${Object.keys(payload.netRuleOverrides).length} tras, ${payload.diffPairs.length} diff párů)`
    );
  };

  const handleUpdateNetRuleOverride = (signalName: string, patch: Partial<EagleNetRuleOverride> | null) => {
    mutateProject((prev) => {
      const nextOverrides = { ...(prev.netRuleOverrides || {}) };
      if (patch === null) {
        delete nextOverrides[signalName];
      } else {
        const merged: EagleNetRuleOverride = {
          ...(nextOverrides[signalName] || {}),
          ...patch,
          signalName,
        };
        (Object.keys(merged) as Array<keyof EagleNetRuleOverride>).forEach((k) => {
          if (merged[k] === undefined) delete merged[k];
        });
        const remainingKeys = Object.keys(merged).filter((k) => k !== 'signalName');
        if (remainingKeys.length === 0) delete nextOverrides[signalName];
        else nextOverrides[signalName] = merged;
      }
      return {
        ...prev,
        netRuleOverrides: nextOverrides,
        schematic: {
          ...prev.schematic,
          nets: prev.schematic.nets.map((n) =>
            n.name === signalName && patch?.netClassId !== undefined ? { ...n, netClass: patch.netClassId } : n
          ),
        },
      };
    });
  };

  // =========================================================================
  // Authentic Autodesk EAGLE Command Line Executor (CMD:)
  // =========================================================================
  const handleExecuteCommand = (rawCmd: string) => {
    const trimmed = rawCmd.trim();
    const parts = trimmed.split(/\s+/);
    const cmd = parts[0].toUpperCase();
    const arg = parts.slice(1).join(' ');

    if (cmd === 'ADD') {
      if (project.hasSchematic === false) {
        setMode('board');
        setAddDialogOpen(true);
      } else {
        setMode('schematic');
        setAddDialogOpen(true);
      }
    } else if (cmd === 'SIGNAL' || cmd === 'AIRWIRE') {
      if (project.hasSchematic === false) {
        setMode('board');
        setBoardTool('signal');
      } else {
        showToast('V projektu se schématem vytvářejte spoje (NET) ve schématu');
        setMode('schematic');
        setSchematicTool('net');
      }
    } else if (cmd === 'INVOKE') {
      if (project.hasSchematic === false) {
        showToast('INVOKE vyžaduje schéma (.sch) — tento projekt je samostatná deska');
        return;
      }
      setMode('schematic');
      if (arg) {
        const target = project.schematic.parts.find((p) => p.name.toUpperCase() === arg.trim().toUpperCase());
        if (target) {
          setInvokeModalPart(target.name);
        } else {
          showToast(`Součástka '${arg}' nebyla nalezena`);
        }
      } else {
        setSchematicTool('invoke');
      }
    } else if (cmd === 'BOARD' || cmd === 'BRD') {
      setMode('board');
    } else if (cmd === 'SCHEMATIC' || cmd === 'SCH') {
      if (project.hasSchematic === false) {
        showToast(`Projekt ${project.name} je samostatná deska bez schématu (.brd)`);
      }
      setMode('schematic');
    } else if (cmd === 'LIBRARY' || cmd === 'LBR') {
      setMode('library');
    } else if (cmd === 'SHEET') {
      setMode('schematic');
      if (arg.toUpperCase().startsWith('ADD') || arg.toUpperCase() === 'NEW') {
        const desc = arg.replace(/^(ADD|NEW)\s*/i, '').trim();
        handleAddSheet(desc || undefined);
      } else {
        const num = parseInt(arg, 10);
        if (Number.isFinite(num) && num >= 1) {
          const sheets = project.schematic.sheets || [{ number: 1, description: 'Hlavní zapojení' }];
          if (sheets.some((s) => s.number === num)) {
            setActiveSheet(num);
            showToast(`Přepnuto na list ${num}`);
          } else {
            handleAddSheet(`List ${num}`);
          }
        }
      }
    } else if (cmd === 'EDIT' && /^\.S\d+$/i.test(arg.trim())) {
      const num = parseInt(arg.trim().slice(2), 10);
      if (Number.isFinite(num) && num >= 1) {
        setMode('schematic');
        setActiveSheet(num);
        showToast(`Přepnuto na list ${num} (${arg.trim()})`);
      }
    } else if (cmd === 'WIDTH') {
      const w = parseFloat(arg);
      if (Number.isFinite(w) && w >= 0.08 && w <= 10) {
        setTraceWidthMm(w);
        showToast(`Šířka trasy (WIDTH) nastavena na ${w} mm`);
      }
    } else if (cmd === 'PAN' || cmd === 'HAND') {
      if (mode === 'board') setBoardTool('pan');
      else setSchematicTool('pan');
    } else if (cmd === 'ZOOM' || cmd === 'WINDOW') {
      if (arg.toUpperCase() === 'FIT') {
        triggerZoom('fit');
      } else if (mode === 'board') {
        setBoardTool('zoom');
      } else {
        setSchematicTool('zoom');
      }
    } else if (cmd === 'GROUP') {
      if (mode === 'board') setBoardTool('group');
      else setSchematicTool('group');
    } else if (cmd === 'MOVE') {
      if (mode === 'board') setBoardTool('move');
      else setSchematicTool('move');
    } else if (cmd === 'LOCK') {
      setMode('board');
      setBoardTool('lock');
    } else if (cmd === 'NET') {
      setMode('schematic');
      setSchematicTool('net');
    } else if (cmd === 'WIRE' || cmd === 'LINE' || cmd === 'DIMENSION') {
      if (mode === 'board' || cmd === 'DIMENSION') {
        setMode('board');
        setBoardTool('wire');
      } else {
        setSchematicTool('wire');
      }
    } else if (cmd === 'RECT' || cmd === 'RECTANGLE' || cmd === 'KEEPOUT' || cmd === 'RESTRICT') {
      setMode('board');
      setBoardTool('rect');
    } else if (cmd === 'CIRCLE') {
      setMode('board');
      setBoardTool('circle');
    } else if (cmd === 'POLYGON' || cmd === 'POLY' || cmd === 'GND') {
      setMode('board');
      if (arg) {
        setPolygonConfig((prev) => ({ ...prev, signalName: arg.trim().toUpperCase() }));
      }
      setBoardTool('polygon');
    } else if (cmd === 'MEASURE') {
      if (mode === 'board') setBoardTool('measure');
      else setSchematicTool('measure');
    } else if (cmd === 'ROUTE') {
      setMode('board');
      setBoardTool('route');
    } else if (cmd === 'AUTO' || cmd === 'AUTOROUTE') {
      if (arg === ';') {
        handleRunAutorouter();
      } else {
        setMode('board');
        setAutorouterModalOpen(true);
      }
    } else if (cmd === 'RIPUP') {
      if (arg === ';') {
        handleRipupAll();
      } else if (arg) {
        handleRipupSignal(arg.toUpperCase());
      } else {
        setMode('board');
        setBoardTool('ripup');
      }
    } else if (cmd === 'VIA') {
      setMode('board');
      setBoardTool('via');
    } else if (cmd === 'ROTATE') {
      if (mode === 'board') setBoardTool('rotate');
      else setSchematicTool('rotate');
    } else if (cmd === 'MIRROR') {
      if (mode === 'board') setBoardTool('mirror');
      else setSchematicTool('mirror');
    } else if (cmd === 'DELETE') {
      if (mode === 'board') setBoardTool('delete');
      else setSchematicTool('delete');
    } else if (cmd === 'ERC') {
      const res = runErc(project, editorLibraries);
      setErcViolations(res);
      showToast(`ERC dokončeno: ${res.length} upozornění/chyb`);
    } else if (cmd === 'DRC' || cmd === 'DRU') {
      setDrcDialogOpen(true);
    } else if (cmd === 'ATTACH' || cmd === 'ROM' || cmd === 'JED' || cmd === 'PLD') {
      const targetName = arg ? arg.trim().toUpperCase() : selectedPartName;
      const found = targetName
        ? project.schematic.parts.find((p) => p.name.toUpperCase() === targetName.toUpperCase())
        : project.schematic.parts[0];
      if (found) {
        handleOpenPartAttachments(found.name);
      } else {
        showToast('Vyberte nejprve součástku nebo zadejte např. ATTACH U1');
      }
    } else if (cmd === 'CLASS' || cmd === 'NETCLASS' || cmd === 'DIFFPAIR') {
      handleOpenNetClasses(arg ? arg.trim().toUpperCase() : highlightedNetName);
    } else if (cmd === 'RATSNEST') {
      handleRunRatsnest();
    } else if (cmd === 'LAYER' || cmd === 'DISPLAY') {
      setLayerDialogOpen(true);
    } else if (cmd === 'GRID') {
      const num = parseFloat(arg);
      if (Number.isFinite(num) && num > 0) {
        const cur = mode === 'board' ? project.board.grid : project.schematic.grid;
        handleApplyGrid({ ...cur, distance: num });
      } else {
        setGridDialogOpen(true);
      }
    } else if (cmd === 'SMASH') {
      setMode('board');
      if (arg) {
        handleSmashElement(arg.trim().toUpperCase());
      } else {
        setBoardTool('smash');
      }
    } else if (cmd === 'TEXT') {
      if (mode === 'board') setBoardTool('text');
      else setSchematicTool('text');
    } else if (cmd === 'ISOLATE' || cmd === 'ISO') {
      setMode('board');
      if (!arg) {
        handleToggleIsolateMode();
      } else if (arg.toUpperCase() === 'OFF' || arg.toUpperCase() === 'ALL') {
        handleClearIsolatedSignals();
        showToast('Izolovaný režim ukončen — zobrazeny všechny signály');
      } else {
        const names = arg
          .split(/[\s,;]+/)
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean);
        setIsolatedSignals(names);
        setIsolateModeActive(names.length > 0);
        if (names.length > 0) {
          setHighlightedNetName(names[0]);
          showToast(`Izolovány signály: ${names.join(', ')}`);
        }
      }
    } else if (cmd === 'SHOW' && arg) {
      setHighlightedNetName(arg.toUpperCase());
      showToast(`Zvýrazněn signál ${arg.toUpperCase()}`);
    } else if (cmd === 'ZOOM' || cmd === 'FIT') {
      triggerZoom('fit');
    } else if (cmd === 'CAM' || cmd === 'EXPORT') {
      setCamModalOpen(true);
    } else if (cmd === 'GIT') {
      setGitModalOpen(true);
    } else {
      showToast(`Neznámý příkaz '${rawCmd}' (zkuste: ADD, SHEET 2, GROUP, MOVE, NET, ROUTE, WIDTH 0.4, POLYGON GND, AUTO, RIPUP ;, DRC, GRID)`);
    }
  };

  // =========================================================================
  // Project, Library, XML Import & Git Sync Handlers
  // =========================================================================
  const handleCreateNewProject = async (
    name: string,
    description: string,
    projectKind: 'paired' | 'board-only' = 'paired'
  ) => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const id = `proj_${name.replace(/[^a-zA-Z0-9_\-]/g, '_').toLowerCase().slice(0, 40)}_${Date.now().toString(36)}`;
    const hasSchematic = projectKind !== 'board-only';
    const fresh: EagleProject = {
      id,
      name,
      description,
      eagleVersion: '9.6.2',
      hasSchematic,
      revision: 1,
      updatedAt: new Date().toISOString(),
      schematic: createEmptySchematic(name),
      board: createEmptyBoard(60, 40),
    };
    lastSavedRevisionRef.current = 0;
    setProject(fresh);
    setHistoryPast([]);
    setHistoryFuture([]);
    setSelectedPartName(null);
    setSelectedBoardTrace(null);
    setSelectedSchematicWire(null);
    setHighlightedNetName(null);
    setIsolatedSignals([]);
    setIsolateModeActive(false);
    setErcViolations([]);
    setDrcViolations([]);
    setPendingAddPart(null);
    setPendingInvokeGate(null);
    setActiveSheet(1);
    setProjectEmbeddedLibraries([]);
    setMode(hasSchematic ? 'schematic' : 'board');
    if (uid) {
      await triggerCloudAndGitSave(fresh, allLibraries);
    }
    showToast(
      hasSchematic
        ? `Vytvořen projekt ${name} (${name}.sch + ${name}.brd · F/B Sync aktivní)`
        : `Vytvořena samostatná deska ${name}.brd (bez schématu — součástky vkládejte přímo na DPS přes ADD)`
    );
  };

  const handleLoadSampleProject = (templateId: string, openMode: 'schematic' | 'board' = 'board') => {
    const tpl = SAMPLE_PROJECT_TEMPLATES.find((t) => t.id === templateId);
    if (!tpl) return;
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    openRequestSeqRef.current += 1;
    setProjectLoadingName(null);
    lastSavedRevisionRef.current = 0;
    const loaded: EagleProject = { ...tpl.create(), hasSchematic: true };
    setProject(loaded);
    setHistoryPast([]);
    setHistoryFuture([]);
    setIsolatedSignals([]);
    setIsolateModeActive(false);
    setActiveSheet(1);
    setSelectedPartName(null);
    setSelectedBoardTrace(null);
    setSelectedSchematicWire(null);
    setHighlightedNetName(null);
    setPendingAddPart(null);
    setPendingInvokeGate(null);
    setErcViolations([]);
    setDrcViolations([]);
    setProjectEmbeddedLibraries([]);
    setMode(openMode);
    showToast(
      `Načten vzorový projekt ${loaded.name} (${tpl.category}) — vyzkoušejte Net Classes, AutoRouter a DRC`
    );
  };

  const handleOpenCloudProject = async (projectId: string, targetMode?: 'schematic' | 'board') => {
    const meta = cloudProjects.find((p) => p.id === projectId);
    if (!meta) return;

    // If this project is ALREADY loaded in memory, just switch directly to the requested file view
    if (project.id === projectId && !projectLoadingName) {
      if (project.hasSchematic === false) {
        setMode('board');
      } else {
        setMode(targetMode || 'schematic');
      }
      return;
    }

    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }

    const reqSeq = ++openRequestSeqRef.current;
    setProjectLoadingName(meta.name);
    setPendingAddPart(null);
    setPendingInvokeGate(null);

    try {
      if (!uid) {
        throw new Error('Pro načtení cloudového projektu musíte být přihlášeni.');
      }
      const loaded = await loadProjectFromCloud(uid, projectId, meta);
      if (openRequestSeqRef.current !== reqSeq) return;

      const mergedLibs = [...loaded.embeddedLibraries, ...cloudLibraries, ...builtInLibraries];
      const baseSchematic = loaded.hasSchematic
        ? loaded.parsedSchematic || createEmptySchematic(meta.name)
        : createEmptySchematic(meta.name);
      const baseBoard = loaded.parsedBoard || createEmptyBoard(60, 40);

      let nextProj: EagleProject = {
        id: meta.id,
        name: meta.name,
        description: meta.description,
        eagleVersion: meta.eagleVersion || '9.6.2',
        hasSchematic: loaded.hasSchematic,
        schematic: baseSchematic,
        board: baseBoard,
        netClasses: loaded.netClasses,
        classClearanceMatrix: loaded.classClearanceMatrix,
        gitRepo: meta.gitRepo,
        gitBranch: meta.gitBranch,
        gitPath: meta.gitPath,
        gitLastCommitSha: meta.gitLastCommitSha,
        lastEditedByDevice: loaded.updatedByDevice || meta.lastEditedByDevice,
        revision: loaded.revision,
        updatedAt: meta.updatedAt || new Date().toISOString(),
      };

      // If a paired project has .sch without .brd yet, synthesize its board cleanly from its own schematic
      if (loaded.hasSchematic && loaded.parsedSchematic && !loaded.parsedBoard) {
        nextProj = syncSchematicToBoard(nextProj, mergedLibs);
      }

      isRemoteUpdateRef.current = true;
      lastSavedRevisionRef.current = nextProj.revision;
      setProjectEmbeddedLibraries(loaded.embeddedLibraries);
      setProject(nextProj);
      if (nextProj.board.drc) {
        const defCls = nextProj.netClasses?.find((c) => c.id === 0);
        const brdDrc = nextProj.board.drc;
        const syncedClr =
          !brdDrc.druName && defCls?.clearanceMm && defCls.clearanceMm > 0
            ? Math.max(brdDrc.minClearanceMm ?? 0.2, defCls.clearanceMm)
            : brdDrc.minClearanceMm ?? defCls?.clearanceMm ?? 0.2;
        handleUpdateRouteConfig({
          activeCopperLayers: parseLayerSetupLayers(brdDrc?.layerSetup),
          clearanceMm: syncedClr,
          traceWidthMm: Math.max(defCls?.widthMm ?? 0, brdDrc.minTraceWidthMm ?? 0.254),
          viaDrillMm: Math.max(defCls?.viaDrillMm ?? 0, brdDrc.minDrillMm ?? 0.4),
          viaDiameterMm:
            defCls?.viaDiameterMm ??
            Math.max(0.7, (defCls?.viaDrillMm ?? brdDrc.minDrillMm ?? 0.4) + 2 * (brdDrc.annularRingMm ?? 0.2)),
        });
      }
      setHistoryPast([]);
      setHistoryFuture([]);
      setSelectedPartName(null);
      setSelectedBoardTrace(null);
      setSelectedSchematicWire(null);
      setHighlightedNetName(null);
      setIsolatedSignals([]);
      setIsolateModeActive(false);
      setErcViolations([]);
      setDrcViolations([]);
      setActiveSheet(1);
      setCloudSyncState('synced');

      const resolvedMode: EditorMode = nextProj.hasSchematic === false ? 'board' : targetMode || 'schematic';
      setMode(resolvedMode);
      window.setTimeout(() => {
        isRemoteUpdateRef.current = false;
      }, 200);

      showToast(
        nextProj.hasSchematic === false
          ? `Otevřena samostatná deska ${meta.name}.brd (${nextProj.board.elements.length} součástek)`
          : `Otevřen projekt ${meta.name} (${nextProj.schematic.parts.length} součástek · ${meta.name}.sch + ${meta.name}.brd)`
      );
    } catch (err) {
      if (openRequestSeqRef.current !== reqSeq) return;
      console.error('Failed to load project from cloud:', err);
      showToast(
        err instanceof Error ? `Nepodařilo se načíst projekt ${meta.name}: ${err.message}` : `Chyba načítání projektu ${meta.name}`
      );
    } finally {
      if (openRequestSeqRef.current === reqSeq) {
        setProjectLoadingName(null);
      }
    }
  };

  const handleDeleteProject = async (projectId: string) => {
    if (!uid) return;
    if (project.id === projectId) {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      setProject((prev) => ({
        ...prev,
        id: `proj_local_${Date.now().toString(36)}`,
      }));
      // Allow React effect cleanup to unsubscribe from projects/{id}/files/* before deleting parent doc
      await new Promise((resolve) => window.setTimeout(resolve, 60));
    }
    await deleteProjectFromCloud(projectId);
    showToast('Projekt byl odstraněn z cloudu');
  };

  const handleToggleLibrary = async (libId: string) => {
    const isBuiltIn = builtInLibraries.some((l) => l.id === libId);
    if (isBuiltIn) {
      setBuiltInLibraries((prev) => prev.map((l) => (l.id === libId ? { ...l, enabled: !l.enabled } : l)));
    } else {
      const target = cloudLibraries.find((l) => l.id === libId);
      if (target && uid) {
        await toggleCloudLibraryEnabled(libId, !target.enabled);
      } else {
        setCloudLibraries((prev) => prev.map((l) => (l.id === libId ? { ...l, enabled: !l.enabled } : l)));
      }
    }
  };

  const handleSaveLibrary = async (updated: EagleLibrary) => {
    setCloudLibraries((prev) => {
      const exists = prev.some((l) => l.id === updated.id);
      return exists ? prev.map((l) => (l.id === updated.id ? updated : l)) : [...prev, updated];
    });
    setActiveLibraryId(updated.id);
    const devCount = Object.keys(updated.devicesets).length;
    if (uid) {
      try {
        await saveLibraryToCloud(uid, updated);
        showToast(`Knihovna ${updated.name} (${devCount} součástek) uložena a synchronizována do cloudu`);
      } catch (err) {
        console.error('Failed to save library to cloud:', err);
        showToast(
          err instanceof Error
            ? `Chyba ukládání ${updated.name} do cloudu: ${err.message}`
            : `Knihovna ${updated.name} je načtena lokálně, ale nepodařilo se ji uložit do cloudu`
        );
      }
    } else {
      showToast(`Knihovna ${updated.name} (${devCount} součástek) uložena lokálně (přihlaste se pro cloud synchronizaci)`);
    }
  };

  const handleCreateNewLibrary = () => {
    const freshLib: EagleLibrary = {
      id: `lib_user_${Date.now().toString(36)}`,
      name: `custom-parts-${cloudLibraries.length + 1}.lbr`,
      description: 'Vlastní moderní knihovna Autodesk EAGLE (.lbr)',
      enabled: true,
      builtIn: false,
      symbols: {
        IC_CUSTOM: {
          name: 'IC_CUSTOM',
          wires: [
            { id: 'w1', x1: -5.08, y1: 5.08, x2: 5.08, y2: 5.08, width: 0.254, layer: 94 },
            { id: 'w2', x1: 5.08, y1: 5.08, x2: 5.08, y2: -5.08, width: 0.254, layer: 94 },
            { id: 'w3', x1: 5.08, y1: -5.08, x2: -5.08, y2: -5.08, width: 0.254, layer: 94 },
            { id: 'w4', x1: -5.08, y1: -5.08, x2: -5.08, y2: 5.08, width: 0.254, layer: 94 },
          ],
          rects: [],
          circles: [],
          texts: [
            { id: 't1', x: -5.08, y: 6, size: 1.524, layer: 95, value: '>NAME' },
            { id: 't2', x: -5.08, y: -7.2, size: 1.524, layer: 96, value: '>VALUE' },
          ],
          pins: [
            { name: 'VCC', x: -7.62, y: 2.54, length: 'short', direction: 'pwr', rot: 0 },
            { name: 'GND', x: -7.62, y: -2.54, length: 'short', direction: 'pwr', rot: 0 },
            { name: 'SIG', x: 7.62, y: 0, length: 'short', direction: 'io', rot: 180 },
          ],
        },
      },
      packages: {
        'SOT-23-3': {
          name: 'SOT-23-3',
          description: 'Standard SOT-23-3 SMD Footprint',
          wires: [
            { id: 'pw1', x1: -1.5, y1: 0.7, x2: 1.5, y2: 0.7, width: 0.127, layer: 21 },
            { id: 'pw2', x1: 1.5, y1: 0.7, x2: 1.5, y2: -0.7, width: 0.127, layer: 21 },
            { id: 'pw3', x1: 1.5, y1: -0.7, x2: -1.5, y2: -0.7, width: 0.127, layer: 21 },
            { id: 'pw4', x1: -1.5, y1: -0.7, x2: -1.5, y2: 0.7, width: 0.127, layer: 21 },
          ],
          rects: [],
          circles: [],
          texts: [{ id: 'pt1', x: -1.4, y: 1.4, size: 0.8, layer: 25, value: '>NAME' }],
          smds: [
            { name: '1', x: -0.95, y: -1.1, dx: 0.65, dy: 0.85, layer: 1 },
            { name: '2', x: 0.95, y: -1.1, dx: 0.65, dy: 0.85, layer: 1 },
            { name: '3', x: 0, y: 1.1, dx: 0.65, dy: 0.85, layer: 1 },
          ],
          pads: [],
          holes: [],
        },
      },
      devicesets: {
        CUSTOM_PART: {
          name: 'CUSTOM_PART',
          prefix: 'U',
          description: 'Vlastní SMD součástka SOT-23-3',
          symbolName: 'IC_CUSTOM',
          packageName: 'SOT-23-3',
          defaultValue: 'CUSTOM',
          connects: [
            { gate: 'G$1', pin: 'VCC', pad: '1' },
            { gate: 'G$1', pin: 'GND', pad: '2' },
            { gate: 'G$1', pin: 'SIG', pad: '3' },
          ],
        },
      },
      updatedAt: new Date().toISOString(),
    };
    void handleSaveLibrary(freshLib);
    setMode('library');
  };

  const handleDeleteLibrary = async (libId: string) => {
    setCloudLibraries((prev) => prev.filter((l) => l.id !== libId));
    if (uid) {
      await deleteCloudLibrary(libId);
    }
    showToast('Knihovna odstraněna');
  };

  const handleExportLibraryXml = (lib: EagleLibrary) => {
    const xml = serializeLibraryToXml(lib);
    const blob = new Blob([xml], { type: 'application/xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = lib.name.toLowerCase().endsWith('.lbr') ? lib.name : `${lib.name}.lbr`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportEagleFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    let importedLibsCount = 0;
    let importedEpfCount = 0;
    let parsedSch: {
      name: string;
      schematic: EagleProject['schematic'];
      embeddedLibraries: EagleLibrary[];
      netClasses?: EagleNetClass[];
      classClearanceMatrix?: Record<string, number>;
    } | null = null;
    let parsedBrd: {
      name: string;
      board: EagleProject['board'];
      embeddedLibraries: EagleLibrary[];
      netClasses?: EagleNetClass[];
      classClearanceMatrix?: Record<string, number>;
    } | null = null;
    const newlyAddedLibs: EagleLibrary[] = [];

    let totalImportedDevices = 0;

    for (const file of files) {
      const lower = file.name.toLowerCase();
      try {
        const buffer = await file.arrayBuffer();
        const text = decodeEagleFileBuffer(buffer);
        if (lower.endsWith('.lbr')) {
          const parsedLib = parseLibraryXml(text, file.name);
          const existingByName = cloudLibraries.find(
            (l) => l.name.toLowerCase() === parsedLib.name.toLowerCase()
          );
          const lib = existingByName ? { ...parsedLib, id: existingByName.id } : parsedLib;
          await handleSaveLibrary(lib);
          newlyAddedLibs.push(lib);
          importedLibsCount += 1;
          totalImportedDevices += Object.keys(lib.devicesets).length;
        } else if (lower.endsWith('.sch')) {
          const { schematic, embeddedLibraries, netClasses, classClearanceMatrix } = parseSchematicXml(text);
          parsedSch = {
            name: file.name.replace(/\.sch$/i, ''),
            schematic,
            embeddedLibraries,
            netClasses,
            classClearanceMatrix,
          };
        } else if (lower.endsWith('.brd')) {
          const { board, embeddedLibraries, netClasses, classClearanceMatrix } = parseBoardXml(text);
          parsedBrd = {
            name: file.name.replace(/\.brd$/i, ''),
            board,
            embeddedLibraries,
            netClasses,
            classClearanceMatrix,
          };
        } else if (lower.endsWith('.epf')) {
          importedEpfCount += 1;
        } else if (lower.endsWith('.dru')) {
          const parsedDru = parseEagleDruFile(text, file.name);
          mutateProject((prev) => ({
            ...prev,
            board: {
              ...prev.board,
              drc: parsedDru.drc,
            },
          }));
          handleUpdateRouteConfig(parsedDru.suggestedRouteConfig);
          showToast(
            `Načtena pravidla Autodesk EAGLE DRU (${file.name}): Clearance ${parsedDru.drc.minClearanceMm} mm, Width ${parsedDru.drc.minTraceWidthMm} mm, Drill ${parsedDru.drc.minDrillMm} mm`
          );
          if (files.length === 1) return;
        } else if (lower.endsWith('.xml')) {
          // Auto-detect EAGLE XML root type
          if (text.includes('<library')) {
            const parsedLib = parseLibraryXml(text, file.name);
            const existingByName = cloudLibraries.find(
              (l) => l.name.toLowerCase() === parsedLib.name.toLowerCase()
            );
            const lib = existingByName ? { ...parsedLib, id: existingByName.id } : parsedLib;
            await handleSaveLibrary(lib);
            newlyAddedLibs.push(lib);
            importedLibsCount += 1;
            totalImportedDevices += Object.keys(lib.devicesets).length;
          } else if (text.includes('<schematic')) {
            const { schematic, embeddedLibraries, netClasses, classClearanceMatrix } = parseSchematicXml(text);
            parsedSch = {
              name: file.name.replace(/\.xml$/i, ''),
              schematic,
              embeddedLibraries,
              netClasses,
              classClearanceMatrix,
            };
          } else if (text.includes('<board')) {
            const { board, embeddedLibraries, netClasses, classClearanceMatrix } = parseBoardXml(text);
            parsedBrd = {
              name: file.name.replace(/\.xml$/i, ''),
              board,
              embeddedLibraries,
              netClasses,
              classClearanceMatrix,
            };
          }
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : `Nepodařilo se načíst ${file.name}`);
      }
    }

    // Keep project-embedded libraries separate so user library refreshes never wipe them
    const embeddedByName = new Map<string, EagleLibrary>();
    for (const elib of [
      ...(parsedSch?.embeddedLibraries || []),
      ...(parsedBrd?.embeddedLibraries || []),
    ]) {
      const key = elib.name.replace(/\.lbr$/i, '').toLowerCase();
      const existing = embeddedByName.get(key);
      if (!existing) {
        embeddedByName.set(key, elib);
      } else {
        embeddedByName.set(key, {
          ...existing,
          symbols: { ...existing.symbols, ...elib.symbols },
          packages: { ...existing.packages, ...elib.packages },
          devicesets: { ...existing.devicesets, ...elib.devicesets },
        });
      }
    }
    const embeddedAll = Array.from(embeddedByName.values());
    if (parsedSch || parsedBrd) {
      setProjectEmbeddedLibraries(embeddedAll);
    }

    const mergedLibs = [...embeddedAll, ...newlyAddedLibs, ...cloudLibraries, ...builtInLibraries];

    // Import paired .sch + .brd (or standalone .sch / standalone .brd) as a cleanly isolated EAGLE project
    if (parsedSch || parsedBrd) {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      const projName = parsedSch?.name || parsedBrd?.name || 'Imported_Design';
      const newProjectId = `proj_${projName.replace(/[^a-zA-Z0-9_\-]/g, '_').toLowerCase().slice(0, 38)}_${Date.now().toString(36)}`;
      const hasSchematic = Boolean(parsedSch);

      const importedClasses = parsedBrd?.netClasses || parsedSch?.netClasses;
      const importedMatrix = {
        ...(parsedSch?.classClearanceMatrix || {}),
        ...(parsedBrd?.classClearanceMatrix || {}),
      };

      // NEVER inherit schematic or board data from the previously open project!
      let importedProject: EagleProject = {
        id: newProjectId,
        name: projName,
        description: hasSchematic
          ? `Importováno z Autodesk EAGLE (${[
              parsedSch ? '.sch' : null,
              parsedBrd ? '.brd' : null,
              importedEpfCount > 0 ? '.epf' : null,
            ]
              .filter(Boolean)
              .join(' + ')})`
          : `Samostatná deska bez schématu — importováno z Autodesk EAGLE (.brd${importedEpfCount > 0 ? ' + .epf' : ''})`,
        eagleVersion: '9.6.2',
        hasSchematic,
        revision: 1,
        updatedAt: new Date().toISOString(),
        schematic: parsedSch ? parsedSch.schematic : createEmptySchematic(projName),
        board: parsedBrd ? parsedBrd.board : createEmptyBoard(80, 60),
        netClasses: importedClasses && importedClasses.length > 0 ? importedClasses : undefined,
        classClearanceMatrix: Object.keys(importedMatrix).length > 0 ? importedMatrix : undefined,
      };

      // Only synthesize board elements from schematic when .brd was NOT provided alongside .sch
      if (parsedSch && !parsedBrd) {
        importedProject = syncSchematicToBoard(importedProject, mergedLibs);
      }

      lastSavedRevisionRef.current = 0;
      setProject(importedProject);
      if (parsedBrd) {
        const defCls = importedClasses?.find((c) => c.id === 0);
        const brdDrc = parsedBrd.board.drc;
        handleUpdateRouteConfig({
          activeCopperLayers: parseLayerSetupLayers(brdDrc?.layerSetup),
          clearanceMm: Math.max(brdDrc?.minClearanceMm ?? 0.2, defCls?.clearanceMm ?? 0),
          traceWidthMm: Math.max(defCls?.widthMm ?? 0, brdDrc?.minTraceWidthMm ?? 0.254),
          viaDrillMm: Math.max(defCls?.viaDrillMm ?? 0, brdDrc?.minDrillMm ?? 0.4),
          viaDiameterMm: defCls?.viaDiameterMm ?? Math.max(0.7, (defCls?.viaDrillMm ?? brdDrc?.minDrillMm ?? 0.4) + 2 * (brdDrc?.annularRingMm ?? 0.2)),
        });
      }
      setHistoryPast([]);
      setHistoryFuture([]);
      setSelectedPartName(null);
      setSelectedSchematicWire(null);
      setSelectedBoardTrace(null);
      setHighlightedNetName(null);
      setIsolatedSignals([]);
      setIsolateModeActive(false);
      setErcViolations([]);
      setDrcViolations([]);
      setPendingAddPart(null);
      setPendingInvokeGate(null);
      setActiveSheet(1);
      setMode(hasSchematic ? 'schematic' : 'board');

      if (uid) {
        await triggerCloudAndGitSave(importedProject, mergedLibs);
      }
    }

    const summary: string[] = [];
    if (parsedSch && parsedBrd) summary.push(`projekt ${parsedSch.name} (.sch + .brd)`);
    else if (parsedSch) summary.push(`schéma ${parsedSch.name}.sch (s novou deskou .brd)`);
    else if (parsedBrd) summary.push(`samostatná deska ${parsedBrd.name}.brd (bez schématu)`);
    if (importedLibsCount > 0) summary.push(`${importedLibsCount}× knihovna .lbr (${totalImportedDevices} součástek)`);
    if (importedEpfCount > 0 && !parsedSch && !parsedBrd) summary.push('konfigurace .epf');

    if (summary.length > 0) {
      showToast(`Import z Autodesk EAGLE dokončen: ${summary.join(', ')}`);
    } else {
      showToast('Vyberte soubory Autodesk EAGLE (.sch, .brd, .lbr nebo .epf)');
    }
  };

  const handleGitPullImported = async (payload: {
    headSha: string;
    files: Array<{ path: string; name: string; ext: 'sch' | 'brd' | 'lbr'; content: string }>;
    repoLabel: string;
  }) => {
    let parsedSch: { name: string; schematic: EagleProject['schematic']; embeddedLibraries: EagleLibrary[]; netClasses?: EagleNetClass[]; classClearanceMatrix?: Record<string, number> } | null = null;
    let parsedBrd: { name: string; board: EagleProject['board']; embeddedLibraries: EagleLibrary[]; netClasses?: EagleNetClass[]; classClearanceMatrix?: Record<string, number> } | null = null;
    let lbrCount = 0;

    for (const f of payload.files) {
      try {
        if (f.ext === 'lbr') {
          const lib = parseLibraryXml(f.content, f.name);
          lib.sourceRepo = payload.repoLabel;
          await handleSaveLibrary(lib);
          lbrCount += 1;
        } else if (f.ext === 'sch' && !parsedSch) {
          const parsed = parseSchematicXml(f.content);
          parsedSch = { name: f.name.replace(/\.sch$/i, ''), ...parsed };
        } else if (f.ext === 'brd' && !parsedBrd) {
          const parsed = parseBoardXml(f.content);
          parsedBrd = { name: f.name.replace(/\.brd$/i, ''), ...parsed };
        }
      } catch {
        // skip unsupported or corrupted file
      }
    }

    if (parsedSch || parsedBrd) {
      const projName = parsedSch?.name || parsedBrd?.name || 'Git_Project';
      const hasSchematic = Boolean(parsedSch);
      const embeddedAll = [...(parsedSch?.embeddedLibraries || []), ...(parsedBrd?.embeddedLibraries || [])];
      setProjectEmbeddedLibraries(embeddedAll);
      const mergedLibs = [...embeddedAll, ...cloudLibraries, ...builtInLibraries];
      const importedClasses = parsedBrd?.netClasses || parsedSch?.netClasses;
      const importedMatrix = {
        ...(parsedSch?.classClearanceMatrix || {}),
        ...(parsedBrd?.classClearanceMatrix || {}),
      };

      let pulledProject: EagleProject = {
        id: `proj_${projName.replace(/[^a-zA-Z0-9_\-]/g, '_').toLowerCase().slice(0, 38)}_${Date.now().toString(36)}`,
        name: projName,
        description: `Načteno z Gitu (${payload.repoLabel})`,
        eagleVersion: '9.6.2',
        hasSchematic,
        revision: 1,
        updatedAt: new Date().toISOString(),
        schematic: parsedSch ? parsedSch.schematic : createEmptySchematic(projName),
        board: parsedBrd ? parsedBrd.board : createEmptyBoard(80, 60),
        netClasses: importedClasses && importedClasses.length > 0 ? importedClasses : undefined,
        classClearanceMatrix: Object.keys(importedMatrix).length > 0 ? importedMatrix : undefined,
        gitRepo: payload.repoLabel,
        gitLastCommitSha: payload.headSha,
      };
      if (parsedSch && !parsedBrd) {
        pulledProject = syncSchematicToBoard(pulledProject, mergedLibs);
      }
      setProject(pulledProject);
      if (parsedBrd) {
        const defCls = importedClasses?.find((c) => c.id === 0);
        const brdDrc = parsedBrd.board.drc;
        handleUpdateRouteConfig({
          activeCopperLayers: parseLayerSetupLayers(brdDrc?.layerSetup),
          clearanceMm: Math.max(brdDrc?.minClearanceMm ?? 0.2, defCls?.clearanceMm ?? 0),
          traceWidthMm: Math.max(defCls?.widthMm ?? 0, brdDrc?.minTraceWidthMm ?? 0.254),
          viaDrillMm: Math.max(defCls?.viaDrillMm ?? 0, brdDrc?.minDrillMm ?? 0.4),
          viaDiameterMm: defCls?.viaDiameterMm ?? Math.max(0.7, (defCls?.viaDrillMm ?? brdDrc?.minDrillMm ?? 0.4) + 2 * (brdDrc?.annularRingMm ?? 0.2)),
        });
      }
      setHistoryPast([]);
      setHistoryFuture([]);
      setSelectedPartName(null);
      setSelectedBoardTrace(null);
      setSelectedSchematicWire(null);
      setMode(hasSchematic ? 'schematic' : 'board');
      if (uid) {
        await triggerCloudAndGitSave(pulledProject, mergedLibs);
      }
    }
    showToast(
      `Git Pull dokončen: ${lbrCount} knihoven .lbr${parsedSch ? `, schéma ${parsedSch.name}.sch` : ''}${
        parsedBrd ? `, deska ${parsedBrd.name}.brd` : ''
      }`
    );
  };

  const handleQuickPushLibraryToGit = async (lib: EagleLibrary) => {
    if (!gitConfig?.owner || !gitConfig?.repo) {
      setGitModalTab('settings');
      setGitModalOpen(true);
      showToast('Nejprve si nastavte vlastní Git repozitář pro nahrání knihovny');
      return;
    }
    try {
      const prefix = (gitConfig.basePath || '').replace(/^\/+|\/+$/g, '');
      const fileName = lib.name.toLowerCase().endsWith('.lbr') ? lib.name : `${lib.name}.lbr`;
      const path = prefix ? `${prefix}/libraries/${fileName}` : `libraries/${fileName}`;
      const res = await pushFilesToGit({
        provider: gitConfig.provider || 'github',
        serverUrl: gitConfig.serverUrl,
        owner: gitConfig.owner,
        repo: gitConfig.repo,
        branch: gitConfig.branch || 'main',
        message: `Upload EAGLE library ${fileName}`,
        authorName: gitConfig.authorName || undefined,
        authorEmail: gitConfig.authorEmail || undefined,
        files: [{ path, content: serializeLibraryToXml(lib) }],
      });
      if (uid) await saveUserGitConfig(uid, { ...gitConfig, lastSyncSha: res.sha });
      showToast(`Knihovna ${fileName} nahrána na Git (${res.shortSha})`);
    } catch (err) {
      setGitModalTab('settings');
      setGitModalOpen(true);
      showToast(err instanceof Error ? err.message : 'Připojte svůj Git účet v Nastavení Gitu');
    }
  };

  const handleSaveGitConfig = async (cfg: GitRepoConfig) => {
    setGitConfig(cfg);
    if (uid) {
      await saveUserGitConfig(uid, cfg);
    }
  };

  const handleSaveUserGitToken = async (payload: {
    provider: GitProvider;
    serverUrl: string;
    accessToken: string;
  }): Promise<string | null> => {
    if (!uid) return null;
    const hint = await saveUserGitCredentials(uid, payload);
    setSavedTokenHint(hint);
    return hint;
  };

  const handleClearUserGitToken = async () => {
    if (!uid) return;
    await deleteUserGitCredentials(uid);
    setSavedTokenHint(null);
  };

  const handleToggleLayer = (layerNum: number) => {
    if (soloLayerNum !== null) {
      setSoloLayerNum(null);
      preSoloVisibilityRef.current = null;
    }
    setLayers((prev) => prev.map((l) => (l.number === layerNum ? { ...l, visible: !l.visible } : l)));
  };

  const handleUpdateLayer = (layerNum: number, patch: Partial<EagleLayer>) => {
    setLayers((prev) => prev.map((l) => (l.number === layerNum ? { ...l, ...patch } : l)));
  };

  const handleToggleSoloLayer = (layerNum: number) => {
    if (soloLayerNum === layerNum) {
      const saved = preSoloVisibilityRef.current;
      setSoloLayerNum(null);
      preSoloVisibilityRef.current = null;
      if (saved) {
        setLayers((prev) => prev.map((l) => ({ ...l, visible: saved.get(l.number) ?? l.visible })));
      }
      showToast('Solo režim ukončen — vrstvy obnoveny');
    } else {
      if (soloLayerNum === null) {
        preSoloVisibilityRef.current = new Map(layers.map((l) => [l.number, l.visible]));
      }
      setSoloLayerNum(layerNum);
      setLayers((prev) => prev.map((l) => ({ ...l, visible: l.number === layerNum || l.number === 20 })));
      const lObj = layers.find((l) => l.number === layerNum);
      showToast(`Solo vrstva: ${layerNum} ${lObj?.name || ''} (+ 20 Dimension)`);
    }
  };

  const handleApplyVisibleLayerSet = (visibleNums: number[], label?: string) => {
    const set = new Set(visibleNums);
    setSoloLayerNum(null);
    preSoloVisibilityRef.current = null;
    setLayers((prev) => prev.map((l) => ({ ...l, visible: set.has(l.number) })));
    if (label) showToast(`Aplikován preset vrstev: ${label}`);
  };

  const handleApplyLayerPreset = (
    preset: 'all' | 'top' | 'bottom' | 'none' | 'copper' | 'assembly' | 'keepout'
  ) => {
    setSoloLayerNum(null);
    preSoloVisibilityRef.current = null;
    if (preset === 'all') {
      setLayers((prev) => prev.map((l) => ({ ...l, visible: true })));
      showToast('Zobrazeny všechny vrstvy');
      return;
    }
    const found = BUILTIN_BOARD_LAYER_PRESETS.find((p) => p.id === preset);
    if (found) {
      handleApplyVisibleLayerSet(found.visibleLayers, found.name);
    }
  };

  const handleSaveCustomPreset = (name: string) => {
    const visibleLayers = layers.filter((l) => l.visible).map((l) => l.number);
    const nextPreset: BoardLayerPreset = {
      id: `preset_${Date.now().toString(36)}`,
      name,
      visibleLayers,
    };
    setCustomLayerPresets((prev) => {
      const updated = [...prev, nextPreset];
      saveCustomLayerPresets(updated);
      return updated;
    });
    showToast(`Preset vrstev „${name}“ uložen (${visibleLayers.length} vrstev)`);
  };

  const handleDeleteCustomPreset = (id: string) => {
    setCustomLayerPresets((prev) => {
      const updated = prev.filter((p) => p.id !== id);
      saveCustomLayerPresets(updated);
      return updated;
    });
  };

  const handleAddCustomLayer = (number: number, name: string, color: string) => {
    setLayers((prev) => {
      if (prev.some((l) => l.number === number)) return prev;
      return [
        ...prev,
        { number, name, color, fill: 1, visible: true, active: true, custom: true },
      ].sort((a, b) => a.number - b.number);
    });
    showToast(`Přidána vlastní vrstva ${number} ${name}`);
  };

  const handleDeleteCustomLayer = (number: number) => {
    setLayers((prev) => prev.filter((l) => !(l.number === number && l.custom)));
    showToast(`Vlastní vrstva ${number} byla odstraněna`);
  };

  const handleResetLayerColors = () => {
    const stdColors = new Map(STANDARD_EAGLE_LAYERS.map((l) => [l.number, l.color]));
    setLayers((prev) => prev.map((l) => ({ ...l, color: stdColors.get(l.number) || l.color })));
    showToast('Výchozí barvy vrstev EAGLE obnoveny');
  };

  const handleUnlockAllLayers = () => {
    setLayers((prev) => prev.map((l) => ({ ...l, locked: false })));
    showToast('Všechny vrstvy odemčeny');
  };

  const handleChangePlainShapeLayer = (
    kind: 'wire' | 'rect' | 'circle' | 'polygon',
    id: string,
    newLayer: number
  ) => {
    mutateProject((prev) => ({
      ...prev,
      board: {
        ...prev.board,
        plainWires:
          kind === 'wire'
            ? prev.board.plainWires.map((w) => (w.id === id ? { ...w, layer: newLayer } : w))
            : prev.board.plainWires,
        plainRects:
          kind === 'rect'
            ? (prev.board.plainRects || []).map((r, i) =>
                (r.id || `bpr_${i}`) === id ? { ...r, layer: newLayer } : r
              )
            : prev.board.plainRects,
        plainCircles:
          kind === 'circle'
            ? (prev.board.plainCircles || []).map((c, i) =>
                (c.id || `bpc_${i}`) === id ? { ...c, layer: newLayer } : c
              )
            : prev.board.plainCircles,
        plainPolygons:
          kind === 'polygon'
            ? (prev.board.plainPolygons || []).map((p) => (p.id === id ? { ...p, layer: newLayer } : p))
            : prev.board.plainPolygons,
      },
    }));
    const targetName = layers.find((l) => l.number === newLayer)?.name || String(newLayer);
    showToast(`Objekt přesunut do vrstvy ${newLayer} ${targetName}`);
  };

  const handleMoveBoardLayerObjects = (fromLayer: number, toLayer: number) => {
    if (fromLayer === toLayer) return;
    let movedCount = 0;
    mutateProject((prev) => {
      const canMoveTraces = fromLayer >= 1 && fromLayer <= 16 && toLayer >= 1 && toLayer <= 16;
      const nextSignals = canMoveTraces
        ? prev.board.signals.map((sig) => ({
            ...sig,
            wires: sig.wires.map((w) => {
              if (w.layer === fromLayer) {
                movedCount++;
                return { ...w, layer: toLayer };
              }
              return w;
            }),
            polygons: sig.polygons.map((p) => {
              if (p.layer === fromLayer) {
                movedCount++;
                return { ...p, layer: toLayer };
              }
              return p;
            }),
          }))
        : prev.board.signals;

      const nextPlainWires = prev.board.plainWires.map((w) => {
        if (w.layer === fromLayer) {
          movedCount++;
          return { ...w, layer: toLayer };
        }
        return w;
      });
      const nextPlainRects = (prev.board.plainRects || []).map((r) => {
        if (r.layer === fromLayer) {
          movedCount++;
          return { ...r, layer: toLayer };
        }
        return r;
      });
      const nextPlainCircles = (prev.board.plainCircles || []).map((c) => {
        if (c.layer === fromLayer) {
          movedCount++;
          return { ...c, layer: toLayer };
        }
        return c;
      });
      const nextPlainPolygons = (prev.board.plainPolygons || []).map((p) => {
        if (p.layer === fromLayer) {
          movedCount++;
          return { ...p, layer: toLayer };
        }
        return p;
      });
      const nextPlainTexts = prev.board.plainTexts.map((t) => {
        if (t.layer === fromLayer) {
          movedCount++;
          return { ...t, layer: toLayer };
        }
        return t;
      });

      return {
        ...prev,
        board: {
          ...prev.board,
          signals: nextSignals,
          plainWires: nextPlainWires,
          plainRects: nextPlainRects,
          plainCircles: nextPlainCircles,
          plainPolygons: nextPlainPolygons,
          plainTexts: nextPlainTexts,
        },
      };
    });
    showToast(
      movedCount > 0
        ? `Přesunuto ${movedCount} objektů z vrstvy ${fromLayer} do vrstvy ${toLayer}`
        : `Na vrstvě ${fromLayer} nebyly žádné přesunutelné objekty`
    );
  };

  const handleClearBoardLayerObjects = (layerNum: number) => {
    mutateProject((prev) => ({
      ...prev,
      board: {
        ...prev.board,
        signals:
          layerNum >= 1 && layerNum <= 16
            ? prev.board.signals.map((sig) => ({
                ...sig,
                wires: sig.wires.filter((w) => w.layer !== layerNum),
                polygons: sig.polygons.filter((p) => p.layer !== layerNum),
              }))
            : layerNum === 18
            ? prev.board.signals.map((sig) => ({ ...sig, vias: [] }))
            : prev.board.signals,
        plainWires: prev.board.plainWires.filter((w) => w.layer !== layerNum),
        plainRects: (prev.board.plainRects || []).filter((r) => r.layer !== layerNum),
        plainCircles: (prev.board.plainCircles || []).filter((c) => c.layer !== layerNum),
        plainPolygons: (prev.board.plainPolygons || []).filter((p) => p.layer !== layerNum),
        plainTexts: prev.board.plainTexts.filter((t) => t.layer !== layerNum),
        holes: layerNum === 45 ? [] : prev.board.holes,
      },
    }));
    const lName = layers.find((l) => l.number === layerNum)?.name || '';
    showToast(`Objekty na vrstvě ${layerNum} ${lName} byly vyčištěny (Ctrl+Z vrátí zpět)`);
  };

  const handleFlipSignalTracesLayer = (signalName: string) => {
    if (layers.some(layer => (layer.number === 1 || layer.number === 16) && layer.locked)) {
      showToast('Nejprve odemkněte vrstvy Top i Bottom.'); return;
    }
    mutateProject((prev) => ({
      ...prev,
      board: {
        ...prev.board,
        signals: prev.board.signals.map((sig) =>
          sig.name === signalName
            ? {
                ...sig,
                wires: sig.wires.map((w) =>
                  w.layer === 1 ? { ...w, layer: 16 } : w.layer === 16 ? { ...w, layer: 1 } : w
                ),
              }
            : sig
        ),
      },
    }));
    showToast(`Trasy signálu ${signalName} přehozeny mezi 1 Top ↔ 16 Bottom`);
  };

  // Authentic EAGLE contextual bottom hint bar copy based on active tool
  const activeToolHint = useMemo(() => {
    if (mode === 'schematic') {
      const map: Record<SchematicTool, string> = {
        info: 'INFO (I): Klikněte na součástku nebo spoj pro inspekci · Tažení zleva doprava = Window (celé), zprava doleva = Crossing (dotčené)',
        pan: 'RUČIČKA / PAN (Q): Táhněte levým tlačítkem (nebo touchpadem) pro plynulý posun pohledu okna',
        zoom: 'LUPA / ZOOM WINDOW (Z): Tažením označte obdélník, který se přiblíží na celé okno · Levý klik = přiblížit · Pravý klik / Alt+klik = oddálit · F2 = vše',
        show: 'SHOW (S): Klikněte na spoj nebo součástku pro zvýraznění celé sítě napříč schématem i DPS',
        group: 'GROUP (G): AutoCAD výběr — zleva doprava (modré) vybere jen celé objekty, zprava doleva (zelené) i částečně dotčené součástky a spoje',
        move: 'MOVE (M): Přesouvejte součástky i vybrané spoje · Tažení po prázdné ploše = AutoCAD výběr · Pravý klik = otočit 90° · Alt = jemná mřížka',
        copy: 'COPY (C): Klikněte na součástku pro okamžité duplikování',
        mirror: 'MIRROR (F): Klikněte na součástku pro horizontální zrcadlení',
        rotate: 'ROTATE (R): Klikněte na součástku pro otočení o 90°',
        delete: 'DELETE (D): Klikněte na součástku nebo spoj pro odstranění',
        add: 'ADD (A): Klikněte na plátno pro umístění · Pravý klik / R = otočit 90° · U víceblokových IO (74139) automaticky vkládá další hradlo · Esc = konec',
        invoke: 'INVOKE (K): Klikněte na víceblokovou součástku (např. 74HC139) pro vytažení dalších hradel (A, B) nebo skrytého napájecího bloku (PWR)',
        net: 'NET (N): Klikněte na pin pro zahájení elektrického spoje · Pravý klik přepíná Wire Bend (0–4) · Esc = konec',
        wire: 'WIRE (W): Kreslení dokumentačních čar na vrstvě 94 · Pravý klik přepíná Wire Bend · Esc = konec',
        junction: 'JUNCTION (J): Klikněte na křížení spojů pro vytvoření elektrického uzlu',
        label: 'LABEL (L): Klikněte pro vložení štítku názvu aktuálně vybrané sítě',
        name: 'NAME: Klikněte na součástku nebo vodič sítě pro přejmenování označení (např. R12, VCC)',
        value: 'VALUE: Klikněte na součástku pro změnu hodnoty (např. 10k, 100nF)',
        text: 'TEXT (T): Klikněte na plátno pro vložení víceřádkového Rich Textu (tučné, kurzíva, barva, zarovnání)',
        measure: 'MEASURE (E): Klikněte na dva body pro přesné měření vzdálenosti (mm / mil) a úhlu',
      };
      return map[schematicTool];
    }
    if (mode === 'board') {
      const map: Record<BoardTool, string> = {
        info: 'INFO (I): Výběr pouzdra, trasy, textu, prokovu, otvoru nebo obrysu tvaru/polygonu · Polygon a prokov otevřou vlastnosti',
        pan: 'RUČIČKA / PAN (Q): Táhněte levým tlačítkem (nebo touchpadem) pro plynulý posun pohledu desky',
        zoom: 'LUPA / ZOOM WINDOW (Z): Tažením označte obdélník, který se přiblíží na celé okno · Levý klik = přiblížit · Pravý klik / Alt+klik = oddálit · F2 = celá deska',
        show: 'SHOW (S): Výběr objektu a zvýraznění signálu padu, trasy, prokovu nebo polygonu · Esc = zobrazit vše',
        group: 'GROUP (G): Výběr součástek, tras, textů, polygonů, tvarů, prokovů i otvorů — zleva doprava celé objekty, zprava doleva i dotčené',
        add: 'ADD (A) [Deska bez schématu]: Klikněte na desku pro vložení vybraného pouzdra · Pravý klik = otočit 90° · Esc = konec',
        signal: 'SIGNAL (Airwire) [Deska bez schématu]: Klikněte na první pad a poté na druhý pad pro propojení elektrickým signálem (vytvoří Airwire pro AutoRouter/ROUTE)',
        move: 'MOVE (M): Polygon za vrchol = posun vrcholu, za hranu = posun hrany, Ctrl = celý polygon · Přesun také pro pouzdra, trasy, texty, prokovy, otvory a tvary · Esc = zrušit',
        mirror: 'MIRROR (F): Zrcadlí objekt nebo vybranou skupinu a přepne odpovídající horní/spodní vrstvy',
        rotate: 'ROTATE (R): Otočí objekt o 90°; u vybrané skupiny je středem bod kliknutí',
        lock: 'LOCK (L): Klikněte na součástku pro zamknutí/odemknutí pozice proti nechtěnému posunu',
        route: 'ROUTE (U): Klikněte na pad nebo airwire · Pravý klik mění Wire Bend (0–4) · Mezerník = vložit Via a přepnout vrstvu (1–16) · Esc = konec',
        ripup: 'RIPUP (K): Klikněte na trasu nebo prokov pro odstranění · Hromadné rozpojení zachovává zamčené vrstvy',
        via: 'VIA (V): Klikněte pro vložení prokovu skrz vrstvy 1–16',
        polygon: 'POLYGON (P): Naklikejte rohy měděné plochy (GND Plane na vrstvě 1–16) nebo zakázané zóny Restrict/Keepout · Dvojklik uzavře plochu',
        wire: 'LINE / WIRE (W): Kreslení čar v aktivní vrstvě (20 Dimension, 41/42/43 Restrict, 39/40 Keepout, 46 Milling, 21 tPlace) · Pravý klik mění Wire Bend',
        rect: 'RECT / KEEPOUT (B): Klikněte na dva protilehlé rohy pro vytvoření zóny Restrict/Keepout (tRestrict, bRestrict, vRestrict, tKeepout) nebo obdélníku',
        circle: 'CIRCLE (C): Klikněte na střed a poté poloměr kružnice v aktivní vrstvě (20 Dimension, 46 Milling, Restrict/Keepout, tPlace)',
        hole: 'HOLE (H): Klikněte pro vložení montážního otvoru 3.2 mm (Layer 45)',
        measure: 'MEASURE (E): Klikněte na dva body pro měření rozteče v mm a mil',
        text: 'TEXT (T): Klikněte na desku pro vložení víceřádkového Rich Textu na libovolnou vrstvu (potisk, dokumentace, měď)',
        name: 'NAME (N): Klikněte na součástku nebo trasu/signál pro rychlé přejmenování',
        value: 'VALUE: Klikněte na součástku pro rychlou změnu hodnoty (např. 10k, 100nF)',
        smash: 'SMASH (X): Klikněte na součástku pro oddělení >NAME a >VALUE — získají vlastní anchor bod (+) pro samostatný posun a otočení',
        delete:
          project.hasSchematic === false
            ? 'DELETE (D): Klikněte na hranu polygonu/tvaru, prokov, otvor, součástku, trasu nebo text'
            : 'DELETE (D): Klikněte na hranu polygonu/tvaru, prokov, otvor, trasu nebo text (součástky se mažou ve schématu)',
      };
      return map[boardTool];
    }
    return '';
  }, [mode, schematicTool, boardTool, project.hasSchematic]);

  return (
    <div className="h-screen w-screen flex flex-col bg-[#181B20] text-[#E6E9EF] overflow-hidden">
      <TopBar
        mode={mode}
        onChangeMode={setMode}
        project={project}
        user={user}
        cloudSyncState={cloudSyncState}
        gitConfig={gitConfig}
        cursorCoords={cursorCoords}
        altPressed={altPressed}
        canUndo={historyPast.length > 0}
        canRedo={historyFuture.length > 0}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onOpenGridDialog={() => setGridDialogOpen(true)}
        onToggleGridUnit={() => {
          const currGrid = mode === 'board' ? project.board.grid : project.schematic.grid;
          const nextUnit: 'mm' | 'mil' = currGrid.unit === 'mil' ? 'mm' : 'mil';
          const nextGrid: EagleGrid = { ...currGrid, unit: nextUnit };
          handleApplyGrid(nextGrid);
        }}
        onOpenLayerDialog={() => setLayerDialogOpen(true)}
        onOpenDrcDialog={() => setDrcDialogOpen(true)}
        onOpenNetClasses={() => handleOpenNetClasses(highlightedNetName)}
        onRunErc={() => {
          const res = runErc(project, editorLibraries);
          setErcViolations(res);
          showToast(`ERC kontrola dokončena (${res.length} nálezů)`);
        }}
        onRunRatsnest={handleRunRatsnest}
        onRunAutorouter={() => {
          setMode('board');
          setAutorouterModalOpen(true);
        }}
        onRipupAll={handleRipupAll}
        onOpenAddDialog={() => {
          if (project.hasSchematic === false) {
            setMode('board');
          } else {
            setMode('schematic');
          }
          setAddDialogOpen(true);
        }}
        onZoomAction={triggerZoom}
        activeNavTool={
          mode === 'board'
            ? boardTool === 'pan' || boardTool === 'zoom'
              ? boardTool
              : null
            : mode === 'schematic'
            ? schematicTool === 'pan' || schematicTool === 'zoom'
              ? schematicTool
              : null
            : null
        }
        onSelectNavTool={(navTool) => {
          if (mode === 'board') {
            setBoardTool(navTool);
          } else if (mode === 'schematic') {
            setPendingAddPart(null);
            setSchematicTool(navTool);
          }
        }}
        onExecuteCommand={handleExecuteCommand}
        onManualSave={() => {
          if (uid) {
            void triggerCloudAndGitSave(project, editorLibraries);
          } else {
            setAuthDialogOpen(true);
          }
        }}
        onOpenGitModal={() => {
          setGitModalTab(gitConfig?.owner && gitConfig?.repo ? 'push' : 'settings');
          setGitModalOpen(true);
        }}
        onOpenCamModal={() => setCamModalOpen(true)}
        onSignIn={() => setAuthDialogOpen(true)}
        onSignOut={() => {
          void Promise.allSettled([disconnectGit(), signOutUser()]).then((results) => {
            const logout = results[1];
            if (logout.status === 'fulfilled') {
              setUser(null);
              setCloudProjects([]);
              setCloudLibraries([]);
              setGitConfig(null);
              setSavedTokenHint(null);
              setCloudSyncState('local');
            }
            if (results.some((result) => result.status === 'rejected')) {
              console.error('Sign out operations failed:', results.filter((result) => result.status === 'rejected'));
              showToast(logout.status === 'fulfilled'
                ? 'Odhlášeno. Git relaci se nepodařilo ukončit, zkontrolujte připojení.'
                : 'Odhlášení se nezdařilo; obnovte stránku a zkuste to znovu');
            } else {
              showToast('Odhlášeno — cloudová i Git relace bezpečně ukončena');
            }
          });
        }}
      />

      {/* Main Workspace Area */}
      <div className="relative flex flex-1 min-h-0 overflow-hidden">
        {projectLoadingName && (
          <div className="absolute inset-0 z-50 bg-[#12151B]/90 backdrop-blur-xs flex items-center justify-center">
            <div className="bg-[#1C212A] border border-[#343E52] rounded-lg px-6 py-5 shadow-2xl flex items-center gap-4 max-w-md">
              <div className="w-6 h-6 rounded-full border-2 border-[#2E7DDF] border-t-transparent animate-spin shrink-0" />
              <div>
                <div className="text-sm font-semibold text-white">Načítám projekt {projectLoadingName}</div>
                <div className="text-xs text-[#9AA5B4] mt-0.5">
                  Stahuji soubory projektu (.sch / .brd) z cloudu a ověřuji konzistenci…
                </div>
              </div>
            </div>
          </div>
        )}

        {mode === 'control-panel' && (
          <ControlPanel
            currentProject={project}
            cloudProjects={cloudProjects}
            libraries={allLibraries}
            gitConfig={gitConfig}
            isAuthenticated={Boolean(user)}
            loadingProjectName={projectLoadingName}
            onOpenProject={handleOpenCloudProject}
            onLoadSampleProject={handleLoadSampleProject}
            onCreateNewProject={handleCreateNewProject}
            onDeleteProject={handleDeleteProject}
            onShareProject={setSharingProjectId}
            onSwitchToSchematic={() => setMode('schematic')}
            onSwitchToBoard={() => setMode('board')}
            onToggleLibrary={handleToggleLibrary}
            onOpenLibraryEditor={(libId) => {
              setActiveLibraryId(libId);
              setMode('library');
            }}
            onCreateNewLibrary={handleCreateNewLibrary}
            onDeleteLibrary={handleDeleteLibrary}
            onImportEagleFiles={handleImportEagleFiles}
            onExportLibraryXml={handleExportLibraryXml}
            onOpenGitModal={() => {
              setGitModalTab('push');
              setGitModalOpen(true);
            }}
            onOpenCamModal={() => setCamModalOpen(true)}
            onQuickPushLibraryToGit={handleQuickPushLibraryToGit}
            onQuickPushProjectToGit={() => {
              setGitModalTab('push');
              setGitModalOpen(true);
            }}
          />
        )}

        {mode === 'schematic' && project.hasSchematic === false && (
          <div className="flex-1 flex items-center justify-center bg-[#15181E] p-8">
            <div className="max-w-lg w-full bg-[#1C212A] border border-amber-500/40 rounded-xl p-6 space-y-4 shadow-2xl">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-lg bg-amber-500/15 border border-amber-500/40 flex items-center justify-center shrink-0 text-amber-300 font-mono-cad font-bold text-sm">
                  .brd
                </div>
                <div>
                  <h2 className="font-display text-base font-semibold text-white">
                    Projekt „{project.name}“ je samostatná deska bez schématu
                  </h2>
                  <p className="text-xs text-[#9AA5B4] mt-1 leading-relaxed">
                    Tento projekt obsahuje pouze soubor{' '}
                    <span className="font-mono-cad text-amber-300">{project.name}.brd</span>. Aby nemohlo nikdy dojít
                    k promíchání dvou nesouvisejících zapojení, není v režimu Schematic zobrazeno žádné cizí schéma.
                  </p>
                </div>
              </div>
              <div className="bg-[#14171D] border border-[#2A303B] rounded-lg p-3.5 text-xs text-[#C5CCD6] space-y-1.5">
                <div className="font-semibold text-white">Přímý návrh na desce (Board-only režim):</div>
                <ul className="list-disc pl-4 space-y-1 text-[#9AA5B4]">
                  <li>Součástky vkládáte a mažete přímo na desce nástroji <strong className="text-white">ADD</strong> a <strong className="text-white">DELETE</strong>.</li>
                  <li>Elektrická propojení (Airwires) mezi pady tvoříte nástrojem <strong className="text-white">SIGNAL</strong> a následně routujete ručně nebo AutoRouterem.</li>
                  <li>Chcete-li pevnou vazbu Schéma ↔ Deska (F/B Sync), založte v Control Panelu nový projekt se schématem.</li>
                </ul>
              </div>
              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setMode('board')}
                  className="px-4 py-2 bg-[#2E7DDF] hover:bg-[#3A8BEE] text-white text-xs font-medium rounded transition-colors"
                >
                  Otevřít desku {project.name}.brd
                </button>
                <button
                  type="button"
                  onClick={() => setMode('control-panel')}
                  className="px-4 py-2 bg-[#252B36] hover:bg-[#303846] text-[#D4DAE4] text-xs font-medium rounded transition-colors"
                >
                  Přejít do Control Panelu (Projekty)
                </button>
              </div>
            </div>
          </div>
        )}

        {mode === 'schematic' && project.hasSchematic !== false && (
          <>
            <SchematicCanvas
              project={project}
              libraries={editorLibraries}
              activeSheet={activeSheet}
              onSelectSheet={setActiveSheet}
              onAddSheet={handleAddSheet}
              onRenameSheet={handleRenameSheet}
              onUpdateSheetMeta={handleUpdateSheetMeta}
              onReorderSheet={handleReorderSheet}
              onDuplicateSheet={handleDuplicateSheet}
              onDeleteSheet={handleDeleteSheet}
              onMovePartsToSheet={handleMovePartsToSheet}
              activeTool={schematicTool}
              onSelectTool={setSchematicTool}
              altPressed={altPressed}
              selectedPartName={selectedPartName}
              selectedNetWire={selectedSchematicWire}
              highlightedNetName={highlightedNetName}
              onSelectPart={(name) => {
                setSelectedPartName(name);
                if (name) setSelectedSchematicWire(null);
              }}
              onSelectNetWire={(wire) => {
                setSelectedSchematicWire(wire);
                if (wire) setSelectedPartName(null);
              }}
              onSelectNet={setHighlightedNetName}
              pendingAddPart={pendingAddPart}
              onPlacePendingPart={handlePlacePendingPart}
              onCancelPendingPart={() => setPendingAddPart(null)}
              pendingInvokeGate={pendingInvokeGate}
              onInvokePart={handleOpenInvokeModal}
              onOpenPartAttachments={(pName) => handleOpenPartAttachments(pName)}
              onPlaceInvokedGate={handlePlaceInvokedGate}
              onCancelInvokeGate={() => setPendingInvokeGate(null)}
              onQuickAddSupply={handleQuickAddSupply}
              onMoveInstancesAndWiresGroup={handleMoveInstancesAndWiresGroup}
              onRotateInstance={handleRotateInstance}
              onMirrorInstance={handleMirrorInstance}
              onDeletePart={handleDeletePart}
              onDeleteSelectionGroup={handleDeleteSelectionGroup}
              onCopyPart={handleCopyPart}
              onRenamePartPrompt={(pName) =>
                openInlinePrompt('Přejmenovat součástku (NAME)', 'Nové označení (např. R12, U3)', pName, (v) =>
                  handleUpdatePartProp(pName, { newName: v })
                )
              }
              onEditValuePrompt={(pName) => {
                const cur = project.schematic.parts.find((p) => p.name === pName)?.value || '';
                openInlinePrompt('Změnit hodnotu (VALUE)', `Hodnota pro ${pName}`, cur, (v) =>
                  handleUpdatePartProp(pName, { value: v })
                );
              }}
              onRenameNetPrompt={(netName) =>
                openInlinePrompt('Přejmenovat síť (NAME)', `Nový název sítě ${netName}`, netName, (v) =>
                  handleRenameNet(netName, v)
                )
              }
              onEditNetWireWidthPrompt={(netName, wireId, currentWidth) =>
                openInlinePrompt(
                  'Šířka vodiče sítě (WIDTH mm)',
                  `Zadejte tloušťku vodiče pro ${netName} (mm)`,
                  String(currentWidth),
                  (v) => {
                    const num = parseFloat(v);
                    if (Number.isFinite(num) && num >= 0.08 && num <= 5) {
                      handleUpdateSchematicWire(netName, wireId, { width: num });
                    }
                  }
                )
              }
              onOpenNetClasses={handleOpenNetClasses}
              onAddNetWire={handleAddNetWire}
              onAddPlainWire={handleAddSchematicPlainWire}
              onDeleteNetWire={handleDeleteNetWire}
              onAddJunction={handleAddJunction}
              onAddNetLabel={handleAddNetLabel}
              onAddPlainText={handleAddPlainText}
              onEditPlainText={handleEditSchematicPlainText}
              onMovePlainText={handleMoveSchematicPlainText}
              onRotatePlainText={handleRotateSchematicPlainText}
              onDeletePlainText={handleDeleteSchematicPlainText}
              onMoveNetLabel={handleMoveSchematicNetLabel}
              onRotateNetLabel={handleRotateSchematicNetLabel}
              onDeleteNetLabel={handleDeleteSchematicNetLabel}
              onOpenAddDialog={() => setAddDialogOpen(true)}
              onRunErc={() => {
                const res = runErc(project, editorLibraries);
                setErcViolations(res);
                showToast(`ERC kontrola dokončena (${res.length} nálezů)`);
              }}
              ercViolations={ercViolations}
              onCursorMove={(x, y) => setCursorCoords({ x, y })}
              zoomCommand={zoomCommand}
            />
            <InspectorPanel
              mode="schematic"
              project={project}
              libraries={editorLibraries}
              layers={layers}
              selectedPartName={selectedPartName}
              selectedBoardTrace={selectedBoardTrace}
              selectedSchematicWire={selectedSchematicWire}
              highlightedNetName={highlightedNetName}
              ercViolations={ercViolations}
              drcViolations={drcViolations}
              onSelectPart={(name) => {
                setSelectedPartName(name);
                if (name) setSelectedSchematicWire(null);
              }}
              onSelectNet={setHighlightedNetName}
              onUpdatePartProp={handleUpdatePartProp}
              onChangePartPackage={handleChangePartPackage}
              onOpenFootprint={handleOpenFootprint}
              onInvokeGate={handleStartPlaceInvokedGate}
              onOpenInvokeModal={handleOpenInvokeModal}
              onOpenPartAttachments={handleOpenPartAttachments}
              onJumpToSheet={(sheetNum) => setActiveSheet(sheetNum)}
              onUpdateBoardTrace={handleUpdateBoardTrace}
              onApplySignalTraceWidth={handleApplySignalTraceWidth}
              onUpdateSchematicWire={handleUpdateSchematicWire}
              onApplyNetWireWidth={handleApplyNetWireWidth}
              onQuickAddNetLabel={(netName, x, y) => handleAddNetLabel(x, y, netName)}
              onRipupBoardTrace={handleRipupTrace}
              onRipupSignal={handleRipupSignal}
              onRenameNet={handleRenameNet}
              onDeleteSchematicWire={(netName, wireId) => {
                handleDeleteNetWire(netName, wireId);
                setSelectedSchematicWire(null);
              }}
              routeConfig={routeConfig}
              onUpdateNetRuleOverride={handleUpdateNetRuleOverride}
              onOpenNetClasses={handleOpenNetClasses}
              onToggleLayer={handleToggleLayer}
            />
          </>
        )}

        {mode === 'board' && (
          <>
            <BoardCanvas
              onTransformBoardObjects={handleTransformBoardObjects}
              onNotify={showToast}
              project={project}
              libraries={editorLibraries}
              layers={layers}
              dimInactiveLayers={dimInactiveLayers}
              soloLayerNum={soloLayerNum}
              onToggleDimInactiveLayers={() => setDimInactiveLayers((v) => !v)}
              onToggleSoloLayer={handleToggleSoloLayer}
              onChangePlainShapeLayer={handleChangePlainShapeLayer}
              activeTool={boardTool}
              onSelectTool={setBoardTool}
              altPressed={altPressed}
              routingLayer={routingLayer}
              onChangeRoutingLayer={setRoutingLayer}
              traceWidthMm={traceWidthMm}
              onChangeTraceWidth={setTraceWidthMm}
              routeConfig={routeConfig}
              onChangeRouteConfig={handleUpdateRouteConfig}
              polygonConfig={polygonConfig}
              onChangePolygonConfig={handleUpdatePolygonConfig}
              onPourFullBoardGroundPlane={handlePourFullBoardGroundPlane}
              onDeletePolygonPour={handleDeletePolygonPour}
              selectedElementName={selectedPartName}
              selectedTrace={selectedBoardTrace}
              highlightedSignalName={highlightedNetName}
              onSelectElement={(name) => {
                setSelectedPartName(name);
                if (name) setSelectedBoardTrace(null);
              }}
              onOpenFootprint={handleOpenFootprint}
              onOpenViaProperties={(signal, viaId) => {
                const via = project.board.signals.find(candidate => candidate.name === signal)?.vias.find(via => via.id === viaId);
                if (via) setViaTarget({ signal, via });
                else showToast('Prokov již není v projektu dostupný.');
              }}
              onOpenPolygonProperties={(polygonId, signal) => {
                const polygon = signal === undefined ? project.board.plainPolygons?.find((polygon) => polygon.id === polygonId)
                  : project.board.signals.find((candidate) => candidate.name === signal)?.polygons.find((polygon) => polygon.id === polygonId);
                if (polygon) setPolygonTarget({ polygon, signal });
                else showToast('Polygon již není v projektu dostupný.');
              }}
              onSelectTrace={(trace) => {
                setSelectedBoardTrace(trace);
                if (trace) setSelectedPartName(null);
              }}
              onSelectSignal={setHighlightedNetName}
              onMoveElementsAndTracesGroup={handleMoveElementsAndTracesGroup}
              onRotateElement={handleRotateElement}
              onMirrorElement={handleMirrorElement}
              onToggleElementLock={handleToggleElementLock}
              onAddTraceSegmentsBatch={handleAddTraceSegmentsBatch}
              onConvertBoardToHandDrawn={handleConvertBoardToHandDrawn}
              onAddVia={handleAddVia}
              onAddPolygonPour={handleAddPolygonPour}
              onAddBoardPlainWire={handleAddBoardPlainWire}
              onAddBoardPlainRect={handleAddBoardPlainRect}
              onAddBoardPlainCircle={handleAddBoardPlainCircle}
              onAddBoardPlainPolygon={handleAddBoardPlainPolygon}
              onDeleteBoardPlainShape={handleDeleteBoardPlainShape}
              onUpdateTraceProp={handleUpdateBoardTrace}
              onRipupTrace={(sig, wireId) => {
                handleRipupTrace(sig, wireId);
                if (selectedBoardTrace?.wireId === wireId) setSelectedBoardTrace(null);
              }}
              onDeleteTracesGroup={handleDeleteTracesGroup}
              onRipupSignal={(sig) => {
                handleRipupSignal(sig);
                if (selectedBoardTrace?.signal === sig) setSelectedBoardTrace(null);
              }}
              onRipupAll={() => {
                handleRipupAll();
                setSelectedBoardTrace(null);
              }}
              onAddHole={handleAddHole}
              onAddBoardPlainText={handleAddBoardPlainText}
              onEditBoardPlainText={handleEditBoardPlainText}
              onMoveBoardText={handleMoveBoardText}
              onRotateBoardText={handleRotateBoardText}
              onDeleteBoardPlainText={handleDeleteBoardPlainText}
              onDeleteBoardText={handleDeleteBoardText}
              onToggleBoardGridUnit={() => {
                const nextUnit: 'mm' | 'mil' = project.board.grid.unit === 'mil' ? 'mm' : 'mil';
                handleApplyGrid({ ...project.board.grid, unit: nextUnit });
              }}
              onSmashElement={handleSmashElement}
              onRenameElementPrompt={(elName) =>
                openInlinePrompt('Přejmenovat součástku (NAME)', `Nové označení pro ${elName}`, elName, (v) =>
                  handleUpdatePartProp(elName, { newName: v })
                )
              }
              onEditElementValuePrompt={(elName) => {
                const cur = project.board.elements.find((e) => e.name === elName)?.value || '';
                openInlinePrompt('Změnit hodnotu (VALUE)', `Hodnota pro ${elName}`, cur, (v) =>
                  handleUpdatePartProp(elName, { value: v })
                );
              }}
              onRenameSignalPrompt={(sigName) =>
                openInlinePrompt('Přejmenovat signál / síť (NAME)', `Nový název signálu ${sigName}`, sigName, (v) =>
                  handleRenameNet(sigName, v)
                )
              }
              onEditTraceWidthPrompt={(sigName, wireId, currentWidth) =>
                openInlinePrompt(
                  'Šířka trasy (WIDTH mm)',
                  `Nová šířka pro segment signálu ${sigName} (mm)`,
                  String(currentWidth),
                  (v) => {
                    const num = parseFloat(v);
                    if (Number.isFinite(num) && num >= 0.08 && num <= 10) {
                      handleUpdateBoardTrace(sigName, wireId, { width: num });
                    }
                  }
                )
              }
              onApplySignalTraceWidth={handleApplySignalTraceWidth}
              onFlipSignalTracesLayer={handleFlipSignalTracesLayer}
              isolatedSignals={isolatedSignals}
              isolateModeActive={isolateModeActive}
              onToggleIsolateMode={handleToggleIsolateMode}
              onToggleIsolatedSignal={handleToggleIsolatedSignal}
              onClearIsolatedSignals={handleClearIsolatedSignals}
              pendingAddPart={project.hasSchematic === false ? pendingAddPart : null}
              onOpenAddDialog={() => setAddDialogOpen(true)}
              onPlaceBoardElement={handlePlaceBoardElement}
              onCancelPendingPart={() => setPendingAddPart(null)}
              onDeleteBoardElement={handleDeleteBoardElement}
              onConnectBoardPads={handleConnectBoardPads}
              onOpenLayerDialog={() => setLayerDialogOpen(true)}
              onOpenDrcDialog={() => setDrcDialogOpen(true)}
              onRunRatsnest={handleRunRatsnest}
              ratsnestAnalysis={currentRatsnestAnalysis}
              onRunAutorouter={handleRunAutorouter}
              onOpenAutorouterModal={() => setAutorouterModalOpen(true)}
              onOpenNetClasses={handleOpenNetClasses}
              onOpenPartAttachments={(pName) => handleOpenPartAttachments(pName)}
              drcViolations={drcViolations}
              onCursorMove={(x, y) => setCursorCoords({ x, y })}
              zoomCommand={zoomCommand}
            />
            <InspectorPanel
              mode="board"
              project={project}
              libraries={editorLibraries}
              layers={layers}
              routingLayer={routingLayer}
              onChangeRoutingLayer={setRoutingLayer}
              soloLayerNum={soloLayerNum}
              dimInactiveLayers={dimInactiveLayers}
              onToggleSoloLayer={handleToggleSoloLayer}
              onToggleDimInactiveLayers={() => setDimInactiveLayers((v) => !v)}
              onUpdateLayer={handleUpdateLayer}
              onApplyLayerPreset={handleApplyLayerPreset}
              onOpenLayerDialog={() => setLayerDialogOpen(true)}
              onFlipSignalTracesLayer={handleFlipSignalTracesLayer}
              selectedPartName={selectedPartName}
              selectedBoardTrace={selectedBoardTrace}
              selectedSchematicWire={selectedSchematicWire}
              highlightedNetName={highlightedNetName}
              isolatedSignals={isolatedSignals}
              isolateModeActive={isolateModeActive}
              onToggleIsolateMode={handleToggleIsolateMode}
              onToggleIsolatedSignal={handleToggleIsolatedSignal}
              onClearIsolatedSignals={handleClearIsolatedSignals}
              ercViolations={ercViolations}
              drcViolations={drcViolations}
              onSelectPart={(name) => {
                setSelectedPartName(name);
                if (name) setSelectedBoardTrace(null);
              }}
              onSelectNet={setHighlightedNetName}
              onUpdatePartProp={handleUpdatePartProp}
              onChangePartPackage={handleChangePartPackage}
              onOpenFootprint={handleOpenFootprint}
              onSmashElement={handleSmashElement}
              onInvokeGate={handleStartPlaceInvokedGate}
              onOpenInvokeModal={handleOpenInvokeModal}
              onOpenPartAttachments={handleOpenPartAttachments}
              onJumpToSheet={(sheetNum) => {
                setMode('schematic');
                setActiveSheet(sheetNum);
              }}
              onUpdateBoardTrace={handleUpdateBoardTrace}
              onApplySignalTraceWidth={handleApplySignalTraceWidth}
              onRipupBoardTrace={(sig, wireId) => {
                handleRipupTrace(sig, wireId);
                setSelectedBoardTrace(null);
              }}
              onRipupSignal={(sig) => {
                handleRipupSignal(sig);
                setSelectedBoardTrace(null);
              }}
              onRenameNet={handleRenameNet}
              onDeleteSchematicWire={handleDeleteNetWire}
              routeConfig={routeConfig}
              onUpdateNetRuleOverride={handleUpdateNetRuleOverride}
              onOpenNetClasses={handleOpenNetClasses}
              onToggleLayer={handleToggleLayer}
            />
          </>
        )}

        {mode === 'library' && (
          <LibraryEditor
            libraries={allLibraries}
            activeLibraryId={activeLibraryId}
            onSelectLibrary={setActiveLibraryId}
            onSaveLibrary={handleSaveLibrary}
            onPushLibraryToGit={handleQuickPushLibraryToGit}
            onExportLibraryXml={handleExportLibraryXml}
            onCreateNewLibrary={handleCreateNewLibrary}
          />
        )}
      </div>

      {/* Authentic EAGLE Bottom Contextual Tool Hint Bar */}
      {(mode === 'schematic' || mode === 'board') && (
        <div className="h-6 bg-[#14171D] border-t border-[#2A303B] px-3 flex items-center justify-between text-[11px] text-[#94A3B8] shrink-0 select-none overflow-hidden">
          <span className="truncate">{activeToolHint}</span>
          <span className="hidden md:inline font-mono-cad text-[#64748B] shrink-0 ml-4">
            Kolečko = Zoom · Prostřední / Shift+Tah = Pan · F2 = Fit · F6 = Grid
          </span>
        </div>
      )}

      {/* Dialogs */}
      {viaTarget && <ViaDialog target={viaTarget} board={project.board} onClose={() => setViaTarget(null)} onDelete={() => {
        handleDeleteTracesGroup([], { vias: [{ signal: viaTarget.signal, viaId: viaTarget.via.id }] });
        setViaTarget(null);
      }} onApply={(via, signalName) => {
        const error = validateVia(via, project.board);
        const zone = findViaRestrictZone(collectBoardRestrictZones(project.board, editorLibraries), via, signalName);
        const region = findViaRoutingRegion(project.board, via);
        if (error || zone || region) { showToast(error || (region ? `${region.zone.layerName} zakazuje via.` : `Prokov zasahuje do ${zone!.layer} ${zone!.layerName}.`)); return; }
        mutateProject(previous => {
          const signals = previous.board.signals.map(signal => ({ ...signal, vias: signal.name === viaTarget.signal ? signal.vias.filter(candidate => candidate.id !== viaTarget.via.id) : signal.vias }));
          const destination = signals.find(signal => signal.name === signalName);
          if (destination) destination.vias = [...destination.vias, via];
          else signals.push({ name: signalName, contactrefs: [], wires: [], polygons: [], vias: [via] });
          return { ...previous, board: { ...previous.board, signals } };
        });
        setViaTarget(null);
        showToast('Prokov upraven. Ratsnest aktualizován; zkontrolujte DRC.');
      }} />}
      {polygonTarget && <PolygonDialog
        target={polygonTarget}
        layers={layers}
        signals={project.board.signals.map((signal) => signal.name)}
        onClose={() => setPolygonTarget(null)}
        onApply={(polygon, signalName) => {
          if (signalName !== undefined && !signalName) { showToast('Vyplňte signál polygonu.'); return; }
          mutateProject((previous) => {
            if (polygonTarget.signal === undefined) return { ...previous, board: { ...previous.board, plainPolygons: previous.board.plainPolygons?.map((candidate) => candidate.id === polygonTarget.polygon.id ? polygon : candidate) } };
            const signals = previous.board.signals.map((signal) => ({ ...signal, polygons: signal.name === polygonTarget.signal ? signal.polygons.filter((candidate) => candidate.id !== polygonTarget.polygon.id) : signal.polygons }));
            const destination = signals.find((signal) => signal.name === signalName);
            if (destination) destination.polygons = [...destination.polygons, polygon];
            else signals.push({ name: signalName!, contactrefs: [], wires: [], vias: [], polygons: [polygon] });
            return { ...previous, board: { ...previous.board, signals } };
          });
          setPolygonTarget(null);
          showToast('Vlastnosti polygonu uloženy. Spusťte Ratsnest / DRC pro kontrolu.');
        }}
      />}
      <AddPartDialog
        open={addDialogOpen && !footprintRequest}
        libraries={placementLibraries}
        onClose={() => setAddDialogOpen(false)}
        onSelectDevice={queueAddPart}
        onCustomFootprint={(library, deviceset, deviceName) => setFootprintRequest({ library, deviceset, deviceName })}
        onManageLibraries={() => { setAddDialogOpen(false); setMode('control-panel'); }}
      />

      {footprintRequest && <FootprintDialog
        request={footprintRequest}
        libraries={placementLibraries}
        onClose={() => setFootprintRequest(null)}
        onVariant={(deviceName) => {
          if (footprintRequest.partName) handleChangePartPackage(footprintRequest.partName, project.hasSchematic === false
            ? resolveDeviceVariant(footprintRequest.deviceset, deviceName).packageName : deviceName);
          else queueAddPart(footprintRequest.library, footprintRequest.deviceset, deviceName);
          setFootprintRequest(null);
        }}
        onCustom={(pkg, connects) => handleApplyCustomFootprint(footprintRequest, pkg, connects)}
      />}

      <GitSyncModal
        open={gitModalOpen}
        initialTab={gitModalTab}
        userEmail={user?.email || null}
        userDisplayName={user?.displayName || null}
        isAuthenticated={Boolean(user)}
        savedTokenHint={savedTokenHint}
        project={project}
        libraries={editorLibraries}
        gitConfig={gitConfig}
        onClose={() => setGitModalOpen(false)}
        onSaveGitConfig={handleSaveGitConfig}
        onSaveUserGitToken={handleSaveUserGitToken}
        onClearUserGitToken={handleClearUserGitToken}
        onGitPullImported={handleGitPullImported}
        onGitPushSucceeded={(sha, summary) => {
          setProject((p) => ({ ...p, gitLastCommitSha: sha }));
          showToast(summary);
        }}
      />

      <CamExportModal
        open={camModalOpen}
        project={project}
        libraries={editorLibraries}
        onClose={() => setCamModalOpen(false)}
      />

      <LayerDialog
        open={layerDialogOpen}
        layers={layers}
        board={project.board}
        libraries={editorLibraries}
        soloLayerNum={soloLayerNum}
        dimInactiveLayers={dimInactiveLayers}
        customPresets={customLayerPresets}
        onClose={() => setLayerDialogOpen(false)}
        onToggleLayer={handleToggleLayer}
        onUpdateLayer={handleUpdateLayer}
        onToggleSoloLayer={handleToggleSoloLayer}
        onToggleDimInactiveLayers={() => setDimInactiveLayers((v) => !v)}
        onApplyPreset={handleApplyLayerPreset}
        onApplyVisibleLayerSet={handleApplyVisibleLayerSet}
        onSaveCustomPreset={handleSaveCustomPreset}
        onDeleteCustomPreset={handleDeleteCustomPreset}
        onAddCustomLayer={handleAddCustomLayer}
        onDeleteCustomLayer={handleDeleteCustomLayer}
        onResetLayerColors={handleResetLayerColors}
        onUnlockAllLayers={handleUnlockAllLayers}
        onMoveBoardLayerObjects={handleMoveBoardLayerObjects}
        onClearBoardLayerObjects={handleClearBoardLayerObjects}
      />

      <GridDialog
        open={gridDialogOpen}
        grid={mode === 'board' ? project.board.grid : project.schematic.grid}
        onClose={() => setGridDialogOpen(false)}
        onApply={handleApplyGrid}
      />

      <DrcDialog
        open={drcDialogOpen}
        drc={project.board.drc}
        boardWidthMm={project.board.widthMm}
        boardHeightMm={project.board.heightMm}
        routeConfig={routeConfig}
        onChangeRouteConfig={handleUpdateRouteConfig}
        onOpenClassMatrix={() => handleOpenNetClasses(null, 'matrix')}
        onClose={() => setDrcDialogOpen(false)}
        onSaveAndCheck={handleSaveDrcAndBoardSize}
      />

      {attachmentModalState &&
        (() => {
          const targetPart = project.schematic.parts.find((p) => p.name === attachmentModalState.partName);
          if (!targetPart) return null;
          return (
            <PartAttachmentModal
              open={true}
              part={targetPart}
              initialAttachmentId={attachmentModalState.attachmentId}
              onClose={() => setAttachmentModalState(null)}
              onUpdateAttachments={handleUpdatePartAttachments}
            />
          );
        })()}

      {/* Live Quick-AutoRouter Progress Banner (Non-blocking Web Worker HUD) */}
      {quickRoutingHud && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-40 bg-[#141922]/95 border border-emerald-500/70 rounded-xl shadow-2xl px-4 py-2.5 flex items-center gap-4 text-xs text-white backdrop-blur-xs min-w-[380px]">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-ping shrink-0" />
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-3 font-mono-cad">
              <span className="font-semibold text-emerald-300 truncate">
                Živě routuji: {quickRoutingHud.label} ({quickRoutingHud.activeThreads} CPU)
              </span>
              <span className="font-bold text-white shrink-0">
                {quickRoutingHud.pct.toFixed(0)}% ({quickRoutingHud.routed}/{quickRoutingHud.total} spojů ·{' '}
                {quickRoutingHud.vias} vias)
              </span>
            </div>
            <div className="text-[11px] text-[#9AA5B4] font-mono-cad mt-0.5 truncate">{quickRoutingHud.phase}</div>
            <div className="mt-1.5 w-full h-1.5 bg-[#0D1016] rounded-full overflow-hidden">
              <div
                className="h-full bg-emerald-400 transition-all duration-100"
                style={{ width: `${Math.max(5, Math.min(100, quickRoutingHud.pct))}%` }}
              />
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                handleStopQuickAutorouter();
                setAutorouterModalOpen(true);
              }}
              className="px-2.5 py-1 rounded bg-[#232B38] hover:bg-[#2F3A4B] text-[#D5DCE6] text-[11px] font-medium"
            >
              Varianty…
            </button>
            <button
              type="button"
              onClick={handleStopQuickAutorouter}
              className="px-2.5 py-1 rounded bg-rose-900/70 hover:bg-rose-800 text-rose-200 text-[11px] font-medium"
            >
              Zastavit
            </button>
          </div>
        </div>
      )}

      <AutorouterModal
        open={autorouterModalOpen}
        project={project}
        libraries={editorLibraries}
        routeConfig={routeConfig}
        onChangeRouteConfig={handleUpdateRouteConfig}
        onUpdateNetRuleOverride={(sig, patch) => handleUpdateNetRuleOverride(sig, patch)}
        onSaveDru={drc => {
          // AUTO already runs preflight against the new project. Changing
          // rules must never regenerate Dimension or alter routed copper.
          mutateProject(prev => ({ ...prev, board: { ...prev.board, drc } }));
          showToast('Pravidla desky byla uložena. Autorouter znovu prověří desku.');
        }}
        onApplyRoutedProject={(routedProj, summary) => {
          mutateProject(() => routedProj);
          setMode('board');
          showToast(summary);
        }}
        onOpenNetClasses={() => handleOpenNetClasses(highlightedNetName)}
        onClose={() => setAutorouterModalOpen(false)}
      />

      <NetClassesModal
        open={netClassesModalOpen}
        initialTab={netClassesInitialTab}
        project={project}
        routeConfig={routeConfig}
        focusSignal={netClassesFocusSignal}
        onSaveRules={handleSaveNetRules}
        onOpenDrcClearance={() => {
          setNetClassesModalOpen(false);
          setDrcDialogOpen(true);
        }}
        onClose={() => setNetClassesModalOpen(false)}
      />

      <RichTextModal
        open={Boolean(richTextModal)}
        mode={richTextModal?.mode || 'schematic'}
        title={
          richTextModal?.editingId
            ? 'Upravit víceřádkový text (Rich Text)'
            : richTextModal?.mode === 'board'
              ? 'Vložit text na desku (Rich Text)'
              : 'Vložit text do schématu (Rich Text)'
        }
        initialValues={richTextModal?.initialValues || {}}
        onSave={handleSaveRichText}
        onClose={() => setRichTextModal(null)}
      />

      <InvokeGateModal
        open={Boolean(invokeModalPart)}
        partName={invokeModalPart}
        project={project}
        libraries={editorLibraries}
        activeSheet={activeSheet}
        onStartPlaceGate={handleStartPlaceInvokedGate}
        onJumpToSheet={(sheetNum) => {
          setMode('schematic');
          setActiveSheet(sheetNum);
          setInvokeModalPart(null);
        }}
        onClose={() => setInvokeModalPart(null)}
      />

      {/* Inline CAD Prompt Modal (replaces browser window.prompt) */}
      {promptDialog && (
        <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              promptDialog.onConfirm(promptValue);
              setPromptDialog(null);
            }}
            className="w-full max-w-sm bg-[#1E2229] border border-[#343B47] rounded-lg p-5 space-y-4 shadow-2xl"
          >
            <h3 className="font-display text-sm font-semibold text-white">{promptDialog.title}</h3>
            <div>
              <label className="block text-xs text-[#9AA5B4] mb-1">{promptDialog.label}</label>
              <input
                type="text"
                autoFocus
                value={promptValue}
                onChange={(e) => setPromptValue(e.target.value)}
                className="w-full bg-[#13161B] border border-[#343B47] rounded px-3 py-2 text-xs text-white font-mono-cad focus:outline-none focus:border-[#2E7DDF]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPromptDialog(null)}
                className="px-3.5 py-1.5 bg-[#262C36] hover:bg-[#323A47] text-[#C5CCD6] text-xs rounded"
              >
                Zrušit
              </button>
              <button
                type="submit"
                className="px-3.5 py-1.5 bg-[#2E7DDF] hover:bg-[#3A8BEE] text-white text-xs font-medium rounded"
              >
                Potvrdit
              </button>
            </div>
          </form>
        </div>
      )}

      {sharingProjectId && <ShareProjectDialog projectId={sharingProjectId} onClose={() => setSharingProjectId(null)} />}
      <AuthDialog
        open={authDialogOpen}
        onClose={() => setAuthDialogOpen(false)}
        onAuthenticated={(authenticatedUser) => {
          setUser(authenticatedUser);
          setAuthDialogOpen(false);
          showToast('Přihlášeno — cloudová synchronizace a vaše nastavení Gitu jsou aktivní');
        }}
      />

      {/* Quiet Toast Feedback */}
      {toast && (
        <div className="fixed bottom-4 right-4 z-50 bg-[#1E2430] border border-[#384459] text-white text-xs px-4 py-2.5 rounded shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}
