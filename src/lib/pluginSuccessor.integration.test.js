// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Plugin from '@/models/Plugin'
import { startMongo } from '@/lib/corrections/testing/mongo.js'
import { getListedPluginFilter } from '@/lib/pluginStore'
import { buildPluginDetailPayload } from '@/lib/pluginDetail'

vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => ({ user: { id: 'admin', role: 'admin_plugins' } })) }))
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }))
vi.mock('@/lib/db', () => ({ default: vi.fn() }))
vi.mock('@/lib/pluginSearchIndex', () => ({ invalidatePluginSearchIndex: vi.fn() }))
vi.mock('@/lib/cacheTags', () => ({ CACHE_TAGS: { PLUGINS_PUBLIC: 'plugins' }, revalidateNow: vi.fn() }))
import { PUT } from '@/app/api/admin/plugins/[id]/successor/route'

let db
let a, b, c
beforeAll(async () => { db = await startMongo() }, 120000)
afterAll(async () => { if (db && !db.skip) await db.stop() })
beforeEach(async (ctx) => {
  if (db.skip) return ctx.skip()
  vi.restoreAllMocks()
  await db.reset()
  // Native inserts deliberately also cover legacy records without supersededBy.
  const ids = await Plugin.collection.insertMany(['a', 'b', 'c'].map(name => ({
    name, slug: name, version: '1.0.0', pluginUid: `org.example.${name}`,
    isApproved: true, isHidden: false
  })))
  ;[a, b, c] = Object.values(ids.insertedIds)
})
const set = (id, successor) => PUT(new Request('http://localhost', {
  method: 'PUT', body: JSON.stringify({ successor: successor === null ? null : String(successor) })
}), { params: Promise.resolve({ id: String(id) }) })
const listed = async () => (await Plugin.find(await getListedPluginFilter()).lean()).map(p => String(p._id))
const detail = async () => buildPluginDetailPayload(await Plugin.findById(a).lean(), String(a), null)

describe('successor lifecycle on standalone MongoDB', () => {
  it.each(['isSuspended', 'isHidden', 'isApproved', 'deleted'])('restores the predecessor when successor becomes %s, without a broken redirect', async (state) => {
    expect((await set(a, b)).status).toBe(200)
    expect(await listed()).not.toContain(String(a))
    expect((await detail()).supersededBy.id).toBe(String(b))
    if (state === 'deleted') await Plugin.deleteOne({ _id: b })
    else await Plugin.updateOne({ _id: b }, { $set: { [state]: state !== 'isApproved' } })
    expect(await listed()).toContain(String(a))
    expect((await detail()).supersededBy).toBeUndefined()
    expect((await detail()).downloadUrl).toBe(`/api/plugins/${a}/download`)
    if (state !== 'deleted') {
      await Plugin.updateOne({ _id: b }, { $set: { [state]: state === 'isApproved' } })
      expect(await listed()).not.toContain(String(a))
      expect((await detail()).supersededBy.id).toBe(String(b))
    }
  })

  it('fails open for an interrupted chain/cycle and retains normal downloads', async () => {
    await Plugin.updateOne({ _id: a }, { $set: { supersededBy: b } })
    await Plugin.updateOne({ _id: b }, { $set: { supersededBy: a } })
    expect(await listed()).toEqual(expect.arrayContaining([String(a), String(b)]))
    expect((await detail()).supersededBy).toBeUndefined()
  })

  it('rejects existing chains and permits clearing links', async () => {
    expect((await set(a, b)).status).toBe(200)
    expect((await set(b, c)).status).toBe(400)
    expect((await set(c, a)).status).toBe(400)
    expect((await set(a, null)).status).toBe(200)
    expect(await listed()).toContain(String(a))
  })

  it.each([['chain', 0], ['chain', 1], ['cycle', 0], ['cycle', 1]])('reconciles concurrent %s writes with request %s completing first', async (kind, first) => {
    const update = Plugin.updateOne.bind(Plugin)
    let arrived = 0
    let bothArrived
    const preflight = new Promise(resolve => { bothArrived = resolve })
    let written = 0
    let bothWritten
    const barrier = new Promise(resolve => { bothWritten = resolve })
    const releases = []
    const gates = [0, 1].map(i => new Promise(resolve => { releases[i] = resolve }))
    vi.spyOn(Plugin, 'updateOne').mockImplementation(async (filter, change, ...args) => {
      const linkWrite = change.$set?.supersededBy && !filter.supersededBy
      if (linkWrite) {
        if (++arrived === 2) bothArrived()
        await preflight
      }
      const result = await update(filter, change, ...args)
      if (linkWrite) {
        if (++written === 2) bothWritten()
        await gates[String(filter._id) === String(a) ? 0 : 1]
      }
      return result
    })
    const requests = [set(a, b), set(b, kind === 'cycle' ? a : c)]
    await barrier
    releases[first]()
    await requests[first]
    releases[1 - first]()
    const responses = await Promise.all(requests)
    expect(responses.every(r => [200, 409].includes(r.status))).toBe(true)
    const plugins = await Plugin.find().lean()
    for (const source of plugins.filter(p => p.supersededBy)) {
      const target = plugins.find(p => String(p._id) === String(source.supersededBy))
      expect(target.supersededBy ?? null).toBeNull()
    }
  })
})
