import type { GitAuthMode, GitCommitInfo, GitHubRepoSummary, GitHubUser, GitProvider } from '../types/eagle';

export interface GitAuthStatus {
  connected: boolean;
  oauthConfigured: boolean;
  callbackUrl: string;
  provider: GitProvider | null;
  serverUrl: string | null;
  authMode: GitAuthMode | null;
  user: GitHubUser | null;
}

const CSRF_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json',
  'X-Requested-With': 'XMLHttpRequest',
};

export async function getGitAuthStatus(): Promise<GitAuthStatus> {
  const res = await fetch('/api/git/status', { credentials: 'include' });
  if (!res.ok) {
    return {
      connected: false,
      oauthConfigured: false,
      callbackUrl: `${window.location.origin}/auth/github/callback`,
      provider: null,
      serverUrl: null,
      authMode: null,
      user: null,
    };
  }
  return (await res.json()) as GitAuthStatus;
}

// Backward-compatible alias
export const getGitHubAuthStatus = getGitAuthStatus;

export async function connectGitWithToken(payload: {
  provider: GitProvider;
  serverUrl: string;
  token: string;
}): Promise<{ ok: true; user: GitHubUser; provider: GitProvider; serverUrl: string } | { ok: false; error: string }> {
  const res = await fetch('/api/git/connect-token', {
    method: 'POST',
    credentials: 'include',
    headers: CSRF_HEADERS,
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as {
    connected?: boolean;
    user?: GitHubUser;
    provider?: GitProvider;
    serverUrl?: string;
    error?: string;
  };
  if (!res.ok || !data.connected || !data.user) {
    return { ok: false, error: data.error || 'Nepodařilo se ověřit přístupový token.' };
  }
  return {
    ok: true,
    user: data.user,
    provider: data.provider || payload.provider,
    serverUrl: data.serverUrl || payload.serverUrl,
  };
}

export async function startGitHubOAuth(): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch('/api/auth/github/url', { credentials: 'include' });
  const data = (await res.json()) as { url?: string; error?: string };
  if (!res.ok || !data.url) {
    return { ok: false, error: data.error || 'Nepodařilo se získat GitHub OAuth URL.' };
  }
  const popup = window.open(data.url, 'github_oauth_popup', 'width=620,height=720');
  if (!popup) {
    return { ok: false, error: 'Prohlížeč zablokoval vyskakovací okno. Povolte pop-up okna pro přihlášení k GitHubu.' };
  }
  return { ok: true };
}

export async function disconnectGit(): Promise<void> {
  await fetch('/api/git/disconnect', {
    method: 'POST',
    credentials: 'include',
    headers: { 'X-Requested-With': 'XMLHttpRequest' },
  });
}

// Backward-compatible alias
export const logoutGitHub = disconnectGit;

export async function listGitRepos(): Promise<GitHubRepoSummary[]> {
  const res = await fetch('/api/git/repos', { credentials: 'include' });
  const data = (await res.json()) as { repos?: GitHubRepoSummary[]; error?: string };
  if (!res.ok) throw new Error(data.error || 'Chyba při načítání repozitářů.');
  return data.repos || [];
}

export const listGitHubRepos = listGitRepos;

export async function getGitCommits(
  owner: string,
  repo: string,
  branch: string,
  provider: GitProvider = 'github',
  serverUrl?: string
): Promise<GitCommitInfo[]> {
  const params = new URLSearchParams({ owner, repo, branch, provider });
  if (serverUrl) params.set('serverUrl', serverUrl);
  const res = await fetch(`/api/git/commits?${params.toString()}`, { credentials: 'include' });
  const data = (await res.json()) as { commits?: GitCommitInfo[]; error?: string };
  if (!res.ok) throw new Error(data.error || 'Chyba při načítání commitů.');
  return data.commits || [];
}

export async function checkRemoteHead(
  owner: string,
  repo: string,
  branch: string,
  provider: GitProvider = 'github',
  serverUrl?: string
): Promise<{ sha: string; shortSha: string; message: string; date: string } | null> {
  const params = new URLSearchParams({ owner, repo, branch, provider });
  if (serverUrl) params.set('serverUrl', serverUrl);
  const res = await fetch(`/api/git/head?${params.toString()}`, { credentials: 'include' });
  if (!res.ok) return null;
  return (await res.json()) as { sha: string; shortSha: string; message: string; date: string };
}

export async function pushFilesToGit(payload: {
  provider?: GitProvider;
  serverUrl?: string;
  owner: string;
  repo: string;
  branch: string;
  message: string;
  authorName?: string;
  authorEmail?: string;
  files: { path: string; content: string }[];
}): Promise<{ sha: string; shortSha: string; fileCount: number }> {
  const res = await fetch('/api/git/push', {
    method: 'POST',
    credentials: 'include',
    headers: CSRF_HEADERS,
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as { sha?: string; shortSha?: string; fileCount?: number; error?: string };
  if (!res.ok || !data.sha) {
    throw new Error(data.error || 'Nahrávání na Git selhalo.');
  }
  return {
    sha: data.sha,
    shortSha: data.shortSha || data.sha.slice(0, 7),
    fileCount: data.fileCount || payload.files.length,
  };
}

export async function pullFilesFromGit(payload: {
  provider?: GitProvider;
  serverUrl?: string;
  owner: string;
  repo: string;
  branch: string;
  basePath?: string;
}): Promise<{
  headSha: string;
  files: Array<{ path: string; name: string; ext: 'sch' | 'brd' | 'lbr'; content: string }>;
}> {
  const res = await fetch('/api/git/pull', {
    method: 'POST',
    credentials: 'include',
    headers: CSRF_HEADERS,
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as {
    headSha?: string;
    files?: Array<{ path: string; name: string; ext: 'sch' | 'brd' | 'lbr'; content: string }>;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Stahování z Git repozitáře selhalo.');
  }
  return { headSha: data.headSha || '', files: data.files || [] };
}
