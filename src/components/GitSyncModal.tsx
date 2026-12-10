import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  CloudDownload,
  CloudUpload,
  ExternalLink,
  GitBranch,
  History,
  KeyRound,
  Link2,
  LogOut,
  RefreshCw,
  Server,
  Settings2,
  ShieldCheck,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import type {
  EagleLibrary,
  EagleProject,
  GitCommitInfo,
  GitHubRepoSummary,
  GitProvider,
  GitRepoConfig,
} from '../types/eagle';
import {
  connectGitWithToken,
  disconnectGit,
  getGitAuthStatus,
  getGitCommits,
  listGitRepos,
  pullFilesFromGit,
  pushFilesToGit,
  startGitHubOAuth,
  type GitAuthStatus,
} from '../services/gitSync';
import { getDefaultGitServerUrl } from '../services/firebase';
import {
  serializeBoardToXml,
  serializeLibraryToXml,
  serializeProjectEpf,
  serializeSchematicToXml,
} from '../engine/eagleXml';

interface GitSyncModalProps {
  open: boolean;
  initialTab?: 'settings' | 'push' | 'pull' | 'history';
  userEmail: string | null;
  userDisplayName: string | null;
  isAuthenticated: boolean;
  savedTokenHint: string | null;
  project: EagleProject;
  libraries: EagleLibrary[];
  gitConfig: GitRepoConfig | null;
  onClose: () => void;
  onSaveGitConfig: (config: GitRepoConfig) => void;
  onSaveUserGitToken: (payload: { provider: GitProvider; serverUrl: string; accessToken: string }) => Promise<string | null>;
  onClearUserGitToken: () => Promise<void>;
  onGitPullImported: (payload: {
    headSha: string;
    files: Array<{ path: string; name: string; ext: 'sch' | 'brd' | 'lbr'; content: string }>;
    repoLabel: string;
  }) => void;
  onGitPushSucceeded: (sha: string, summary: string) => void;
}

const PROVIDER_META: Record<
  GitProvider,
  { label: string; defaultUrl: string; tokenPlaceholder: string; tokenHelpUrl: (base: string) => string; scopesHint: string }
> = {
  github: {
    label: 'GitHub',
    defaultUrl: 'https://github.com',
    tokenPlaceholder: 'ghp_... nebo github_pat_...',
    tokenHelpUrl: (base) => `${base.replace(/\/+$/, '')}/settings/tokens`,
    scopesHint: 'Oprávnění: repo (nebo Contents: Read & Write)',
  },
  gitlab: {
    label: 'GitLab',
    defaultUrl: 'https://gitlab.com',
    tokenPlaceholder: 'glpat-...',
    tokenHelpUrl: (base) => `${base.replace(/\/+$/, '')}/-/user_settings/personal_access_tokens`,
    scopesHint: 'Oprávnění: api nebo write_repository + read_user',
  },
  gitea: {
    label: 'Gitea / Forgejo',
    defaultUrl: 'https://codeberg.org',
    tokenPlaceholder: 'Osobní token z Gitea / Codeberg / Forgejo',
    tokenHelpUrl: (base) => `${base.replace(/\/+$/, '')}/user/settings/applications`,
    scopesHint: 'Oprávnění: write:repository, read:user',
  },
};

export const GitSyncModal: React.FC<GitSyncModalProps> = ({
  open,
  initialTab = 'push',
  userEmail,
  userDisplayName,
  isAuthenticated,
  savedTokenHint,
  project,
  libraries,
  gitConfig,
  onClose,
  onSaveGitConfig,
  onSaveUserGitToken,
  onClearUserGitToken,
  onGitPullImported,
  onGitPushSucceeded,
}) => {
  const [tab, setTab] = useState<'settings' | 'push' | 'pull' | 'history'>(initialTab);
  const [authStatus, setAuthStatus] = useState<GitAuthStatus | null>(null);
  const [repos, setRepos] = useState<GitHubRepoSummary[]>([]);
  const [commits, setCommits] = useState<GitCommitInfo[]>([]);

  const [provider, setProvider] = useState<GitProvider>(gitConfig?.provider || 'github');
  const [serverUrl, setServerUrl] = useState(gitConfig?.serverUrl || getDefaultGitServerUrl(gitConfig?.provider || 'github'));
  const [owner, setOwner] = useState(gitConfig?.owner || '');
  const [repo, setRepo] = useState(gitConfig?.repo || '');
  const [branch, setBranch] = useState(gitConfig?.branch || 'main');
  const [basePath, setBasePath] = useState(gitConfig?.basePath ?? 'eagle-workspace');
  const [authorName, setAuthorName] = useState(gitConfig?.authorName || userDisplayName || '');
  const [authorEmail, setAuthorEmail] = useState(gitConfig?.authorEmail || userEmail || '');
  const [autoSync, setAutoSync] = useState(Boolean(gitConfig?.autoSync));

  // Per-user PAT form state (never persisted to localStorage)
  const [patInput, setPatInput] = useState('');
  const [saveTokenToCloud, setSaveTokenToCloud] = useState(true);

  // Selection for pushing projects AND libraries
  const [includeCurrentProject, setIncludeCurrentProject] = useState(true);
  const [selectedLibIds, setSelectedLibIds] = useState<string[]>([]);
  const [commitMessage, setCommitMessage] = useState('');

  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (open) {
      setStatusMsg(null);
      setPatInput('');
      setCommitMessage(`Sync EAGLE project ${project.name} & libraries`);
      setSelectedLibIds(libraries.filter((l) => !l.builtIn).map((l) => l.id));
      // If user has no repo configured yet, open Settings tab first so they can configure their personal Git
      setTab(!gitConfig?.owner || !gitConfig?.repo ? 'settings' : initialTab);
      void refreshAuth();
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (gitConfig) {
      setProvider(gitConfig.provider || 'github');
      setServerUrl(gitConfig.serverUrl || getDefaultGitServerUrl(gitConfig.provider || 'github'));
      setOwner(gitConfig.owner || '');
      setRepo(gitConfig.repo || '');
      setBranch(gitConfig.branch || 'main');
      setBasePath(gitConfig.basePath ?? 'eagle-workspace');
      setAuthorName(gitConfig.authorName || userDisplayName || '');
      setAuthorEmail(gitConfig.authorEmail || userEmail || '');
      setAutoSync(Boolean(gitConfig.autoSync));
    } else {
      setAuthorName((prev) => prev || userDisplayName || '');
      setAuthorEmail((prev) => prev || userEmail || '');
    }
  }, [gitConfig, userDisplayName, userEmail]);

  // Listen for optional GitHub OAuth popup completion
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!event.origin.endsWith('.run.app') && !event.origin.includes('localhost')) return;
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS' && event.data?.provider === 'github') {
        void refreshAuth();
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const refreshAuth = async () => {
    const st = await getGitAuthStatus();
    setAuthStatus(st);
    if (st.connected) {
      try {
        const list = await listGitRepos();
        setRepos(list);
      } catch {
        setRepos([]);
      }
    } else {
      setRepos([]);
    }
  };

  const buildCurrentConfig = (override?: Partial<GitRepoConfig>): GitRepoConfig => ({
    provider,
    serverUrl: serverUrl.trim() || getDefaultGitServerUrl(provider),
    owner: owner.trim(),
    repo: repo.trim(),
    branch: branch.trim() || 'main',
    basePath: basePath.trim().replace(/^\/+|\/+$/g, ''),
    authorName: authorName.trim(),
    authorEmail: authorEmail.trim(),
    authMode: authStatus?.authMode || gitConfig?.authMode || 'pat',
    autoSync,
    lastSyncSha: gitConfig?.lastSyncSha,
    ...override,
  });

  const handleProviderChange = (next: GitProvider) => {
    setProvider(next);
    setServerUrl(getDefaultGitServerUrl(next));
  };

  const handleConnectPat = async () => {
    if (!patInput.trim()) {
      setStatusMsg({ kind: 'err', text: 'Vložte svůj osobní přístupový token (Personal Access Token).' });
      return;
    }
    setBusy(true);
    setStatusMsg(null);
    try {
      const targetUrl = serverUrl.trim() || getDefaultGitServerUrl(provider);
      const res = await connectGitWithToken({
        provider,
        serverUrl: targetUrl,
        token: patInput.trim(),
      });
      if (!res.ok) {
        setStatusMsg({ kind: 'err', text: res.error });
        return;
      }

      if (isAuthenticated && saveTokenToCloud) {
        await onSaveUserGitToken({
          provider: res.provider,
          serverUrl: res.serverUrl,
          accessToken: patInput.trim(),
        });
      }

      const nextOwner = owner.trim() || res.user.login;
      setOwner(nextOwner);
      if (!authorName.trim() && res.user.name) setAuthorName(res.user.name);
      setPatInput('');

      onSaveGitConfig(
        buildCurrentConfig({
          provider: res.provider,
          serverUrl: res.serverUrl,
          owner: nextOwner,
          authMode: 'pat',
        })
      );

      await refreshAuth();
      setStatusMsg({
        kind: 'ok',
        text: `Připojeno k ${PROVIDER_META[res.provider].label} (${res.serverUrl}) jako @${res.user.login}.${
          isAuthenticated && saveTokenToCloud ? ' Token bezpečně uložen do vašeho soukromého účtu.' : ''
        }`,
      });
    } catch (err) {
      setStatusMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Připojení tokenem selhalo.' });
    } finally {
      setBusy(false);
    }
  };

  const handleConnectGitHubOAuth = async () => {
    setStatusMsg(null);
    const res = await startGitHubOAuth();
    if (!res.ok) {
      setStatusMsg({ kind: 'err', text: res.error || 'OAuth připojení se nezdařilo.' });
    }
  };

  const handleDisconnect = async (alsoClearCloudToken: boolean) => {
    setBusy(true);
    try {
      await disconnectGit();
      if (alsoClearCloudToken && isAuthenticated) {
        await onClearUserGitToken();
      }
      setRepos([]);
      await refreshAuth();
      setStatusMsg({
        kind: 'ok',
        text: alsoClearCloudToken
          ? 'Git relace odpojena a uložený token byl smazán z vašeho cloudového profilu.'
          : 'Git relace v tomto prohlížeči byla odpojena.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSettings = () => {
    const cfg = buildCurrentConfig();
    onSaveGitConfig(cfg);
    setStatusMsg({
      kind: 'ok',
      text: isAuthenticated
        ? `Vaše osobní nastavení Gitu (${PROVIDER_META[cfg.provider].label}${cfg.owner && cfg.repo ? ` · ${cfg.owner}/${cfg.repo}` : ''}) bylo uloženo do účtu ${userEmail}.`
        : 'Nastavení Gitu bylo uloženo pro aktuální relaci (pro synchronizaci mezi zařízeními se přihlaste).',
    });
  };

  const handlePushNow = async () => {
    if (!owner.trim() || !repo.trim()) {
      setStatusMsg({ kind: 'err', text: 'Nejprve vyplňte vlastníka a název repozitáře v záložce Nastavení Gitu.' });
      setTab('settings');
      return;
    }
    const prefix = basePath.trim().replace(/^\/+|\/+$/g, '');
    const joinPath = (p: string) => (prefix ? `${prefix}/${p}` : p);

    const filesToPush: { path: string; content: string }[] = [];

    if (includeCurrentProject) {
      const slug = project.name.replace(/[^a-zA-Z0-9._\-]/g, '_') || 'project';
      if (project.hasSchematic !== false) {
        filesToPush.push({
          path: joinPath(`projects/${slug}/${slug}.sch`),
          content: serializeSchematicToXml(project, libraries),
        });
      }
      filesToPush.push(
        { path: joinPath(`projects/${slug}/${slug}.brd`), content: serializeBoardToXml(project, libraries) },
        { path: joinPath(`projects/${slug}/eagle.epf`), content: serializeProjectEpf(project) }
      );
    }

    const libsToPush = libraries.filter((l) => selectedLibIds.includes(l.id));
    for (const lib of libsToPush) {
      const safeFile = lib.name.replace(/[^a-zA-Z0-9._\-]/g, '_');
      const finalName = safeFile.toLowerCase().endsWith('.lbr') ? safeFile : `${safeFile}.lbr`;
      filesToPush.push({
        path: joinPath(`libraries/${finalName}`),
        content: serializeLibraryToXml(lib),
      });
    }

    if (filesToPush.length === 0) {
      setStatusMsg({ kind: 'err', text: 'Vyberte alespoň jeden projekt nebo knihovnu (.lbr) k nahrání.' });
      return;
    }

    setBusy(true);
    setStatusMsg(null);
    try {
      const targetUrl = serverUrl.trim() || getDefaultGitServerUrl(provider);
      const res = await pushFilesToGit({
        provider,
        serverUrl: targetUrl,
        owner: owner.trim(),
        repo: repo.trim(),
        branch: branch.trim() || 'main',
        message: commitMessage.trim() || `EAGLE sync: ${filesToPush.length} files`,
        authorName: authorName.trim() || undefined,
        authorEmail: authorEmail.trim() || undefined,
        files: filesToPush,
      });

      onSaveGitConfig(
        buildCurrentConfig({
          basePath: prefix,
          lastSyncSha: res.sha,
        })
      );
      onGitPushSucceeded(res.sha, `Nahráno ${res.fileCount} souborů (commit ${res.shortSha})`);
      setStatusMsg({
        kind: 'ok',
        text: `Úspěšně nahráno ${res.fileCount} souborů do ${owner}/${repo} (commit ${res.shortSha}).`,
      });
    } catch (err) {
      setStatusMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Nahrávání na Git selhalo.' });
    } finally {
      setBusy(false);
    }
  };

  const handlePullNow = async () => {
    if (!owner.trim() || !repo.trim()) {
      setStatusMsg({ kind: 'err', text: 'Zadejte vlastníka a název Git repozitáře (funguje i pro veřejné repozitáře).' });
      setTab('settings');
      return;
    }
    setBusy(true);
    setStatusMsg(null);
    try {
      const targetUrl = serverUrl.trim() || getDefaultGitServerUrl(provider);
      const res = await pullFilesFromGit({
        provider,
        serverUrl: targetUrl,
        owner: owner.trim(),
        repo: repo.trim(),
        branch: branch.trim() || 'main',
        basePath: basePath.trim(),
      });
      if (res.files.length === 0) {
        setStatusMsg({
          kind: 'err',
          text: 'V zadané cestě nebyly nalezeny žádné EAGLE soubory (.sch, .brd, .lbr). Zkuste prázdnou podsložku.',
        });
      } else {
        onGitPullImported({
          headSha: res.headSha,
          files: res.files,
          repoLabel: `${owner.trim()}/${repo.trim()}`,
        });
        setStatusMsg({
          kind: 'ok',
          text: `Staženo ${res.files.length} EAGLE souborů z ${owner}/${repo} (HEAD ${res.headSha.slice(0, 7)}).`,
        });
      }
    } catch (err) {
      setStatusMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Stažení z Gitu selhalo.' });
    } finally {
      setBusy(false);
    }
  };

  const handleLoadCommits = async () => {
    if (!owner.trim() || !repo.trim()) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const targetUrl = serverUrl.trim() || getDefaultGitServerUrl(provider);
      const list = await getGitCommits(owner.trim(), repo.trim(), branch.trim() || 'main', provider, targetUrl);
      setCommits(list);
    } catch (err) {
      setStatusMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Chyba při načítání historie.' });
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (open && tab === 'history' && owner && repo) {
      void handleLoadCommits();
    }
  }, [open, tab]);

  if (!open) return null;

  const toggleLib = (id: string) => {
    setSelectedLibIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const meta = PROVIDER_META[provider];

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
      <div className="w-full max-w-3xl bg-[#1E2229] border border-[#343B47] rounded-lg shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#16191F] border-b border-[#2E3440] flex items-center justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <GitBranch className="w-4 h-4 text-emerald-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="font-display text-sm font-semibold text-white truncate">
                Osobní Git Synchronizace — Projekty a Knihovny
              </h2>
              <div className="text-[11px] text-[#8B95A5] truncate">
                {isAuthenticated
                  ? `Uživatelský profil: ${userEmail} · Izolované nastavení Gitu`
                  : 'Nepřihlášený režim — přihlaste se pro uložení nastavení Gitu do svého účtu'}
              </div>
            </div>
          </div>
          <button onClick={onClose} className="text-[#8B95A5] hover:text-white p-1 shrink-0">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Active Connection Summary Bar */}
        <div className="px-5 py-2.5 bg-[#1A1E25] border-b border-[#2E3440] flex flex-wrap items-center justify-between gap-2 text-xs">
          {authStatus?.connected && authStatus.user ? (
            <div className="flex flex-wrap items-center gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="text-[#C5CCD6]">
                Připojeno k{' '}
                <strong className="text-white">
                  {PROVIDER_META[authStatus.provider || 'github'].label}
                </strong>{' '}
                jako <strong className="text-white font-mono-cad">@{authStatus.user.login}</strong>
                {owner && repo && (
                  <span className="text-[#8B95A5] font-mono-cad ml-2">
                    ({owner}/{repo}:{branch})
                  </span>
                )}
              </span>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-[#9AA5B4]">
              <KeyRound className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>
                Git účet není připojen — nastavte svůj vlastní token nebo GitHub účet v záložce{' '}
                <button onClick={() => setTab('settings')} className="text-[#58A6FF] hover:underline font-medium">
                  Nastavení Gitu
                </button>
                .
              </span>
            </div>
          )}

          {authStatus?.connected && (
            <button
              disabled={busy}
              onClick={() => void handleDisconnect(false)}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] bg-[#262C36] hover:bg-[#323A47] text-[#C5CCD6] rounded"
            >
              <LogOut className="w-3 h-3" />
              Odpojit relaci
            </button>
          )}
        </div>

        {/* Action Tabs */}
        <div className="flex border-b border-[#2E3440] bg-[#16191F] px-5 text-xs overflow-x-auto">
          <button
            onClick={() => setTab('settings')}
            className={`inline-flex items-center gap-1.5 px-4 py-2.5 border-b-2 font-medium whitespace-nowrap transition-colors ${
              tab === 'settings' ? 'border-[#2E7DDF] text-white' : 'border-transparent text-[#8B95A5] hover:text-white'
            }`}
          >
            <Settings2 className="w-3.5 h-3.5" />
            Nastavení Gitu (Můj účet)
          </button>
          <button
            onClick={() => setTab('push')}
            className={`inline-flex items-center gap-1.5 px-4 py-2.5 border-b-2 font-medium whitespace-nowrap transition-colors ${
              tab === 'push' ? 'border-[#2E7DDF] text-white' : 'border-transparent text-[#8B95A5] hover:text-white'
            }`}
          >
            <CloudUpload className="w-3.5 h-3.5" />
            Nahrát na Git (Push)
          </button>
          <button
            onClick={() => setTab('pull')}
            className={`inline-flex items-center gap-1.5 px-4 py-2.5 border-b-2 font-medium whitespace-nowrap transition-colors ${
              tab === 'pull' ? 'border-[#2E7DDF] text-white' : 'border-transparent text-[#8B95A5] hover:text-white'
            }`}
          >
            <CloudDownload className="w-3.5 h-3.5" />
            Stáhnout z Gitu (Pull)
          </button>
          <button
            onClick={() => setTab('history')}
            className={`inline-flex items-center gap-1.5 px-4 py-2.5 border-b-2 font-medium whitespace-nowrap transition-colors ${
              tab === 'history' ? 'border-[#2E7DDF] text-white' : 'border-transparent text-[#8B95A5] hover:text-white'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            Historie commitů
          </button>
        </div>

        {/* Tab Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {statusMsg && (
            <div
              className={`px-3.5 py-2.5 rounded border text-xs ${
                statusMsg.kind === 'ok'
                  ? 'bg-emerald-950/40 border-emerald-700/60 text-emerald-300'
                  : 'bg-red-950/40 border-red-700/60 text-red-300'
              }`}
            >
              {statusMsg.text}
            </div>
          )}

          {/* TAB 1: PER-USER GIT SETTINGS */}
          {tab === 'settings' && (
            <div className="space-y-5">
              {/* 1. Provider & Server */}
              <div className="bg-[#16191F] border border-[#2E3440] rounded-md p-4 space-y-3">
                <div className="flex items-center gap-2 font-semibold text-white">
                  <Server className="w-4 h-4 text-[#58A6FF]" />
                  <span>1. Poskytovatel a Git server</span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(['github', 'gitlab', 'gitea'] as GitProvider[]).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => handleProviderChange(p)}
                      className={`px-3 py-2 rounded border text-center font-medium transition-colors ${
                        provider === p
                          ? 'bg-[#2E7DDF]/25 border-[#2E7DDF] text-white'
                          : 'bg-[#13161B] border-[#343B47] text-[#9AA5B4] hover:text-white'
                      }`}
                    >
                      {PROVIDER_META[p].label}
                    </button>
                  ))}
                </div>
                <div>
                  <label className="block text-[11px] text-[#8B95A5] mb-1">
                    URL Git serveru (HTTPS — podporuje i vlastní firemní GitLab / Gitea / GitHub Enterprise)
                  </label>
                  <input
                    value={serverUrl}
                    onChange={(e) => setServerUrl(e.target.value)}
                    placeholder={meta.defaultUrl}
                    className="w-full bg-[#13161B] border border-[#343B47] rounded px-3 py-1.5 text-white font-mono-cad focus:outline-none focus:border-[#2E7DDF]"
                  />
                </div>
              </div>

              {/* 2. Per-User Authentication */}
              <div className="bg-[#16191F] border border-[#2E3440] rounded-md p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold text-white">
                    <KeyRound className="w-4 h-4 text-emerald-400" />
                    <span>2. Připojení vašeho Git účtu (Osobní token)</span>
                  </div>
                  <a
                    href={meta.tokenHelpUrl(serverUrl || meta.defaultUrl)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] text-[#58A6FF] hover:underline"
                  >
                    Vytvořit token na {meta.label}
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>

                {savedTokenHint && (
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded bg-emerald-950/30 border border-emerald-800/50 text-emerald-200 text-[11px]">
                    <span className="flex items-center gap-1.5 font-mono-cad">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      Uložený soukromý token v účtu: <strong>{savedTokenHint}</strong>
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDisconnect(true)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 bg-red-950/60 hover:bg-red-900/60 border border-red-800/60 text-red-200 rounded"
                    >
                      <Trash2 className="w-3 h-3" />
                      Smazat token
                    </button>
                  </div>
                )}

                <div className="flex gap-2">
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={patInput}
                    onChange={(e) => setPatInput(e.target.value)}
                    placeholder={meta.tokenPlaceholder}
                    className="flex-1 bg-[#13161B] border border-[#343B47] rounded px-3 py-1.5 text-white font-mono-cad focus:outline-none focus:border-[#2E7DDF]"
                  />
                  <button
                    type="button"
                    disabled={busy || !patInput.trim()}
                    onClick={() => void handleConnectPat()}
                    className="px-4 py-1.5 bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white font-medium rounded whitespace-nowrap transition-colors"
                  >
                    {busy ? 'Ověřuji...' : 'Ověřit a připojit'}
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#8B95A5]">
                  <span>{meta.scopesHint}</span>
                  {isAuthenticated && (
                    <label className="inline-flex items-center gap-1.5 text-[#C5CCD6] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={saveTokenToCloud}
                        onChange={(e) => setSaveTokenToCloud(e.target.checked)}
                        className="accent-[#2E7DDF]"
                      />
                      <span>Uložit token soukromě do mého účtu (synchronizace mezi zařízeními)</span>
                    </label>
                  )}
                </div>

                {provider === 'github' && authStatus?.oauthConfigured && (
                  <div className="pt-2 border-t border-[#262C36] flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[#9AA5B4]">Nebo se přihlaste jedním kliknutím přes GitHub OAuth:</span>
                    <button
                      type="button"
                      onClick={() => void handleConnectGitHubOAuth()}
                      className="inline-flex items-center gap-1.5 px-3 py-1 bg-[#2E7DDF] hover:bg-[#3A8BEE] text-white font-medium rounded transition-colors"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      Připojit GitHub (OAuth)
                    </button>
                  </div>
                )}
              </div>

              {/* 3. Repository Target & Per-User Commit Author */}
              <div className="bg-[#16191F] border border-[#2E3440] rounded-md p-4 space-y-3">
                <div className="flex items-center gap-2 font-semibold text-white">
                  <UserIcon className="w-4 h-4 text-amber-400" />
                  <span>3. Cílový repozitář a identita autora commitů</span>
                </div>

                {repos.length > 0 && (
                  <div>
                    <label className="block text-[11px] text-[#8B95A5] mb-1">
                      Vybrat z vašich {meta.label} repozitářů
                    </label>
                    <select
                      value={owner && repo ? `${owner}/${repo}` : ''}
                      onChange={(e) => {
                        const sel = repos.find((r) => r.full_name === e.target.value);
                        if (sel) {
                          setOwner(sel.owner);
                          setRepo(sel.name);
                          setBranch(sel.default_branch || 'main');
                        }
                      }}
                      className="w-full bg-[#13161B] border border-[#343B47] rounded px-3 py-1.5 text-white font-mono-cad"
                    >
                      <option value="">-- Vyberte repozitář --</option>
                      {repos.map((r) => (
                        <option key={r.full_name} value={r.full_name}>
                          {r.full_name} ({r.default_branch}) {r.private ? '· Private' : '· Public'}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div>
                    <label className="block text-[11px] text-[#8B95A5] mb-1">Owner / Skupina</label>
                    <input
                      value={owner}
                      onChange={(e) => setOwner(e.target.value)}
                      placeholder="např. muj-ucet"
                      className="w-full bg-[#13161B] border border-[#343B47] rounded px-2.5 py-1.5 text-white font-mono-cad"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#8B95A5] mb-1">Repozitář</label>
                    <input
                      value={repo}
                      onChange={(e) => setRepo(e.target.value)}
                      placeholder="např. eagle-projekty"
                      className="w-full bg-[#13161B] border border-[#343B47] rounded px-2.5 py-1.5 text-white font-mono-cad"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#8B95A5] mb-1">Větev (Branch)</label>
                    <input
                      value={branch}
                      onChange={(e) => setBranch(e.target.value)}
                      placeholder="main"
                      className="w-full bg-[#13161B] border border-[#343B47] rounded px-2.5 py-1.5 text-white font-mono-cad"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#8B95A5] mb-1">Složka v repu</label>
                    <input
                      value={basePath}
                      onChange={(e) => setBasePath(e.target.value)}
                      placeholder="eagle-workspace"
                      className="w-full bg-[#13161B] border border-[#343B47] rounded px-2.5 py-1.5 text-white font-mono-cad"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                  <div>
                    <label className="block text-[11px] text-[#8B95A5] mb-1">Jméno autora commitu (git user.name)</label>
                    <input
                      value={authorName}
                      onChange={(e) => setAuthorName(e.target.value)}
                      placeholder="Jan Novák"
                      className="w-full bg-[#13161B] border border-[#343B47] rounded px-2.5 py-1.5 text-white font-mono-cad"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#8B95A5] mb-1">E-mail autora commitu (git user.email)</label>
                    <input
                      type="email"
                      value={authorEmail}
                      onChange={(e) => setAuthorEmail(e.target.value)}
                      placeholder="jan@example.com"
                      className="w-full bg-[#13161B] border border-[#343B47] rounded px-2.5 py-1.5 text-white font-mono-cad"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#262C36]">
                  <label className="inline-flex items-center gap-2 text-[#C5CCD6] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoSync}
                      onChange={(e) => setAutoSync(e.target.checked)}
                      className="accent-[#2E7DDF]"
                    />
                    <span>Automaticky synchronizovat změny na Git v reálném čase (Auto-Sync)</span>
                  </label>
                  <button
                    type="button"
                    onClick={handleSaveSettings}
                    className="px-4 py-1.5 bg-[#2E7DDF] hover:bg-[#3A8BEE] text-white font-medium rounded transition-colors"
                  >
                    Uložit moje nastavení Gitu
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: PUSH */}
          {tab === 'push' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between bg-[#16191F] border border-[#2E3440] rounded px-3 py-2 font-mono-cad text-[11px]">
                <span className="text-[#9AA5B4]">
                  Cíl:{' '}
                  <strong className="text-white">
                    {meta.label} · {owner || '—'}/{repo || '—'} ({branch})
                  </strong>
                  {basePath ? ` / ${basePath}` : ''}
                </span>
                <button onClick={() => setTab('settings')} className="text-[#58A6FF] hover:underline">
                  Změnit nastavení
                </button>
              </div>

              <div className="space-y-2">
                <div className="font-semibold text-[#E6E9EF]">1. Projekt k nahrání (projects/)</div>
                <label className="flex items-center justify-between p-2.5 bg-[#16191F] border border-[#2E3440] rounded cursor-pointer">
                  <span className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={includeCurrentProject}
                      onChange={(e) => setIncludeCurrentProject(e.target.checked)}
                      className="accent-[#2E7DDF]"
                    />
                    <span className="font-mono-cad text-white">{project.name}</span>
                    <span className="text-[#8B95A5]">({project.name}.sch, {project.name}.brd, eagle.epf)</span>
                  </span>
                </label>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#E6E9EF]">2. Knihovny .lbr k nahrání (libraries/)</span>
                  <div className="flex gap-3 text-[11px]">
                    <button
                      onClick={() => setSelectedLibIds(libraries.map((l) => l.id))}
                      className="text-[#58A6FF] hover:underline"
                    >
                      Vybrat vše
                    </button>
                    <button
                      onClick={() => setSelectedLibIds([])}
                      className="text-[#8B95A5] hover:text-white"
                    >
                      Zrušit výběr
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto p-1">
                  {libraries.map((lib) => (
                    <label
                      key={lib.id}
                      className="flex items-center justify-between px-2.5 py-2 bg-[#16191F] border border-[#2E3440] rounded cursor-pointer hover:border-[#3E4756]"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={selectedLibIds.includes(lib.id)}
                          onChange={() => toggleLib(lib.id)}
                          className="accent-[#2E7DDF]"
                        />
                        <span className="font-mono-cad text-white truncate">{lib.name}</span>
                      </span>
                      <span className="text-[10px] text-[#8B95A5] shrink-0 ml-2">
                        {lib.builtIn ? 'std' : 'vlastní'}
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[11px] text-[#8B95A5] mb-1">Commit zpráva</label>
                <input
                  value={commitMessage}
                  onChange={(e) => setCommitMessage(e.target.value)}
                  className="w-full bg-[#13161B] border border-[#343B47] rounded px-3 py-2 text-white font-mono-cad"
                />
              </div>

              <button
                disabled={busy}
                onClick={handlePushNow}
                className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white font-medium rounded transition-colors"
              >
                <CloudUpload className="w-4 h-4" />
                {busy ? 'Nahrávám na Git...' : `Nahrát vybrané projekty a knihovny na ${meta.label} (Commit & Push)`}
              </button>
            </div>
          )}

          {/* TAB 3: PULL */}
          {tab === 'pull' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between bg-[#16191F] border border-[#2E3440] rounded px-3 py-2 font-mono-cad text-[11px]">
                <span className="text-[#9AA5B4]">
                  Zdroj:{' '}
                  <strong className="text-white">
                    {meta.label} · {owner || '—'}/{repo || '—'} ({branch})
                  </strong>
                  {basePath ? ` / ${basePath}` : ''}
                </span>
                <button onClick={() => setTab('settings')} className="text-[#58A6FF] hover:underline">
                  Změnit repozitář
                </button>
              </div>
              <p className="text-[#A5AEBD] leading-relaxed">
                Stáhne všechny soubory <span className="font-mono-cad text-white">.sch</span>,{' '}
                <span className="font-mono-cad text-white">.brd</span> a{' '}
                <span className="font-mono-cad text-white">.lbr</span> z vašeho nastaveného repozitáře (nebo veřejných knihoven např.{' '}
                <button
                  onClick={() => {
                    setProvider('github');
                    setServerUrl('https://github.com');
                    setOwner('sparkfun');
                    setRepo('SparkFun-Eagle-Libraries');
                    setBranch('main');
                    setBasePath('');
                  }}
                  className="text-[#58A6FF] hover:underline font-mono-cad"
                >
                  sparkfun/SparkFun-Eagle-Libraries
                </button>
                ) a okamžitě je načte do vašeho pracovního prostoru.
              </p>
              <button
                disabled={busy}
                onClick={handlePullNow}
                className="inline-flex items-center gap-2 px-4 py-2 bg-[#2E7DDF] hover:bg-[#3A8BEE] disabled:opacity-50 text-white font-medium rounded transition-colors"
              >
                <CloudDownload className="w-4 h-4" />
                {busy ? 'Stahuji z Gitu...' : 'Stáhnout projekty a knihovny z Gitu (Pull)'}
              </button>
            </div>
          )}

          {/* TAB 4: HISTORY */}
          {tab === 'history' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[#9AA5B4]">
                  Poslední commity v {owner || '—'}/{repo || '—'} ({branch})
                </span>
                <button
                  onClick={handleLoadCommits}
                  className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#262C36] hover:bg-[#323A47] text-white rounded"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Obnovit
                </button>
              </div>
              {commits.length === 0 ? (
                <div className="text-center py-8 text-[#8B95A5]">
                  Žádné commity nenačteny. Vyplňte repozitář v Nastavení Gitu a klikněte na Obnovit.
                </div>
              ) : (
                <div className="divide-y divide-[#2B313C] border border-[#2E3440] rounded bg-[#16191F]">
                  {commits.map((c) => (
                    <div key={c.sha} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-white font-medium truncate">{c.message}</div>
                        <div className="text-[11px] text-[#8B95A5] font-mono-cad mt-0.5">
                          {c.shortSha} · {c.author} · {c.date ? new Date(c.date).toLocaleString('cs-CZ') : ''}
                        </div>
                      </div>
                      {c.url && (
                        <a
                          href={c.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[#58A6FF] hover:text-white shrink-0"
                          title="Otevřít v Git repozitáři"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
