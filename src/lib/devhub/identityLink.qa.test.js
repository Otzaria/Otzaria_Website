// @vitest-environment node
// בדיקת QA לקישור זהות GitHub (§10) מול MongoDB אמיתי בזיכרון ו-GitHub מדומה (fetch) — בלי רשת ובלי טוקן אמיתי.
// מה נבדק מעבר ל-route.test.js: שליפה חוזרת (replay), timeout ברמת ה-callback, קישור כפול, ניתוק וקישור מחדש, שינוי username,
// ביטול הרשאה למאגר פרטי, ושהקישור לעולם לא מעניק תפקיד מפתח — והמתאם של ה-hub רק מזהה.
import { createHash } from 'node:crypto'
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'

const { getServerSessionMock } = vi.hoisted(() => ({ getServerSessionMock: vi.fn() }))
vi.mock('@/lib/db', () => ({ default: vi.fn().mockResolvedValue(undefined) }))
vi.mock('next-auth', () => ({ getServerSession: getServerSessionMock }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))

import User from '@/models/User'
import { startMongo } from '@/lib/corrections/testing/mongo.js'
import { GITHUB_LINK_COOKIE } from '@/lib/githubLink'
import { DELETE as unlink } from '@/app/api/user/github/route'
import { POST as startLink } from '@/app/api/user/github/link/route'
import { GET as callback } from '@/app/api/user/github/callback/route'
import { devhubDeveloperUser } from './serverContext.js'
import { getViewerGithubIdentity } from './identity.js'
import { createDevhubGithub, createTtlCache } from './github.js'
import { createRepoAccess } from './visibility.js'

vi.setConfig({ testTimeout: 30000 })
let db
beforeAll(async () => { db = await startMongo() }, 120000)
afterAll(async () => { if (db && !db.skip) await db.stop() })

const BASE = 'http://localhost:3000'
const ENV = { GITHUB_LINK_ENABLED: '1', GITHUB_LINK_CLIENT_ID: 'cid', GITHUB_LINK_CLIENT_SECRET: 'csecret', NEXTAUTH_SECRET: 'qa-secret', NEXTAUTH_URL: BASE }
const GH_TOKEN = 'gho_QA_never_stored'

let gh // מצב ה-GitHub המדומה
let expectedChallenge
let carol

const sessionOf = (u) => ({ user: { id: String(u._id), _id: String(u._id), email: u.email, role: u.role } })

function githubFetch(url, init = {}) {
  const u = String(url)
  if (gh.hang) return Promise.reject(Object.assign(new Error('timed out'), { name: 'TimeoutError' }))
  if (u === 'https://github.com/login/oauth/access_token') {
    const body = JSON.parse(init.body)
    const verifierOk = typeof body.code_verifier === 'string' && createHash('sha256').update(body.code_verifier).digest('base64url') === expectedChallenge
    if (!gh.validCodes.has(body.code) || !verifierOk) return Promise.resolve(Response.json({ error: 'bad_verification_code' }))
    gh.validCodes.delete(body.code) // קוד הרשאה חד-פעמי, כמו ב-GitHub
    return Promise.resolve(Response.json({ access_token: GH_TOKEN, token_type: 'bearer' }))
  }
  if (u === 'https://api.github.com/user') return Promise.resolve(Response.json(gh.user))
  return Promise.reject(new Error(`unexpected fetch ${u}`))
}

async function start() {
  const res = await startLink(new Request(`${BASE}/api/user/github/link`, { method: 'POST', headers: { origin: BASE } }))
  const body = await res.json()
  expectedChallenge = new URL(body.url).searchParams.get('code_challenge')
  const m = (res.headers.get('set-cookie') || '').match(new RegExp(`${GITHUB_LINK_COOKIE}=([^;]+)`))
  return { state: new URL(body.url).searchParams.get('state'), cookie: m ? decodeURIComponent(m[1]) : null }
}
const cb = ({ code, state, cookie }) => callback(new Request(`${BASE}/api/user/github/callback?${new URLSearchParams({ code, state })}`, { headers: cookie ? { cookie: `${GITHUB_LINK_COOKIE}=${encodeURIComponent(cookie)}` } : {} }))
const outcome = (res) => { const l = new URL(res.headers.get('location')); return { github: l.searchParams.get('github'), reason: l.searchParams.get('reason') } }

let nextCode = 0
/** זרימה מלאה: התחלה → (המשתמש מאשר ב-GitHub, מונפק code חדש) → callback */
async function fullLink(user, { code = `code-${(nextCode += 1)}` } = {}) {
  getServerSessionMock.mockResolvedValue(sessionOf(user))
  const { state, cookie } = await start()
  gh.validCodes.add(code)
  return { res: await cb({ code, state, cookie }), code, state, cookie }
}

beforeEach(async (ctx) => {
  if (db.skip) return ctx.skip()
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v)
  await db.reset()
  vi.clearAllMocks()
  gh = { user: { id: 4242, login: 'carol-gh' }, validCodes: new Set(), hang: false }
  vi.stubGlobal('fetch', vi.fn(githubFetch))
  // משתמשת רגילה — בלי תפקיד מפתח
  carol = await User.create({ name: 'קרול', email: 'carol@example.org', password: 'hash', role: 'user', roles: [] })
})

describe('קישור לעולם לא מעניק תפקיד מפתח, וה-hub רק מזהה', () => {
  it('אחרי קישור מוצלח: התפקידים לא משתנים, devhubDeveloperUser נשאר null, והזהות היא {id, login} בלבד', async () => {
    const { res } = await fullLink(carol)
    expect(outcome(res)).toEqual({ github: 'linked', reason: null })
    const row = await User.findById(carol._id).lean()
    expect(row.role).toBe('user')
    expect(row.roles).toEqual([])
    expect(await devhubDeveloperUser(sessionOf(carol))).toBeNull()
    const identity = await getViewerGithubIdentity(sessionOf(carol).user)
    expect(identity).toEqual({ id: 4242, login: 'carol-gh' })
    expect(Object.keys(identity).sort()).toEqual(['id', 'login'])
  })

  it('גם כשחשבון ה-GitHub הוא אדמין בארגון (מדומה): אין הרשאת מפתח באתר', async () => {
    gh.user = { id: 4242, login: 'carol-gh', site_admin: true, type: 'User' }
    await fullLink(carol)
    expect(await devhubDeveloperUser(sessionOf(carol))).toBeNull()
    expect((await User.findById(carol._id).lean()).role).toBe('user')
  })
})

describe('שליפה חוזרת, timeout וקישור כפול', () => {
  it('replay: אותה קריאת callback פעם שנייה נדחית (ה-state חד-פעמי) בלי לשנות את הקישור ובלי פנייה ל-GitHub', async () => {
    const first = await fullLink(carol)
    const before = await User.findById(carol._id).lean()
    vi.mocked(fetch).mockClear()
    const replay = await cb({ code: first.code, state: first.state, cookie: first.cookie })
    expect(outcome(replay)).toEqual({ github: 'error', reason: 'state' })
    expect(fetch).not.toHaveBeenCalled()
    const after = await User.findById(carol._id).lean()
    expect(after.githubId).toBe(before.githubId)
    expect(after.githubLinkedAt).toEqual(before.githubLinkedAt)
  })

  it('callback בלי עוגיית ה-state (הדפדפן מחק אחרי הצלחה) נדחה כ-state, בלי פנייה ל-GitHub', async () => {
    const first = await fullLink(carol)
    vi.mocked(fetch).mockClear()
    gh.validCodes.add('fresh')
    const res = await cb({ code: 'fresh', state: first.state, cookie: null })
    expect(outcome(res)).toEqual({ github: 'error', reason: 'state' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('timeout מול GitHub: שגיאה כללית, בלי קישור ובלי תקיעה', async () => {
    gh.hang = true
    const { res } = await fullLink(carol)
    expect(outcome(res)).toEqual({ github: 'error', reason: 'github' })
    expect((await User.findById(carol._id).lean()).githubId).toBeUndefined()
  })

  it('קישור כפול של אותו חשבון: מרענן login בלבד, linkedAt נשמר, ואין מסמך כפול', async () => {
    await fullLink(carol)
    const t0 = (await User.findById(carol._id).lean()).githubLinkedAt
    gh.user = { id: 4242, login: 'carol-renamed' }
    const { res } = await fullLink(carol)
    expect(outcome(res).github).toBe('linked')
    const row = await User.findById(carol._id).lean()
    expect(row.githubLogin).toBe('carol-renamed')
    expect(row.githubLinkedAt).toEqual(t0)
    expect(await User.countDocuments({ githubId: 4242 })).toBe(1)
  })

  it('חשבון GitHub שכבר מקושר למשתמש אחר: נדחה בלי לחשוף מי, והמקורי נשאר', async () => {
    await fullLink(carol)
    const dave = await User.create({ name: 'דוד', email: 'dave@example.org', password: 'h', role: 'user', roles: [] })
    const { res } = await fullLink(dave)
    expect(outcome(res)).toEqual({ github: 'error', reason: 'taken' })
    expect(res.headers.get('location')).not.toMatch(/carol/)
    expect((await User.findById(dave._id).lean()).githubId).toBeUndefined()
    expect((await User.findById(carol._id).lean()).githubId).toBe(4242)
  })
})

describe('ניתוק, קישור מחדש ושינוי username', () => {
  it('ניתוק: ה-hub מאבד זהות (מאגרים ציבוריים בלבד); קישור מחדש מחזיר אותה', async () => {
    await fullLink(carol)
    expect(await getViewerGithubIdentity(sessionOf(carol).user)).not.toBeNull()
    getServerSessionMock.mockResolvedValue(sessionOf(carol))
    const res = await unlink(new Request(`${BASE}/api/user/github`, { method: 'DELETE', headers: { origin: BASE } }))
    expect(res.status).toBe(200)
    expect(await getViewerGithubIdentity(sessionOf(carol).user)).toBeNull()
    const { res: relink } = await fullLink(carol)
    expect(outcome(relink).github).toBe('linked')
    expect(await getViewerGithubIdentity(sessionOf(carol).user)).toEqual({ id: 4242, login: 'carol-gh' })
    expect((await User.findById(carol._id).lean()).roles).toEqual([])
  })

  it('שינוי username ב-GitHub אחרי הקישור: ה-hub משתמש ב-login הנוכחי של המזהה היציב, לא בשמור (שעלול להיות של אדם אחר)', async () => {
    await fullLink(carol) // נשמר carol-gh
    const github = { restStatus: async (p) => (p === '/user/4242' ? { status: 200, data: { id: 4242, login: 'carol-new-name' } } : { status: 404, data: null }) }
    expect(await getViewerGithubIdentity(sessionOf(carol).user, { github })).toEqual({ id: 4242, login: 'carol-new-name' })
  })
})

describe('הרשאת מאגר פרטי: ביטול גישה והשינוי חלים תוך ה-TTL הקצר', () => {
  const ORG_REPOS = [{ name: 'Secret', private: true, archived: false }, { name: 'Pub', private: false, archived: false }]
  function mkClient(permission) {
    let clock = 1_000_000
    const hits = []
    const fetchImpl = async (url) => {
      const u = String(url)
      hits.push(u)
      const json = (data, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => data, text: async () => JSON.stringify(data) })
      if (u.includes('/orgs/Otzaria/repos')) return json(ORG_REPOS)
      if (u.includes('/collaborators/')) return permission.value ? json({ permission: permission.value }) : json({ message: 'Not Found' }, 404)
      return json({}, 404)
    }
    const github = createDevhubGithub({ token: 'x', fetchImpl, cache: createTtlCache({ now: () => clock }), now: () => clock })
    return { github, hits, advance: (ms) => { clock += ms } }
  }

  it('גישה שבוטלה ב-GitHub נעלמת אחרי 15 שניות (לא דקה); לפני כן ההחלטה נשמרת ולא נשלחת בקשה נוספת', async () => {
    const permission = { value: 'write' }
    const { github, hits, advance } = mkClient(permission)
    const decide = () => createRepoAccess({ github, org: 'Otzaria', login: 'carol-gh' }).canSee('Secret')
    expect(await decide()).toBe(true)
    permission.value = null // הגישה בוטלה
    expect(await decide()).toBe(true) // עדיין בתוך ה-TTL — מטמון
    expect(hits.filter((u) => u.includes('/collaborators/')).length).toBe(1)
    advance(16_000)
    expect(await decide()).toBe(false)
  })

  it('צופה בלי זהות מקושרת (אחרי ניתוק): מאגר פרטי לעולם לא נבדק מול GitHub, וציבורי נראה', async () => {
    const { github, hits } = mkClient({ value: 'admin' })
    const access = createRepoAccess({ github, org: 'Otzaria', login: null })
    expect(await access.canSee('Secret')).toBe(false)
    expect(await access.canSee('Pub')).toBe(true)
    expect(hits.some((u) => u.includes('/collaborators/'))).toBe(false)
  })
})
