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

interface ApiCache<T> { etag?: string; value?: T }

async function api<T>(url: string, init: RequestInit = {}, cache?: ApiCache<T>): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (cache?.etag) headers.set('If-None-Match', cache.etag);
  if (init.body !== undefined) headers.set('Content-Type', 'application/json');
  if (init.method && init.method !== 'GET') headers.set('X-Requested-With', 'XMLHttpRequest');
  if (csrfToken && init.method && init.method !== 'GET') {
    headers.set('X-CSRF-Token', csrfToken);
  }

  const response = await fetch(url, {
    ...init, headers, credentials: 'include',
    cache: cache?.etag ? 'no-cache' : init.cache,
  });
  init.signal?.throwIfAborted();
  if (response.status === 304) {
    if (cache?.value !== undefined) return cache.value;
    throw new Error('Server vrátil nezměněná data bez předchozího načtení.');
  }
  const payload = (await response.json().catch(() => ({}))) as { error?: string; csrfToken?: string };
  init.signal?.throwIfAborted();
  if (!response.ok) {
    if (response.status === 401 && !['/api/auth/login', '/api/auth/setup', '/api/auth/register'].includes(url)) {
      window.dispatchEvent(new Event('pcbcraft-session-ended'));
    }
    throw new Error(payload.error || `Požadavek selhal (${response.status}).`);
  }
  if (payload.csrfToken) csrfToken = payload.csrfToken;
  if (cache) {
    cache.etag = response.headers.get('ETag') || undefined;
    cache.value = payload as T;
  }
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

export async function getSetupStatus(): Promise<{ setupRequired: boolean; codeRequired: boolean }> {
  return api('/api/auth/setup');
}

export async function setupAdmin(input: {
  email: string; displayName: string; password: string; publicUrl: string; confirmOrigin: boolean;
  githubClientId: string; githubClientSecret: string; setupCode: string;
}): Promise<AuthUser> {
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
  load: (signal: AbortSignal) => Promise<T>,
  onData: (data: T) => void,
  onError?: (error: Error) => void,
  snapshotOf: (data: T) => unknown = JSON.stringify
): Unsubscribe {
  let stopped = false;
  let pending = false;
  let lastSnapshot: unknown;
  const controller = new AbortController();
  const poll = async () => {
    if (stopped || pending) return;
    pending = true;
    try {
      const data = await load(controller.signal);
      if (!stopped) {
        const snapshot = snapshotOf(data);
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
    controller.abort();
    window.clearInterval(timer);
  };
}

export function subscribeUserGitConfig(
  _uid: string,
  onData: (config: GitRepoConfig | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  return subscribe(
    (signal) => api<{ config: GitRepoConfig | null }>('/api/me/git', { signal }).then((r) => r.config),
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
    (signal) => api<{ projects: CloudProjectMeta[] }>('/api/projects', { signal }).then((r) => r.projects),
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
  const cache: ApiCache<ProjectFilesResponse> = {};
  let previousSource: ProjectFilesResponse | undefined;
  let previous: Parameters<typeof onRemoteUpdate>[0] | undefined;
  return subscribe(
    async (signal) => {
      const result = await api<ProjectFilesResponse>(`/api/projects/${encodeURIComponent(projectId)}`, { signal }, cache);
      if (previous && previousSource &&
        result.schematicXml === previousSource.schematicXml && result.boardXml === previousSource.boardXml &&
        result.project.revision === previousSource.project.revision &&
        result.project.lastEditedByDevice === previousSource.project.lastEditedByDevice) return previous;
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
      previousSource = result;
      previous = {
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
      return previous;
    },
    onRemoteUpdate,
    onError,
    data => data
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
  interface LibraryMeta {
    id: string; name: string; description: string; enabled: boolean;
    sourceRepo?: string; updatedAt: string; version: string;
  }
  const metadataCache: ApiCache<{ libraries: LibraryMeta[] }> = {};
  const parsed = new Map<string, { version: string; library: EagleLibrary }>();
  let previousMetadata: LibraryMeta[] | undefined;
  let previous: EagleLibrary[] = [];
  return subscribe(
    async (signal) => {
      const { libraries: metadata } = await api<{ libraries: LibraryMeta[] }>('/api/libraries?metadata=1', { signal }, metadataCache);
      if (metadata === previousMetadata) return previous;
      const libraries = new Array<EagleLibrary>(metadata.length);
      let cursor = 0;
      const workers = await Promise.allSettled(Array.from({ length: Math.min(4, metadata.length) }, async () => {
        while (cursor < metadata.length) {
          signal.throwIfAborted();
          const index = cursor++, item = metadata[index];
          const cached = parsed.get(item.id);
          if (cached?.version === item.version) {
            libraries[index] = cached.library;
            continue;
          }
          const { library: source } = await api<{ library: LibraryMeta & { lbrXml: string } }>(
            `/api/libraries/${encodeURIComponent(item.id)}`, { signal });
          const library: EagleLibrary = {
            ...parseLibraryXml(await decodeXml(source.lbrXml), source.name),
            id: source.id, name: source.name, description: source.description, enabled: source.enabled,
            builtIn: false, sourceRepo: source.sourceRepo, updatedAt: source.updatedAt,
          };
          parsed.set(item.id, { version: source.version, library });
          libraries[index] = library;
        }
      }));
      for (const result of workers) if (result.status === 'rejected') throw result.reason;
      const ids = new Set(metadata.map(item => item.id));
      for (const id of parsed.keys()) if (!ids.has(id)) parsed.delete(id);
      previousMetadata = metadata;
      if (libraries.length !== previous.length || libraries.some((library, index) => library !== previous[index])) previous = libraries;
      return previous;
    },
    onData,
    onError,
    data => data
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
