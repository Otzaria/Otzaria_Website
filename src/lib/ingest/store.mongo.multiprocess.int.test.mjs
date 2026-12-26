// אחסון הקליטה מול MongoDB אמיתי ובכמה תהליכים במקביל (ולא מול fakeMongo): מסירה, תיבה, תור פעולות והכנסת פריט.
// כל תרחיש רץ ב-WORKERS תהליכי node נפרדים שמתחילים באותה שנייה; בלי בינארי של mongod הבדיקות אינן מוגדרות.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createMongoStore } from './store.mongo.js'
import { startRealMongo } from './testing/realMongo.js'

const WORKERS = 6
const worker = fileURLToPath(new URL('./testing/storeWorker.mjs', import.meta.url))
const real = await startRealMongo()
let dbCounter = 0

function runWorkers(dbName, scenario, argsPerWorker) {
  const startAt = Date.now() + 1500
  return Promise.all(Array.from({ length: WORKERS }, (_, i) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [worker, real.uri, dbName, scenario, String(startAt), JSON.stringify(argsPerWorker(i))], { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''; let err = ''
    child.stdout.on('data', (d) => { out += d }); child.stderr.on('data', (d) => { err += d })
    child.on('exit', (code) => (code === 0 ? resolve(JSON.parse(out.trim().split('\n').pop())) : reject(new Error(`worker ${i} exit ${code}: ${err}`))))
  })))
}

if (real) {
  test.after(() => real.stop())

  test(`[mongo אמיתי, ${WORKERS} תהליכים] תקציב כתיבה: מקום אחד בלבד בכל מרווח`, async () => {
    const dbName = `mp${dbCounter++}`
    const now = Date.now()
    const results = await runWorkers(dbName, 'reserve', () => ({ now }))
    assert.equal(results.filter((r) => r.ok).length, 1)
    assert.ok(results.filter((r) => !r.ok).every((r) => r.reason === 'spacing'))
  })

  test(`[mongo אמיתי, ${WORKERS} תהליכים] אותה מסירה נתבעת בידי תהליך אחד בלבד`, async () => {
    const dbName = `mp${dbCounter++}`
    for (let round = 0; round < 5; round++) {
      const results = await runWorkers(dbName, 'delivery', () => ({ id: `delivery-${round}` }))
      assert.equal(results.filter((r) => r.status === 'new').length, 1, `round ${round}: ${JSON.stringify(results)}`)
      assert.equal(results.filter((r) => r.status === 'duplicate').length, WORKERS - 1)
    }
  })

  test(`[mongo אמיתי, ${WORKERS} תהליכים] תיבה: כל אירוע מטופל בדיוק פעם אחת, בלי אובדן`, async () => {
    const dbName = `mp${dbCounter++}`
    const store = createMongoStore(real.db(dbName))
    await store.ensureIndexes()
    const ids = Array.from({ length: 300 }, (_, i) => `e${String(i).padStart(3, '0')}`)
    for (const [i, id] of ids.entries()) await store.inboxPut({ id, receivedAt: i, event: 'issues' })
    const results = await runWorkers(dbName, 'inbox', () => ({}))
    const all = results.flatMap((r) => r.claimed)
    assert.equal(all.length, ids.length, 'no event handled twice')
    assert.deepEqual([...new Set(all)].sort(), ids)
    assert.ok(results.filter((r) => r.claimed.length > 0).length > 1, 'work was actually shared between processes')
    assert.equal((await store.listInbox()).length, 0)
  })

  test(`[mongo אמיתי, ${WORKERS} תהליכים] תור פעולות: כל פעולה מבוצעת בדיוק פעם אחת, בסדר seq`, async () => {
    const dbName = `mp${dbCounter++}`
    const store = createMongoStore(real.db(dbName))
    await store.ensureIndexes()
    const keys = Array.from({ length: 300 }, (_, i) => `op${String(i).padStart(3, '0')}`)
    for (const k of keys) await store.enqueueOp({ opKey: k, supersedeKey: `s:${k}`, type: 'add_item', project: 'issues', content: { nodeId: 'I_x' }, fields: { status: { optionName: 'x' } }, reason: 't' }, Date.now())
    const results = await runWorkers(dbName, 'ops', () => ({}))
    const all = results.flatMap((r) => r.claimed)
    assert.equal(all.length, keys.length, 'no op executed twice')
    assert.deepEqual([...new Set(all)].sort(), keys)
    assert.equal(await store.countOps('done'), keys.length)
  })

  test(`[mongo אמיתי, ${WORKERS} תהליכים] אותה פעולה מוכנסת במקביל מכל התהליכים: מבוצעת פעם אחת`, async () => {
    const dbName = `mp${dbCounter++}`
    const store = createMongoStore(real.db(dbName))
    await store.ensureIndexes()
    const keys = Array.from({ length: 40 }, (_, i) => `race${i}`)
    const results = await runWorkers(dbName, 'enqueue-claim', () => ({ keys }))
    const claims = new Map()
    for (const k of results.flatMap((r) => r.claimed)) claims.set(k, (claims.get(k) ?? 0) + 1)
    const doubled = [...claims].filter(([, n]) => n > 1)
    assert.deepEqual(doubled, [], 'an op that was enqueued concurrently must not be claimed twice')
    assert.equal(claims.size, keys.length)
    const enqueued = keys.filter((k) => results.filter((r) => r.statuses[k] === 'enqueued').length > 1)
    assert.deepEqual(enqueued, [], 'more than one process reported "enqueued" for the same opKey')
  })

  test(`[mongo אמיתי, ${WORKERS} תהליכים] הכנסת אותו פריט (expectV 0): מנצח אחד בלבד`, async () => {
    const dbName = `mp${dbCounter++}`
    const ids = Array.from({ length: 50 }, (_, i) => `I_${i}`)
    const results = await runWorkers(dbName, 'put-item', () => ({ ids }))
    const wins = new Map()
    for (const id of results.flatMap((r) => r.wins)) wins.set(id, (wins.get(id) ?? 0) + 1)
    assert.equal(wins.size, ids.length)
    assert.deepEqual([...wins].filter(([, n]) => n !== 1), [])
  })
}
