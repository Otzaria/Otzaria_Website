import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  GITHUB_LINK_STATE_TTL_MS,
  isGithubLinkEnabled,
  createLinkState,
  linkPkce,
  verifyLinkState,
  buildGithubAuthorizeUrl,
  parseGithubUser,
  getGithubIdentity,
} from './githubLink.js';

const SECRET = 'test-secret';
const NOW = Date.UTC(2026, 10, 27, 10, 0, 0);
const ENV_ON = {
  GITHUB_LINK_ENABLED: '1',
  GITHUB_LINK_CLIENT_ID: 'cid',
  GITHUB_LINK_CLIENT_SECRET: 'csecret',
  NEXTAUTH_SECRET: SECRET,
};

test('isGithubLinkEnabled: כבוי כברירת מחדל, דורש דגל + סודות', () => {
  assert.equal(isGithubLinkEnabled({}), false);
  assert.equal(isGithubLinkEnabled({ ...ENV_ON, GITHUB_LINK_ENABLED: '' }), false);
  assert.equal(isGithubLinkEnabled({ ...ENV_ON, GITHUB_LINK_ENABLED: 'true ' }), false);
  assert.equal(isGithubLinkEnabled({ ...ENV_ON, GITHUB_LINK_CLIENT_SECRET: '' }), false);
  assert.equal(isGithubLinkEnabled({ ...ENV_ON, NEXTAUTH_SECRET: '' }), false);
  assert.equal(isGithubLinkEnabled(ENV_ON), true);
});

test('state: נוצר ומאומת עבור אותו משתמש בתוך חלון הזמן', () => {
  const state = createLinkState({ userId: 'u1', secret: SECRET, now: NOW });
  assert.match(state, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  const r = verifyLinkState({ state, cookieState: state, userId: 'u1', secret: SECRET, now: NOW + 1000 });
  assert.deepEqual(r, { ok: true });
});

test('state: כל קריאה יוצרת ערך שונה (nonce אקראי)', () => {
  const a = createLinkState({ userId: 'u1', secret: SECRET, now: NOW });
  const b = createLinkState({ userId: 'u1', secret: SECRET, now: NOW });
  assert.notEqual(a, b);
});

test('state: אי-התאמה בין הפרמטר לעוגייה נדחית', () => {
  const state = createLinkState({ userId: 'u1', secret: SECRET, now: NOW });
  const other = createLinkState({ userId: 'u1', secret: SECRET, now: NOW });
  assert.equal(verifyLinkState({ state, cookieState: other, userId: 'u1', secret: SECRET, now: NOW }).ok, false);
  assert.equal(verifyLinkState({ state, cookieState: '', userId: 'u1', secret: SECRET, now: NOW }).ok, false);
  assert.equal(verifyLinkState({ state: '', cookieState: state, userId: 'u1', secret: SECRET, now: NOW }).ok, false);
});

test('state: פג תוקף אחרי TTL', () => {
  const state = createLinkState({ userId: 'u1', secret: SECRET, now: NOW });
  const r = verifyLinkState({ state, cookieState: state, userId: 'u1', secret: SECRET, now: NOW + GITHUB_LINK_STATE_TTL_MS + 1 });
  assert.deepEqual(r, { ok: false, reason: 'expired' });
  assert.ok(GITHUB_LINK_STATE_TTL_MS <= 15 * 60 * 1000, 'חלון קצר');
});

test('state: קשור למשתמש — session של משתמש אחר נדחה', () => {
  const state = createLinkState({ userId: 'u1', secret: SECRET, now: NOW });
  const r = verifyLinkState({ state, cookieState: state, userId: 'u2', secret: SECRET, now: NOW });
  assert.deepEqual(r, { ok: false, reason: 'wrong_user' });
});

test('state: חתימה מזויפת / סוד אחר נדחים', () => {
  const state = createLinkState({ userId: 'u1', secret: SECRET, now: NOW });
  const [payload] = state.split('.');
  const forgedPayload = Buffer.from(JSON.stringify({ u: 'u2', n: 'x', e: NOW + 60000 })).toString('base64url');
  const forged = `${forgedPayload}.${state.split('.')[1]}`;
  assert.equal(verifyLinkState({ state: forged, cookieState: forged, userId: 'u2', secret: SECRET, now: NOW }).reason, 'bad_signature');
  assert.equal(verifyLinkState({ state, cookieState: state, userId: 'u1', secret: 'other', now: NOW }).reason, 'bad_signature');
  assert.equal(verifyLinkState({ state: payload, cookieState: payload, userId: 'u1', secret: SECRET, now: NOW }).ok, false);
});

test('buildGithubAuthorizeUrl: זהות בלבד — בלי scope, בלי הרשמה, עם state ו-redirect', () => {
  const url = new URL(buildGithubAuthorizeUrl({ clientId: 'cid', redirectUri: 'http://localhost:3000/api/user/github/callback', state: 's.t' }));
  assert.equal(url.origin + url.pathname, 'https://github.com/login/oauth/authorize');
  assert.equal(url.searchParams.get('client_id'), 'cid');
  assert.equal(url.searchParams.get('state'), 's.t');
  assert.equal(url.searchParams.get('redirect_uri'), 'http://localhost:3000/api/user/github/callback');
  assert.equal(url.searchParams.get('allow_signup'), 'false');
  assert.ok(!url.searchParams.get('scope'), 'אין לבקש scope');
});

test('parseGithubUser: מזהה מספרי יציב + login; מתעלם ממייל', () => {
  assert.deepEqual(parseGithubUser({ id: 123, login: 'octo-cat', email: 'x@y.z' }), { id: 123, login: 'octo-cat' });
  assert.equal(parseGithubUser({ id: '123', login: 'a' }), null);
  assert.equal(parseGithubUser({ id: -1, login: 'a' }), null);
  assert.equal(parseGithubUser({ id: 1.5, login: 'a' }), null);
  assert.equal(parseGithubUser({ id: 1, login: '' }), null);
  assert.equal(parseGithubUser({ id: 1, login: 'bad login' }), null);
  assert.equal(parseGithubUser(null), null);
});

test('getGithubIdentity: {id, login} או null; אינו תלוי בתפקיד', () => {
  assert.deepEqual(getGithubIdentity({ githubId: 42, githubLogin: 'octo', role: 'user' }), { id: 42, login: 'octo' });
  assert.deepEqual(getGithubIdentity({ githubId: 42, githubLogin: 'octo', role: 'admin', roles: ['admin'] }), { id: 42, login: 'octo' });
  assert.deepEqual(getGithubIdentity({ githubId: 42 }), { id: 42, login: null });
  assert.equal(getGithubIdentity({ role: 'admin' }), null);
  assert.equal(getGithubIdentity({ githubId: null }), null);
  assert.equal(getGithubIdentity(null), null);
  assert.equal(getGithubIdentity(undefined), null);
});


test('PKCE: verifier stays secret and is bound to one state and server secret', () => {
  const state = createLinkState({ userId: 'u1', secret: SECRET, now: NOW });
  const pkce = linkPkce(state, SECRET);
  assert.match(pkce.verifier, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(pkce.challenge, createHash('sha256').update(pkce.verifier).digest('base64url'));
  assert.deepEqual(linkPkce(state, SECRET), pkce);
  assert.notEqual(linkPkce(state, 'another secret').verifier, pkce.verifier);
  assert.notEqual(linkPkce(createLinkState({ userId: 'u1', secret: SECRET, now: NOW }), SECRET).verifier, pkce.verifier);
  const url = buildGithubAuthorizeUrl({ clientId: 'id', redirectUri: 'http://localhost/cb', state, codeChallenge: pkce.challenge });
  assert.equal(new URL(url).searchParams.get('code_challenge'), pkce.challenge);
  assert.equal(new URL(url).searchParams.get('code_challenge_method'), 'S256');
  assert.ok(!url.includes(pkce.verifier));
});
