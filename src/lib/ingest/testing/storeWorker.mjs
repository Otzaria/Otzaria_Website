// תהליך עבודה לבדיקת מקביליות מול Mongo אמיתי: node storeWorker.mjs <uri> <dbName> <scenario> <startAtMs> <json-args>
// כל התהליכים ממתינים לאותו startAt ורצים בו-זמנית. הפלט: שורת JSON אחת ב-stdout.
import mongoose from 'mongoose'
import { liveCfg } from '../testFixtures.js'
import { createMongoStore } from '../store.mongo.js'

const [uri, dbName, scenario, startAt, rawArgs] = process.argv.slice(2)
const args = JSON.parse(rawArgs || '{}')
const client = await mongoose.mongo.MongoClient.connect(uri)
const store = createMongoStore(client.db(dbName))
const LEASE = 600_000
const op = (opKey) => ({ opKey, supersedeKey: `s:${opKey}`, type: 'add_item', project: 'issues', content: { nodeId: 'I_x' }, fields: { status: { optionName: 'x' } }, reason: 't' })
while (Date.now() < Number(startAt)) await new Promise((r) => setTimeout(r, 1))

const result = {}
if (scenario === 'reserve') {
  Object.assign(result, await store.reserveWrite(liveCfg(), args.now, `I_${process.pid}`))
} else if (scenario === 'delivery') {
  result.status = (await store.claimDelivery(args.id, 'digest', Date.now(), 60_000)).status
} else if (scenario === 'inbox') {
  result.claimed = []
  for (;;) {
    const got = await store.inboxClaim(Date.now(), 10, LEASE)
    if (!got.length) break
    for (const e of got) { result.claimed.push(e.id); await store.inboxAck(e.id) }
  }
} else if (scenario === 'ops') {
  result.claimed = []
  for (;;) {
    const o = await store.claimOp(Date.now(), LEASE)
    if (!o) break
    result.claimed.push(o.opKey)
    await store.ackOp(o.opKey, Date.now())
  }
} else if (scenario === 'enqueue-claim') {
  // כולם מכניסים את אותם opKeys באותו זמן ותובעים; בלי ack (פעולה שהושלמה מותר לתכנן מחדש, וזה לא הנושא כאן)
  result.statuses = {}
  result.claimed = []
  for (const key of args.keys) {
    result.statuses[key] = (await store.enqueueOp(op(key), Date.now())).status
    for (;;) {
      const o = await store.claimOp(Date.now(), LEASE)
      if (!o) break
      result.claimed.push(o.opKey)
    }
  }
} else if (scenario === 'put-item') {
  result.wins = []
  for (const id of args.ids) {
    if (await store.putItem({ projectKey: 'issues', nodeId: id, repoNodeId: 'R_1', number: 1, phase: 'queued', by: process.pid }, { expectV: 0 })) result.wins.push(id)
  }
} else throw new Error(`unknown scenario ${scenario}`)
console.log(JSON.stringify(result))
await client.close()
