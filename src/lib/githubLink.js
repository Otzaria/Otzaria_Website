/**
 * קישור חשבון GitHub כזהות משנית (אופציונלית) לחשבון קיים באתר — לוגיקה טהורה.
 *
 * עקרונות (ראו גם githubLinkService.js והראוטים תחת src/app/api/user/github/):
 * - GitHub אינו דרך התחברות ואינו יוצר חשבונות. הקישור נעשה רק מתוך session קיים,
 *   ולעולם לא אוטומטית לפי מייל.
 * - ה-state של OAuth חתום (HMAC עם NEXTAUTH_SECRET), קשור למזהה המשתמש של ה-session,
 *   פג תוקף אחרי GITHUB_LINK_STATE_TTL_MS, ונשמר גם בעוגייה httpOnly (double-submit).
 * - PKCE S256 קושר את קוד ההרשאה ל-state של הזרימה; ה-verifier נשאר בשרת.
 * - נשמר רק המזהה המספרי היציב (githubId) + login לתצוגה. הטוקן של GitHub לא נשמר.
 * - הקישור לא מעניק דבר: תפקיד באתר לא נגזר ממנו, והרשאות ריפו לא נגזרות מהתפקיד באתר.
 */
import { isUnset } from './devhub/flags.js';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';

export const GITHUB_LINK_STATE_TTL_MS = 10 * 60 * 1000;
export const GITHUB_LINK_COOKIE = 'otz_gh_link_state';
export const GITHUB_LINK_CALLBACK_PATH = '/api/user/github/callback';
export const GITHUB_LINK_RETURN_PATH = '/library/dashboard';

/** סיבות שגיאה שמוחזרות ל-UI בכתובת ההפניה (בלי פרטים מזהים של משתמשים אחרים). */
export const GITHUB_LINK_ERRORS = Object.freeze({
  STATE: 'state',
  CANCELLED: 'cancelled',
  GITHUB: 'github',
  TAKEN: 'taken',
  OTHER_LINKED: 'other_linked',
  NO_USER: 'no_user',
});

// login של GitHub: אותיות/ספרות/מקף, עד 39 תווים
const GITHUB_LOGIN_RE = /^[A-Za-z0-9-]{1,39}$/;

/** בייצור פעיל כברירת מחדל רק עם כל הסודות הנדרשים; ערך מפורש גובר. */
export function isGithubLinkEnabled(env = process.env) {
  return (isUnset(env.GITHUB_LINK_ENABLED) ? env.NODE_ENV === 'production' : env.GITHUB_LINK_ENABLED === '1')
    && Boolean(env.GITHUB_LINK_CLIENT_ID)
    && Boolean(env.GITHUB_LINK_CLIENT_SECRET)
    && Boolean(env.NEXTAUTH_SECRET);
}

function sign(payload, secret) {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/** state חתום: base64url({u: userId, n: nonce, e: expiresAtMs}).sig */
export function createLinkState({ userId, secret, now = Date.now(), ttlMs = GITHUB_LINK_STATE_TTL_MS }) {
  const payload = Buffer.from(JSON.stringify({
    u: String(userId),
    n: randomBytes(16).toString('base64url'),
    e: now + ttlMs,
  })).toString('base64url');
  return `${payload}.${sign(payload, secret)}`;
}

/**
 * אימות ה-state שחזר מ-GitHub: חייב להיות זהה לעוגייה, בחתימה תקינה, לא פג, ושייך
 * למשתמש של ה-session הנוכחי.
 */
export function verifyLinkState({ state, cookieState, userId, secret, now = Date.now() }) {
  if (!state || !cookieState) return { ok: false, reason: 'missing' };
  if (!safeEqual(state, cookieState)) return { ok: false, reason: 'mismatch' };
  const parts = String(state).split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: 'malformed' };
  const [payload, sig] = parts;
  if (!safeEqual(sig, sign(payload, secret))) return { ok: false, reason: 'bad_signature' };
  let data;
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  if (!data || typeof data.e !== 'number' || typeof data.u !== 'string') return { ok: false, reason: 'malformed' };
  if (now > data.e) return { ok: false, reason: 'expired' };
  if (!safeEqual(data.u, String(userId))) return { ok: false, reason: 'wrong_user' };
  return { ok: true };
}

/**
 * Per-flow PKCE secret: the signed state contains a random nonce, while the HMAC
 * keeps its verifier private even though state is sent through the browser URL.
 * Derivation lets the callback recover it without another cookie or token store.
 * https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps
 */
export function linkPkce(state, secret) {
  const verifier = createHmac('sha256', secret).update(`github-link-pkce:${state}`).digest('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

/** כתובת ההרשאה ב-GitHub: זהות בלבד (בלי scope = מידע ציבורי לקריאה), בלי הרשמה חדשה. */
export function buildGithubAuthorizeUrl({ clientId, redirectUri, state, codeChallenge }) {
  const url = new URL('https://github.com/login/oauth/authorize');
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('state', state);
  if (codeChallenge) {
    url.searchParams.set('code_challenge', codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
  }
  url.searchParams.set('allow_signup', 'false');
  return url.toString();
}

/** מתשובת GET /user של GitHub — רק id מספרי ו-login. המייל מתעלמים ממנו בכוונה. */
export function parseGithubUser(json) {
  if (!json || typeof json !== 'object') return null;
  const { id, login } = json;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) return null;
  if (typeof login !== 'string' || !GITHUB_LOGIN_RE.test(login)) return null;
  return { id, login };
}

/**
 * הזהות המקושרת של משתמש (מסמך User או אובייקט דומה), לשימוש פיצ'רים עתידיים.
 * מחזיר {id, login} או null. אינו מעניק דבר — הרשאות נבדקות בנפרד.
 */
export function getGithubIdentity(user) {
  const id = user?.githubId;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) return null;
  return { id, login: typeof user.githubLogin === 'string' && user.githubLogin ? user.githubLogin : null };
}
