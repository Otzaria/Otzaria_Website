import assert from 'node:assert/strict'
import test from 'node:test'
import { handleHubMore } from './moreRoute.js'

const CONT = [{ repo: 'otzaria', cursor: 'c30', pages: 1 }]
const good = { kind: 'issues', state: 'open', includeArchived: false, continuation: CONT, ciRepos: ['otzaria'], loaded: 30 }
const ctx = (over = {}) => ({ configured: true, session: { user: { id: 'u1' } }, config: { org: 'Otzaria' }, github: {}, access: {}, ...over })
const deps = (over = {}) => ({ enabled: () => true, getContext: async () => ctx(), loadMore: async () => ({ items: [], continuation: null }), ...over })
const req = (body, originOk = true) => ({ body, originOk })

test('הדגל כבוי: 404, בלי לגעת בהקשר', async () => {
  let touched = false
  const r = await handleHubMore(req(good), deps({ enabled: () => false, getContext: async () => { touched = true; return ctx() } }))
  assert.equal(r.status, 404)
  assert.equal(touched, false)
})

test('CSRF: מקור לא מהאתר — 403 לפני session והקשר', async () => {
  let touched = false
  const r = await handleHubMore(req(good, false), deps({ getContext: async () => { touched = true; return ctx() } }))
  assert.equal(r.status, 403)
  assert.equal(touched, false)
})

test('בלי session: 401; בלי חיבור ל-GitHub: 503', async () => {
  assert.equal((await handleHubMore(req(good), deps({ getContext: async () => ctx({ session: null }) }))).status, 401)
  assert.equal((await handleHubMore(req(good), deps({ getContext: async () => ctx({ configured: false }) }))).status, 503)
})

test('קלט לא תקין: 400 ובלי פנייה ל-GitHub', async () => {
  let calls = 0
  const d = deps({ loadMore: async () => { calls += 1; return {} } })
  const bad = [
    null, [], 'x', {}, { ...good, kind: 'x' }, { ...good, state: 'bogus' }, { ...good, state: 'merged' }, { ...good, includeArchived: 'yes' },
    { ...good, continuation: [{ repo: '../x', cursor: 'c', pages: 1 }] }, { ...good, continuation: [{ repo: 'a', cursor: 'a b', pages: 1 }] },
    { ...good, ciRepos: ['../x'] }, { ...good, loaded: -1 }, { ...good, loaded: 1.5 }, { ...good, continuation: [], ciRepos: [] },
  ]
  for (const b of bad) assert.equal((await handleHubMore(req(b), d)).status, 400, JSON.stringify(b)?.slice(0, 80))
  assert.equal(calls, 0)
})

test('הצלחה: 200, no-store, והפרמטרים עוברים ל-loadMore כולל מצב וארכיון', async () => {
  let seen
  const r = await handleHubMore(req({ ...good, kind: 'prs', state: 'merged', includeArchived: true }), deps({ loadMore: async (a) => { seen = a; return { items: [{ key: 'otzaria#31' }], continuation: null } } }))
  assert.equal(r.status, 200)
  assert.equal(r.headers['cache-control'], 'private, no-store')
  assert.deepEqual(r.body, { ok: true, data: { items: [{ key: 'otzaria#31' }], continuation: null } })
  assert.equal(seen.kind, 'prs')
  assert.equal(seen.org, 'Otzaria')
  assert.equal(new URLSearchParams(seen.searchParams).get('state'), 'merged')
  assert.equal(new URLSearchParams(seen.searchParams).get('archived'), '1')
  assert.deepEqual(seen.continuation, CONT)
  assert.deepEqual(seen.ciRepos, ['otzaria'])
  assert.equal(seen.loaded, 30)
})

test('ciRepos בלבד (בלי continuation) תקין', async () => {
  const r = await handleHubMore(req({ kind: 'issues', state: 'open', includeArchived: false, ciRepos: ['otzaria'] }), deps())
  assert.equal(r.status, 200)
})

test('שגיאת GitHub: 502 (429 במגבלת קצב) בהודעה בעברית, בלי פרטי השגיאה', async () => {
  const r = await handleHubMore(req(good), deps({ loadMore: async () => { throw new Error('token ghp_SECRET boom') } }))
  assert.equal(r.status, 502)
  assert.ok(!JSON.stringify(r.body).includes('ghp_SECRET'))
  const limited = await handleHubMore(req(good), deps({ loadMore: async () => { throw Object.assign(new Error('x'), { kind: 'rate-limit', resetAt: 1 }) } }))
  assert.equal(limited.status, 429)
})
