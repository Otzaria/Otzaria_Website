// @vitest-environment node
// Phase 6 security review of the GitHub account link: server-side single use of the OAuth state (replay, concurrency),
// start-flow rate limit, unlink + relink, cookie clearing. Real MongoDB (mongodb-memory-server); GitHub is faked.
import { createHash } from 'node:crypto'
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'

const { getServerSessionMock } = vi.hoisted(() => ({ getServerSessionMock: vi.fn() }))
vi.mock('@/lib/db', () => ({ default: vi.fn().mockResolvedValue(undefined) }))
vi.mock('next-auth', () => ({ getServerSession: getServerSessionMock }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))

import User from '@/models/User'
import { startMongo } from '@/lib/corrections/testing/mongo.js'
import { GITHUB_LINK_COOKIE } from '@/lib/githubLink'
import { DELETE as unlink } from './route'
import { POST as startLink } from './link/route'
import { GET as callback } from './callback/route'

vi.setConfig({ testTimeout: 30000 })

let db
beforeAll(async () => { db = await startMongo() }, 120000)
afterAll(async () => { if (db && !db.skip) await db.stop() })

const BASE = 'http://localhost:3000'
const ENV = { GITHUB_LINK_ENABLED: '1', GITHUB_LINK_CLIENT_ID: 'cid', GITHUB_LINK_CLIENT_SECRET: 'csecret', NEXTAUTH_SECRET: 'review-secret', NEXTAUTH_URL: BASE }
let alice
let fetchMock
let ghUser
let challenge
let tokenCalls

function githubFetch(url, init = {}) {
  const u = String(url)
  if (u === 'https://github.com/login/oauth/access_token') {
    tokenCalls += 1
    const body = JSON.parse(init.body)
    const ok = body.code === 'good-code' && createHash('sha256').update(String(body.code_verifier)).digest('base64url') === challenge
    return Promise.resolve(Response.json(ok ? { access_token: 'gho_tok' } : { error: 'bad_verification_code' }))
  }
  if (u === 'https://api.github.com/user') return Promise.resolve(Response.json(ghUser))
  return Promise.reject(new Error(`unexpected fetch ${u}`))
}

const post = () => startLink(new Request(`${BASE}/api/user/github/link`, { method: 'POST', headers: { origin: BASE } }))
async function start() {
  const res = await post()
  const body = await res.json()
  if (res.status !== 200) return { res }
  challenge = new URL(body.url).searchParams.get('code_challenge')
  const cookie = decodeURIComponent((res.headers.get('set-cookie') || '').match(new RegExp(`${GITHUB_LINK_COOKIE}=([^;]+)`))[1])
  return { res, state: new URL(body.url).searchParams.get('state'), cookie }
}
const cb = ({ state, cookie, code = 'good-code' }) => callback(new Request(`${BASE}/api/user/github/callback?code=${code}&state=${encodeURIComponent(state)}`, { headers: { cookie: `${GITHUB_LINK_COOKIE}=${encodeURIComponent(cookie)}` } }))
const reasonOf = (res) => { const l = new URL(res.headers.get('location')); return { github: l.searchParams.get('github'), reason: l.searchParams.get('reason') } }
const session = (u) => ({ user: { id: String(u._id), _id: String(u._id) } })

beforeEach(async (ctx) => {
  if (db.skip) return ctx.skip()
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v)
  await db.reset()
  await User.db.collection('github_link_states').deleteMany({})
  vi.clearAllMocks()
  tokenCalls = 0
  fetchMock = vi.fn(githubFetch)
  vi.stubGlobal('fetch', fetchMock)
  ghUser = { id: 9001, login: 'octo-alice' }
  alice = await User.create({ name: 'A', email: `alice-${Date.now()}@example.org`, password: 'x', role: 'developer', roles: ['developer'] })
  getServerSessionMock.mockResolvedValue(session(alice))
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

describe('OAuth state is single use on the server', () => {
  it('re-sending the same cookie, state and a still-valid code after success is rejected without calling GitHub', async () => {
    const { state, cookie } = await start()
    expect(reasonOf(await cb({ state, cookie }))).toMatchObject({ github: 'linked' })
    expect(tokenCalls).toBe(1)
    await User.updateOne({ _id: alice._id }, { $unset: { githubId: 1, githubLogin: 1, githubLinkedAt: 1 } })
    const replay = await cb({ state, cookie })
    expect(reasonOf(replay)).toMatchObject({ github: 'error', reason: 'state' })
    expect(tokenCalls).toBe(1)
    expect((await User.findById(alice._id).lean()).githubId).toBeUndefined()
  })

  it('8 simultaneous callbacks with one state reach GitHub once (atomic across processes: unique _id in MongoDB)', async () => {
    const { state, cookie } = await start()
    const results = (await Promise.all(Array.from({ length: 8 }, () => cb({ state, cookie })))).map(reasonOf)
    expect(tokenCalls).toBe(1)
    expect(results.filter((r) => r.github === 'linked')).toHaveLength(1)
    expect(results.filter((r) => r.reason === 'state')).toHaveLength(7)
  })

  it('the stored record is only a hash with an expiry, never the state itself', async () => {
    const { state, cookie } = await start()
    await cb({ state, cookie })
    const docs = await User.db.collection('github_link_states').find({}).toArray()
    expect(docs).toHaveLength(1)
    expect(JSON.stringify(docs[0])).not.toContain(state)
    expect(docs[0].expiresAt).toBeInstanceOf(Date)
  })

  it('every outcome clears the state cookie', async () => {
    const ok = await start()
    const linked = await cb({ state: ok.state, cookie: ok.cookie })
    const replay = await cb({ state: ok.state, cookie: ok.cookie })
    const forged = await cb({ state: 'x.y', cookie: 'x.y' })
    for (const res of [linked, replay, forged]) expect(res.headers.get('set-cookie')).toMatch(/Max-Age=0/i)
  })
})

describe('start-flow rate limit', () => {
  it('the 11th start in a minute for one user is 429 with a Hebrew private message; another user is unaffected', async () => {
    const statuses = []
    for (let i = 0; i < 11; i += 1) statuses.push((await post()).status)
    expect(statuses.slice(0, 10).every((s) => s === 200)).toBe(true)
    expect(statuses[10]).toBe(429)
    const limited = await post()
    expect(limited.headers.get('cache-control')).toBe('private, no-store')
    expect((await limited.json()).error).toMatch(/נסו שוב/)
    const bob = await User.create({ name: 'B', email: `bob-${Date.now()}@example.org`, password: 'x', role: 'user' })
    getServerSessionMock.mockResolvedValue(session(bob))
    expect((await post()).status).toBe(200)
  })
})

describe('unlink + relink', () => {
  it('after unlink the same GitHub account can be linked again and a different GitHub account can replace it', async () => {
    const first = await start()
    expect(reasonOf(await cb(first))).toMatchObject({ github: 'linked' })
    expect(await (await unlink(new Request(`${BASE}/api/user/github`, { method: 'DELETE', headers: { origin: BASE } }))).json()).toMatchObject({ wasLinked: true })
    expect((await User.findById(alice._id).lean()).githubId).toBeUndefined()

    const again = await start()
    expect(reasonOf(await cb(again))).toMatchObject({ github: 'linked' })
    expect((await User.findById(alice._id).lean()).githubId).toBe(9001)

    await unlink(new Request(`${BASE}/api/user/github`, { method: 'DELETE', headers: { origin: BASE } }))
    ghUser = { id: 9002, login: 'octo-other' }
    const other = await start()
    expect(reasonOf(await cb(other))).toMatchObject({ github: 'linked' })
    expect((await User.findById(alice._id).lean()).githubId).toBe(9002)
  })

  it('while linked to one GitHub id, a flow for another id is refused and the original link is kept', async () => {
    expect(reasonOf(await cb(await start()))).toMatchObject({ github: 'linked' })
    ghUser = { id: 9002, login: 'octo-other' }
    expect(reasonOf(await cb(await start()))).toMatchObject({ github: 'error', reason: 'other_linked' })
    expect((await User.findById(alice._id).lean()).githubId).toBe(9001)
  })
})
