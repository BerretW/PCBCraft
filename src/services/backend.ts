import type { EagleLibrary, EagleProject, GitRepoConfig } from '../types/eagle';
import {
  parseBoardXml,
  parseLibraryXml,
  parseSchematicXml,
  serializeBoardToXml,
  serializeLibraryToXml,
  serializeSchematicToXml,
} from '../engine/eagleXml';

export interface AuthUser {
  uid: string;
  email: string;
  displayName: string;
  isAdmin: boolean;
}

export type Unsubscribe = () => void;

export interface CloudProjectMeta {
  id: string;
  name: string;
  description: string;
  eagleVersion: string;
  gridUnit: 'mm' | 'inch' | 'mil';
  partCount: number;
  netCount: number;
  hasSchematic: boolean;
  gitRepo?: string;
  gitBranch?: string;
  gitPath?: string;
  gitLastCommitSha?: string;
  lastEditedByDevice: string;
  updatedAt: string;
  syncedToServer: boolean;
  isOwner: boolean;
  canEdit: boolean;
}

export interface LoadedCloudProjectFiles {
  projectId: string;
  hasSchematic: boolean;
  hasSchematicFile: boolean;
  hasBoardFile: boolean;
  revision: number;
  updatedByDevice: string;
  parsedSchematic?: EagleProject['schematic'];
  parsedBoard?: EagleProject['board'];
  netClasses?: EagleProject['netClasses'];
  classClearanceMatrix?: EagleProject['classClearanceMatrix'];
  embeddedLibraries: EagleLibrary[];
}

let csrfToken = '';

async function api<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (init.body !== undefined) headers.set('Content-Type', 'application/json');
  if (init.method && init.method !== 'GET') headers.set('X-Requested-With', 'XMLHttpRequest');
  if (csrfToken && init.method && init.method !== 'GET') {
    headers.set('X-CSRF-Token', csrfToken);
  }

  const response = await fetch(url, { ...init, headers, credentials: 'include' });
  const payload = (await response.json().catch(() => ({}))) as { error?: string; csrfToken?: string };
  if (!response.ok) {
    if (response.status === 401 && !['/api/auth/login', '/api/auth/setup', '/api/auth/register'].includes(url)) {
      window.dispatchEvent(new Event('pcbcraft-session-ended'));
    }
    throw new Error(payload.error || `Požadavek selhal (${response.status}).`);
  }
  if (payload.csrfToken) csrfToken = payload.csrfToken;
  return payload as T;
}

function jsonBody(value: unknown): string {
  return JSON.stringify(value);
}

export async function getCurrentUser(): Promise<AuthUser | null> {
  const result = await api<{ user: AuthUser | null; csrfToken?: string }>('/api/auth/session');
  csrfToken = result.csrfToken || '';
  return result.user;
}

export async function getSetupStatus(): Promise<{ setupRequired: boolean }> {
  return api('/api/auth/setup');
}

export async function setupAdmin(input: { email: string; displayName: string; password: string }): Promise<AuthUser> {
  const result = await api<{ user: AuthUser; csrfToken: string }>('/api/auth/setup', {
    method: 'POST', body: jsonBody(input),
  });
  csrfToken = result.csrfToken;
  return result.user;
}

export async function registerWithPassword(input: {
  email: string;
  displayName: string;
  password: string;
}): Promise<AuthUser> {
  const result = await api<{ user: AuthUser; csrfToken: string }>('/api/auth/register', {
    method: 'POST',
    body: jsonBody(input),
  });
  csrfToken = result.csrfToken;
  return result.user;
}

export async function signInWithPassword(input: {
  email: string;
  password: string;
}): Promise<AuthUser> {
  const result = await api<{ user: AuthUser; csrfToken: string }>('/api/auth/login', {
    method: 'POST',
    body: jsonBody(input),
  });
  csrfToken = result.csrfToken;
  return result.user;
}

export async function signOutUser(): Promise<void> {
  await api('/api/auth/logout', { method: 'POST', body: '{}' });
  csrfToken = '';
  window.dispatchEvent(new Event('pcbcraft-session-ended'));
}

export function getDeviceId(): string {
  const key = 'pcbcraft_device_id';
  let id = localStorage.getItem(key);
  if (!id) {
    id = `dev_${crypto.randomUUID()}`;
    localStorage.setItem(key, id);
  }
  return id;
}

export function sanitizeId(raw: string): string {
  const clean = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100);
  return clean.length > 0 ? clean : `id_${Date.now().toString(36)}`;
}

export function getDefaultGitServerUrl(provider: 'github' | 'gitlab' | 'gitea'): string {
  if (provider === 'gitlab') return 'https://gitlab.com';
  if (provider === 'gitea') return 'https://codeberg.org';
  return 'https://github.com';
}

export async function ensureUserWorkspaceDoc(_user: AuthUser): Promise<void> {
  await api('/api/me/git');
}

function subscribe<T>(
  load: () => Promise<T>,
  onData: (data: T) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  let stopped = false;
  let pending = false;
  let lastSnapshot = '';
  const poll = async () => {
    if (stopped || pending) return;
    pending = true;
    try {
      const data = await load();
      if (!stopped) {
        const snapshot = JSON.stringify(data);
        if (snapshot !== lastSnapshot) {
          lastSnapshot = snapshot;
          onData(data);
        }
      }
    } catch (error) {
      if (!stopped) {
        const failure = error instanceof Error ? error : new Error(String(error));
        if (onError) onError(failure);
        else console.error('Server subscription failed:', failure);
      }
    } finally {
      pending = false;
    }
  };
  void poll();
  const timer = window.setInterval(() => void poll(), 3000);
  return () => {
    stopped = true;
    window.clearInterval(timer);
  };
}

export function subscribeUserGitConfig(
  _uid: string,
  onData: (config: GitRepoConfig | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  return subscribe(
    () => api<{ config: GitRepoConfig | null }>('/api/me/git').then((r) => r.config),
    onData,
    onError
  );
}

export async function saveUserGitConfig(_uid: string, config: GitRepoConfig): Promise<void> {
  await api('/api/me/git', { method: 'PUT', body: jsonBody(config) });
}

export async function getUserGitCredentials(
  _uid: string
): Promise<{ provider: 'github' | 'gitlab' | 'gitea'; serverUrl: string; accessToken: string; tokenHint: string } | null> {
  const result = await api<{ credentials: { provider: 'github' | 'gitlab' | 'gitea'; serverUrl: string; accessToken: string; tokenHint: string } | null }>(
    '/api/me/git-credentials'
  );
  return result.credentials;
}

export async function saveUserGitCredentials(
  _uid: string,
  credentials: { provider: 'github' | 'gitlab' | 'gitea'; serverUrl: string; accessToken: string }
): Promise<string> {
  const result = await api<{ tokenHint: string }>('/api/me/git-credentials', {
    method: 'PUT',
    body: jsonBody(credentials),
  });
  return result.tokenHint;
}

export async function deleteUserGitCredentials(_uid: string): Promise<void> {
  await api('/api/me/git-credentials', { method: 'DELETE' });
}

export function subscribeUserProjects(
  _uid: string,
  onData: (projects: CloudProjectMeta[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  return subscribe(
    () => api<{ projects: CloudProjectMeta[] }>('/api/projects').then((r) => r.projects),
    onData,
    onError
  );
}

const GZIP_PREFIX = 'gz64:';

async function encodeXml(xml: string): Promise<string> {
  if (typeof CompressionStream === 'undefined') return xml;
  const stream = new Blob([xml]).stream().pipeThrough(new CompressionStream('gzip'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + 0x8000, bytes.length)));
  }
  return `${GZIP_PREFIX}${btoa(binary)}`;
}

async function decodeXml(payload: string): Promise<string> {
  if (!payload.startsWith(GZIP_PREFIX) || typeof DecompressionStream === 'undefined') return payload;
  const binary = atob(payload.slice(GZIP_PREFIX.length));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}

export function subscribeProjectFiles(
  _uid: string,
  projectId: string,
  onRemoteUpdate: (payload: {
    projectId: string;
    schematicXml?: string;
    boardXml?: string;
    hasSchematicFile: boolean;
    hasBoardFile: boolean;
    revision: number;
    updatedByDevice: string;
    parsedSchematic?: EagleProject['schematic'];
    parsedBoard?: EagleProject['board'];
    netClasses?: EagleProject['netClasses'];
    classClearanceMatrix?: EagleProject['classClearanceMatrix'];
    embeddedLibraries: EagleLibrary[];
  }) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  return subscribe(
    async () => {
      const result = await api<{
        project: CloudProjectMeta & { revision: number; lastEditedByDevice: string };
        schematicXml?: string;
        boardXml?: string;
      }>(`/api/projects/${encodeURIComponent(projectId)}`);
      const schematicXml = result.schematicXml ? await decodeXml(result.schematicXml) : undefined;
      const boardXml = result.boardXml ? await decodeXml(result.boardXml) : undefined;
      const embedded: EagleLibrary[] = [];
      let parsedSchematic: EagleProject['schematic'] | undefined;
      let parsedBoard: EagleProject['board'] | undefined;
      let netClasses: EagleProject['netClasses'];
      let classClearanceMatrix: EagleProject['classClearanceMatrix'];
      if (schematicXml) {
        const parsed = parseSchematicXml(schematicXml);
        parsedSchematic = parsed.schematic;
        netClasses = parsed.netClasses;
        classClearanceMatrix = parsed.classClearanceMatrix;
        embedded.push(...parsed.embeddedLibraries);
      }
      if (boardXml) {
        const parsed = parseBoardXml(boardXml);
        parsedBoard = parsed.board;
        if (parsed.netClasses?.length) netClasses = parsed.netClasses;
        classClearanceMatrix = { ...classClearanceMatrix, ...parsed.classClearanceMatrix };
        embedded.push(...parsed.embeddedLibraries);
      }
      return {
        projectId,
        schematicXml,
        boardXml,
        hasSchematicFile: Boolean(schematicXml),
        hasBoardFile: Boolean(boardXml),
        revision: result.project.revision,
        updatedByDevice: result.project.lastEditedByDevice,
        parsedSchematic,
        parsedBoard,
        netClasses,
        classClearanceMatrix,
        embeddedLibraries: embedded,
      };
    },
    onRemoteUpdate,
    onError
  );
}

export async function saveProjectToCloud(
  _uid: string,
  project: EagleProject,
  libraries: EagleLibrary[]
): Promise<void> {
  const hasSchematic = project.hasSchematic !== false;
  const [schematicXml, boardXml] = await Promise.all([
    hasSchematic ? encodeXml(serializeSchematicToXml(project, libraries)) : Promise.resolve(null),
    encodeXml(serializeBoardToXml(project, libraries)),
  ]);
  const partCount = hasSchematic ? project.schematic.parts.length : project.board.elements.length;
  const netCount = hasSchematic ? project.schematic.nets.length : project.board.signals.length;
  const gridUnit = hasSchematic ? project.schematic.grid.unit : project.board.grid.unit;
  await api(`/api/projects/${encodeURIComponent(sanitizeId(project.id))}`, {
    method: 'PUT',
    body: jsonBody({
      name: project.name,
      description: project.description,
      eagleVersion: project.eagleVersion,
      hasSchematic,
      gridUnit,
      partCount,
      netCount,
      gitRepo: project.gitRepo,
      gitBranch: project.gitBranch,
      gitPath: project.gitPath,
      gitLastCommitSha: project.gitLastCommitSha,
      revision: project.revision,
      lastEditedByDevice: getDeviceId(),
      schematicXml,
      boardXml,
    }),
  });
}

export async function updateProjectGitMeta(
  projectId: string,
  gitRepo: string,
  gitBranch: string,
  gitPath: string,
  gitLastCommitSha: string
): Promise<void> {
  await api(`/api/projects/${encodeURIComponent(projectId)}/git`, {
    method: 'PATCH',
    body: jsonBody({ gitRepo, gitBranch, gitPath, gitLastCommitSha }),
  });
}

export async function deleteProjectFromCloud(projectId: string): Promise<void> {
  await api(`/api/projects/${encodeURIComponent(projectId)}`, { method: 'DELETE' });
}

export async function shareProject(projectId: string, emails: string[]): Promise<void> {
  await api(`/api/projects/${encodeURIComponent(projectId)}/shares`, {
    method: 'PUT',
    body: jsonBody({ emails }),
  });
}

export async function createShareLink(projectId: string, mode: 'view' | 'edit'): Promise<string> {
  const result = await api<{ path: string }>(`/api/projects/${encodeURIComponent(projectId)}/share-links`, {
    method: 'POST', body: jsonBody({ mode }),
  });
  return new URL(result.path, window.location.origin).href;
}

export async function acceptEditLink(token: string): Promise<void> {
  await api(`/api/share/${encodeURIComponent(token)}/accept`, { method: 'POST', body: '{}' });
}

interface ProjectFilesResponse {
  project: Pick<CloudProjectMeta, 'id' | 'name' | 'description' | 'eagleVersion' | 'hasSchematic' | 'updatedAt' | 'lastEditedByDevice'> & { revision: number };
  schematicXml?: string;
  boardXml?: string;
}

export async function getPublicSharedProject(token: string): Promise<{
  meta: ProjectFilesResponse['project'];
  files: LoadedCloudProjectFiles;
}> {
  const result = await api<ProjectFilesResponse>(`/api/share/${encodeURIComponent(token)}`);
  return { meta: result.project, files: await parseProjectFiles(result) };
}

export async function loadProjectFromCloud(
  _uid: string,
  projectId: string,
  metaHint?: CloudProjectMeta
): Promise<LoadedCloudProjectFiles> {
  const result = await api<ProjectFilesResponse>(`/api/projects/${encodeURIComponent(projectId)}`);
  return parseProjectFiles(result);
}

async function parseProjectFiles(result: ProjectFilesResponse): Promise<LoadedCloudProjectFiles> {
  const hasSchematicFile = Boolean(result.schematicXml);
  const hasBoardFile = Boolean(result.boardXml);
  const hasSchematic = result.project.hasSchematic && (hasSchematicFile || !hasBoardFile);
  const embeddedLibraries: EagleLibrary[] = [];
  let parsedSchematic: EagleProject['schematic'] | undefined;
  let parsedBoard: EagleProject['board'] | undefined;
  let netClasses: EagleProject['netClasses'];
  let classClearanceMatrix: Record<string, number> = {};

  if (hasSchematic && result.schematicXml) {
    const parsed = parseSchematicXml(await decodeXml(result.schematicXml));
    parsedSchematic = parsed.schematic;
    netClasses = parsed.netClasses;
    classClearanceMatrix = { ...classClearanceMatrix, ...parsed.classClearanceMatrix };
    embeddedLibraries.push(...parsed.embeddedLibraries);
  }
  if (result.boardXml) {
    const parsed = parseBoardXml(await decodeXml(result.boardXml));
    parsedBoard = parsed.board;
    if (parsed.netClasses?.length) netClasses = parsed.netClasses;
    classClearanceMatrix = { ...classClearanceMatrix, ...parsed.classClearanceMatrix };
    embeddedLibraries.push(...parsed.embeddedLibraries);
  }
  return {
    projectId: result.project.id,
    hasSchematic,
    hasSchematicFile,
    hasBoardFile,
    revision: result.project.revision || 1,
    updatedByDevice: result.project.lastEditedByDevice || '',
    parsedSchematic,
    parsedBoard,
    netClasses,
    classClearanceMatrix: Object.keys(classClearanceMatrix).length ? classClearanceMatrix : undefined,
    embeddedLibraries,
  };
}

export function subscribeUserLibraries(
  _uid: string,
  onData: (libraries: EagleLibrary[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  return subscribe(
    async () => {
      const result = await api<{ libraries: Array<Record<string, unknown> & { id: string; lbrXml: string }> }>(
        '/api/libraries'
      );
      const libraries: EagleLibrary[] = [];
      for (const item of result.libraries) {
        const xml = await decodeXml(item.lbrXml);
        const parsed = parseLibraryXml(xml, String(item.name || 'custom.lbr'));
        libraries.push({
          ...parsed,
          id: item.id,
          name: String(item.name || parsed.name),
          description: String(item.description || parsed.description),
          enabled: Boolean(item.enabled),
          builtIn: false,
          sourceRepo: typeof item.sourceRepo === 'string' ? item.sourceRepo : undefined,
          updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : undefined,
        });
      }
      return libraries;
    },
    onData,
    onError
  );
}

export async function saveLibraryToCloud(_uid: string, library: EagleLibrary): Promise<void> {
  const lbrXml = await encodeXml(serializeLibraryToXml(library, true));
  await api(`/api/libraries/${encodeURIComponent(sanitizeId(library.id))}`, {
    method: 'PUT',
    body: jsonBody({
      name: library.name,
      description: library.description,
      enabled: library.enabled,
      sourceRepo: library.sourceRepo,
      lbrXml,
    }),
  });
}

export async function toggleCloudLibraryEnabled(libraryId: string, enabled: boolean): Promise<void> {
  await api(`/api/libraries/${encodeURIComponent(libraryId)}`, {
    method: 'PATCH',
    body: jsonBody({ enabled }),
  });
}

export async function deleteCloudLibrary(libraryId: string): Promise<void> {
  await api(`/api/libraries/${encodeURIComponent(libraryId)}`, { method: 'DELETE' });
}
