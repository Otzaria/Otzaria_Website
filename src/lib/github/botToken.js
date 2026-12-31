/**
 * טוקן GitHub של האתר: טוקן התקנה של Otzaria Bot (GitHub App) כשהוגדר, אחרת הטוקן האישי.
 * פעולות בטוקן הבוט מופיעות בשם otzaria-bot[bot], וקומיטים שנוצרים ב-API שלו מאומתים.
 */
import { createSign } from 'crypto';

const API = 'https://api.github.com';
const TIMEOUT_MS = 20_000;
// טוקן התקנה תקף שעה; מחליפים אותו לפני שיפוג באמצע רצף קריאות
const REFRESH_MARGIN_MS = 10 * 60 * 1000;

/** הגדרות ה-App מ-env, או null. מפתח עם \n מילוליים (שורה אחת ב-.env) מתורגם לשורות. */
export function getBotAppConfig(env = process.env) {
  const appId = (env.GITHUB_APP_ID || '').trim();
  const privateKey = (env.GITHUB_APP_PRIVATE_KEY || '').replace(/\\n/g, '\n').trim();
  return appId && privateKey ? { appId, privateKey } : null;
}

const b64url = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');

/** JWT של ה-App (RS256), תקף 9 דקות; iat אחורה בדקה בגלל סטיית שעון. */
export function createAppJwt({ appId, privateKey }, nowMs = Date.now()) {
  const now = Math.floor(nowMs / 1000);
  const unsigned = `${b64url({ alg: 'RS256', typ: 'JWT' })}.${b64url({ iat: now - 60, exp: now + 540, iss: appId })}`;
  const signature = createSign('RSA-SHA256').update(unsigned).sign(privateKey, 'base64url');
  return `${unsigned}.${signature}`;
}

async function appFetch(path, { jwt, method = 'GET', fetchImpl, body }) {
  const res = await fetchImpl(`${API}${path}`, {
    method,
    headers: {
      Accept: 'application/vnd.github+json',
      ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}),
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'otzaria-bot',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error(`GitHub App ${method} ${path} → ${res.status}${data?.message ? `: ${data.message}` : ''}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

/** הבעלים (ארגון או משתמש) מתוך כתובת API של ריפו, או מ-"owner/repo". */
export function ownerOf(urlOrRepo) {
  const s = String(urlOrRepo || '');
  const m = s.match(/\/repos\/([^/]+)\//) || s.match(/^([^/:]+)\/[^/]+$/);
  return m ? decodeURIComponent(m[1]) : null;
}

/**
 * ספק טוקנים לבוט: פונקציה (urlOrRepo) => Promise<string>, עם טוקן התקנה שמור לכל בעלים.
 * @param {{appId:string, privateKey:string}} app
 * @param {{fetchImpl?:typeof fetch, now?:() => number}} [opts]
 */
export function createBotTokenProvider(app, { fetchImpl = fetch, now = Date.now, readOnly = false, devhubWrite = false } = {}) {
  const cache = new Map();
  const provider = async (urlOrRepo) => {
    const owner = ownerOf(urlOrRepo) || 'Otzaria';
    const hit = cache.get(owner);
    if (hit && hit.expiresAt - REFRESH_MARGIN_MS > now()) return hit.token;
    const pending = (async () => {
      const jwt = createAppJwt(app, now());
      const installationPath = readOnly || devhubWrite ? `/orgs/${encodeURIComponent(owner)}/installation` : `/users/${encodeURIComponent(owner)}/installation`;
      const inst = await appFetch(installationPath, { jwt, fetchImpl });
      // A separate, downscoped installation credential for the developer hub.
      // Never request a permission that the installation does not already grant.
      const permissions = readOnly ? botReadPermissions(inst.permissions) : devhubWrite ? botDevhubWritePermissions(inst.permissions) : null;
      if ((readOnly || devhubWrite) && !permissions?.metadata) throw new Error('Required GitHub App permissions are unavailable');
      const body = permissions ? { permissions } : undefined;
      const t = await appFetch(`/app/installations/${inst.id}/access_tokens`, { jwt, method: 'POST', fetchImpl, body });
      if (!t?.token) throw new Error('GitHub App did not return an installation token');
      if (permissions && (!t.permissions || Object.entries(permissions).some(([name, level]) => t.permissions[name] !== level) || Object.entries(t.permissions).some(([name, level]) => permissions[name] !== level))) {
        throw new Error(readOnly ? 'GitHub App did not confirm a read-only installation token' : 'GitHub App did not confirm the required scoped write token');
      }
      return { token: t.token, expiresAt: Date.parse(t.expires_at) || now() + 3_600_000 };
    })();
    // קריאות מקבילות מחכות לאותה בקשה; כשל לא נשמר
    const waiting = pending.then((v) => v.token);
    waiting.catch(() => {}); // הכשל נזרק לקורא הראשון; בלי זה הוא גם unhandledRejection
    cache.set(owner, { token: waiting, expiresAt: Infinity });
    try {
      const fresh = await pending;
      cache.set(owner, fresh);
      return fresh.token;
    } catch (err) {
      cache.delete(owner);
      throw err;
    }
  };
  provider.isBot = true;
  provider.identity = async () => {
    const appInfo = await appFetch('/app', { jwt: createAppJwt(app, now()), fetchImpl });
    const login = `${appInfo.slug}[bot]`;
    // JWT של App תקף רק תחת /app; פרופיל המשתמש ציבורי
    const user = await appFetch(`/users/${encodeURIComponent(login)}`, { jwt: null, fetchImpl });
    return { login, name: appInfo.name || login, email: `${user.id}+${login}@users.noreply.github.com` };
  };
  return provider;
}

// These permissions are all optional except Metadata. Asking for read is permitted only
// if the installation already grants that permission; this never edits App settings.
const READ_PERMISSIONS = ['metadata', 'issues', 'pull_requests', 'checks', 'statuses', 'actions', 'organization_projects', 'contents'];
export function botReadPermissions(granted = {}) {
  return Object.fromEntries(READ_PERMISSIONS.filter((name) => granted?.[name] === 'read' || granted?.[name] === 'write').map((name) => [name, 'read']));
}

// All mutation permissions must be granted before issuing a write credential.
// Do not include administration, secrets, workflows or Contents write.
const DEVHUB_WRITE_PERMISSIONS = { metadata: 'read', issues: 'write', pull_requests: 'write', organization_projects: 'write' };
export function botDevhubWritePermissions(granted = {}) {
  const permits = (name, level) => granted?.[name] === level || (level === 'read' && granted?.[name] === 'write');
  if (!Object.entries(DEVHUB_WRITE_PERMISSIONS).every(([name, level]) => permits(name, level))) return null;
  return { ...DEVHUB_WRITE_PERMISSIONS };
}

let shared = null;
let sharedActionWriter = null;
let sharedReader = null;

/** The App's read-only provider has an independent cache; never reuse a PAT or the write provider. */
export function getBotReadToken(env = process.env) {
  const app = getBotAppConfig(env);
  if (!app) return null;
  const key = `${app.appId}\n${app.privateKey}`;
  if (!sharedReader || sharedReader.key !== key) sharedReader = { key, provider: createBotTokenProvider(app, { readOnly: true }) };
  return sharedReader.provider;
}

/** Independent, restricted write provider; never the existing full-power bot or PAT. */
export function getBotDevhubWriteToken(env = process.env) {
  const app = getBotAppConfig(env);
  if (!app) return null;
  const key = `${app.appId}\n${app.privateKey}`;
  if (!sharedActionWriter || sharedActionWriter.key !== key) sharedActionWriter = { key, provider: createBotTokenProvider(app, { devhubWrite: true }) };
  return sharedActionWriter.provider;
}

/**
 * הטוקן לכל קריאות ה-GitHub של האתר: ספק הבוט כשהוגדר ב-env, אחרת DICTA_LIBRARY_GITHUB_TOKEN, אחרת null.
 * @returns {string | ((urlOrRepo:string) => Promise<string>) | null}
 */
export function getGithubToken(env = process.env) {
  const app = getBotAppConfig(env);
  if (app) {
    if (!shared || shared.key !== `${app.appId}\n${app.privateKey}`) {
      shared = { key: `${app.appId}\n${app.privateKey}`, provider: createBotTokenProvider(app) };
    }
    return shared.provider;
  }
  return (env.DICTA_LIBRARY_GITHUB_TOKEN || '').trim() || null;
}

/** ערך טוקן לכותרת Authorization: מחרוזת כמות שהיא, ספק — לפי הבעלים של הכתובת. */
export async function resolveGithubToken(token, urlOrRepo) {
  return typeof token === 'function' ? token(urlOrRepo) : token;
}
