import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { EagleLibrary, EagleProject, GitRepoConfig } from '../types/eagle';
import {
  parseBoardXml,
  parseLibraryXml,
  parseSchematicXml,
  serializeBoardToXml,
  serializeLibraryToXml,
  serializeSchematicToXml,
} from '../engine/eagleXml';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Startup connectivity test per Firebase skill guidelines
export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration: client is offline.');
    }
  }
}
void testConnection();

export function getDeviceId(): string {
  const key = 'eagle_cloud_device_id';
  let id = localStorage.getItem(key);
  if (!id) {
    id = `dev_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(key, id);
  }
  return id;
}

export function sanitizeFirestoreId(raw: string): string {
  const clean = raw.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 100);
  return clean.length > 0 ? clean : `id_${Date.now().toString(36)}`;
}

export async function signInWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

// =========================================================================
// User Workspace & Per-User Git Settings Sync
// =========================================================================
export function getDefaultGitServerUrl(provider: 'github' | 'gitlab' | 'gitea'): string {
  if (provider === 'gitlab') return 'https://gitlab.com';
  if (provider === 'gitea') return 'https://codeberg.org';
  return 'https://github.com';
}

export async function ensureUserWorkspaceDoc(user: User): Promise<void> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        displayName: (user.displayName || 'EAGLE Engineer').slice(0, 120),
        email: (user.email || 'user@example.com').slice(0, 254),
        gitProvider: 'github',
        gitServerUrl: 'https://github.com',
        gitRepoOwner: '',
        gitRepoName: '',
        gitBranch: 'main',
        gitBasePath: 'eagle-workspace',
        gitAuthorName: (user.displayName || 'EAGLE Engineer').slice(0, 120),
        gitAuthorEmail: (user.email || '').slice(0, 254),
        gitAuthMode: 'pat',
        gitAutoSync: false,
        gitLastSyncSha: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeUserGitConfig(
  uid: string,
  onData: (config: GitRepoConfig | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = `users/${uid}`;
  return onSnapshot(
    doc(db, 'users', uid),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const d = snap.data();
      const rawProvider = String(d.gitProvider || 'github');
      const provider: 'github' | 'gitlab' | 'gitea' =
        rawProvider === 'gitlab' || rawProvider === 'gitea' ? rawProvider : 'github';
      const rawAuthMode = String(d.gitAuthMode || 'pat');
      const authMode: 'oauth' | 'pat' = rawAuthMode === 'oauth' ? 'oauth' : 'pat';
      const hasAnyGitSetting = Boolean(
        d.gitRepoOwner || d.gitRepoName || d.gitProvider || d.gitServerUrl || d.gitAuthorName
      );
      if (hasAnyGitSetting) {
        onData({
          provider,
          serverUrl: String(d.gitServerUrl || getDefaultGitServerUrl(provider)),
          owner: String(d.gitRepoOwner || ''),
          repo: String(d.gitRepoName || ''),
          branch: String(d.gitBranch || 'main'),
          basePath: String(d.gitBasePath ?? 'eagle-workspace'),
          authorName: String(d.gitAuthorName || d.displayName || ''),
          authorEmail: String(d.gitAuthorEmail || d.email || ''),
          authMode,
          autoSync: Boolean(d.gitAutoSync),
          lastSyncSha: d.gitLastSyncSha ? String(d.gitLastSyncSha) : undefined,
        });
      } else {
        onData(null);
      }
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );
}

export async function saveUserGitConfig(uid: string, config: GitRepoConfig): Promise<void> {
  const path = `users/${uid}`;
  const provider: 'github' | 'gitlab' | 'gitea' =
    config.provider === 'gitlab' || config.provider === 'gitea' ? config.provider : 'github';
  const authMode: 'oauth' | 'pat' = config.authMode === 'oauth' ? 'oauth' : 'pat';
  try {
    await updateDoc(doc(db, 'users', uid), {
      gitProvider: provider,
      gitServerUrl: (config.serverUrl || getDefaultGitServerUrl(provider)).trim().slice(0, 200),
      gitRepoOwner: config.owner.trim().slice(0, 100),
      gitRepoName: config.repo.trim().slice(0, 100),
      gitBranch: (config.branch || 'main').trim().slice(0, 100),
      gitBasePath: (config.basePath || '').trim().slice(0, 200),
      gitAuthorName: (config.authorName || '').trim().slice(0, 120),
      gitAuthorEmail: (config.authorEmail || '').trim().slice(0, 254),
      gitAuthMode: authMode,
      gitAutoSync: Boolean(config.autoSync),
      gitLastSyncSha: (config.lastSyncSha || '').slice(0, 64),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function getUserGitCredentials(
  uid: string
): Promise<{ provider: 'github' | 'gitlab' | 'gitea'; serverUrl: string; accessToken: string; tokenHint: string } | null> {
  const path = `users/${uid}/private/gitAuth`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'private', 'gitAuth'));
    if (!snap.exists()) return null;
    const d = snap.data();
    const rawProvider = String(d.provider || 'github');
    const provider: 'github' | 'gitlab' | 'gitea' =
      rawProvider === 'gitlab' || rawProvider === 'gitea' ? rawProvider : 'github';
    if (typeof d.accessToken !== 'string' || d.accessToken.length < 4) return null;
    return {
      provider,
      serverUrl: String(d.serverUrl || getDefaultGitServerUrl(provider)),
      accessToken: d.accessToken,
      tokenHint: String(d.tokenHint || '••••'),
    };
  } catch {
    return null;
  }
}

export async function saveUserGitCredentials(
  uid: string,
  creds: { provider: 'github' | 'gitlab' | 'gitea'; serverUrl: string; accessToken: string }
): Promise<string> {
  const path = `users/${uid}/private/gitAuth`;
  const ref = doc(db, 'users', uid, 'private', 'gitAuth');
  const trimmed = creds.accessToken.trim().slice(0, 512);
  const prefix = trimmed.length >= 8 ? trimmed.slice(0, 4) : '';
  const suffix = trimmed.length >= 4 ? trimmed.slice(-4) : '••••';
  const tokenHint = `${prefix}••••${suffix}`.slice(0, 32);

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid,
        provider: creds.provider,
        serverUrl: (creds.serverUrl || getDefaultGitServerUrl(creds.provider)).trim().slice(0, 200),
        accessToken: trimmed,
        tokenHint,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        provider: creds.provider,
        serverUrl: (creds.serverUrl || getDefaultGitServerUrl(creds.provider)).trim().slice(0, 200),
        accessToken: trimmed,
        tokenHint,
        updatedAt: serverTimestamp(),
      });
    }
    return tokenHint;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteUserGitCredentials(uid: string): Promise<void> {
  const path = `users/${uid}/private/gitAuth`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'private', 'gitAuth'));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// =========================================================================
// Real-Time Cloud Projects Sync
// =========================================================================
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
}

export function subscribeUserProjects(
  uid: string,
  onData: (projects: CloudProjectMeta[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = 'projects';
  const q = query(collection(db, path), where('ownerId', '==', uid), limit(50));
  return onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snapshot) => {
      const list: CloudProjectMeta[] = snapshot.docs.map((docSnap) => {
        const d = docSnap.data();
        const ts = d.updatedAt?.toDate ? d.updatedAt.toDate().toISOString() : new Date().toISOString();
        return {
          id: docSnap.id,
          name: String(d.name || 'Untitled'),
          description: String(d.description || ''),
          eagleVersion: String(d.eagleVersion || '9.6.2'),
          gridUnit: (d.gridUnit === 'inch' || d.gridUnit === 'mil' ? d.gridUnit : 'mm'),
          partCount: Number(d.partCount || 0),
          netCount: Number(d.netCount || 0),
          hasSchematic: d.hasSchematic !== false,
          gitRepo: d.gitRepo ? String(d.gitRepo) : undefined,
          gitBranch: d.gitBranch ? String(d.gitBranch) : undefined,
          gitPath: d.gitPath ? String(d.gitPath) : undefined,
          gitLastCommitSha: d.gitLastCommitSha ? String(d.gitLastCommitSha) : undefined,
          lastEditedByDevice: String(d.lastEditedByDevice || ''),
          updatedAt: ts,
          syncedToServer: !docSnap.metadata.hasPendingWrites && !docSnap.metadata.fromCache,
        };
      });
      list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );
}

const GZIP_PREFIX = 'gz64:';
const FIRESTORE_XML_LIMIT = 645000;

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function encodeXmlForFirestore(xml: string): Promise<string> {
  if (xml.length <= 120000) {
    return xml;
  }
  if (typeof CompressionStream !== 'undefined') {
    const stream = new Blob([xml]).stream().pipeThrough(new CompressionStream('gzip'));
    const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
    const encoded = `${GZIP_PREFIX}${uint8ToBase64(compressed)}`;
    if (encoded.length <= FIRESTORE_XML_LIMIT) {
      return encoded;
    }
    throw new Error(
      `Soubor je i po kompresi příliš velký pro cloudové uložení (${Math.round(encoded.length / 1024)} KB > 630 KB).`
    );
  }
  if (xml.length > FIRESTORE_XML_LIMIT) {
    throw new Error(
      `Soubor překračuje limit 630 KB pro cloudové uložení (${Math.round(xml.length / 1024)} KB).`
    );
  }
  return xml;
}

async function decodeXmlFromFirestore(payload: string): Promise<string> {
  if (!payload.startsWith(GZIP_PREFIX)) {
    return payload;
  }
  const bytes = base64ToUint8(payload.slice(GZIP_PREFIX.length));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return await new Response(stream).text();
}

export async function saveProjectToCloud(
  uid: string,
  project: EagleProject,
  libraries: EagleLibrary[]
): Promise<void> {
  const projectId = sanitizeFirestoreId(project.id);
  const projectPath = `projects/${projectId}`;
  const deviceId = getDeviceId();
  const hasSchematic = project.hasSchematic !== false;

  const [schXml, brdXml] = await Promise.all([
    hasSchematic ? encodeXmlForFirestore(serializeSchematicToXml(project, libraries)) : Promise.resolve(null),
    encodeXmlForFirestore(serializeBoardToXml(project, libraries)),
  ]);

  const partCount = hasSchematic ? project.schematic.parts.length : project.board.elements.length;
  const netCount = hasSchematic ? project.schematic.nets.length : project.board.signals.length;
  const gridUnit = hasSchematic ? project.schematic.grid.unit : project.board.grid.unit;

  try {
    const projRef = doc(db, 'projects', projectId);
    const existingSnap = await getDoc(projRef);

    if (!existingSnap.exists()) {
      await setDoc(projRef, {
        ownerId: uid,
        name: project.name.slice(0, 120) || 'Untitled',
        description: project.description.slice(0, 500),
        eagleVersion: (project.eagleVersion || '9.6.2').slice(0, 24),
        gridUnit,
        partCount,
        netCount,
        hasSchematic,
        gitRepo: (project.gitRepo || '').slice(0, 200),
        gitBranch: (project.gitBranch || 'main').slice(0, 100),
        gitPath: (project.gitPath || '').slice(0, 200),
        gitLastCommitSha: (project.gitLastCommitSha || '').slice(0, 64),
        lastEditedByDevice: deviceId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(projRef, {
        name: project.name.slice(0, 120) || 'Untitled',
        description: project.description.slice(0, 500),
        gridUnit,
        partCount,
        netCount,
        hasSchematic,
        lastEditedByDevice: deviceId,
        updatedAt: serverTimestamp(),
      });
    }

    // Write schematic & board XML files in subcollection (Master Gate checks parent project exists)
    const schRef = doc(db, 'projects', projectId, 'files', 'schematic');
    const brdRef = doc(db, 'projects', projectId, 'files', 'board');
    const [schSnap, brdSnap] = await Promise.all([getDoc(schRef), getDoc(brdRef)]);

    const rev = Math.max(1, project.revision || 1);
    const slug = project.name.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 80) || 'design';

    const ops: Promise<unknown>[] = [];

    if (hasSchematic && schXml !== null) {
      ops.push(
        !schSnap.exists()
          ? setDoc(schRef, {
              projectId,
              ownerId: uid,
              fileType: 'sch',
              fileName: `${slug}.sch`,
              xmlContent: schXml,
              revision: rev,
              updatedByDevice: deviceId,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            })
          : updateDoc(schRef, {
              fileName: `${slug}.sch`,
              xmlContent: schXml,
              revision: rev,
              updatedByDevice: deviceId,
              updatedAt: serverTimestamp(),
            })
      );
    } else if (!hasSchematic && schSnap.exists()) {
      // Board-only project must not keep a stale/phantom schematic file in Firestore
      ops.push(deleteDoc(schRef));
    }

    ops.push(
      !brdSnap.exists()
        ? setDoc(brdRef, {
            projectId,
            ownerId: uid,
            fileType: 'brd',
            fileName: `${slug}.brd`,
            xmlContent: brdXml,
            revision: rev,
            updatedByDevice: deviceId,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        : updateDoc(brdRef, {
            fileName: `${slug}.brd`,
            xmlContent: brdXml,
            revision: rev,
            updatedByDevice: deviceId,
            updatedAt: serverTimestamp(),
          })
    );

    await Promise.all(ops);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, projectPath);
  }
}

export async function updateProjectGitMeta(
  projectId: string,
  gitRepo: string,
  gitBranch: string,
  gitPath: string,
  gitLastCommitSha: string
): Promise<void> {
  const safeId = sanitizeFirestoreId(projectId);
  const path = `projects/${safeId}`;
  try {
    await updateDoc(doc(db, 'projects', safeId), {
      gitRepo: gitRepo.slice(0, 200),
      gitBranch: gitBranch.slice(0, 100),
      gitPath: gitPath.slice(0, 200),
      gitLastCommitSha: gitLastCommitSha.slice(0, 64),
      lastEditedByDevice: getDeviceId(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteProjectFromCloud(projectId: string): Promise<void> {
  const safeId = sanitizeFirestoreId(projectId);
  try {
    await Promise.allSettled([
      deleteDoc(doc(db, 'projects', safeId, 'files', 'schematic')),
      deleteDoc(doc(db, 'projects', safeId, 'files', 'board')),
    ]);
    await deleteDoc(doc(db, 'projects', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `projects/${safeId}`);
  }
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

function mergeEmbeddedLibraries(libs: EagleLibrary[]): EagleLibrary[] {
  const byName = new Map<string, EagleLibrary>();
  for (const elib of libs) {
    const key = elib.name.replace(/\.lbr$/i, '').toLowerCase();
    const existing = byName.get(key);
    if (!existing) {
      byName.set(key, elib);
    } else {
      byName.set(key, {
        ...existing,
        symbols: { ...existing.symbols, ...elib.symbols },
        packages: { ...existing.packages, ...elib.packages },
        devicesets: { ...existing.devicesets, ...elib.devicesets },
      });
    }
  }
  return Array.from(byName.values());
}

/**
 * Atomically loads a cloud project's real `.sch` and `.brd` files from Firestore in one shot.
 * Guarantees that opening a project NEVER mixes files from a previously open project.
 */
export async function loadProjectFromCloud(
  _uid: string,
  projectId: string,
  metaHint?: CloudProjectMeta
): Promise<LoadedCloudProjectFiles> {
  const safeId = sanitizeFirestoreId(projectId);
  const projRef = doc(db, 'projects', safeId);
  const schRef = doc(db, 'projects', safeId, 'files', 'schematic');
  const brdRef = doc(db, 'projects', safeId, 'files', 'board');

  const [projSnap, schSnap, brdSnap] = await Promise.all([
    getDoc(projRef),
    getDoc(schRef),
    getDoc(brdRef),
  ]);

  const projData = projSnap.exists() ? projSnap.data() : null;
  const metaHasSch =
    projData && typeof projData.hasSchematic === 'boolean'
      ? projData.hasSchematic
      : metaHint?.hasSchematic !== false;

  const hasSchematicFile = schSnap.exists() && typeof schSnap.data().xmlContent === 'string';
  const hasBoardFile = brdSnap.exists() && typeof brdSnap.data().xmlContent === 'string';

  // Truthful determination: if explicitly marked board-only OR only board file exists, hasSchematic = false
  const hasSchematic = metaHasSch && (hasSchematicFile || !hasBoardFile);

  let parsedSchematic: EagleProject['schematic'] | undefined;
  let parsedBoard: EagleProject['board'] | undefined;
  let schClasses: EagleProject['netClasses'];
  let brdClasses: EagleProject['netClasses'];
  let classClearanceMatrix: Record<string, number> = {};
  const embeddedRaw: EagleLibrary[] = [];

  let schRev = 0;
  let brdRev = 0;
  let schDevice = '';
  let brdDevice = '';

  if (hasSchematic && hasSchematicFile) {
    const d = schSnap.data();
    const xml = await decodeXmlFromFirestore(String(d.xmlContent));
    const parsed = parseSchematicXml(xml);
    parsedSchematic = parsed.schematic;
    schClasses = parsed.netClasses;
    if (parsed.classClearanceMatrix) {
      classClearanceMatrix = { ...classClearanceMatrix, ...parsed.classClearanceMatrix };
    }
    embeddedRaw.push(...parsed.embeddedLibraries);
    schRev = typeof d.revision === 'number' ? d.revision : 1;
    schDevice = String(d.updatedByDevice || '');
  }

  if (hasBoardFile) {
    const d = brdSnap.data();
    const xml = await decodeXmlFromFirestore(String(d.xmlContent));
    const parsed = parseBoardXml(xml);
    parsedBoard = parsed.board;
    brdClasses = parsed.netClasses;
    if (parsed.classClearanceMatrix) {
      classClearanceMatrix = { ...classClearanceMatrix, ...parsed.classClearanceMatrix };
    }
    embeddedRaw.push(...parsed.embeddedLibraries);
    brdRev = typeof d.revision === 'number' ? d.revision : 1;
    brdDevice = String(d.updatedByDevice || '');
  }

  const netClasses =
    brdClasses && brdClasses.length > 0
      ? brdClasses
      : schClasses && schClasses.length > 0
      ? schClasses
      : undefined;

  return {
    projectId: safeId,
    hasSchematic,
    hasSchematicFile,
    hasBoardFile,
    revision: Math.max(1, schRev, brdRev),
    updatedByDevice: schRev >= brdRev ? schDevice : brdDevice,
    parsedSchematic,
    parsedBoard,
    netClasses,
    classClearanceMatrix: Object.keys(classClearanceMatrix).length > 0 ? classClearanceMatrix : undefined,
    embeddedLibraries: mergeEmbeddedLibraries(embeddedRaw),
  };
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
  const safeId = sanitizeFirestoreId(projectId);
  const schPath = `projects/${safeId}/files/schematic`;
  const brdPath = `projects/${safeId}/files/board`;

  let schematicXml: string | undefined;
  let boardXml: string | undefined;
  let schSettled = false;
  let brdSettled = false;
  let schRev = 0;
  let brdRev = 0;
  let schDevice = '';
  let brdDevice = '';

  const emitCombined = () => {
    // Wait until BOTH initial snapshots have settled so we never emit a half-loaded project!
    if (!schSettled || !brdSettled) return;
    if (!schematicXml && !boardXml) return;
    const maxRev = Math.max(1, schRev, brdRev);
    const updatedByDevice = schRev >= brdRev ? schDevice : brdDevice;
    const embeddedRaw: EagleLibrary[] = [];
    let parsedSchematic: EagleProject['schematic'] | undefined;
    let parsedBoard: EagleProject['board'] | undefined;
    let schClasses: EagleProject['netClasses'];
    let brdClasses: EagleProject['netClasses'];
    let mergedMatrix: Record<string, number> = {};

    try {
      if (schematicXml) {
        const parsed = parseSchematicXml(schematicXml);
        parsedSchematic = parsed.schematic;
        schClasses = parsed.netClasses;
        if (parsed.classClearanceMatrix) mergedMatrix = { ...mergedMatrix, ...parsed.classClearanceMatrix };
        embeddedRaw.push(...parsed.embeddedLibraries);
      }
      if (boardXml) {
        const parsed = parseBoardXml(boardXml);
        parsedBoard = parsed.board;
        brdClasses = parsed.netClasses;
        if (parsed.classClearanceMatrix) mergedMatrix = { ...mergedMatrix, ...parsed.classClearanceMatrix };
        embeddedRaw.push(...parsed.embeddedLibraries);
      }
    } catch (e) {
      console.warn('Failed to parse synced EAGLE XML:', e);
    }

    const netClasses =
      brdClasses && brdClasses.length > 0
        ? brdClasses
        : schClasses && schClasses.length > 0
        ? schClasses
        : undefined;

    onRemoteUpdate({
      projectId: safeId,
      schematicXml,
      boardXml,
      hasSchematicFile: Boolean(schematicXml),
      hasBoardFile: Boolean(boardXml),
      revision: maxRev,
      updatedByDevice,
      parsedSchematic,
      parsedBoard,
      netClasses,
      classClearanceMatrix: Object.keys(mergedMatrix).length > 0 ? mergedMatrix : undefined,
      embeddedLibraries: mergeEmbeddedLibraries(embeddedRaw),
    });
  };

  let schSeq = 0;
  let brdSeq = 0;
  let disposed = false;

  const unsubSch = onSnapshot(
    doc(db, 'projects', safeId, 'files', 'schematic'),
    (snap) => {
      if (!snap.exists()) {
        schematicXml = undefined;
        schRev = 0;
        schSettled = true;
        emitCombined();
        return;
      }
      const data = snap.data();
      const seq = ++schSeq;
      void (async () => {
        try {
          if (typeof data.xmlContent === 'string') {
            const decoded = await decodeXmlFromFirestore(data.xmlContent);
            if (disposed || seq !== schSeq) return;
            schematicXml = decoded;
          }
          if (typeof data.revision === 'number') {
            schRev = data.revision;
            schDevice = String(data.updatedByDevice || '');
          }
          schSettled = true;
          emitCombined();
        } catch (err) {
          console.warn('Failed to decode synced schematic XML:', err);
        }
      })();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, schPath);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );

  const unsubBrd = onSnapshot(
    doc(db, 'projects', safeId, 'files', 'board'),
    (snap) => {
      if (!snap.exists()) {
        boardXml = undefined;
        brdRev = 0;
        brdSettled = true;
        emitCombined();
        return;
      }
      const data = snap.data();
      const seq = ++brdSeq;
      void (async () => {
        try {
          if (typeof data.xmlContent === 'string') {
            const decoded = await decodeXmlFromFirestore(data.xmlContent);
            if (disposed || seq !== brdSeq) return;
            boardXml = decoded;
          }
          if (typeof data.revision === 'number') {
            brdRev = data.revision;
            brdDevice = String(data.updatedByDevice || '');
          }
          brdSettled = true;
          emitCombined();
        } catch (err) {
          console.warn('Failed to decode synced board XML:', err);
        }
      })();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, brdPath);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );

  return () => {
    disposed = true;
    unsubSch();
    unsubBrd();
  };
}

// =========================================================================
// Real-Time Cloud Libraries (.lbr) Sync
// =========================================================================
export function subscribeUserLibraries(
  uid: string,
  onData: (libraries: EagleLibrary[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = 'libraries';
  const q = query(collection(db, path), where('ownerId', '==', uid), limit(50));
  let snapshotSeq = 0;
  let disposed = false;

  const unsub = onSnapshot(
    q,
    (snapshot) => {
      const seq = ++snapshotSeq;
      void (async () => {
        const libs: EagleLibrary[] = [];
        for (const docSnap of snapshot.docs) {
          const d = docSnap.data();
          if (typeof d.lbrXml !== 'string') continue;
          try {
            const xml = await decodeXmlFromFirestore(d.lbrXml);
            if (disposed || seq !== snapshotSeq) return;
            const parsed = parseLibraryXml(xml, String(d.name || 'custom.lbr'));
            libs.push({
              ...parsed,
              id: docSnap.id,
              name: String(d.name || parsed.name),
              description: String(d.description || parsed.description),
              enabled: Boolean(d.enabled),
              builtIn: false,
              sourceRepo: d.sourceRepo ? String(d.sourceRepo) : undefined,
              updatedAt: d.updatedAt?.toDate ? d.updatedAt.toDate().toISOString() : new Date().toISOString(),
            });
          } catch (err) {
            console.warn('Skipping malformed library doc:', docSnap.id, err);
          }
        }
        if (!disposed && seq === snapshotSeq) {
          onData(libs);
        }
      })();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );

  return () => {
    disposed = true;
    unsub();
  };
}

export async function saveLibraryToCloud(uid: string, library: EagleLibrary): Promise<void> {
  const safeId = sanitizeFirestoreId(library.id);
  const path = `libraries/${safeId}`;
  const compactXml = serializeLibraryToXml(library, true);
  const lbrXml = await encodeXmlForFirestore(compactXml);
  const ref = doc(db, 'libraries', safeId);

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ownerId: uid,
        name: library.name.slice(0, 120),
        description: library.description.slice(0, 500),
        enabled: Boolean(library.enabled),
        deviceCount: Object.keys(library.devicesets).length,
        lbrXml,
        sourceRepo: (library.sourceRepo || '').slice(0, 200),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        name: library.name.slice(0, 120),
        description: library.description.slice(0, 500),
        enabled: Boolean(library.enabled),
        deviceCount: Object.keys(library.devicesets).length,
        lbrXml,
        sourceRepo: (library.sourceRepo || '').slice(0, 200),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function toggleCloudLibraryEnabled(libraryId: string, enabled: boolean): Promise<void> {
  const safeId = sanitizeFirestoreId(libraryId);
  const path = `libraries/${safeId}`;
  try {
    await updateDoc(doc(db, 'libraries', safeId), {
      enabled,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCloudLibrary(libraryId: string): Promise<void> {
  const safeId = sanitizeFirestoreId(libraryId);
  try {
    await deleteDoc(doc(db, 'libraries', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `libraries/${safeId}`);
  }
}
