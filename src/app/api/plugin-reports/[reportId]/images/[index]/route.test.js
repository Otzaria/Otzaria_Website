// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import mongoose from 'mongoose'

const auth = vi.hoisted(() => ({ session: null }))
vi.mock('next-auth', () => ({ getServerSession: async () => auth.session }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/lib/db', () => ({ default: async () => {} }))

import { startMongo } from '@/lib/corrections/testing/mongo'
import PluginReport from '@/models/PluginReport'
import Plugin from '@/models/Plugin'
import User from '@/models/User'
import { saveFileToGridFS } from '@/lib/gridfs-service'
import { ANIMATED_GIF } from '@/lib/app-reports/testing/gif-fixtures'
import { GET } from './route'

const oid = () => new mongoose.Types.ObjectId()
const ids = { owner: oid(), admin: oid(), pluginAdmin: oid(), stranger: oid(), plugin: oid(), otherPlugin: oid() }
const reportId = 'web-abc/ד?x'
const call = (id = reportId, index = '0') => GET(
  new Request(`http://localhost/api/plugin-reports/${encodeURIComponent(id)}/images/${index}`),
  { params: Promise.resolve({ reportId: id, index }) },
)
const login = (id) => { auth.session = id ? { user: { id: String(id) } } : null }

describe('GET /api/plugin-reports/[reportId]/images/[index]', () => {
  let mongo
  beforeAll(async () => { mongo = await startMongo() }, 60000)
  afterAll(async () => { if (mongo && !mongo.skip) await mongo.stop() })
  beforeEach(async ({ skip }) => {
    if (mongo.skip) return skip(mongo.skip)
    vi.stubEnv('NEXTAUTH_URL', 'https://otzaria.test')
    await mongo.reset()
    await mongoose.connection.db.collection('uploads.files').deleteMany({})
    await User.collection.insertMany([
      { _id: ids.owner, name: 'owner', email: 'o@x.co', role: 'user' },
      { _id: ids.admin, name: 'admin', email: 'a@x.co', role: 'admin' },
      { _id: ids.pluginAdmin, name: 'padmin', email: 'p@x.co', role: 'admin_plugins' },
      { _id: ids.stranger, name: 'stranger', email: 's@x.co', role: 'user' },
    ])
    await Plugin.collection.insertMany([
      { _id: ids.plugin, name: 'p', slug: 'p', authorId: ids.owner },
      { _id: ids.otherPlugin, name: 'q', slug: 'q', authorId: ids.stranger },
    ])
    const saved = await saveFileToGridFS(ANIMATED_GIF, 'x.gif', 'image/gif', {})
    await PluginReport.collection.insertMany([
      { reportId, pluginId: ids.plugin, details: 'd', images: [{ gridfsId: saved.gridfsId, size: ANIMATED_GIF.length, mimeType: 'image/gif', fileName: 'a.gif' }] },
      { reportId: 'no-plugin', pluginId: null, details: 'd', images: [{ gridfsId: saved.gridfsId, size: 1, mimeType: 'image/gif', fileName: 'a.gif' }] },
    ])
    login(null)
  })

  test('משתמש לא מחובר מופנה להתחברות וחוזר לאותה תמונה', async () => {
    const response = await call()
    expect(response.status).toBe(302)
    const location = new URL(response.headers.get('location'))
    expect(location.origin).toBe('https://otzaria.test')
    expect(location.pathname).toBe('/auth/login')
    expect(location.searchParams.get('callbackUrl')).toBe(`/api/plugin-reports/${encodeURIComponent(reportId)}/images/0`)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
  })

  test.each([['owner'], ['admin'], ['pluginAdmin']])('%s מקבל את התמונה עם כותרות אבטחה', async (who) => {
    login(ids[who])
    const response = await call()
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/gif')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox")
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('content-disposition')).toBe('inline; filename="image-1.gif"')
    expect(Buffer.from(await response.arrayBuffer()).equals(ANIMATED_GIF)).toBe(true)
  })

  test('משתמש זר, ובעל תוסף אחר — 404 (לא חושפים קיום)', async () => {
    login(ids.stranger)
    expect((await call()).status).toBe(404)
  })

  test('דיווח בלי תוסף מקושר נגיש למנהל בלבד', async () => {
    login(ids.owner)
    expect((await call('no-plugin')).status).toBe(404)
    login(ids.admin)
    expect((await call('no-plugin')).status).toBe(200)
  })

  test('אינדקס לא קיים, שלילי או לא מספרי; דיווח לא קיים — 404', async () => {
    login(ids.admin)
    for (const index of ['1', '-1', 'abc', '1.5']) expect((await call(reportId, index)).status).toBe(404)
    expect((await call('missing')).status).toBe(404)
  })

  test('סשן של משתמש שנמחק — 401', async () => {
    login(oid())
    expect((await call()).status).toBe(401)
  })
})
