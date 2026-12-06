import assert from 'node:assert/strict'
import test from 'node:test'
import { handleHubItem } from './itemRoute.js'

const params = (o) => new URLSearchParams(o)
const good = { kind: 'issue', repo: 'otzaria', number: '12' }
const ctx = (over = {}) => ({ configured: true, session: { user: { id: 'u1' } }, config: { org: 'Otzaria' }, github: {}, access: {}, ...over })
const deps = (over = {}) => ({ enabled: () => true, getContext: async () => ctx(), fetchDetails: async () => ({ key: 'otzaria#12' }), ...over })

test('הדגל כבוי: 404, בלי לגעת בהקשר', async () => {
  let touched = false
  const r = await handleHubItem({ searchParams: params(good) }, deps({ enabled: () => false, getContext: async () => { touched = true; return ctx() } }))
  assert.equal(r.status, 404)
  assert.equal(touched, false)
})

test('בלי session: 401; בלי חיבור ל-GitHub: 503', async () => {
  assert.equal((await handleHubItem({ searchParams: params(good) }, deps({ getContext: async () => ctx({ session: null }) }))).status, 401)
  assert.equal((await handleHubItem({ searchParams: params(good) }, deps({ getContext: async () => ctx({ configured: false }) }))).status, 503)
})

test('קלט לא תקין: 400 ובלי פנייה ל-GitHub', async () => {
  let calls = 0
  const d = deps({ fetchDetails: async () => { calls += 1; return {} } })
  for (const bad of [{ kind: 'x', repo: 'otzaria', number: '1' }, { kind: 'pr', repo: '../x', number: '1' }, { kind: 'pr', repo: 'otzaria', number: '0' }, { kind: 'pr', repo: 'otzaria', number: '1e3' }, {}]) {
    assert.equal((await handleHubItem({ searchParams: params(bad) }, d)).status, 400, JSON.stringify(bad))
  }
  assert.equal(calls, 0)
})

test('פריט חסום להרשאה ופריט שלא קיים: אותה תשובה בדיוק', async () => {
  const missing = await handleHubItem({ searchParams: params(good) }, deps({ fetchDetails: async () => null }))
  const forbidden = await handleHubItem({ searchParams: params({ ...good, repo: 'secret-repo' }) }, deps({ fetchDetails: async () => null }))
  assert.equal(missing.status, 404)
  assert.deepEqual(forbidden, missing)
})

test('הצלחה: 200, פרטים ו-no-store; המספר עובר כמספר', async () => {
  let seen
  const r = await handleHubItem({ searchParams: params({ kind: 'pr', repo: 'otzaria', number: '7' }) }, deps({ fetchDetails: async (a) => { seen = a; return { key: 'otzaria#7' } } }))
  assert.equal(r.status, 200)
  assert.deepEqual(r.body, { ok: true, details: { key: 'otzaria#7' } })
  assert.equal(r.headers['cache-control'], 'private, no-store')
  assert.equal(seen.number, 7)
  assert.equal(seen.org, 'Otzaria')
})

test('שגיאת GitHub: 502 בהודעה בעברית, בלי פרטי השגיאה', async () => {
  const r = await handleHubItem({ searchParams: params(good) }, deps({ fetchDetails: async () => { throw new Error('token ghp_SECRET boom') } }))
  assert.equal(r.status, 502)
  assert.ok(!JSON.stringify(r.body).includes('ghp_SECRET'))
})
