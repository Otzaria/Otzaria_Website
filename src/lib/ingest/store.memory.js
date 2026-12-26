import { reservationDecision } from './writeReservation.js'
/**
 * ממשק האחסון של שירות הקליטה + מימוש בזיכרון (test double). המימוש האמיתי: store.mongo.js. שניהם עוברים את אותה סוויטת
 * חוזה (store.contract.test.mjs). השירות לא נשען על זיכרון תהליך: כל מצב (מסירות, תור, סמנים, יומן כתיבות, מפסק) כאן.
 *
 * כל הזמנים הם epoch milliseconds (מספרים), מועברים מבחוץ (`now`), כדי שהבדיקות יהיו דטרמיניסטיות.
 *
 * ממשק (כל השיטות async):
 *  מסירות webhook:   claimDelivery(id, digest, now, leaseMs) -> {status:'new'|'duplicate'|'conflict'|'retry'}, markDelivery(id, state, now), purgeDeliveries(now)
 *  תיבת נכנסים:      inboxPut(entry), inboxClaim(now, n, leaseMs), inboxAck(id), inboxFail(id, {now, retryAt, error, dead})
 *  רישום מאגרים:     getRepo(nodeId), putRepo(rec), listRepos()
 *  פריטים:           getItem(projectKey, nodeId), putItem(rec, {expectV}) -> bool, listItems(projectKey), findItemsByRepoNumber(repoNodeId, number)
 *  שושלת העברות:     putLineage({fromNodeId,toNodeId,at}), getLineageFrom(nodeId), getLineageTo(nodeId)
 *  מצבות:            putTombstone(projectKey, nodeId, {until, by}), getTombstone(projectKey, nodeId, now)
 *  סמנים:            getCursor(name), putCursor(name, value, now)
 *  תור כתיבות:       enqueueOp(op, now) -> {status:'enqueued'|'duplicate'|'merged'|'dead_letter_exists'}, claimOp(now, leaseMs), markOpStep(opKey, step),
 *                    ackOp(opKey, now), nackOp(opKey, {now, retryAt, error, failures}), releaseOp(opKey, {retryAt}), deadLetterOp(opKey, error, now), listOps({status}), countOps(status)
 *  יומן כתיבות:      recordWrite({at, projectKey, itemNodeId}), countWrites(since), lastWriteAt(), countItemWrites(nodeId, since), purgeWrites(before)
 *  מצב כללי:         getState(name), putState(name, value)  (מפסק מעגל, kill)
 *  ביקורת:           appendAudit(entry), listAudit({limit}), purgeAudit(before)
 */

const clone = (v) => (v == null ? v : structuredClone(v))

export function createMemoryStore() {
  const deliveries = new Map()
  const inbox = new Map()
  const repos = new Map()
  const items = new Map()
  const lineage = []
  const tombstones = new Map()
  const cursors = new Map()
  const ops = new Map()
  const writes = []
  let reservations = null
  const state = new Map()
  const audit = []
  let opSeq = 0
  let auditSeq = 0

  const itemId = (p, n) => `${p}:${n}`
  const opDue = (o, now) => (o.status === 'pending' && (o.retryAt ?? 0) <= now) || (o.status === 'in_progress' && (o.leaseUntil ?? 0) <= now)

  return {
    kind: 'memory',

    async claimDelivery(id, digest, now, leaseMs) {
      const d = deliveries.get(id)
      if (!d) { deliveries.set(id, { id, hash: digest, state: 'claimed', claimedAt: now, expiresAt: now + 7 * 24 * 3600 * 1000 }); return { status: 'new' } }
      if (d.hash !== digest) return { status: 'conflict' }
      if (d.state === 'received' || d.state === 'processed') return { status: 'duplicate' }
      if (d.state === 'claimed' && d.claimedAt + leaseMs > now) return { status: 'duplicate' }
      d.state = 'claimed'; d.claimedAt = now
      return { status: 'retry' }
    },
    async markDelivery(id, st, now) { const d = deliveries.get(id); if (d) { d.state = st; d.updatedAt = now } },
    async purgeDeliveries(now) { let n = 0; for (const [k, d] of deliveries) if (d.expiresAt <= now) { deliveries.delete(k); n++ } return n },

    async inboxPut(entry) { if (!inbox.has(entry.id)) inbox.set(entry.id, { ...clone(entry), status: 'pending', attempts: 0, retryAt: 0 }) },
    async inboxClaim(now, n, leaseMs) {
      const due = [...inbox.values()].filter((e) => opDue(e, now)).sort((a, b) => a.receivedAt - b.receivedAt).slice(0, n)
      for (const e of due) { e.status = 'in_progress'; e.leaseUntil = now + leaseMs; e.attempts += 1 }
      return due.map(clone)
    },
    async inboxAck(id) { inbox.delete(id) },
    async inboxFail(id, { now, retryAt, error, dead }) {
      const e = inbox.get(id)
      if (!e) return
      e.error = String(error ?? '').slice(0, 500)
      e.failedAt = now
      if (dead) { e.status = 'dead' } else { e.status = 'pending'; e.retryAt = retryAt ?? now }
    },
    async listInbox({ status } = {}) { return [...inbox.values()].filter((e) => !status || e.status === status).map(clone) },

    async getRepo(nodeId) { return clone(repos.get(nodeId) ?? null) },
    async putRepo(rec) { repos.set(rec.nodeId, clone(rec)) },
    async listRepos() { return [...repos.values()].map(clone) },

    async getItem(p, n) { return clone(items.get(itemId(p, n)) ?? null) },
    async putItem(rec, { expectV } = {}) {
      const id = itemId(rec.projectKey, rec.nodeId)
      const cur = items.get(id)
      if (expectV !== undefined && (cur?.v ?? 0) !== expectV) return false
      items.set(id, { ...clone(rec), v: (cur?.v ?? 0) + 1 })
      return true
    },
    async listItems(p) { return [...items.values()].filter((i) => i.projectKey === p).map(clone) },
    async findItemsByRepoNumber(repoNodeId, number) { return [...items.values()].filter((i) => i.repoNodeId === repoNodeId && i.number === number).map(clone) },

    async putLineage(l) {
      if (!lineage.some((x) => x.fromNodeId === l.fromNodeId && x.toNodeId === l.toNodeId)) lineage.push(clone(l))
    },
    async getLineageFrom(nodeId) { return lineage.filter((l) => l.fromNodeId === nodeId).map(clone) },
    async getLineageTo(nodeId) { return lineage.filter((l) => l.toNodeId === nodeId).map(clone) },

    async putTombstone(p, nodeId, t) { tombstones.set(itemId(p, nodeId), clone(t)) },
    async getTombstone(p, nodeId, now) {
      const t = tombstones.get(itemId(p, nodeId))
      return t && t.until > now ? clone(t) : null
    },

    async getCursor(name) { return clone(cursors.get(name)?.value ?? null) },
    async putCursor(name, value, now) { cursors.set(name, { value: clone(value), updatedAt: now }) },

    async enqueueOp(op, now) {
      let same = ops.get(op.opKey)
      const pending = [...ops.values()].find((o) => o.status === 'pending' && o.supersedeKey === op.supersedeKey)
      if (pending) {
        if (Object.entries(op.fields).every(([key, value]) => JSON.stringify(pending.fields[key]) === JSON.stringify(value))) return { status: 'duplicate' }
        pending.stepsDone = pending.stepsDone.filter((step) => !Object.keys(op.fields).some((key) => step === `field:${key}` && JSON.stringify(pending.fields[key]) !== JSON.stringify(op.fields[key])))
        pending.fields = { ...pending.fields, ...clone(op.fields) }
        pending.reason = op.reason
        return { status: 'merged' }
      }
      if (same) {
        if (same.status === 'in_progress') {
          if (Object.entries(op.fields).every(([key, value]) => JSON.stringify(same.fields[key]) === JSON.stringify(value))) return { status: 'duplicate' }
          op = { ...op, opKey: `${op.opKey}:after:${same.seq}` }
          same = ops.get(op.opKey)
          if (same?.status === 'pending' || same?.status === 'in_progress') return { status: 'duplicate' }
        }
        if (same?.status === 'dead') return { status: 'dead_letter_exists' }
      }
      ops.set(op.opKey, { ...clone(op), seq: ++opSeq, status: 'pending', retryAt: 0, attempts: 0, stepsDone: [], createdAt: now })
      return { status: 'enqueued' }
    },
    async claimOp(now, leaseMs) {
      const o = [...ops.values()].filter((x) => opDue(x, now)).sort((a, b) => a.seq - b.seq)[0]
      if (!o) return null
      o.status = 'in_progress'; o.leaseUntil = now + leaseMs; o.attempts += 1
      return clone(o)
    },
    async markOpStep(opKey, step) { const o = ops.get(opKey); if (o && !o.stepsDone.includes(step)) o.stepsDone.push(step) },
    async ackOp(opKey, now) { const o = ops.get(opKey); if (o) { o.status = 'done'; o.doneAt = now } },
    async nackOp(opKey, { now, retryAt, error, failures }) {
      const o = ops.get(opKey)
      if (o) { o.status = 'pending'; o.retryAt = retryAt; o.error = String(error ?? '').slice(0, 500); o.failedAt = now; if (failures !== undefined) o.failures = failures }
    },
    async releaseOp(opKey, { retryAt }) { const o = ops.get(opKey); if (o) { o.status = 'pending'; o.retryAt = retryAt } },
    async deadLetterOp(opKey, error, now) {
      const o = ops.get(opKey)
      if (o) { o.status = 'dead'; o.error = String(error ?? '').slice(0, 500); o.failedAt = now }
    },
    async listOps({ status } = {}) { return [...ops.values()].filter((o) => !status || o.status === status).sort((a, b) => a.seq - b.seq).map(clone) },
    async countOps(status) { return [...ops.values()].filter((o) => o.status === status).length },

    async reserveWrite(cfg, now, nodeId) {
      const result = reservationDecision(reservations ?? writes, cfg, now, nodeId)
      if (result.ok) reservations = result.history
      const { history: _history, ...budget } = result
      return budget
    },
    async recordWrite(w) { writes.push(clone(w)) },
    async countWrites(since) { return writes.filter((w) => w.at >= since).length },
    async lastWriteAt() { return writes.reduce((m, w) => Math.max(m, w.at), 0) },
    async countItemWrites(nodeId, since) { return writes.filter((w) => w.itemNodeId === nodeId && w.at >= since).length },
    async purgeWrites(before) { let n = 0; for (let i = writes.length - 1; i >= 0; i--) if (writes[i].at < before) { writes.splice(i, 1); n++ } return n },

    async getState(name) { return clone(state.get(name) ?? null) },
    async putState(name, value) { state.set(name, clone(value)) },

    async appendAudit(entry) { audit.push({ ...clone(entry), seq: ++auditSeq }) },
    async purgeAudit(before) { let n = 0; for (let i = audit.length - 1; i >= 0; i--) if (audit[i].at < before) { audit.splice(i, 1); n++ } return n },
    async listAudit({ limit = 100 } = {}) { return audit.slice(-limit).map(clone) },
  }
}
