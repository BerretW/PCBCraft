import crypto from 'crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const GIT_SESSION_COOKIE = 'eagle_git_session';
const LEGACY_GITHUB_COOKIE = 'eagle_gh_token';

type GitProvider = 'github' | 'gitlab' | 'gitea';
type GitAuthMode = 'oauth' | 'pat';

interface GitSessionPayload {
  provider: GitProvider;
  serverUrl: string;
  token: string;
  authMode: GitAuthMode;
}

interface GitPushFile {
  path: string;
  content: string;
}

// Ephemeral server-side AES-256-GCM key for encrypting HttpOnly session cookies
const COOKIE_KEY: Buffer = (() => {
  const secret = process.env.GIT_SESSION_SECRET?.trim();
  if (secret && secret.length >= 16) {
    return crypto.createHash('sha256').update(secret).digest();
  }
  return crypto.randomBytes(32);
})();

function encryptSession(payload: GitSessionPayload): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', COOKIE_KEY, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString('base64url');
}

function decryptSession(cookieValue: string | undefined): GitSessionPayload | null {
  if (!cookieValue || typeof cookieValue !== 'string' || cookieValue.length > 4096) return null;
  try {
    const buf = Buffer.from(cookieValue, 'base64url');
    if (buf.length < 29) return null;
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const ciphertext = buf.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', COOKIE_KEY, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(decrypted) as Partial<GitSessionPayload>;
    if (
      (parsed.provider === 'github' || parsed.provider === 'gitlab' || parsed.provider === 'gitea') &&
      typeof parsed.serverUrl === 'string' &&
      typeof parsed.token === 'string' &&
      parsed.token.length >= 4
    ) {
      return {
        provider: parsed.provider,
        serverUrl: parsed.serverUrl,
        token: parsed.token,
        authMode: parsed.authMode === 'oauth' ? 'oauth' : 'pat',
      };
    }
    return null;
  } catch {
    return null;
  }
}

function getSessionFromRequest(req: express.Request): GitSessionPayload | null {
  const encrypted = req.cookies?.[GIT_SESSION_COOKIE] as string | undefined;
  const parsed = decryptSession(encrypted);
  if (parsed) return parsed;

  // Backward compatibility for legacy GitHub cookie if present
  const legacyToken = req.cookies?.[LEGACY_GITHUB_COOKIE] as string | undefined;
  if (legacyToken && typeof legacyToken === 'string' && legacyToken.length >= 4) {
    return {
      provider: 'github',
      serverUrl: 'https://github.com',
      token: legacyToken,
      authMode: 'oauth',
    };
  }
  return null;
}

function setGitSessionCookie(res: express.Response, payload: GitSessionPayload): void {
  const sealed = encryptSession(payload);
  const maxAgeSec = 60 * 60 * 24 * 14;
  res.append(
    'Set-Cookie',
    `${GIT_SESSION_COOKIE}=${encodeURIComponent(sealed)}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${maxAgeSec}`
  );
}

function clearGitSessionCookies(res: express.Response): void {
  res.append(
    'Set-Cookie',
    `${GIT_SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0`
  );
  res.append(
    'Set-Cookie',
    `${LEGACY_GITHUB_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0`
  );
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getAppUrl(): string {
  const envUrl = process.env.APP_URL?.trim();
  if (envUrl && envUrl !== 'MY_APP_URL') {
    return envUrl.replace(/\/+$/, '');
  }
  return `http://localhost:${PORT}`;
}

function normalizeProvider(raw: unknown): GitProvider {
  if (raw === 'gitlab' || raw === 'gitea') return raw;
  return 'github';
}

function defaultServerUrlFor(provider: GitProvider): string {
  if (provider === 'gitlab') return 'https://gitlab.com';
  if (provider === 'gitea') return 'https://codeberg.org';
  return 'https://github.com';
}

function isBlockedHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!lower) return true;
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower.startsWith('fc') ||
    lower.startsWith('fd') ||
    lower.startsWith('fe80')
  ) {
    return true;
  }
  // Block raw IPv4 private/loopback/link-local/metadata ranges
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true; // Cloud metadata / link-local
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

function resolveSafeGitServer(
  provider: GitProvider,
  rawServerUrl?: unknown
): { ok: true; serverUrl: string; apiBase: string } | { ok: false; error: string } {
  const input = typeof rawServerUrl === 'string' && rawServerUrl.trim().length > 0
    ? rawServerUrl.trim()
    : defaultServerUrlFor(provider);

  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    return { ok: false, error: 'Neplatná URL adresa Git serveru (použijte např. https://github.com nebo https://gitlab.com).' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Git server musí používat zabezpečený protokol HTTPS.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'URL Git serveru nesmí obsahovat vložené přihlašovací údaje.' };
  }
  if (isBlockedHostname(parsed.hostname)) {
    return { ok: false, error: 'Lokální nebo privátní síťové adresy Git serveru nejsou povoleny.' };
  }

  const origin = parsed.origin.replace(/\/+$/, '');
  if (provider === 'github') {
    const host = parsed.hostname.toLowerCase();
    if (host === 'github.com' || host === 'api.github.com') {
      return { ok: true, serverUrl: 'https://github.com', apiBase: 'https://api.github.com' };
    }
    return { ok: true, serverUrl: origin, apiBase: `${origin}/api/v3` };
  }
  if (provider === 'gitlab') {
    return { ok: true, serverUrl: origin, apiBase: `${origin}/api/v4` };
  }
  return { ok: true, serverUrl: origin, apiBase: `${origin}/api/v1` };
}

function buildProviderHeaders(provider: GitProvider, token?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': 'EAGLE-Cloud-EDA/1.0',
  };
  if (provider === 'github') {
    headers.Accept = 'application/vnd.github+json';
    headers['X-GitHub-Api-Version'] = '2022-11-28';
    if (token) headers.Authorization = `Bearer ${token}`;
  } else if (provider === 'gitlab') {
    headers.Accept = 'application/json';
    if (token) headers['PRIVATE-TOKEN'] = token;
  } else {
    headers.Accept = 'application/json';
    if (token) headers.Authorization = `token ${token}`;
  }
  return headers;
}

function isValidRepoOwner(value: unknown, provider: GitProvider): value is string {
  if (typeof value !== 'string') return false;
  if (provider === 'gitlab') {
    // GitLab supports nested group namespaces like org/subgroup
    return /^[a-zA-Z0-9._\-\/]{1,150}$/.test(value) && !value.includes('..') && !value.startsWith('/') && !value.endsWith('/');
  }
  return /^[a-zA-Z0-9._\-]{1,100}$/.test(value);
}

function isValidRepoName(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9._\-]{1,100}$/.test(value);
}

function isValidBranchName(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9._\-\/]{1,120}$/.test(value) && !value.includes('..');
}

function isSafeRepoPath(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value.length === 0 || value.length > 300) return false;
  if (value.startsWith('/') || value.includes('..') || value.includes('\\')) return false;
  return /^[a-zA-Z0-9._\-\/]+$/.test(value);
}

function verifyCsrfHeader(req: express.Request, res: express.Response, next: express.NextFunction): void {
  const requestedWith = req.headers['x-requested-with'];
  if (requestedWith !== 'XMLHttpRequest') {
    res.status(403).json({ error: 'Chybí ochranná hlavička požadavku (CSRF).' });
    return;
  }
  const origin = req.headers.origin;
  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
      if (expectedHost && originHost !== expectedHost && !originHost.endsWith('.run.app') && !originHost.startsWith('localhost')) {
        res.status(403).json({ error: 'Nepovolený původ požadavku.' });
        return;
      }
    } catch {
      res.status(403).json({ error: 'Neplatná hlavička Origin.' });
      return;
    }
  }
  next();
}

async function fetchProviderUser(
  provider: GitProvider,
  apiBase: string,
  token: string
): Promise<{ login: string; name: string | null; avatar_url: string } | null> {
  const headers = buildProviderHeaders(provider, token);
  const res = await fetch(`${apiBase}/user`, { headers });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    login?: string;
    username?: string;
    name?: string | null;
    full_name?: string | null;
    avatar_url?: string;
  };
  const login = data.login || data.username;
  if (!login) return null;
  return {
    login,
    name: data.name ?? data.full_name ?? null,
    avatar_url: data.avatar_url || '',
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '12mb' }));
  app.use(cookieParser());

  // =========================================================================
  // Per-User Git Auth Status, Personal Access Token & Optional GitHub OAuth
  // =========================================================================
  app.get(['/api/git/status', '/api/auth/github/status'], async (req, res) => {
    const clientId = process.env.GITHUB_CLIENT_ID;
    const clientSecret = process.env.GITHUB_CLIENT_SECRET;
    const oauthConfigured = Boolean(
      clientId && clientId !== 'MY_GITHUB_CLIENT_ID' && clientSecret && clientSecret !== 'MY_GITHUB_CLIENT_SECRET'
    );
    const callbackUrl = `${getAppUrl()}/auth/github/callback`;
    const session = getSessionFromRequest(req);

    if (!session) {
      return res.json({
        connected: false,
        oauthConfigured,
        callbackUrl,
        provider: null,
        serverUrl: null,
        authMode: null,
        user: null,
      });
    }

    const resolved = resolveSafeGitServer(session.provider, session.serverUrl);
    if (!resolved.ok) {
      clearGitSessionCookies(res);
      return res.json({
        connected: false,
        oauthConfigured,
        callbackUrl,
        provider: null,
        serverUrl: null,
        authMode: null,
        user: null,
      });
    }

    try {
      const userData = await fetchProviderUser(session.provider, resolved.apiBase, session.token);
      if (!userData) {
        clearGitSessionCookies(res);
        return res.json({
          connected: false,
          oauthConfigured,
          callbackUrl,
          provider: null,
          serverUrl: null,
          authMode: null,
          user: null,
        });
      }
      return res.json({
        connected: true,
        oauthConfigured,
        callbackUrl,
        provider: session.provider,
        serverUrl: resolved.serverUrl,
        authMode: session.authMode,
        user: {
          ...userData,
          provider: session.provider,
          serverUrl: resolved.serverUrl,
        },
      });
    } catch {
      return res.json({
        connected: false,
        oauthConfigured,
        callbackUrl,
        provider: null,
        serverUrl: null,
        authMode: null,
        user: null,
      });
    }
  });

  // Per-user Personal Access Token (GitHub / GitLab / Gitea / custom HTTPS server)
  app.post('/api/git/connect-token', verifyCsrfHeader, async (req, res) => {
    const { provider: rawProvider, serverUrl, token } = req.body as {
      provider?: unknown;
      serverUrl?: unknown;
      token?: unknown;
    };
    const provider = normalizeProvider(rawProvider);
    if (typeof token !== 'string' || token.trim().length < 4 || token.trim().length > 512) {
      return res.status(400).json({ error: 'Zadejte platný osobní přístupový token (Personal Access Token).' });
    }
    const resolved = resolveSafeGitServer(provider, serverUrl);
    if (!resolved.ok) {
      return res.status(400).json({ error: resolved.error });
    }

    try {
      const cleanToken = token.trim();
      const userData = await fetchProviderUser(provider, resolved.apiBase, cleanToken);
      if (!userData) {
        return res.status(401).json({
          error: `Token byl odmítnut serverem ${resolved.serverUrl}. Zkontrolujte platnost tokenu a oprávnění (repo / api).`,
        });
      }

      setGitSessionCookie(res, {
        provider,
        serverUrl: resolved.serverUrl,
        token: cleanToken,
        authMode: 'pat',
      });

      return res.json({
        connected: true,
        provider,
        serverUrl: resolved.serverUrl,
        authMode: 'pat',
        user: {
          ...userData,
          provider,
          serverUrl: resolved.serverUrl,
        },
      });
    } catch {
      return res.status(502).json({ error: `Nepodařilo se spojit s Git serverem ${resolved.serverUrl}.` });
    }
  });

  app.get('/api/auth/github/url', (_req, res) => {
    const clientId = process.env.GITHUB_CLIENT_ID;
    const clientSecret = process.env.GITHUB_CLIENT_SECRET;
    if (!clientId || clientId === 'MY_GITHUB_CLIENT_ID' || !clientSecret || clientSecret === 'MY_GITHUB_CLIENT_SECRET') {
      return res.status(400).json({
        error: 'Sdílené GitHub OAuth není na serveru zapnuto. Připojte se níže pomocí vlastního osobního tokenu (GitHub, GitLab nebo Gitea).',
        callbackUrl: `${getAppUrl()}/auth/github/callback`,
      });
    }

    const redirectUri = `${getAppUrl()}/auth/github/callback`;
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: 'repo read:user',
    });

    return res.json({
      url: `https://github.com/login/oauth/authorize?${params.toString()}`,
      callbackUrl: redirectUri,
    });
  });

  const handleGitHubCallback = async (req: express.Request, res: express.Response) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const clientId = process.env.GITHUB_CLIENT_ID;
    const clientSecret = process.env.GITHUB_CLIENT_SECRET;

    if (!code || !clientId || !clientSecret) {
      return res.status(400).send(`
        <html><body style="font-family:sans-serif;background:#181b20;color:#e6e9ef;padding:24px;">
          <h3>Autorizace GitHub se nezdařila</h3>
          <p>Chybí autorizační kód nebo konfigurace OAuth klienta.</p>
        </body></html>
      `);
    }

    try {
      const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          code,
          redirect_uri: `${getAppUrl()}/auth/github/callback`,
        }),
      });

      const tokenJson = (await tokenRes.json()) as { access_token?: string; error_description?: string };
      if (!tokenJson.access_token) {
        const safeErr = escapeHtml(tokenJson.error_description || 'GitHub nevrátil přístupový token.');
        return res.status(400).send(`
          <html><body style="font-family:sans-serif;background:#181b20;color:#e6e9ef;padding:24px;">
            <h3>Chyba při výměně tokenu</h3>
            <p>${safeErr}</p>
          </body></html>
        `);
      }

      setGitSessionCookie(res, {
        provider: 'github',
        serverUrl: 'https://github.com',
        token: tokenJson.access_token,
        authMode: 'oauth',
      });

      return res.send(`
        <html>
          <body style="font-family:sans-serif;background:#181b20;color:#e6e9ef;padding:24px;">
            <script>
              if (window.opener) {
                window.opener.postMessage({ type: 'OAUTH_AUTH_SUCCESS', provider: 'github' }, '*');
                window.close();
              } else {
                window.location.href = '/';
              }
            </script>
            <p>GitHub úspěšně připojen. Toto okno se automaticky zavře.</p>
          </body>
        </html>
      `);
    } catch {
      return res.status(500).send('OAuth callback failed.');
    }
  };

  app.get(['/auth/github/callback', '/auth/github/callback/'], handleGitHubCallback);

  app.post(['/api/auth/github/logout', '/api/git/disconnect'], verifyCsrfHeader, (_req, res) => {
    clearGitSessionCookies(res);
    res.json({ ok: true });
  });

  // =========================================================================
  // Multi-Provider Git Repository Sync API (GitHub, GitLab, Gitea/Forgejo)
  // =========================================================================
  app.get('/api/git/repos', async (req, res) => {
    const session = getSessionFromRequest(req);
    if (!session) {
      return res.status(401).json({ error: 'Nejprve připojte svůj Git účet v záložce Nastavení Gitu.' });
    }
    const resolved = resolveSafeGitServer(session.provider, session.serverUrl);
    if (!resolved.ok) return res.status(400).json({ error: resolved.error });

    const headers = buildProviderHeaders(session.provider, session.token);

    try {
      if (session.provider === 'github') {
        const ghRes = await fetch(`${resolved.apiBase}/user/repos?sort=updated&per_page=50&affiliation=owner,collaborator`, { headers });
        if (!ghRes.ok) {
          return res.status(ghRes.status).json({ error: 'Nepodařilo se načíst seznam repozitářů z GitHubu.' });
        }
        const repos = (await ghRes.json()) as Array<{
          full_name: string;
          name: string;
          owner: { login: string };
          default_branch: string;
          private: boolean;
          html_url: string;
          updated_at: string;
        }>;
        return res.json({
          repos: repos.map((r) => ({
            full_name: r.full_name,
            name: r.name,
            owner: r.owner.login,
            default_branch: r.default_branch || 'main',
            private: r.private,
            html_url: r.html_url,
            updated_at: r.updated_at,
          })),
        });
      }

      if (session.provider === 'gitlab') {
        const glRes = await fetch(`${resolved.apiBase}/projects?membership=true&order_by=updated_at&per_page=50`, { headers });
        if (!glRes.ok) {
          return res.status(glRes.status).json({ error: 'Nepodařilo se načíst projekty z GitLabu.' });
        }
        const projects = (await glRes.json()) as Array<{
          path_with_namespace: string;
          path: string;
          namespace?: { full_path?: string };
          default_branch?: string;
          visibility?: string;
          web_url: string;
          last_activity_at: string;
        }>;
        return res.json({
          repos: projects.map((p) => {
            const ownerNs = p.namespace?.full_path || p.path_with_namespace.split('/').slice(0, -1).join('/');
            return {
              full_name: p.path_with_namespace,
              name: p.path,
              owner: ownerNs,
              default_branch: p.default_branch || 'main',
              private: p.visibility !== 'public',
              html_url: p.web_url,
              updated_at: p.last_activity_at,
            };
          }),
        });
      }

      // Gitea / Forgejo
      const gtRes = await fetch(`${resolved.apiBase}/user/repos?limit=50`, { headers });
      if (!gtRes.ok) {
        return res.status(gtRes.status).json({ error: 'Nepodařilo se načíst repozitáře z Gitea/Forgejo serveru.' });
      }
      const repos = (await gtRes.json()) as Array<{
        full_name: string;
        name: string;
        owner: { login?: string; username?: string };
        default_branch?: string;
        private?: boolean;
        html_url: string;
        updated_at: string;
      }>;
      return res.json({
        repos: repos.map((r) => ({
          full_name: r.full_name,
          name: r.name,
          owner: r.owner?.login || r.owner?.username || '',
          default_branch: r.default_branch || 'main',
          private: Boolean(r.private),
          html_url: r.html_url,
          updated_at: r.updated_at,
        })),
      });
    } catch {
      return res.status(502).json({ error: 'Chyba spojení s Git API.' });
    }
  });

  app.get('/api/git/commits', async (req, res) => {
    const session = getSessionFromRequest(req);
    const provider = normalizeProvider(req.query.provider ?? session?.provider);
    const serverUrl = typeof req.query.serverUrl === 'string' && req.query.serverUrl ? req.query.serverUrl : session?.serverUrl;
    const resolved = resolveSafeGitServer(provider, serverUrl);
    if (!resolved.ok) return res.status(400).json({ error: resolved.error });

    const { owner, repo, branch } = req.query;
    if (!isValidRepoOwner(owner, provider) || !isValidRepoName(repo)) {
      return res.status(400).json({ error: 'Neplatný vlastník nebo název repozitáře.' });
    }
    const safeBranch = isValidBranchName(branch) ? branch : 'main';
    const token = session && session.provider === provider && session.serverUrl === resolved.serverUrl ? session.token : undefined;
    const headers = buildProviderHeaders(provider, token);

    try {
      if (provider === 'github') {
        const ghRes = await fetch(
          `${resolved.apiBase}/repos/${owner}/${repo}/commits?sha=${encodeURIComponent(safeBranch)}&per_page=15`,
          { headers }
        );
        if (!ghRes.ok) return res.status(ghRes.status).json({ error: 'Nepodařilo se načíst historii commitů.' });
        const commits = (await ghRes.json()) as Array<{
          sha: string;
          html_url: string;
          commit: { message: string; author: { name: string; date: string } };
        }>;
        return res.json({
          commits: commits.map((c) => ({
            sha: c.sha,
            shortSha: c.sha.slice(0, 7),
            message: c.commit.message,
            author: c.commit.author.name,
            date: c.commit.author.date,
            url: c.html_url,
          })),
        });
      }

      if (provider === 'gitlab') {
        const projectId = encodeURIComponent(`${owner}/${repo}`);
        const glRes = await fetch(
          `${resolved.apiBase}/projects/${projectId}/repository/commits?ref_name=${encodeURIComponent(safeBranch)}&per_page=15`,
          { headers }
        );
        if (!glRes.ok) return res.status(glRes.status).json({ error: 'Nepodařilo se načíst historii commitů z GitLabu.' });
        const commits = (await glRes.json()) as Array<{
          id: string;
          short_id: string;
          title: string;
          author_name: string;
          committed_date: string;
          web_url: string;
        }>;
        return res.json({
          commits: commits.map((c) => ({
            sha: c.id,
            shortSha: c.short_id || c.id.slice(0, 7),
            message: c.title,
            author: c.author_name,
            date: c.committed_date,
            url: c.web_url,
          })),
        });
      }

      // Gitea / Forgejo
      const gtRes = await fetch(
        `${resolved.apiBase}/repos/${owner}/${repo}/commits?sha=${encodeURIComponent(safeBranch)}&limit=15`,
        { headers }
      );
      if (!gtRes.ok) return res.status(gtRes.status).json({ error: 'Nepodařilo se načíst historii commitů z Gitea.' });
      const commits = (await gtRes.json()) as Array<{
        sha: string;
        html_url: string;
        commit: { message: string; author: { name: string; date: string } };
      }>;
      return res.json({
        commits: commits.map((c) => ({
          sha: c.sha,
          shortSha: c.sha.slice(0, 7),
          message: c.commit.message,
          author: c.commit.author?.name || 'Author',
          date: c.commit.author?.date || '',
          url: c.html_url,
        })),
      });
    } catch {
      return res.status(502).json({ error: 'Chyba při načítání historie commitů.' });
    }
  });

  // Multi-file Push supporting GitHub, GitLab, and Gitea with per-user commit author
  app.post('/api/git/push', verifyCsrfHeader, async (req, res) => {
    const session = getSessionFromRequest(req);
    if (!session) {
      return res.status(401).json({ error: 'Pro nahrání na Git nejprve připojte svůj Git účet v Nastavení Gitu.' });
    }

    const {
      provider: rawProvider,
      serverUrl,
      owner,
      repo,
      branch,
      message,
      authorName,
      authorEmail,
      files,
    } = req.body as {
      provider?: unknown;
      serverUrl?: unknown;
      owner?: string;
      repo?: string;
      branch?: string;
      message?: string;
      authorName?: string;
      authorEmail?: string;
      files?: GitPushFile[];
    };

    const provider = normalizeProvider(rawProvider ?? session.provider);
    const resolved = resolveSafeGitServer(provider, serverUrl ?? session.serverUrl);
    if (!resolved.ok) return res.status(400).json({ error: resolved.error });

    if (session.provider !== provider || session.serverUrl !== resolved.serverUrl) {
      return res.status(401).json({
        error: `Aktivní Git relace je pro ${session.provider} (${session.serverUrl}). Připojte token pro ${provider} (${resolved.serverUrl}).`,
      });
    }

    if (!isValidRepoOwner(owner, provider) || !isValidRepoName(repo) || !isValidBranchName(branch)) {
      return res.status(400).json({ error: 'Neplatné parametry repozitáře nebo větve.' });
    }
    if (!Array.isArray(files) || files.length === 0 || files.length > 60) {
      return res.status(400).json({ error: 'Žádné platné soubory k nahrání.' });
    }
    for (const f of files) {
      if (!isSafeRepoPath(f.path) || typeof f.content !== 'string' || f.content.length > 1_000_000) {
        return res.status(400).json({ error: `Neplatná cesta nebo velikost souboru: ${String(f.path)}` });
      }
    }

    const commitMessage = (
      typeof message === 'string' && message.trim().length > 0 ? message.trim() : 'EAGLE Cloud EDA sync'
    ).slice(0, 300);
    const cleanAuthorName = typeof authorName === 'string' ? authorName.trim().slice(0, 120) : '';
    const cleanAuthorEmail = typeof authorEmail === 'string' ? authorEmail.trim().slice(0, 254) : '';
    const headers = { ...buildProviderHeaders(provider, session.token), 'Content-Type': 'application/json' };

    try {
      // ---- GITHUB ----
      if (provider === 'github') {
        const apiBase = `${resolved.apiBase}/repos/${owner}/${repo}`;
        const refRes = await fetch(`${apiBase}/git/ref/heads/${encodeURIComponent(branch)}`, { headers });
        if (!refRes.ok) {
          if (refRes.status === 409 || refRes.status === 404) {
            let lastSha = '';
            for (const file of files) {
              const contentBase64 = Buffer.from(file.content, 'utf8').toString('base64');
              const bodyObj: Record<string, unknown> = {
                message: commitMessage,
                content: contentBase64,
                branch,
              };
              if (cleanAuthorName && cleanAuthorEmail) {
                bodyObj.author = { name: cleanAuthorName, email: cleanAuthorEmail };
              }
              const putRes = await fetch(`${apiBase}/contents/${file.path}`, {
                method: 'PUT',
                headers,
                body: JSON.stringify(bodyObj),
              });
              if (!putRes.ok) {
                return res.status(putRes.status).json({ error: `GitHub odmítl zápis souboru ${file.path} (HTTP ${putRes.status}).` });
              }
              const putJson = (await putRes.json()) as { commit?: { sha?: string } };
              lastSha = putJson.commit?.sha || lastSha;
            }
            return res.json({ sha: lastSha, shortSha: lastSha.slice(0, 7), fileCount: files.length });
          }
          return res.status(refRes.status).json({ error: `Větev '${branch}' nebyla v repozitáři ${owner}/${repo} nalezena.` });
        }

        const refData = (await refRes.json()) as { object: { sha: string } };
        const parentCommitSha = refData.object.sha;

        const commitRes = await fetch(`${apiBase}/git/commits/${parentCommitSha}`, { headers });
        if (!commitRes.ok) return res.status(commitRes.status).json({ error: 'Nepodařilo se načíst poslední commit.' });
        const commitData = (await commitRes.json()) as { tree: { sha: string } };
        const baseTreeSha = commitData.tree.sha;

        const treeEntries: Array<{ path: string; mode: string; type: string; sha: string }> = [];
        for (const file of files) {
          const blobRes = await fetch(`${apiBase}/git/blobs`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ content: file.content, encoding: 'utf-8' }),
          });
          if (!blobRes.ok) {
            return res.status(blobRes.status).json({ error: `Nepodařilo se vytvořit Git blob pro ${file.path}.` });
          }
          const blobJson = (await blobRes.json()) as { sha: string };
          treeEntries.push({ path: file.path, mode: '100644', type: 'blob', sha: blobJson.sha });
        }

        const treeRes = await fetch(`${apiBase}/git/trees`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ base_tree: baseTreeSha, tree: treeEntries }),
        });
        if (!treeRes.ok) return res.status(treeRes.status).json({ error: 'Nepodařilo se vytvořit Git strom.' });
        const treeJson = (await treeRes.json()) as { sha: string };

        const commitPayload: Record<string, unknown> = {
          message: commitMessage,
          tree: treeJson.sha,
          parents: [parentCommitSha],
        };
        if (cleanAuthorName && cleanAuthorEmail) {
          commitPayload.author = {
            name: cleanAuthorName,
            email: cleanAuthorEmail,
            date: new Date().toISOString(),
          };
        }

        const newCommitRes = await fetch(`${apiBase}/git/commits`, {
          method: 'POST',
          headers,
          body: JSON.stringify(commitPayload),
        });
        if (!newCommitRes.ok) return res.status(newCommitRes.status).json({ error: 'Nepodařilo se vytvořit Git commit.' });
        const newCommitJson = (await newCommitRes.json()) as { sha: string };

        const updateRefRes = await fetch(`${apiBase}/git/refs/heads/${encodeURIComponent(branch)}`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ sha: newCommitJson.sha, force: false }),
        });
        if (!updateRefRes.ok) {
          return res.status(updateRefRes.status).json({
            error: 'Konflikt na vzdálené větvi — proveďte nejprve Pull nejnovějších změn z Gitu.',
          });
        }

        return res.json({
          sha: newCommitJson.sha,
          shortSha: newCommitJson.sha.slice(0, 7),
          fileCount: files.length,
        });
      }

      // ---- GITLAB ----
      if (provider === 'gitlab') {
        const projectId = encodeURIComponent(`${owner}/${repo}`);
        const existingPaths = new Set<string>();
        const treeRes = await fetch(
          `${resolved.apiBase}/projects/${projectId}/repository/tree?ref=${encodeURIComponent(branch)}&recursive=true&per_page=100`,
          { headers }
        );
        if (treeRes.ok) {
          const items = (await treeRes.json()) as Array<{ path: string; type: string }>;
          for (const item of items) {
            if (item.type === 'blob') existingPaths.add(item.path);
          }
        }

        const actions = files.map((f) => ({
          action: existingPaths.has(f.path) ? 'update' : 'create',
          file_path: f.path,
          content: f.content,
        }));

        const glPayload: Record<string, unknown> = {
          branch,
          commit_message: commitMessage,
          actions,
        };
        if (cleanAuthorName) glPayload.author_name = cleanAuthorName;
        if (cleanAuthorEmail) glPayload.author_email = cleanAuthorEmail;

        const commitRes = await fetch(`${resolved.apiBase}/projects/${projectId}/repository/commits`, {
          method: 'POST',
          headers,
          body: JSON.stringify(glPayload),
        });
        if (!commitRes.ok) {
          return res.status(commitRes.status).json({ error: `GitLab odmítl commit (HTTP ${commitRes.status}). Zkontrolujte větev a oprávnění.` });
        }
        const commitJson = (await commitRes.json()) as { id: string; short_id?: string };
        return res.json({
          sha: commitJson.id,
          shortSha: commitJson.short_id || commitJson.id.slice(0, 7),
          fileCount: files.length,
        });
      }

      // ---- GITEA / FORGEJO ----
      let lastSha = '';
      for (const file of files) {
        const encodedPath = file.path.split('/').map(encodeURIComponent).join('/');
        const checkRes = await fetch(
          `${resolved.apiBase}/repos/${owner}/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`,
          { headers }
        );
        let existingSha: string | undefined;
        if (checkRes.ok) {
          const existingJson = (await checkRes.json()) as { sha?: string };
          existingSha = existingJson.sha;
        }

        const contentBase64 = Buffer.from(file.content, 'utf8').toString('base64');
        const bodyObj: Record<string, unknown> = {
          message: commitMessage,
          content: contentBase64,
          branch,
        };
        if (existingSha) bodyObj.sha = existingSha;
        if (cleanAuthorName && cleanAuthorEmail) {
          bodyObj.author = { name: cleanAuthorName, email: cleanAuthorEmail };
        }

        const writeRes = await fetch(`${resolved.apiBase}/repos/${owner}/${repo}/contents/${encodedPath}`, {
          method: existingSha ? 'PUT' : 'POST',
          headers,
          body: JSON.stringify(bodyObj),
        });
        if (!writeRes.ok) {
          return res.status(writeRes.status).json({ error: `Gitea/Forgejo odmítl zápis souboru ${file.path} (HTTP ${writeRes.status}).` });
        }
        const writeJson = (await writeRes.json()) as { commit?: { sha?: string } };
        lastSha = writeJson.commit?.sha || lastSha;
      }

      return res.json({
        sha: lastSha || 'synced',
        shortSha: (lastSha || 'synced').slice(0, 7),
        fileCount: files.length,
      });
    } catch {
      return res.status(502).json({ error: 'Neočekávaná chyba při nahrávání na Git server.' });
    }
  });

  // Pull EAGLE .sch, .brd, .lbr files from GitHub, GitLab, or Gitea
  app.post('/api/git/pull', verifyCsrfHeader, async (req, res) => {
    const session = getSessionFromRequest(req);
    const {
      provider: rawProvider,
      serverUrl,
      owner,
      repo,
      branch,
      basePath,
    } = req.body as {
      provider?: unknown;
      serverUrl?: unknown;
      owner?: string;
      repo?: string;
      branch?: string;
      basePath?: string;
    };

    const provider = normalizeProvider(rawProvider ?? session?.provider);
    const resolved = resolveSafeGitServer(provider, serverUrl ?? session?.serverUrl);
    if (!resolved.ok) return res.status(400).json({ error: resolved.error });

    if (!isValidRepoOwner(owner, provider) || !isValidRepoName(repo)) {
      return res.status(400).json({ error: 'Zadejte platného vlastníka a název repozitáře.' });
    }
    const safeBranch = isValidBranchName(branch) ? branch : 'main';
    const prefix = typeof basePath === 'string' ? basePath.replace(/^\/+|\/+$/g, '') : '';
    const token = session && session.provider === provider && session.serverUrl === resolved.serverUrl ? session.token : undefined;
    const headers = buildProviderHeaders(provider, token);

    const downloaded: Array<{ path: string; name: string; ext: 'sch' | 'brd' | 'lbr'; content: string }> = [];

    try {
      if (provider === 'github') {
        const treeRes = await fetch(
          `${resolved.apiBase}/repos/${owner}/${repo}/git/trees/${encodeURIComponent(safeBranch)}?recursive=1`,
          { headers }
        );
        if (!treeRes.ok) {
          return res.status(treeRes.status).json({
            error: `Nepodařilo se načíst repozitář ${owner}/${repo} (větev ${safeBranch}). U privátních repozitářů připojte svůj Git účet.`,
          });
        }
        const treeData = (await treeRes.json()) as {
          sha: string;
          tree: Array<{ path: string; type: string; size?: number; sha: string }>;
        };

        const eagleFiles = treeData.tree
          .filter((item) => {
            if (item.type !== 'blob') return false;
            if (prefix && !item.path.startsWith(`${prefix}/`) && item.path !== prefix) return false;
            const lower = item.path.toLowerCase();
            return (lower.endsWith('.sch') || lower.endsWith('.brd') || lower.endsWith('.lbr')) && (item.size ?? 0) < 700_000;
          })
          .slice(0, 25);

        for (const item of eagleFiles) {
          const blobRes = await fetch(`${resolved.apiBase}/repos/${owner}/${repo}/git/blobs/${item.sha}`, { headers });
          if (!blobRes.ok) continue;
          const blobData = (await blobRes.json()) as { content?: string; encoding?: string };
          if (!blobData.content) continue;
          const decoded =
            blobData.encoding === 'base64'
              ? Buffer.from(blobData.content.replace(/\n/g, ''), 'base64').toString('utf8')
              : blobData.content;
          const lower = item.path.toLowerCase();
          const ext: 'sch' | 'brd' | 'lbr' = lower.endsWith('.lbr') ? 'lbr' : lower.endsWith('.brd') ? 'brd' : 'sch';
          downloaded.push({ path: item.path, name: item.path.split('/').pop() || item.path, ext, content: decoded });
        }

        let headSha = treeData.sha;
        const headRes = await fetch(`${resolved.apiBase}/repos/${owner}/${repo}/commits/${encodeURIComponent(safeBranch)}`, { headers });
        if (headRes.ok) {
          const headJson = (await headRes.json()) as { sha?: string };
          if (headJson.sha) headSha = headJson.sha;
        }
        return res.json({ headSha, files: downloaded });
      }

      if (provider === 'gitlab') {
        const projectId = encodeURIComponent(`${owner}/${repo}`);
        const treeRes = await fetch(
          `${resolved.apiBase}/projects/${projectId}/repository/tree?ref=${encodeURIComponent(safeBranch)}&recursive=true&per_page=100`,
          { headers }
        );
        if (!treeRes.ok) {
          return res.status(treeRes.status).json({ error: `Nepodařilo se načíst GitLab repozitář ${owner}/${repo}.` });
        }
        const treeItems = (await treeRes.json()) as Array<{ path: string; type: string }>;
        const eagleFiles = treeItems
          .filter((item) => {
            if (item.type !== 'blob') return false;
            if (prefix && !item.path.startsWith(`${prefix}/`) && item.path !== prefix) return false;
            const lower = item.path.toLowerCase();
            return lower.endsWith('.sch') || lower.endsWith('.brd') || lower.endsWith('.lbr');
          })
          .slice(0, 25);

        for (const item of eagleFiles) {
          const rawRes = await fetch(
            `${resolved.apiBase}/projects/${projectId}/repository/files/${encodeURIComponent(item.path)}/raw?ref=${encodeURIComponent(safeBranch)}`,
            { headers }
          );
          if (!rawRes.ok) continue;
          const text = await rawRes.text();
          if (text.length > 700_000) continue;
          const lower = item.path.toLowerCase();
          const ext: 'sch' | 'brd' | 'lbr' = lower.endsWith('.lbr') ? 'lbr' : lower.endsWith('.brd') ? 'brd' : 'sch';
          downloaded.push({ path: item.path, name: item.path.split('/').pop() || item.path, ext, content: text });
        }

        let headSha = '';
        const headRes = await fetch(
          `${resolved.apiBase}/projects/${projectId}/repository/commits/${encodeURIComponent(safeBranch)}`,
          { headers }
        );
        if (headRes.ok) {
          const headJson = (await headRes.json()) as { id?: string };
          if (headJson.id) headSha = headJson.id;
        }
        return res.json({ headSha, files: downloaded });
      }

      // Gitea / Forgejo
      const treeRes = await fetch(
        `${resolved.apiBase}/repos/${owner}/${repo}/git/trees/${encodeURIComponent(safeBranch)}?recursive=1`,
        { headers }
      );
      if (!treeRes.ok) {
        return res.status(treeRes.status).json({ error: `Nepodařilo se načíst Gitea repozitář ${owner}/${repo}.` });
      }
      const treeData = (await treeRes.json()) as {
        sha?: string;
        tree?: Array<{ path: string; type: string; size?: number }>;
      };
      const eagleFiles = (treeData.tree || [])
        .filter((item) => {
          if (item.type !== 'blob') return false;
          if (prefix && !item.path.startsWith(`${prefix}/`) && item.path !== prefix) return false;
          const lower = item.path.toLowerCase();
          return (lower.endsWith('.sch') || lower.endsWith('.brd') || lower.endsWith('.lbr')) && (item.size ?? 0) < 700_000;
        })
        .slice(0, 25);

      for (const item of eagleFiles) {
        const encodedPath = item.path.split('/').map(encodeURIComponent).join('/');
        const rawRes = await fetch(
          `${resolved.apiBase}/repos/${owner}/${repo}/raw/${encodedPath}?ref=${encodeURIComponent(safeBranch)}`,
          { headers }
        );
        if (!rawRes.ok) continue;
        const text = await rawRes.text();
        if (text.length > 700_000) continue;
        const lower = item.path.toLowerCase();
        const ext: 'sch' | 'brd' | 'lbr' = lower.endsWith('.lbr') ? 'lbr' : lower.endsWith('.brd') ? 'brd' : 'sch';
        downloaded.push({ path: item.path, name: item.path.split('/').pop() || item.path, ext, content: text });
      }

      return res.json({ headSha: treeData.sha || '', files: downloaded });
    } catch {
      return res.status(502).json({ error: 'Chyba při stahování souborů z Git repozitáře.' });
    }
  });

  // Lightweight remote HEAD SHA check for real-time Git sync detection
  app.get('/api/git/head', async (req, res) => {
    const session = getSessionFromRequest(req);
    const provider = normalizeProvider(req.query.provider ?? session?.provider);
    const serverUrl = typeof req.query.serverUrl === 'string' && req.query.serverUrl ? req.query.serverUrl : session?.serverUrl;
    const resolved = resolveSafeGitServer(provider, serverUrl);
    if (!resolved.ok) return res.status(400).json({ error: resolved.error });

    const { owner, repo, branch } = req.query;
    if (!isValidRepoOwner(owner, provider) || !isValidRepoName(repo)) {
      return res.status(400).json({ error: 'Invalid repo' });
    }
    const safeBranch = isValidBranchName(branch) ? branch : 'main';
    const token = session && session.provider === provider && session.serverUrl === resolved.serverUrl ? session.token : undefined;
    const headers = buildProviderHeaders(provider, token);

    try {
      if (provider === 'gitlab') {
        const projectId = encodeURIComponent(`${owner}/${repo}`);
        const headRes = await fetch(
          `${resolved.apiBase}/projects/${projectId}/repository/commits/${encodeURIComponent(safeBranch)}`,
          { headers }
        );
        if (!headRes.ok) return res.status(headRes.status).json({ error: 'Cannot check HEAD' });
        const headJson = (await headRes.json()) as { id: string; title?: string; committed_date?: string };
        return res.json({
          sha: headJson.id,
          shortSha: headJson.id.slice(0, 7),
          message: headJson.title || '',
          date: headJson.committed_date || '',
        });
      }

      const endpoint =
        provider === 'gitea'
          ? `${resolved.apiBase}/repos/${owner}/${repo}/commits?sha=${encodeURIComponent(safeBranch)}&limit=1`
          : `${resolved.apiBase}/repos/${owner}/${repo}/commits/${encodeURIComponent(safeBranch)}`;

      const headRes = await fetch(endpoint, { headers });
      if (!headRes.ok) return res.status(headRes.status).json({ error: 'Cannot check HEAD' });

      if (provider === 'gitea') {
        const arr = (await headRes.json()) as Array<{ sha: string; commit?: { message?: string; author?: { date?: string } } }>;
        const first = arr[0];
        if (!first?.sha) return res.status(404).json({ error: 'Empty branch' });
        return res.json({
          sha: first.sha,
          shortSha: first.sha.slice(0, 7),
          message: first.commit?.message || '',
          date: first.commit?.author?.date || '',
        });
      }

      const headJson = (await headRes.json()) as {
        sha: string;
        commit?: { message?: string; author?: { date?: string } };
      };
      return res.json({
        sha: headJson.sha,
        shortSha: headJson.sha.slice(0, 7),
        message: headJson.commit?.message || '',
        date: headJson.commit?.author?.date || '',
      });
    } catch {
      return res.status(502).json({ error: 'Network error' });
    }
  });

  // =========================================================================
  // Vite Dev Middleware or Static Production Build
  // =========================================================================
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`EAGLE Cloud EDA server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
