// @vitest-environment node
// מול MongoDB אמיתי (mongodb-memory-server). בלי הבינארי — הבדיקות מדולגות.
import { createHash } from 'node:crypto'
import { linkGithubAccount } from '@/lib/githubLinkService'
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'

// קישור חשבון GitHub כזהות משנית לחשבון קיים: רק מתוך session, state חתום וקשור ל-session
// עם תפוגה קצרה, בלי קישור אוטומטי לפי מייל, githubId ייחודי בלי לחשוף מי מחזיק בו,
// הטוקן של GitHub לא נשמר, התפקיד באתר לא משתנה, ודגל כבוי = 404.
// נקודות הקצה של GitHub מדומות (fetch) — אין פנייה לרשת.

const { getServerSessionMock } = vi.hoisted(() => ({ getServerSessionMock: vi.fn() }))
vi.mock('@/lib/db', () => ({ default: vi.fn().mockResolvedValue(undefined) }))
vi.mock('next-auth', () => ({ getServerSession: getServerSessionMock }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))

import User from '@/models/User'
import { startMongo } from '@/lib/corrections/testing/mongo.js'
import { GITHUB_LINK_COOKIE, GITHUB_LINK_STATE_TTL_MS, createLinkState } from '@/lib/githubLink'
import { GET as getStatus, DELETE as unlink } from './route'
import { POST as startLink } from './link/route'
import { GET as callback } from './callback/route'

vi.setConfig({ testTimeout: 30000 })

let db
beforeAll(async () => {
  db = await startMongo()
}, 120000)
afterAll(async () => {
  if (db && !db.skip) await db.stop()
})

const BASE = 'http://localhost:3000'
const ENV = {
  GITHUB_LINK_ENABLED: '1',
  GITHUB_LINK_CLIENT_ID: 'test-client-id',
  GITHUB_LINK_CLIENT_SECRET: 'test-client-secret',
  NEXTAUTH_SECRET: 'test-nextauth-secret',
  NEXTAUTH_URL: BASE,
}
const GH_TOKEN = 'gho_SECRET_ACCESS_TOKEN_never_store'

let alice
let bob
let fetchMock
let ghUser
let expectedChallenge

const sessionOf = (u) => ({ user: { id: String(u._id), _id: String(u._id), name: u.name, email: u.email, role: u.role } })

function githubFetch(url, init = {}) {
  const u = String(url)
  if (u === 'https://github.com/login/oauth/access_token') {
    const body = JSON.parse(init.body)
    if (body.code !== 'good-code' || typeof body.code_verifier !== 'string'
      || createHash('sha256').update(body.code_verifier).digest('base64url') !== expectedChallenge) return Promise.resolve(Response.json({ error: 'bad_verification_code' }))
    return Promise.resolve(Response.json({ access_token: GH_TOKEN, token_type: 'bearer', scope: '' }))
  }
  if (u === 'https://api.github.com/user') {
    if (init.headers?.Authorization !== `Bearer ${GH_TOKEN}`) return Promise.resolve(new Response('', { status: 401 }))
    return Promise.resolve(Response.json(ghUser))
  }
  return Promise.reject(new Error(`unexpected fetch ${u}`))
}

async function start() {
  const res = await startLink(new Request(`${BASE}/api/user/github/link`, { method: 'POST', headers: { origin: BASE } }))
  const body = await res.json()
  expectedChallenge = body.url ? new URL(body.url).searchParams.get('code_challenge') : null
  const setCookie = res.headers.get('set-cookie') || ''
  const m = setCookie.match(new RegExp(`${GITHUB_LINK_COOKIE}=([^;]+)`))
  return { res, body, cookie: m ? decodeURIComponent(m[1]) : null, setCookie }
}

function cb({ code = 'good-code', state, cookie, extra = '' } = {}) {
  const qs = new URLSearchParams()
  if (code) qs.set('code', code)
  if (state !== undefined) qs.set('state', state)
  const headers = cookie ? { cookie: `${GITHUB_LINK_COOKIE}=${encodeURIComponent(cookie)}` } : {}
  return callback(new Request(`${BASE}/api/user/github/callback?${qs}${extra}`, { headers }))
}

const outcome = (res) => {
  const loc = new URL(res.headers.get('location'))
  return { path: loc.pathname, github: loc.searchParams.get('github'), reason: loc.searchParams.get('reason') }
}

async function linkAs(user) {
  getServerSessionMock.mockResolvedValue(sessionOf(user))
  const { body, cookie } = await start()
  const state = new URL(body.url).searchParams.get('state')
  return cb({ state, cookie })
}

beforeEach(async (ctx) => {
  if (db.skip) return ctx.skip()
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v)
  await db.reset()
  vi.clearAllMocks()
  fetchMock = vi.fn(githubFetch)
  vi.stubGlobal('fetch', fetchMock)
  expectedChallenge = null
  ghUser = { id: 9001, login: 'octo-alice', email: 'bob@example.org' }
  alice = await User.create({ name: 'אליס', email: 'alice@example.org', password: 'hash-a', role: 'developer', roles: ['developer'] })
  bob = await User.create({ name: 'בוב', email: 'bob@example.org', password: 'hash-b', role: 'admin', roles: ['admin'] })
  getServerSessionMock.mockResolvedValue(sessionOf(alice))
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('דגל כבוי', () => {
  it('כל הנתיבים מחזירים 404, בלי לגעת ב-GitHub או במסד', async () => {
    vi.stubEnv('GITHUB_LINK_ENABLED', '')
    expect((await getStatus(new Request(`${BASE}/api/user/github`))).status).toBe(404)
    expect((await unlink(new Request(`${BASE}/api/user/github`, { method: 'DELETE', headers: { origin: BASE } }))).status).toBe(404)
    expect((await startLink(new Request(`${BASE}/api/user/github/link`, { method: 'POST', headers: { origin: BASE } }))).status).toBe(404)
    expect((await cb({ state: 'x', cookie: 'x' })).status).toBe(404)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('קישור', () => {
  it('מסלול תקין: state בעוגייה httpOnly, קישור לפי id, הטוקן לא נשמר והתפקיד לא משתנה', async () => {
    const { res, body, cookie, setCookie } = await start()
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    const url = new URL(body.url)
    expect(url.origin).toBe('https://github.com')
    expect(url.searchParams.get('scope')).toBeFalsy()
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    expect(url.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(url.searchParams.get('state')).toBe(cookie)
    expect(setCookie).toMatch(/HttpOnly/i)
    expect(setCookie).toMatch(/SameSite=lax/i)

    const before = await User.findById(alice._id).lean()
    const done = await cb({ state: url.searchParams.get('state'), cookie })
    expect(done.status).toBe(303)
    expect(outcome(done)).toEqual({ path: '/library/dashboard', github: 'linked', reason: null })
    // העוגייה נמחקת (שימוש חד-פעמי)
    expect(done.headers.get('set-cookie')).toMatch(new RegExp(`${GITHUB_LINK_COOKIE}=;`))

    const after = await User.findById(alice._id).lean()
    expect(after.githubId).toBe(9001)
    expect(after.githubLogin).toBe('octo-alice')
    expect(after.githubLinkedAt).toBeInstanceOf(Date)
    // שום דבר אחר לא השתנה: סיסמה, מייל, תפקידים
    expect(after.password).toBe(before.password)
    expect(after.email).toBe(before.email)
    expect(after.role).toBe('developer')
    expect(after.roles).toEqual(['developer'])
    // הטוקן של GitHub לא נשמר באף שדה
    expect(JSON.stringify(after)).not.toContain(GH_TOKEN)

    const status = await (await getStatus(new Request(`${BASE}/api/user/github`))).json()
    expect(status).toMatchObject({ linked: true, login: 'octo-alice' })
    expect(JSON.stringify(status)).not.toContain(GH_TOKEN)
  })

  it('שינוי login ב-GitHub לא שובר את הקישור — מזוהה לפי id ומרענן את ה-login', async () => {
    await linkAs(alice)
    const first = await User.findById(alice._id).lean()
    ghUser = { id: 9001, login: 'octo-renamed' }
    const res = await linkAs(alice)
    expect(outcome(res).github).toBe('linked')
    const after = await User.findById(alice._id).lean()
    expect(after.githubId).toBe(9001)
    expect(after.githubLogin).toBe('octo-renamed')
    expect(after.githubLinkedAt.getTime()).toBe(first.githubLinkedAt.getTime())
  })

  it('state שאינו תואם לעוגייה נדחה, בלי להחליף code מול GitHub', async () => {
    const { cookie } = await start()
    const otherState = createLinkState({ userId: String(alice._id), secret: ENV.NEXTAUTH_SECRET, now: Date.now() })
    const res = await cb({ state: otherState, cookie })
    expect(outcome(res)).toMatchObject({ github: 'error', reason: 'state' })
    expect(fetchMock).not.toHaveBeenCalled()
    expect((await User.findById(alice._id).lean()).githubId).toBeUndefined()
  })

  it('state בלי עוגייה (CSRF: קישור שנשלח ממקום אחר) נדחה', async () => {
    const { body } = await start()
    const res = await cb({ state: new URL(body.url).searchParams.get('state') })
    expect(outcome(res)).toMatchObject({ github: 'error', reason: 'state' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('state שפג תוקפו נדחה', async () => {
    const old = createLinkState({ userId: String(alice._id), secret: ENV.NEXTAUTH_SECRET, now: Date.now() - GITHUB_LINK_STATE_TTL_MS - 1000 })
    const res = await cb({ state: old, cookie: old })
    expect(outcome(res)).toMatchObject({ github: 'error', reason: 'state' })
    expect(fetchMock).not.toHaveBeenCalled()
    expect((await User.findById(alice._id).lean()).githubId).toBeUndefined()
  })

  it('state של משתמש אחר (session התחלף באמצע) נדחה', async () => {
    const { body, cookie } = await start()
    getServerSessionMock.mockResolvedValue(sessionOf(bob))
    const res = await cb({ state: new URL(body.url).searchParams.get('state'), cookie })
    expect(outcome(res)).toMatchObject({ github: 'error', reason: 'state' })
    expect((await User.findById(bob._id).lean()).githubId).toBeUndefined()
  })

  it('callback בלי session: 401, בלי פנייה ל-GitHub ובלי קישור לפי מייל', async () => {
    const { body, cookie } = await start()
    getServerSessionMock.mockResolvedValue(null)
    const res = await cb({ state: new URL(body.url).searchParams.get('state'), cookie })
    expect(res.status).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(await User.countDocuments({ githubId: { $exists: true } })).toBe(0)
  })

  it('מייל זהה אינו מקשר: מייל ה-GitHub שווה לזה של בוב, אבל הקישור הולך רק לבעל ה-session', async () => {
    ghUser = { id: 9001, login: 'octo-alice', email: 'bob@example.org' }
    const res = await linkAs(alice)
    expect(outcome(res).github).toBe('linked')
    expect((await User.findById(bob._id).lean()).githubId).toBeUndefined()
    expect((await User.findById(alice._id).lean()).githubId).toBe(9001)
  })

  it('התחלת קישור בלי session: 401', async () => {
    getServerSessionMock.mockResolvedValue(null)
    const res = await startLink(new Request(`${BASE}/api/user/github/link`, { method: 'POST', headers: { origin: BASE } }))
    expect(res.status).toBe(401)
  })

  it('githubId שכבר מקושר למשתמש אחר נדחה — בלי לחשוף מי', async () => {
    await linkAs(bob)
    ghUser = { id: 9001, login: 'octo-alice' }
    const res = await linkAs(alice)
    const o = outcome(res)
    expect(o).toMatchObject({ github: 'error', reason: 'taken' })
    const loc = res.headers.get('location')
    expect(loc).not.toContain(String(bob._id))
    expect(loc).not.toContain('bob')
    expect(decodeURIComponent(loc)).not.toContain('בוב')
    expect((await User.findById(alice._id).lean()).githubId).toBeUndefined()
    expect((await User.findById(bob._id).lean()).githubId).toBe(9001)
  })

  it('משתמש שכבר מקושר לחשבון GitHub אחר חייב לנתק קודם', async () => {
    await linkAs(alice)
    ghUser = { id: 777, login: 'second' }
    const res = await linkAs(alice)
    expect(outcome(res)).toMatchObject({ github: 'error', reason: 'other_linked' })
    expect((await User.findById(alice._id).lean()).githubId).toBe(9001)
  })

  it('code לא תקין / ביטול ב-GitHub — שגיאה כללית בלי קישור', async () => {
    getServerSessionMock.mockResolvedValue(sessionOf(alice))
    const { body, cookie } = await start()
    const state = new URL(body.url).searchParams.get('state')
    expect(outcome(await cb({ code: 'bad-code', state, cookie }))).toMatchObject({ github: 'error', reason: 'github' })
    expect(outcome(await cb({ code: '', state, cookie, extra: '&error=access_denied' }))).toMatchObject({ github: 'error', reason: 'cancelled' })
    expect((await User.findById(alice._id).lean()).githubId).toBeUndefined()
  })
})

describe('PKCE and concurrent account claims', () => {
  it('rejects an authorization code issued for a different linking flow', async () => {
    const original = await start()
    const state = new URL(original.body.url).searchParams.get('state')
    await start() // The mocked GitHub grant now belongs to this different challenge.
    const res = await cb({ state, cookie: original.cookie })
    expect(outcome(res)).toMatchObject({ github: 'error', reason: 'github' })
    expect(fetchMock).toHaveBeenCalledTimes(1) // No identity lookup after failed exchange.
    expect((await User.findById(alice._id).lean()).githubId).toBeUndefined()
  })

  it('atomically permits only one user to claim the same GitHub id', async () => {
    const results = await Promise.all([
      linkGithubAccount(alice._id, { id: 9001, login: 'octo' }),
      linkGithubAccount(bob._id, { id: 9001, login: 'octo' }),
    ])
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, reason: 'taken' }])
    expect(await User.countDocuments({ githubId: 9001 })).toBe(1)
  })

  it('never replaces a concurrently linked different GitHub account', async () => {
    const results = await Promise.all([
      linkGithubAccount(alice._id, { id: 9001, login: 'first' }),
      linkGithubAccount(alice._id, { id: 9002, login: 'second' }),
    ])
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, reason: 'other_linked' }])
    const user = await User.findById(alice._id).lean()
    expect([9001, 9002]).toContain(user.githubId)
  })
})

describe('ניתוק', () => {
  it('דורש session', async () => {
    getServerSessionMock.mockResolvedValue(null)
    expect((await unlink(new Request(`${BASE}/api/user/github`, { method: 'DELETE', headers: { origin: BASE } }))).status).toBe(401)
  })

  it('מנתק רק את המשתמש המחובר, ואחר כך אפשר לקשר את אותו חשבון למשתמש אחר', async () => {
    await linkAs(alice)
    getServerSessionMock.mockResolvedValue(sessionOf(alice))
    const res = await unlink(new Request(`${BASE}/api/user/github`, { method: 'DELETE', headers: { origin: BASE } }))
    expect(res.status).toBe(200)
    const after = await User.findById(alice._id).lean()
    expect(after.githubId).toBeUndefined()
    expect(after.githubLogin).toBeUndefined()
    expect(after.githubLinkedAt).toBeUndefined()
    expect(after.role).toBe('developer')

    const status = await (await getStatus(new Request(`${BASE}/api/user/github`))).json()
    expect(status).toMatchObject({ linked: false, login: null })

    expect(outcome(await linkAs(bob)).github).toBe('linked')
    const b = await User.findById(bob._id).lean()
    expect(b.githubId).toBe(9001)
    expect(b.role).toBe('admin')
    expect(b.roles).toEqual(['admin'])
  })
})


describe('CSRF on account-link mutations', () => {
  it.each([
    {},
    { origin: 'https://attacker.example' },
    { origin: 'http://untrusted.localhost:3000', 'sec-fetch-site': 'same-site' },
  ])('rejects untrusted mutation origins before session or storage access: %j', async (headers) => {
    getServerSessionMock.mockClear()
    expect((await startLink(new Request(`${BASE}/api/user/github/link`, { method: 'POST', headers }))).status).toBe(403)
    expect((await unlink(new Request(`${BASE}/api/user/github`, { method: 'DELETE', headers }))).status).toBe(403)
    expect(getServerSessionMock).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
    expect((await User.findById(alice._id).lean()).githubId).toBeUndefined()
  })
})
