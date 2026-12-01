/**
 * Cross-process claims for write requests. Only a hash of the scoped key and normalized input is stored,
 * alongside the sanitized API response. A crash leaves a pending claim: it never expires automatically,
 * because GitHub may have accepted the mutation. An operator must verify GitHub before clearing it.
 * Successful responses are retained for ten minutes; uncertain failures remain until verified; this is a bounded retry window, not exactly-once delivery.
 */
import { createHash } from 'node:crypto'

const hash = (s) => createHash('sha256').update(s).digest('hex')
const conflict = (error, message) => ({ status: 409, body: { ok: false, error, message } })

export function createMongoIdempotencyStore({ getCollection, ttlMs = 10 * 60_000, now = Date.now }) {
  let ready
  async function collection() {
    const c = await getCollection()
    ready ??= c.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }).catch((error) => { ready = null; throw error })
    await ready
    return c
  }
  return {
    async run(key, fingerprint, perform) {
      const c = await collection()
      const _id = hash(key)
      const inputHash = hash(fingerprint)
      // Never remove a pending claim, even if its caller disappeared or timed out.
      await c.deleteOne({ _id, expiresAt: { $lte: new Date(now()) }, response: { $exists: true } })
      try {
        await c.insertOne({ _id, inputHash, createdAt: new Date(now()) })
      } catch (error) {
        if (error?.code !== 11000) throw error
        const previous = await c.findOne({ _id })
        if (!previous || previous.inputHash !== inputHash) return conflict('idempotency_conflict', 'מפתח הבקשה כבר שימש לפעולה אחרת. שלחו בקשה חדשה.')
        if (!previous.response) return conflict('action_in_progress', 'הפעולה עדיין בביצוע או שתוצאתה אינה ידועה. בדקו ב-GitHub לפני ניסיון חדש.')
        return { status: previous.response.status, body: { ...previous.response.body, replay: true } }
      }
      let response
      try { response = await perform() } catch {
        response = { status: 502, body: { ok: false, error: 'execution_unknown', message: 'לא ניתן לאמת אם הפעולה הושלמה. בדקו ב-GitHub לפני ניסיון חדש.' } }
      }
      const saved = response.status < 500 && !response.body?.uncertain ? { response, expiresAt: new Date(now() + ttlMs) } : { response }
      const update = await c.updateOne({ _id, inputHash }, { $set: saved })
      if (update.matchedCount !== 1) throw new Error('Lost action claim; verify GitHub before retrying')
      return response
    },
  }
}
