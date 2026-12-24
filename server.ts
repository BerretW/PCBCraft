import crypto from 'crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import path from 'path';
import { readdir, readFile, writeFile, rm } from 'fs/promises';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import { Pool, type PoolClient } from 'pg';

dotenv.config({ path: process.env.DOTENV_CONFIG_PATH });

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3004);

const MAX_XML_CHARS = 24 * 1024 * 1024;
const AUTH_COOKIE = 'pcbcraft_session';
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

function readConfiguredSecret(name: string): string | undefined {
  const file = process.env[`${name}_FILE`]?.trim();
  if (file) return readFileSync(file, 'utf8').trim();
  return process.env[name]?.trim();
}

// Stable server-side encryption key for stored Git credentials and Git session cookies.
const COOKIE_KEY: Buffer = (() => {
  const secret = readConfiguredSecret('APP_SESSION_SECRET') || readConfiguredSecret('GIT_SESSION_SECRET');
  if (secret && secret.length >= 32) {
    return crypto.createHash('sha256').update(secret).digest();
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('APP_SESSION_SECRET must be set to at least 32 characters in production.');
  }
  return crypto.randomBytes(32);
})();

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  host: process.env.DATABASE_URL ? undefined : process.env.DB_HOST || '127.0.0.1',
  port: process.env.DATABASE_URL ? undefined : Number(process.env.DB_PORT || 5432),
  user: process.env.DATABASE_URL ? undefined : process.env.DB_USER || 'pcbcraft',
  password: process.env.DATABASE_URL ? undefined : readConfiguredSecret('DB_PASSWORD') || 'pcbcraft',
  database: process.env.DATABASE_URL ? undefined : process.env.DB_NAME || 'pcbcraft',
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

interface AuthenticatedUser {
  id: string;
  email: string;
  displayName: string;
  csrfToken: string;
}

interface AuthenticatedRequest extends express.Request {
  authUser?: AuthenticatedUser;
}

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

function installationInput(body: Record<string, unknown>, origin?: string) {
  const field = (name: string) => typeof body[name] === 'string' ? body[name].trim() : '';
  const publicUrl = field('publicUrl');
  const clientId = field('githubClientId');
  const clientSecret = field('githubClientSecret');
  if (body.confirmOrigin !== true || publicUrl.length > 512 || (origin && origin !== publicUrl)) return null;
  try {
    const url = new URL(publicUrl);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.origin !== publicUrl || !(url.protocol === 'https:' || (local && url.protocol === 'http:'))) return null;
  } catch { return null; }
  if (!/^[a-zA-Z0-9._-]{8,128}$/.test(clientId) || !/^[!-~]{16,256}$/.test(clientSecret) ||
      clientId === 'MY_GITHUB_CLIENT_ID' || clientSecret === 'MY_GITHUB_CLIENT_SECRET') return null;
  return { publicUrl, clientId, clientSecret };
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

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function newOpaqueToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

function setAuthCookie(res: express.Response, token: string): void {
  const secure = process.env.NODE_ENV === 'production';
  res.cookie(AUTH_COOKIE, token, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: 14 * 24 * 60 * 60 * 1000,
  });
}

function clearAuthCookie(res: express.Response): void {
  res.clearCookie(AUTH_COOKIE, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
  });
}

async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey);
    });
  });
  return `scrypt$${salt}$${hash.toString('hex')}`;
}

async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  const [algorithm, salt, storedHex] = encoded.split('$');
  if (algorithm !== 'scrypt' || !salt || !storedHex || !/^[a-f0-9]{128}$/i.test(storedHex)) return false;
  const candidate = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey);
    });
  });
  const stored = Buffer.from(storedHex, 'hex');
  return stored.length === candidate.length && crypto.timingSafeEqual(stored, candidate);
}

function encryptSecret(value: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', COOKIE_KEY, iv);
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64');
}

function decryptSecret(value: string): string {
  const payload = Buffer.from(value, 'base64');
  if (payload.length < 29) throw new Error('Encrypted value is invalid.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', COOKIE_KEY, payload.subarray(0, 12));
  decipher.setAuthTag(payload.subarray(12, 28));
  return Buffer.concat([decipher.update(payload.subarray(28)), decipher.final()]).toString('utf8');
}

async function runMigrations(): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [981774302]);
    await client.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())'
    );
    const files = (await readdir(path.join(__dirname, 'migrations')))
      .filter((name) => /^\d+_[a-z0-9_-]+\.sql$/i.test(name))
      .sort();
    for (const file of files) {
      const version = file.slice(0, file.length - 4);
      const applied = await client.query('SELECT 1 FROM schema_migrations WHERE version = $1', [version]);
      if (applied.rowCount) continue;
      const sql = await readFile(path.join(__dirname, 'migrations', file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations(version) VALUES ($1)', [version]);
        await client.query('COMMIT');
        console.log(`Applied database migration ${version}`);
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
  } finally {
    try {
      await client.query('SELECT pg_advisory_unlock($1)', [981774302]);
    } finally {
      client.release();
    }
  }
}

async function requireAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): Promise<void> {
  const token = req.cookies?.[AUTH_COOKIE];
  if (typeof token !== 'string' || token.length > 200) {
    res.status(401).json({ error: 'Přihlaste se prosím.' });
    return;
  }
  try {
    const result = await pool.query(
      `SELECT u.id, u.email, u.display_name, s.csrf_token
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > now()`,
      [hashToken(token)]
    );
    if (!result.rowCount) {
      clearAuthCookie(res);
      res.status(401).json({ error: 'Přihlaste se prosím.' });
      return;
    }
    (req as AuthenticatedRequest).authUser = {
      id: result.rows[0].id,
      email: result.rows[0].email,
      displayName: result.rows[0].display_name,
      csrfToken: result.rows[0].csrf_token,
    };
    next();
  } catch (error) {
    console.error('Authentication lookup failed:', error);
    res.status(503).json({ error: 'Ověření přihlášení je dočasně nedostupné.' });
  }
}

function verifySessionCsrf(req: express.Request, res: express.Response, next: express.NextFunction): void {
  const user = (req as AuthenticatedRequest).authUser;
  const supplied = req.get('x-csrf-token');
  if (!user || !supplied || supplied !== user.csrfToken) {
    res.status(403).json({ error: 'Neplatný bezpečnostní token požadavku.' });
    return;
  }
  verifyCsrfHeader(req, res, next);
}

async function enforceAuthRateLimit(req: express.Request, res: express.Response, next: express.NextFunction): Promise<void> {
  try {
    const key = hashToken(`auth:${req.ip || 'unknown'}`);
    const result = await pool.query(
      `INSERT INTO auth_rate_limits (key, window_started_at, attempts)
       VALUES ($1, now(), 1)
       ON CONFLICT (key) DO UPDATE SET
         attempts = CASE WHEN auth_rate_limits.window_started_at < now() - interval '15 minutes'
           THEN 1 ELSE auth_rate_limits.attempts + 1 END,
         window_started_at = CASE WHEN auth_rate_limits.window_started_at < now() - interval '15 minutes'
           THEN now() ELSE auth_rate_limits.window_started_at END
       RETURNING attempts`,
      [key]
    );
    if (Number(result.rows[0]?.attempts) > 20) {
      res.status(429).json({ error: 'Příliš mnoho pokusů. Zkuste to znovu za 15 minut.' });
      return;
    }
    next();
  } catch (error) {
    console.error('Authentication rate limiter failed:', error);
    res.status(503).json({ error: 'Přihlašovací služba je dočasně nedostupná.' });
  }
}

async function createSession(userId: string): Promise<{ token: string; csrfToken: string }> {
  const token = newOpaqueToken();
  const csrfToken = newOpaqueToken();
  await pool.query(
    `INSERT INTO sessions(token_hash, user_id, csrf_token, expires_at)
     VALUES($1, $2, $3, now() + interval '14 days')`,
    [hashToken(token), userId, csrfToken]
  );
  return { token, csrfToken };
}

function publicUser(user: { id: string; email: string; display_name: string; is_admin: boolean }) {
  return { uid: user.id, email: user.email, displayName: user.display_name, isAdmin: user.is_admin };
}

function validProjectId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{1,100}$/.test(id);
}

function validEmail(value: string): boolean {
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function getAuthUser(req: express.Request): AuthenticatedUser {
  return (req as AuthenticatedRequest).authUser!;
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

export async function startServer(host = '0.0.0.0') {
  if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) throw new Error('PORT must be a valid TCP port.');
  if (process.env.NODE_ENV === 'production' && !readConfiguredSecret('DB_PASSWORD')) {
    throw new Error('DB_PASSWORD_FILE must point to a database password secret in production.');
  }
  await runMigrations();
  const saved = (await pool.query('SELECT public_url, github_client_id, github_secret_encrypted FROM instance_settings')).rows[0];
  // Existing sites without an installer row keep their original OAuth configuration.
  const legacyDomain = process.env.APP_DOMAIN?.trim();
  let installation = saved ? {
    publicUrl: String(saved.public_url),
    clientId: String(saved.github_client_id),
    clientSecret: decryptSecret(saved.github_secret_encrypted),
  } : {
    publicUrl: process.env.APP_URL?.trim().replace(/\/+$/, '') ||
      (legacyDomain ? `https://${legacyDomain}` : `http://localhost:${PORT}`),
    clientId: process.env.GITHUB_CLIENT_ID || '',
    clientSecret: process.env.GITHUB_CLIENT_SECRET || '',
  };
  const codeFile = process.env.PCBCRAFT_CONTAINER === '1' ? '/tmp/pcbcraft-setup-code' : null;
  let setupCode = '';
  if (codeFile) {
    await rm(codeFile, { force: true });
    const status = await pool.query('SELECT EXISTS(SELECT 1 FROM users WHERE is_admin) AS initialized');
    if (!status.rows[0].initialized) {
      setupCode = crypto.randomBytes(16).toString('hex');
      await writeFile(codeFile, setupCode + '\n', { flag: 'wx', mode: 0o600 });
      // Explicit opt-in for local operators without container console access.
      if (process.env.PCBCRAFT_LOG_SETUP_CODE === 'true') {
        console.info('PCBCraft setup code: %s', setupCode);
      }
    }
  }

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; script-src 'self'; worker-src 'self' blob:; font-src 'self' data: https://fonts.gstatic.com; connect-src 'self'"
    );
    if (_req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
    if (process.env.NODE_ENV === 'production') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });
  app.use(express.json({ limit: '40mb' }));
  app.use(cookieParser());

  app.get('/api/health', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ ok: true });
    } catch (error) {
      console.error('Health check database query failed:', error);
      res.status(503).json({ ok: false });
    }
  });

  app.get('/api/auth/session', async (req, res) => {
    const token = req.cookies?.[AUTH_COOKIE];
    if (typeof token !== 'string' || token.length > 200) return res.json({ user: null });
    try {
      const result = await pool.query(
        `SELECT u.id, u.email, u.display_name, u.is_admin, s.csrf_token
         FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = $1 AND s.expires_at > now()`,
        [hashToken(token)]
      );
      if (!result.rowCount) {
        clearAuthCookie(res);
        return res.json({ user: null });
      }
      return res.json({
        user: publicUser(result.rows[0]),
        csrfToken: result.rows[0].csrf_token,
      });
    } catch (error) {
      console.error('Failed to restore session:', error);
      return res.status(503).json({ error: 'Přihlášení je dočasně nedostupné.' });
    }
  });

  app.get('/api/auth/setup', async (_req, res) => {
    try {
      const result = await pool.query('SELECT EXISTS(SELECT 1 FROM users WHERE is_admin) AS initialized');
      return res.json({ setupRequired: !result.rows[0].initialized, codeRequired: !result.rows[0].initialized && Boolean(codeFile) });
    } catch (error) {
      console.error('Failed to check installation status:', error);
      return res.status(503).json({ error: 'Stav instalace se nepodařilo načíst.' });
    }
  });

  app.post(['/api/auth/register', '/api/auth/setup'], verifyCsrfHeader, enforceAuthRateLimit, async (req, res) => {
    const setup = req.path === '/api/auth/setup';
    const settings = setup ? installationInput(req.body ?? {}, req.headers.origin) : null;
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!validEmail(email) || displayName.length < 1 || displayName.length > 120 || password.length < 12 || password.length > 256) {
      return res.status(422).json({ error: 'Vyplňte platný e-mail, jméno (1–120 znaků) a heslo dlouhé 12–256 znaků.' });
    }
    try {
      const passwordHash = await hashPassword(password);
      const client = await pool.connect();
      let user: { id: string; email: string; display_name: string; is_admin: boolean };
      try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock($1)', [981774303]);
        const status = await client.query('SELECT EXISTS(SELECT 1 FROM users WHERE is_admin) AS initialized');
        if (setup === Boolean(status.rows[0].initialized)) {
          await client.query('ROLLBACK');
          return res.status(409).json({
            error: setup ? 'Správce již byl nastaven. Přihlaste se.' : 'Nejprve dokončete úvodní nastavení správce.',
          });
        }
        if (setup && codeFile && (!setupCode || req.body?.setupCode !== setupCode)) {
          await client.query('ROLLBACK');
          return res.status(403).json({ error: 'Neplatný instalační kód. Přečtěte aktuální kód na serveru.' });
        }
        if (setup && !settings) {
          await client.query('ROLLBACK');
          return res.status(422).json({ error: 'Potvrďte adresu webu a vyplňte platné GitHub Client ID a Client Secret.' });
        }
        const existing = setup
          ? await client.query('SELECT id, email, display_name, password_hash, is_admin FROM users WHERE email = $1', [email])
          : null;
        if (existing?.rowCount) {
          if (!(await verifyPassword(password, existing.rows[0].password_hash))) {
            await client.query('ROLLBACK');
            return res.status(401).json({ error: 'Pro nastavení existujícího účtu zadejte jeho správné heslo.' });
          }
          const promoted = await client.query(
            'UPDATE users SET is_admin = true WHERE id = $1 RETURNING id, email, display_name, is_admin',
            [existing.rows[0].id]
          );
          user = promoted.rows[0];
        } else {
          const inserted = await client.query(
            `INSERT INTO users(email, display_name, password_hash, is_admin)
             VALUES($1, $2, $3, $4) RETURNING id, email, display_name, is_admin`,
            [email, displayName, passwordHash, setup]
          );
          user = inserted.rows[0];
        }
        await client.query(
          `INSERT INTO user_settings(user_id, git_config)
           VALUES($1, $2::jsonb) ON CONFLICT(user_id) DO NOTHING`,
          [user.id, JSON.stringify({
            provider: 'github', serverUrl: 'https://github.com', owner: '', repo: '', branch: 'main',
            basePath: 'pcbcraft-workspace', authorName: displayName, authorEmail: email,
            authMode: 'pat', autoSync: false,
          })]
        );
        if (settings) {
          await client.query(
            `INSERT INTO instance_settings (public_url, github_client_id, github_secret_encrypted)
             VALUES ($1, $2, $3) ON CONFLICT (singleton) DO UPDATE SET
             public_url = EXCLUDED.public_url, github_client_id = EXCLUDED.github_client_id,
             github_secret_encrypted = EXCLUDED.github_secret_encrypted`,
            [settings.publicUrl, settings.clientId, encryptSecret(settings.clientSecret)]
          );
        }
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
      if (settings) {
        installation = settings;
        setupCode = '';
        if (codeFile) await rm(codeFile, { force: true }).catch(() => console.warn('Cannot remove expired setup code.'));
      }
      const session = await createSession(user.id);
      setAuthCookie(res, session.token);
      return res.status(201).json({ user: publicUser(user), csrfToken: session.csrfToken });
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        return res.status(409).json({ error: 'Účet s tímto e-mailem již existuje.' });
      }
      console.error('Account registration failed:', error);
      return res.status(500).json({ error: 'Účet se nepodařilo vytvořit.' });
    }
  });

  app.post('/api/auth/login', verifyCsrfHeader, enforceAuthRateLimit, async (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!validEmail(email) || password.length > 256) {
      return res.status(401).json({ error: 'Neplatný e-mail nebo heslo.' });
    }
    try {
      const result = await pool.query(
        'SELECT id, email, display_name, password_hash, is_admin FROM users WHERE email = $1',
        [email]
      );
      const user = result.rows[0];
      if (!user || !(await verifyPassword(password, user.password_hash))) {
        return res.status(401).json({ error: 'Neplatný e-mail nebo heslo.' });
      }
      const session = await createSession(user.id);
      setAuthCookie(res, session.token);
      return res.json({ user: publicUser(user), csrfToken: session.csrfToken });
    } catch (error) {
      console.error('Sign in failed:', error);
      return res.status(500).json({ error: 'Přihlášení se nezdařilo.' });
    }
  });

  app.post('/api/auth/logout', requireAuth, verifySessionCsrf, async (req, res) => {
    try {
      const token = req.cookies?.[AUTH_COOKIE];
      if (typeof token === 'string') await pool.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
      clearAuthCookie(res);
      return res.json({ ok: true });
    } catch (error) {
      console.error('Sign out failed:', error);
      return res.status(500).json({ error: 'Odhlášení se nezdařilo.' });
    }
  });

  app.get('/api/me/git', requireAuth, async (req, res) => {
    try {
      const user = getAuthUser(req);
      const result = await pool.query('SELECT git_config FROM user_settings WHERE user_id = $1', [user.id]);
      return res.json({ config: result.rows[0]?.git_config || null });
    } catch (error) {
      console.error('Failed to read Git settings:', error);
      return res.status(500).json({ error: 'Nastavení Gitu se nepodařilo načíst.' });
    }
  });

  app.put('/api/me/git', requireAuth, verifySessionCsrf, async (req, res) => {
    const user = getAuthUser(req);
    const value = req.body;
    const allowedProviders = ['github', 'gitlab', 'gitea'];
    const fields = ['serverUrl', 'owner', 'repo', 'branch', 'basePath', 'authorName', 'authorEmail'];
    if (!value || !allowedProviders.includes(value.provider) || fields.some((key) => typeof value[key] !== 'string' || value[key].length > 300)) {
      return res.status(422).json({ error: 'Neplatné nastavení Gitu.' });
    }
    try {
      await pool.query(
        `INSERT INTO user_settings(user_id, git_config)
         VALUES($1, $2::jsonb)
         ON CONFLICT(user_id) DO UPDATE SET git_config = EXCLUDED.git_config`,
        [user.id, JSON.stringify({
          provider: value.provider,
          serverUrl: value.serverUrl,
          owner: value.owner,
          repo: value.repo,
          branch: value.branch,
          basePath: value.basePath,
          authorName: value.authorName,
          authorEmail: value.authorEmail,
          authMode: value.authMode === 'oauth' ? 'oauth' : 'pat',
          autoSync: Boolean(value.autoSync),
          lastSyncSha: typeof value.lastSyncSha === 'string' ? value.lastSyncSha.slice(0, 64) : undefined,
        })]
      );
      return res.json({ ok: true });
    } catch (error) {
      console.error('Failed to save Git settings:', error);
      return res.status(500).json({ error: 'Nastavení Gitu se nepodařilo uložit.' });
    }
  });

  app.get('/api/me/git-credentials', requireAuth, async (req, res) => {
    try {
      const user = getAuthUser(req);
      const result = await pool.query('SELECT git_credentials FROM user_settings WHERE user_id = $1', [user.id]);
      const stored = result.rows[0]?.git_credentials as { provider: string; serverUrl: string; encryptedToken: string; tokenHint: string } | null;
      if (!stored) return res.json({ credentials: null });
      return res.json({
        credentials: {
          provider: stored.provider,
          serverUrl: stored.serverUrl,
          accessToken: decryptSecret(stored.encryptedToken),
          tokenHint: stored.tokenHint,
        },
      });
    } catch (error) {
      console.error('Failed to read Git credentials:', error);
      return res.status(500).json({ error: 'Uložené přihlašovací údaje ke Gitu se nepodařilo načíst.' });
    }
  });

  app.put('/api/me/git-credentials', requireAuth, verifySessionCsrf, async (req, res) => {
    const user = getAuthUser(req);
    const { provider, serverUrl, accessToken } = req.body || {};
    if (!['github', 'gitlab', 'gitea'].includes(provider) || typeof serverUrl !== 'string' ||
      serverUrl.length > 200 || typeof accessToken !== 'string' || accessToken.trim().length < 4 ||
      accessToken.trim().length > 512) {
      return res.status(422).json({ error: 'Neplatné údaje pro připojení ke Gitu.' });
    }
    const token = accessToken.trim();
    const tokenHint = `${token.length >= 8 ? token.slice(0, 4) : ''}••••${token.slice(-4)}`.slice(0, 32);
    try {
      await pool.query(
        `INSERT INTO user_settings(user_id, git_credentials)
         VALUES($1, $2::jsonb)
         ON CONFLICT(user_id) DO UPDATE SET git_credentials = EXCLUDED.git_credentials`,
        [user.id, JSON.stringify({ provider, serverUrl, encryptedToken: encryptSecret(token), tokenHint })]
      );
      return res.json({ tokenHint });
    } catch (error) {
      console.error('Failed to save Git credentials:', error);
      return res.status(500).json({ error: 'Přihlašovací údaje ke Gitu se nepodařilo uložit.' });
    }
  });

  app.delete('/api/me/git-credentials', requireAuth, verifySessionCsrf, async (req, res) => {
    try {
      await pool.query('UPDATE user_settings SET git_credentials = NULL WHERE user_id = $1', [getAuthUser(req).id]);
      return res.json({ ok: true });
    } catch (error) {
      console.error('Failed to delete Git credentials:', error);
      return res.status(500).json({ error: 'Přihlašovací údaje ke Gitu se nepodařilo odstranit.' });
    }
  });

  // =========================================================================
  // Per-User Git Auth Status, Personal Access Token & Optional GitHub OAuth
  // =========================================================================
  app.use(['/api/git', '/api/auth/github', '/auth/github'], requireAuth);

  app.get(['/api/git/status', '/api/auth/github/status'], async (req, res) => {
    const { clientId, clientSecret } = installation;
    const oauthConfigured = Boolean(
      clientId && clientId !== 'MY_GITHUB_CLIENT_ID' && clientSecret && clientSecret !== 'MY_GITHUB_CLIENT_SECRET'
    );
    const callbackUrl = `${installation.publicUrl}/auth/github/callback`;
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
    const { clientId, clientSecret } = installation;
    if (!clientId || clientId === 'MY_GITHUB_CLIENT_ID' || !clientSecret || clientSecret === 'MY_GITHUB_CLIENT_SECRET') {
      return res.status(400).json({
        error: 'Sdílené GitHub OAuth není na serveru zapnuto. Připojte se níže pomocí vlastního osobního tokenu (GitHub, GitLab nebo Gitea).',
        callbackUrl: `${installation.publicUrl}/auth/github/callback`,
      });
    }

    const redirectUri = `${installation.publicUrl}/auth/github/callback`;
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
    const { clientId, clientSecret } = installation;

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
          redirect_uri: `${installation.publicUrl}/auth/github/callback`,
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

  app.post('/api/projects/:id/share-links', requireAuth, verifySessionCsrf, async (req, res) => {
    const mode: unknown = req.body?.mode;
    if (!validProjectId(req.params.id) || (mode !== 'view' && mode !== 'edit')) {
      return res.status(422).json({ error: 'Neplatný režim sdílení.' });
    }
    try {
      const token = newOpaqueToken();
      const result = await pool.query(
        `INSERT INTO project_share_links(token_hash, project_id, access_mode)
         SELECT $1, id, $3 FROM projects WHERE id=$2 AND owner_id=$4
         ON CONFLICT(project_id, access_mode) DO UPDATE SET token_hash=EXCLUDED.token_hash
         RETURNING project_id`,
        [hashToken(token), req.params.id, mode, getAuthUser(req).id]
      );
      if (!result.rowCount) return res.status(404).json({ error: 'Projekt nebyl nalezen nebo nejste jeho vlastníkem.' });
      return res.json({ path: `/share/${mode}/${token}` });
    } catch (error) {
      console.error('Failed to create share link:', error);
      return res.status(500).json({ error: 'Odkaz se nepodařilo vytvořit.' });
    }
  });

  app.get('/api/share/:token', async (req, res) => {
    if (!/^[\w-]{43}$/.test(req.params.token)) {
      return res.status(404).json({ error: 'Odkaz není platný.' });
    }
    try {
      const result = await pool.query(
        `SELECT p.id, p.name, p.description, p.eagle_version, p.has_schematic, p.revision,
                p.schematic_xml, p.board_xml, p.last_edited_by_device, p.updated_at
         FROM project_share_links l JOIN projects p ON p.id=l.project_id
         WHERE l.token_hash=$1 AND l.access_mode='view'`,
        [hashToken(req.params.token)]
      );
      if (!result.rowCount) return res.status(404).json({ error: 'Odkaz není platný nebo byl nahrazen.' });
      const row = result.rows[0];
      return res.json({
        project: {
          id: row.id, name: row.name, description: row.description, eagleVersion: row.eagle_version,
          hasSchematic: row.has_schematic, revision: row.revision, updatedAt: row.updated_at,
          lastEditedByDevice: row.last_edited_by_device,
        },
        schematicXml: row.schematic_xml || undefined,
        boardXml: row.board_xml,
      });
    } catch (error) {
      console.error('Failed to read public project:', error);
      return res.status(500).json({ error: 'Sdílený projekt se nepodařilo načíst.' });
    }
  });

  app.post('/api/share/:token/accept', requireAuth, verifySessionCsrf, async (req, res) => {
    if (!/^[\w-]{43}$/.test(req.params.token)) {
      return res.status(404).json({ error: 'Odkaz není platný.' });
    }
    try {
      const result = await pool.query(
        `INSERT INTO project_shares(project_id, email, can_edit)
         SELECT project_id, $2, true FROM project_share_links
         WHERE token_hash=$1 AND access_mode='edit'
         ON CONFLICT(project_id, email) DO UPDATE SET can_edit=true
         RETURNING project_id`,
        [hashToken(req.params.token), getAuthUser(req).email]
      );
      if (!result.rowCount) return res.status(404).json({ error: 'Editační odkaz není platný nebo byl nahrazen.' });
      return res.json({ projectId: result.rows[0].project_id });
    } catch (error) {
      console.error('Failed to accept edit link:', error);
      return res.status(500).json({ error: 'Editační odkaz se nepodařilo přijmout.' });
    }
  });

  app.get('/api/projects', requireAuth, async (req, res) => {
    try {
      const user = getAuthUser(req);
      const result = await pool.query(
        `SELECT p.*, (p.owner_id = $1) AS is_owner, COALESCE(s.can_edit, false) AS can_edit
         FROM projects p
         LEFT JOIN project_shares s ON s.project_id = p.id AND s.email = $2
         WHERE p.owner_id = $1 OR s.email = $2
         ORDER BY p.updated_at DESC LIMIT 200`,
        [user.id, user.email]
      );
      const projects = result.rows.map((row) => ({
        id: row.id,
        name: row.name,
        description: row.description,
        eagleVersion: row.eagle_version,
        gridUnit: row.grid_unit,
        partCount: row.part_count,
        netCount: row.net_count,
        hasSchematic: row.has_schematic,
        gitRepo: row.git_repo || undefined,
        gitBranch: row.git_branch || undefined,
        gitPath: row.git_path || undefined,
        gitLastCommitSha: row.git_last_commit_sha || undefined,
        lastEditedByDevice: row.last_edited_by_device,
        updatedAt: new Date(row.updated_at).toISOString(),
        syncedToServer: true,
        isOwner: row.is_owner,
        canEdit: row.is_owner || row.can_edit,
      }));
      return res.json({ projects });
    } catch (error) {
      console.error('Failed to list projects:', error);
      return res.status(500).json({ error: 'Projekty se nepodařilo načíst.' });
    }
  });

  app.get('/api/projects/:id', requireAuth, async (req, res) => {
    const id = req.params.id;
    if (!validProjectId(id)) return res.status(400).json({ error: 'Neplatný identifikátor projektu.' });
    try {
      const user = getAuthUser(req);
      const result = await pool.query(
        `SELECT p.*, p.updated_at::text AS content_version, (p.owner_id = $2) AS is_owner, COALESCE(s.can_edit, false) AS can_edit
         FROM projects p
         LEFT JOIN project_shares s ON s.project_id = p.id AND s.email = $3
         WHERE p.id = $1 AND (p.owner_id = $2 OR s.email = $3)`,
        [id, user.id, user.email]
      );
      if (!result.rowCount) return res.status(404).json({ error: 'Projekt nebyl nalezen.' });
      const row = result.rows[0];
      const etag = crypto.createHash('sha256').update(JSON.stringify([
        user.id, row.id, row.content_version, row.revision, row.is_owner, row.can_edit,
      ])).digest('hex');
      res.setHeader('ETag', `"${etag}"`);
      if (req.fresh) return res.status(304).end();
      return res.json({
        project: {
          id: row.id,
          name: row.name,
          description: row.description,
          eagleVersion: row.eagle_version,
          gridUnit: row.grid_unit,
          partCount: row.part_count,
          netCount: row.net_count,
          hasSchematic: row.has_schematic,
          gitRepo: row.git_repo || undefined,
          gitBranch: row.git_branch || undefined,
          gitPath: row.git_path || undefined,
          gitLastCommitSha: row.git_last_commit_sha || undefined,
          lastEditedByDevice: row.last_edited_by_device,
          revision: row.revision,
          updatedAt: new Date(row.updated_at).toISOString(),
          syncedToServer: true,
          isOwner: row.is_owner,
          canEdit: row.is_owner || row.can_edit,
        },
        schematicXml: row.schematic_xml || undefined,
        boardXml: row.board_xml || undefined,
      });
    } catch (error) {
      console.error('Failed to load project:', error);
      return res.status(500).json({ error: 'Projekt se nepodařilo načíst.' });
    }
  });

  app.put('/api/projects/:id', requireAuth, verifySessionCsrf, async (req, res) => {
    const id = req.params.id;
    const user = getAuthUser(req);
    const value = req.body;
    if (!validProjectId(id) || !value || typeof value.name !== 'string' ||
      typeof value.description !== 'string' || typeof value.hasSchematic !== 'boolean' ||
      !['mm', 'inch', 'mil'].includes(value.gridUnit) ||
      !Number.isInteger(value.partCount) || value.partCount < 0 || value.partCount > 1000000 ||
      !Number.isInteger(value.netCount) || value.netCount < 0 || value.netCount > 1000000 ||
      !Number.isInteger(value.revision) || value.revision < 1 ||
      (value.schematicXml !== null && (typeof value.schematicXml !== 'string' || value.schematicXml.length > MAX_XML_CHARS)) ||
      (typeof value.boardXml !== 'string' || value.boardXml.length > MAX_XML_CHARS)) {
      return res.status(422).json({ error: 'Projekt obsahuje neplatná nebo příliš velká data.' });
    }
    if (value.name.trim().length < 1 || value.name.length > 120 || value.description.length > 500) {
      return res.status(422).json({ error: 'Název nebo popis projektu je příliš dlouhý.' });
    }
    try {
      const result = await pool.query(
        `INSERT INTO projects(
           id, owner_id, name, description, eagle_version, grid_unit, part_count, net_count,
           has_schematic, schematic_xml, board_xml, revision, git_repo, git_branch, git_path,
           git_last_commit_sha, last_edited_by_device, updated_at
         )
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,now())
         ON CONFLICT(id) DO UPDATE SET
           name = EXCLUDED.name, description = EXCLUDED.description,
           eagle_version = EXCLUDED.eagle_version, grid_unit = EXCLUDED.grid_unit,
           part_count = EXCLUDED.part_count, net_count = EXCLUDED.net_count,
           has_schematic = EXCLUDED.has_schematic, schematic_xml = EXCLUDED.schematic_xml,
           board_xml = EXCLUDED.board_xml, revision = EXCLUDED.revision,
           git_repo = EXCLUDED.git_repo, git_branch = EXCLUDED.git_branch,
           git_path = EXCLUDED.git_path, git_last_commit_sha = EXCLUDED.git_last_commit_sha,
           last_edited_by_device = EXCLUDED.last_edited_by_device, updated_at = now()
         WHERE projects.owner_id = $2 OR EXISTS (
           SELECT 1 FROM project_shares s WHERE s.project_id = projects.id AND s.email = $18 AND s.can_edit
         )
         RETURNING id`,
        [
          id,
          user.id,
          value.name.trim().slice(0, 120),
          value.description.slice(0, 500),
          typeof value.eagleVersion === 'string' ? value.eagleVersion.slice(0, 24) : '9.6.2',
          value.gridUnit,
          value.partCount,
          value.netCount,
          value.hasSchematic,
          value.schematicXml,
          value.boardXml,
          value.revision,
          typeof value.gitRepo === 'string' ? value.gitRepo.slice(0, 200) : null,
          typeof value.gitBranch === 'string' ? value.gitBranch.slice(0, 100) : null,
          typeof value.gitPath === 'string' ? value.gitPath.slice(0, 200) : null,
          typeof value.gitLastCommitSha === 'string' ? value.gitLastCommitSha.slice(0, 64) : null,
          typeof value.lastEditedByDevice === 'string' ? value.lastEditedByDevice.slice(0, 100) : '',
          user.email,
        ]
      );
      if (!result.rowCount) return res.status(403).json({ error: 'K tomuto projektu nemáte právo zápisu.' });
      return res.json({ ok: true });
    } catch (error) {
      console.error('Failed to save project:', error);
      return res.status(500).json({ error: 'Projekt se nepodařilo uložit.' });
    }
  });

  app.patch('/api/projects/:id/git', requireAuth, verifySessionCsrf, async (req, res) => {
    const id = req.params.id;
    const user = getAuthUser(req);
    const value = req.body || {};
    if (!validProjectId(id) || ['gitRepo', 'gitBranch', 'gitPath', 'gitLastCommitSha'].some(
      (key) => value[key] !== undefined && (typeof value[key] !== 'string' || value[key].length > 300)
    )) {
      return res.status(422).json({ error: 'Neplatná Git metadata projektu.' });
    }
    try {
      const result = await pool.query(
        `UPDATE projects SET git_repo=$3, git_branch=$4, git_path=$5, git_last_commit_sha=$6, updated_at=now()
         WHERE id=$1 AND owner_id=$2`,
        [id, user.id, value.gitRepo || '', value.gitBranch || '', value.gitPath || '', value.gitLastCommitSha || '']
      );
      return result.rowCount ? res.json({ ok: true }) : res.status(404).json({ error: 'Projekt nebyl nalezen.' });
    } catch (error) {
      console.error('Failed to update project Git metadata:', error);
      return res.status(500).json({ error: 'Git metadata projektu se nepodařilo uložit.' });
    }
  });

  app.put('/api/projects/:id/shares', requireAuth, verifySessionCsrf, async (req, res) => {
    const id = req.params.id;
    const user = getAuthUser(req);
    const emails = req.body?.emails;
    if (!validProjectId(id) || !Array.isArray(emails) || emails.length < 1 || emails.length > 50 ||
      emails.some((email: unknown) => typeof email !== 'string' || !validEmail(email.trim()))) {
      return res.status(422).json({ error: 'Zadejte 1 až 50 platných e-mailových adres.' });
    }
    const recipients = Array.from(new Set((emails as string[]).map((email) => email.trim().toLowerCase())))
      .filter((email) => email !== user.email);
    if (recipients.length === 0) return res.status(422).json({ error: 'Projekt nelze sdílet s vlastním účtem.' });
    let client: PoolClient | undefined;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      const owned = await client.query('SELECT 1 FROM projects WHERE id=$1 AND owner_id=$2 FOR UPDATE', [id, user.id]);
      if (!owned.rowCount) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Projekt nebyl nalezen nebo nejste jeho vlastníkem.' });
      }
      for (const email of recipients) {
        await client.query(
          `INSERT INTO project_shares(project_id, email, can_edit)
           VALUES($1, $2, true)
           ON CONFLICT(project_id, email) DO UPDATE SET can_edit = true`,
          [id, email]
        );
      }
      await client.query('COMMIT');
      return res.json({ ok: true });
    } catch (error) {
      if (client) await client.query('ROLLBACK').catch((rollbackError) => {
        console.error('Failed to roll back project sharing transaction:', rollbackError);
      });
      console.error('Failed to share project:', error);
      return res.status(500).json({ error: 'Projekt se nepodařilo sdílet.' });
    } finally {
      client?.release();
    }
  });

  app.delete('/api/projects/:id', requireAuth, verifySessionCsrf, async (req, res) => {
    const id = req.params.id;
    if (!validProjectId(id)) return res.status(400).json({ error: 'Neplatný identifikátor projektu.' });
    try {
      const result = await pool.query('DELETE FROM projects WHERE id=$1 AND owner_id=$2', [id, getAuthUser(req).id]);
      return result.rowCount ? res.json({ ok: true }) : res.status(404).json({ error: 'Projekt nebyl nalezen.' });
    } catch (error) {
      console.error('Failed to delete project:', error);
      return res.status(500).json({ error: 'Projekt se nepodařilo odstranit.' });
    }
  });

  app.get('/api/libraries', requireAuth, async (req, res) => {
    try {
      const metadataOnly = req.query.metadata === '1';
      const result = await pool.query(
        `SELECT id, name, description, enabled, source_repo, ${metadataOnly ? '' : 'lbr_xml,'} updated_at, updated_at::text AS content_version
         FROM libraries WHERE owner_id=$1 ORDER BY updated_at DESC, id ${metadataOnly ? '' : 'LIMIT 200'}`,
        [getAuthUser(req).id]
      );
      return res.json({
        libraries: result.rows.map((row) => ({
          id: row.id, name: row.name, description: row.description, enabled: row.enabled,
          sourceRepo: row.source_repo || undefined, lbrXml: row.lbr_xml, version: row.content_version,
          updatedAt: new Date(row.updated_at).toISOString(),
        })),
      });
    } catch (error) {
      console.error('Failed to list libraries:', error);
      return res.status(500).json({ error: 'Knihovny se nepodařilo načíst.' });
    }
  });

  app.get('/api/libraries/:id', requireAuth, async (req, res) => {
    if (!validProjectId(req.params.id)) return res.status(400).json({ error: 'Neplatný identifikátor knihovny.' });
    try {
      const result = await pool.query(
        `SELECT id, name, description, enabled, source_repo, lbr_xml, updated_at, updated_at::text AS content_version
         FROM libraries WHERE id=$1 AND owner_id=$2`, [req.params.id, getAuthUser(req).id]);
      if (!result.rowCount) return res.status(404).json({ error: 'Knihovna nebyla nalezena.' });
      const row = result.rows[0];
      return res.json({ library: {
        id: row.id, name: row.name, description: row.description, enabled: row.enabled,
        sourceRepo: row.source_repo || undefined, lbrXml: row.lbr_xml, version: row.content_version,
        updatedAt: new Date(row.updated_at).toISOString(),
      } });
    } catch (error) {
      console.error('Failed to load library:', error);
      return res.status(500).json({ error: 'Knihovnu se nepodařilo načíst.' });
    }
  });

  app.put('/api/libraries/:id', requireAuth, verifySessionCsrf, async (req, res) => {
    const id = req.params.id;
    const user = getAuthUser(req);
    const value = req.body;
    if (!validProjectId(id) || !value || typeof value.name !== 'string' || value.name.trim().length < 1 ||
      value.name.length > 120 || typeof value.description !== 'string' || value.description.length > 500 ||
      typeof value.enabled !== 'boolean' || typeof value.lbrXml !== 'string' ||
      value.lbrXml.length > MAX_XML_CHARS || (value.sourceRepo !== undefined &&
        (typeof value.sourceRepo !== 'string' || value.sourceRepo.length > 200))) {
      return res.status(422).json({ error: 'Knihovna obsahuje neplatná nebo příliš velká data.' });
    }
    try {
      const result = await pool.query(
        `INSERT INTO libraries(id, owner_id, name, description, enabled, source_repo, lbr_xml, updated_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,now())
         ON CONFLICT(id) DO UPDATE SET name=EXCLUDED.name, description=EXCLUDED.description,
           enabled=EXCLUDED.enabled, source_repo=EXCLUDED.source_repo, lbr_xml=EXCLUDED.lbr_xml, updated_at=now()
         WHERE libraries.owner_id=$2
         RETURNING id`,
        [id, user.id, value.name.trim(), value.description, value.enabled, value.sourceRepo || null, value.lbrXml]
      );
      return result.rowCount ? res.json({ ok: true }) : res.status(403).json({ error: 'Knihovnu nelze přepsat.' });
    } catch (error) {
      console.error('Failed to save library:', error);
      return res.status(500).json({ error: 'Knihovnu se nepodařilo uložit.' });
    }
  });

  app.patch('/api/libraries/:id', requireAuth, verifySessionCsrf, async (req, res) => {
    const enabled = req.body?.enabled;
    if (!validProjectId(req.params.id) || typeof enabled !== 'boolean') {
      return res.status(422).json({ error: 'Neplatná změna knihovny.' });
    }
    try {
      const result = await pool.query(
        'UPDATE libraries SET enabled=$3, updated_at=now() WHERE id=$1 AND owner_id=$2',
        [req.params.id, getAuthUser(req).id, enabled]
      );
      return result.rowCount ? res.json({ ok: true }) : res.status(404).json({ error: 'Knihovna nebyla nalezena.' });
    } catch (error) {
      console.error('Failed to update library:', error);
      return res.status(500).json({ error: 'Knihovnu se nepodařilo změnit.' });
    }
  });

  app.delete('/api/libraries/:id', requireAuth, verifySessionCsrf, async (req, res) => {
    if (!validProjectId(req.params.id)) return res.status(400).json({ error: 'Neplatný identifikátor knihovny.' });
    try {
      const result = await pool.query('DELETE FROM libraries WHERE id=$1 AND owner_id=$2', [
        req.params.id, getAuthUser(req).id,
      ]);
      return result.rowCount ? res.json({ ok: true }) : res.status(404).json({ error: 'Knihovna nebyla nalezena.' });
    } catch (error) {
      console.error('Failed to delete library:', error);
      return res.status(500).json({ error: 'Knihovnu se nepodařilo odstranit.' });
    }
  });

  app.use((error: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) return next(error);
    const status = (error as { status?: number }).status;
    if (status === 400 || status === 413) {
      return res.status(status).json({ error: status === 413 ? 'Požadavek je příliš velký.' : 'Neplatný JSON požadavek.' });
    }
    console.error('Unhandled request error:', error);
    return res.status(500).json({ error: 'Požadavek se nepodařilo zpracovat.' });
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

  const appServer = app.listen(PORT, host, () => {
    console.log(`PCBCraft HTTP server listening on port ${PORT}`);
  });
  const shutdown = () => {
    appServer.close();
    void pool.end();
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
  appServer.once('close', () => {
    process.removeListener('SIGTERM', shutdown);
    process.removeListener('SIGINT', shutdown);
  });
  return appServer;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  startServer().catch((error) => {
    console.error('Server startup failed:', error);
    process.exitCode = 1;
    void pool.end();
  });
}
