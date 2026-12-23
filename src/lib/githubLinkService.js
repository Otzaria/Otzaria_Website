/**
 * קישור חשבון GitHub — תשתית שרת (פניות ל-GitHub ועדכוני מסד). הלוגיקה הטהורה ב-githubLink.js.
 * הכתיבות למסד מותנות (updateOne) כדי שלא יידרסו שדות אחרים ושלא ייווצר מצב-ביניים.
 */
import { createHash } from 'crypto';
import User from '@/models/User';
import { GITHUB_LINK_ERRORS, GITHUB_LINK_STATE_TTL_MS, parseGithubUser } from '@/lib/githubLink';

const TOKEN_URL = 'https://github.com/login/oauth/access_token';
const USER_URL = 'https://api.github.com/user';

/**
 * מחליף code בטוקן, שולף את המשתמש ומחזיר {id, login} או null.
 * הטוקן נשאר משתנה מקומי בלבד — לא נשמר, לא נרשם ללוג ולא מוחזר.
 * כל פנייה ל-GitHub מוגבלת ב-timeoutMs, כדי שבקשת ה-callback לא תיתקע כש-GitHub לא עונה.
 */
export async function exchangeCodeForGithubUser({ code, codeVerifier, clientId, clientSecret, redirectUri, fetchImpl = fetch, timeoutMs = 10000 }) {
  // Never silently downgrade an authorization-code exchange to a flow without PKCE.
  if (typeof codeVerifier !== 'string' || !/^[A-Za-z0-9._~-]{43,128}$/.test(codeVerifier)) return null;
  try {
    const tokenRes = await fetchImpl(TOKEN_URL, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code, code_verifier: codeVerifier, redirect_uri: redirectUri }),
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!tokenRes.ok) return null;
    const tokenJson = await tokenRes.json();
    const accessToken = typeof tokenJson?.access_token === 'string' ? tokenJson.access_token : '';
    if (!accessToken) return null;

    const userRes = await fetchImpl(USER_URL, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${accessToken}`,
        'User-Agent': 'otzaria-website',
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!userRes.ok) return null;
    return parseGithubUser(await userRes.json());
  } catch {
    return null;
  }
}

const isDuplicateKey = (err) => err?.code === 11000;

/**
 * מקשר את חשבון ה-GitHub למשתמש. משנה רק את שדות github* — לעולם לא סיסמה/מייל/תפקידים.
 * - אותו githubId כבר אצל המשתמש: מרענן את ה-login בלבד (linkedAt נשמר).
 * - githubId אצל משתמש אחר: TAKEN (בלי לחשוף מי).
 * - למשתמש כבר מקושר חשבון אחר: OTHER_LINKED (צריך לנתק קודם).
 */
export async function linkGithubAccount(userId, ghUser, now = new Date()) {
  const { id, login } = ghUser;

  const refreshed = await User.updateOne({ _id: userId, githubId: id }, { $set: { githubLogin: login } });
  if (refreshed.matchedCount === 1) return { ok: true, status: 'refreshed' };

  if (await User.exists({ githubId: id, _id: { $ne: userId } })) {
    return { ok: false, reason: GITHUB_LINK_ERRORS.TAKEN };
  }

  try {
    const res = await User.updateOne(
      { _id: userId, githubId: { $exists: false } },
      { $set: { githubId: id, githubLogin: login, githubLinkedAt: now } }
    );
    if (res.matchedCount === 1) return { ok: true, status: 'linked' };
  } catch (err) {
    // מרוץ: משתמש אחר קישר את אותו id בין הבדיקה לעדכון — האינדקס הייחודי תופס
    if (isDuplicateKey(err)) return { ok: false, reason: GITHUB_LINK_ERRORS.TAKEN };
    throw err;
  }

  const exists = await User.exists({ _id: userId });
  return { ok: false, reason: exists ? GITHUB_LINK_ERRORS.OTHER_LINKED : GITHUB_LINK_ERRORS.NO_USER };
}

/** ניתוק: $unset (לא null — האינדקס sparse). מחזיר האם היה קישור. */
export async function unlinkGithubAccount(userId) {
  const res = await User.updateOne(
    { _id: userId, githubId: { $exists: true } },
    { $unset: { githubId: 1, githubLogin: 1, githubLinkedAt: 1 } }
  );
  return res.modifiedCount === 1;
}

const STATES_COLLECTION = 'github_link_states';
let statesIndexReady;

/**
 * שימוש חד-פעמי ב-state, בצד השרת וחוצה תהליכים: רק hash של ה-state נשמר (עם TTL), והכנסה כפולה נכשלת באינדקס
 * הייחודי של _id. כך הפעלה חוזרת של ה-callback נדחית גם כשהעוגייה נשלחה שוב (עוגייה היא בשליטת הלקוח).
 * מחזיר true בפעם הראשונה בלבד.
 */
export async function consumeLinkState(state, now = new Date()) {
  const col = User.db.collection(STATES_COLLECTION);
  statesIndexReady ??= col.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }).catch((err) => { statesIndexReady = null; throw err; });
  await statesIndexReady;
  try {
    await col.insertOne({
      _id: createHash('sha256').update(String(state)).digest('hex'),
      expiresAt: new Date(now.getTime() + 2 * GITHUB_LINK_STATE_TTL_MS),
    });
    return true;
  } catch (err) {
    if (isDuplicateKey(err)) return false;
    throw err;
  }
}
