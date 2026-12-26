import { reservationDecision } from './writeReservation.js'
/**
 * מימוש Mongo של ממשק האחסון (ראו store.memory.js לחוזה). מקבל `db` של דרייבר mongodb (או `mongoose.connection.db`),
 * לא מייבא mongoose, ולכן נבדק בלי מסד נתונים אמיתי מול fakeMongo.js (אותה סוויטת חוזה כמו המימוש בזיכרון).
 *
 * עקרונות: `_id` הוא המפתח הטבעי בכל אוסף (nodeId, מזהה מסירה, opKey...) ולכן ייחודיות נאכפת על ידי Mongo ולא על ידי
 * קוד. מעברי מצב במסירות ובתור הם עדכונים מותנים (compare-and-set), לא קריאה-ואז-כתיבה. אין שימוש ב-doc.save().
 * אינדקסים נוספים (ensureIndexes): ingest_items {repoNodeId, number}, ingest_ops {status, retryAt, seq},
 * ingest_writes {at}, ingest_deliveries {expiresAt}, ingest_audit {at}, {seq} (TTL לא נדרש: purge* מופעלים מהמשימה הלילית).
 */

const DUP = 11000
const isDup = (e) => e?.code === DUP
const COLS = ['deliveries', 'inbox', 'repos', 'items', 'lineage', 'tombstones', 'cursors', 'ops', 'writes', 'state', 'audit']
const stripId = (d) => (d ? d : null)
/** דרייבר 6 מחזיר את המסמך; דרייבר 4/5 מחזיר {value, ok}. */
const docOf = (r) => (r && typeof r === 'object' && 'ok' in r && 'value' in r ? r.value : r) ?? null

export function createMongoStore(db, { prefix = 'ingest_' } = {}) {
  const c = Object.fromEntries(COLS.map((n) => [n, db.collection(`${prefix}${n}`)]))
  const dueFilter = (now) => ({ $or: [{ status: 'pending', retryAt: { $lte: now } }, { status: 'in_progress', leaseUntil: { $lte: now } }] })
  const nextSeq = async (name) => docOf(await c.state.findOneAndUpdate({ _id: name }, { $inc: { value: 1 } }, { upsert: true, returnDocument: 'after' })).value

  return {
    kind: 'mongo',

    async ensureIndexes() {
      await c.items.createIndex({ repoNodeId: 1, number: 1 })
      await c.ops.createIndex({ status: 1, retryAt: 1, seq: 1 })
      await c.ops.createIndex({ supersedeKey: 1, status: 1 })
      await c.writes.createIndex({ at: 1 })
      await c.writes.createIndex({ itemNodeId: 1, at: 1 })
      await c.deliveries.createIndex({ expiresAt: 1 })
      await c.audit.createIndex({ at: 1 })
      await c.audit.createIndex({ seq: -1 })
      await c.lineage.createIndex({ fromNodeId: 1 })
      await c.lineage.createIndex({ toNodeId: 1 })
    },

    async claimDelivery(id, digest, now, leaseMs) {
      try {
        await c.deliveries.insertOne({ _id: id, hash: digest, state: 'claimed', claimedAt: now, expiresAt: now + 7 * 24 * 3600 * 1000 })
        return { status: 'new' }
      } catch (e) { if (!isDup(e)) throw e }
      const d = await c.deliveries.findOne({ _id: id })
      if (!d) return { status: 'duplicate' }
      if (d.hash !== digest) return { status: 'conflict' }
      if (d.state === 'received' || d.state === 'processed') return { status: 'duplicate' }
      if (d.state === 'claimed' && d.claimedAt + leaseMs > now) return { status: 'duplicate' }
      const r = await c.deliveries.updateOne({ _id: id, state: d.state, claimedAt: d.claimedAt }, { $set: { state: 'claimed', claimedAt: now } })
      return { status: r.matchedCount === 1 ? 'retry' : 'duplicate' }
    },
    async markDelivery(id, state, now) { await c.deliveries.updateOne({ _id: id }, { $set: { state, updatedAt: now } }) },
    async purgeDeliveries(now) { return (await c.deliveries.deleteMany({ expiresAt: { $lte: now } })).deletedCount ?? 0 },

    async inboxPut(entry) {
      try { await c.inbox.insertOne({ ...entry, _id: entry.id, status: 'pending', attempts: 0, retryAt: 0 }) } catch (e) { if (!isDup(e)) throw e }
    },
    async inboxClaim(now, n, leaseMs) {
      const out = []
      for (let i = 0; i < n; i++) {
        const d = docOf(await c.inbox.findOneAndUpdate(dueFilter(now), { $set: { status: 'in_progress', leaseUntil: now + leaseMs }, $inc: { attempts: 1 } }, { sort: { receivedAt: 1 }, returnDocument: 'after' }))
        if (!d) break
        out.push(d)
      }
      return out
    },
    async inboxAck(id) { await c.inbox.deleteOne({ _id: id }) },
    async inboxFail(id, { now, retryAt, error, dead }) {
      const set = { error: String(error ?? '').slice(0, 500), failedAt: now, ...(dead ? { status: 'dead' } : { status: 'pending', retryAt: retryAt ?? now }) }
      await c.inbox.updateOne({ _id: id }, { $set: set })
    },
    async listInbox({ status } = {}) { return c.inbox.find(status ? { status } : {}).sort({ receivedAt: 1 }).toArray() },

    async getRepo(nodeId) { return stripId(await c.repos.findOne({ _id: nodeId })) },
    async putRepo(rec) { await c.repos.replaceOne({ _id: rec.nodeId }, { ...rec, _id: rec.nodeId }, { upsert: true }) },
    async listRepos() { return c.repos.find({}).toArray() },

    async getItem(projectKey, nodeId) { return stripId(await c.items.findOne({ _id: `${projectKey}:${nodeId}` })) },
    async putItem(rec, { expectV } = {}) {
      const _id = `${rec.projectKey}:${rec.nodeId}`
      const { v: _v, _id: _i, ...rest } = rec
      if (expectV === undefined) { await c.items.updateOne({ _id }, { $set: rest, $inc: { v: 1 } }, { upsert: true }); return true }
      if (expectV === 0) {
        try { await c.items.insertOne({ ...rest, _id, v: 1 }); return true } catch (e) { if (isDup(e)) return false; throw e }
      }
      const r = await c.items.updateOne({ _id, v: expectV }, { $set: rest, $inc: { v: 1 } })
      return r.matchedCount === 1
    },
    async listItems(projectKey) { return c.items.find({ projectKey }).toArray() },
    async findItemsByRepoNumber(repoNodeId, number) { return c.items.find({ repoNodeId, number }).toArray() },

    async putLineage(l) { await c.lineage.updateOne({ _id: `${l.fromNodeId}>${l.toNodeId}` }, { $setOnInsert: { ...l } }, { upsert: true }) },
    async getLineageFrom(nodeId) { return c.lineage.find({ fromNodeId: nodeId }).toArray() },
    async getLineageTo(nodeId) { return c.lineage.find({ toNodeId: nodeId }).toArray() },

    async putTombstone(projectKey, nodeId, t) { await c.tombstones.replaceOne({ _id: `${projectKey}:${nodeId}` }, { ...t, _id: `${projectKey}:${nodeId}` }, { upsert: true }) },
    async getTombstone(projectKey, nodeId, now) {
      const t = await c.tombstones.findOne({ _id: `${projectKey}:${nodeId}` })
      return t && t.until > now ? t : null
    },

    async getCursor(name) { return (await c.cursors.findOne({ _id: name }))?.value ?? null },
    async putCursor(name, value, now) { await c.cursors.replaceOne({ _id: name }, { _id: name, value, updatedAt: now }, { upsert: true }) },

    async enqueueOp(op, now) {
      // אטומי בין תהליכים: אין "בדוק ואז כתוב" על אותו opKey. הכנסה חדשה = insertOne (ייחודיות _id), תכנון מחדש של פעולה
      // שהושלמה = replaceOne מותנה ב-status:'done'. מי שהפסיד במרוץ קורא את המצב מחדש (pending/in_progress = duplicate).
      for (let attempt = 0; attempt < 3; attempt++) {
        const same = await c.ops.findOne({ _id: op.opKey })
        const pending = await c.ops.findOne({ status: 'pending', supersedeKey: op.supersedeKey })
        if (pending) {
          if (Object.entries(op.fields).every(([key, value]) => JSON.stringify(pending.fields[key]) === JSON.stringify(value))) return { status: 'duplicate' }
          const r = await c.ops.updateOne({ _id: pending._id, status: 'pending', revision: pending.revision ?? { $exists: false } }, { $inc: { revision: 1 }, $set: { stepsDone: (pending.stepsDone ?? []).filter((step) => !Object.keys(op.fields).some((key) => step === `field:${key}` && JSON.stringify(pending.fields[key]) !== JSON.stringify(op.fields[key]))), fields: { ...pending.fields, ...op.fields }, reason: op.reason } })
          if (r.matchedCount === 1) return { status: 'merged' }
          continue
        }
        if (same?.status === 'in_progress' && !Object.entries(op.fields).every(([key, value]) => JSON.stringify(same.fields[key]) === JSON.stringify(value))) {
          op = { ...op, opKey: `${op.opKey}:after:${same.seq}` }
          continue
        }
        if (same?.status === 'pending' || same?.status === 'in_progress') return { status: 'duplicate' }
        if (same?.status === 'dead') return { status: 'dead_letter_exists' }
        const doc = { ...op, _id: op.opKey, seq: await nextSeq('opSeq'), status: 'pending', retryAt: 0, attempts: 0, stepsDone: [], createdAt: now }
        if (!same) {
          try { await c.ops.insertOne(doc); return { status: 'enqueued' } } catch (e) { if (!isDup(e)) throw e }
        } else if ((await c.ops.replaceOne({ _id: op.opKey, status: 'done' }, doc)).matchedCount === 1) {
          return { status: 'enqueued' }
        }
      }
      return { status: 'duplicate' }
    },
    async claimOp(now, leaseMs) {
      return docOf(await c.ops.findOneAndUpdate(dueFilter(now), { $set: { status: 'in_progress', leaseUntil: now + leaseMs }, $inc: { attempts: 1 } }, { sort: { seq: 1 }, returnDocument: 'after' }))
    },
    async markOpStep(opKey, step) { await c.ops.updateOne({ _id: opKey }, { $addToSet: { stepsDone: step } }) },
    async ackOp(opKey, now) { await c.ops.updateOne({ _id: opKey }, { $set: { status: 'done', doneAt: now } }) },
    async nackOp(opKey, { now, retryAt, error, failures }) { await c.ops.updateOne({ _id: opKey }, { $set: { status: 'pending', retryAt, error: String(error ?? '').slice(0, 500), failedAt: now, ...(failures !== undefined ? { failures } : {}) } }) },
    async releaseOp(opKey, { retryAt }) { await c.ops.updateOne({ _id: opKey }, { $set: { status: 'pending', retryAt } }) },
    async deadLetterOp(opKey, error, now) { await c.ops.updateOne({ _id: opKey }, { $set: { status: 'dead', error: String(error ?? '').slice(0, 500), failedAt: now } }) },
    async listOps({ status } = {}) { return c.ops.find(status ? { status } : {}).sort({ seq: 1 }).toArray() },
    async countOps(status) { return c.ops.countDocuments({ status }) },

    async reserveWrite(cfg, now, nodeId) {
      const _id = 'writeReservations'
      for (let attempt = 0; attempt < 20; attempt++) {
        let current = await c.state.findOne({ _id })
        if (!current) {
          const history = await c.writes.find({ at: { $gte: now - 86400000 } }).toArray()
          try { await c.state.insertOne({ _id, revision: 0, history }) } catch (e) { if (!isDup(e)) throw e }
          current = await c.state.findOne({ _id })
        }
        const result = reservationDecision(current.history, cfg, now, nodeId)
        if (!result.ok) return result
        const r = await c.state.updateOne({ _id, revision: current.revision }, { $set: { history: result.history }, $inc: { revision: 1 } })
        if (r.matchedCount === 1) return { ok: true, waitMs: 0, reason: null }
      }
      return { ok: false, waitMs: 1000, reason: 'budget_busy' }
    },
    async recordWrite(w) { await c.writes.insertOne({ ...w }) },
    async countWrites(since) { return c.writes.countDocuments({ at: { $gte: since } }) },
    async lastWriteAt() { return (await c.writes.find({}).sort({ at: -1 }).limit(1).toArray())[0]?.at ?? 0 },
    async countItemWrites(nodeId, since) { return c.writes.countDocuments({ itemNodeId: nodeId, at: { $gte: since } }) },
    async purgeWrites(before) { return (await c.writes.deleteMany({ at: { $lt: before } })).deletedCount ?? 0 },

    async getState(name) { return (await c.state.findOne({ _id: `s:${name}` }))?.value ?? null },
    async putState(name, value) { await c.state.replaceOne({ _id: `s:${name}` }, { _id: `s:${name}`, value }, { upsert: true }) },

    async appendAudit(entry) { await c.audit.insertOne({ ...entry, seq: await nextSeq('auditSeq') }) },
    async purgeAudit(before) { return (await c.audit.deleteMany({ at: { $lt: before } })).deletedCount ?? 0 },
    async listAudit({ limit = 100 } = {}) { return (await c.audit.find({}).sort({ seq: -1 }).limit(limit).toArray()).reverse() },
  }
}
