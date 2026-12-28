/**
 * ממשק האחסון של אוטומציית אזור המפתחים (קליטת משימה, כללי הקצאה, מנוע ההתקדמות): רשומות לפי (מרחב, מפתח) עם גרסה,
 * הוספה-רק-אם-חסר וכתיבה-רק-אם-הגרסה-לא-השתנתה — שתי פעולות שהן אטומיות במסד (אינדקס ייחודי / עדכון מותנה), ולכן
 * נשמרות גם בין תהליכים ואחרי הפעלה מחדש. אין כאן Map של תהליך אחד כמקור אמת.
 *
 *   get(ns, key)                              → record | null           (רשומה שפג תוקפה — כאילו אינה קיימת)
 *   insertIfAbsent(ns, key, value, {ttlMs})   → { inserted, record }    (נכשל בלי לדרוס — מחזיר את הקיימת)
 *   replaceIfVersion(ns, key, version, value, {ttlMs}) → { ok, record } (רק אם הגרסה עדיין זו שנקראה)
 *   remove(ns, key)                           → boolean
 *   append(ns, value)                         → record                  (יומן: הוספה בלבד)
 *   list(ns, {keyPrefix, keySuffix, limit})            → record[]                (החדשות ראשונות)
 *
 * record = { ns, key, value, version, createdAt, updatedAt, expiresAt|null }. ערכים הם JSON טהור.
 *
 * שני מימושים: createMongoStore (production, collection אחד `devhub_automation`, בדיוק כמו
 * devhubActions/idempotency.js: getCollection מוזרק, אינדקס TTL רק על רשומות שיש בהן expiresAt) ו-createMemoryStore
 * (כפיל בדיקות; backing משותף בין מופעים מדמה כמה תהליכים או הפעלה מחדש).
 */

const clone = (v) => (v === undefined ? v : structuredClone(v))
const iso = (ms) => new Date(ms).toISOString()

function assertNs(ns, key) {
  if (typeof ns !== 'string' || !/^[a-z][a-z0-9-]{0,30}$/.test(ns)) throw new TypeError('invalid store namespace')
  if (key !== undefined && (typeof key !== 'string' || !key || key.length > 300)) throw new TypeError('invalid store key')
}

/**
 * כפיל בדיקות בזיכרון. backing משותף = "אותו מסד" לכמה מופעים (תהליכים / הפעלה מחדש).
 * @param {{ backing?: Map<string, object>, now?: () => number }} [opts]
 */
export function createMemoryStore({ backing = new Map(), now = Date.now } = {}) {
  let seq = 0
  const live = (rec) => rec && (!rec.expiresAt || Date.parse(rec.expiresAt) > now())
  const id = (ns, key) => `${ns}\u0000${key}`
  const out = (rec) => clone({ ns: rec.ns, key: rec.key, value: rec.value, version: rec.version, createdAt: rec.createdAt, updatedAt: rec.updatedAt, expiresAt: rec.expiresAt ?? null })
  return {
    async get(ns, key) {
      assertNs(ns, key)
      const rec = backing.get(id(ns, key))
      return live(rec) ? out(rec) : null
    },
    async insertIfAbsent(ns, key, value, { ttlMs } = {}) {
      assertNs(ns, key)
      const existing = backing.get(id(ns, key))
      if (live(existing)) return { inserted: false, record: out(existing) }
      const t = iso(now())
      const rec = { ns, key, value: clone(value), version: 1, createdAt: t, updatedAt: t, expiresAt: ttlMs ? iso(now() + ttlMs) : null }
      backing.set(id(ns, key), rec)
      return { inserted: true, record: out(rec) }
    },
    async replaceIfVersion(ns, key, version, value, { ttlMs } = {}) {
      assertNs(ns, key)
      const existing = backing.get(id(ns, key))
      if (!live(existing) || existing.version !== version) return { ok: false, record: live(existing) ? out(existing) : null }
      const rec = { ...existing, value: clone(value), version: version + 1, updatedAt: iso(now()), expiresAt: ttlMs ? iso(now() + ttlMs) : null }
      backing.set(id(ns, key), rec)
      return { ok: true, record: out(rec) }
    },
    async remove(ns, key) {
      assertNs(ns, key)
      return backing.delete(id(ns, key))
    },
    async append(ns, value) {
      assertNs(ns)
      seq += 1
      const t = iso(now())
      const key = `${t}~${String(backing.size).padStart(8, '0')}~${String(seq).padStart(8, '0')}~${Math.random().toString(36).slice(2, 8)}`
      const rec = { ns, key, value: clone(value), version: 1, createdAt: t, updatedAt: t, expiresAt: null }
      backing.set(id(ns, key), rec)
      return out(rec)
    },
    async list(ns, { keyPrefix = '', keySuffix = '', limit = 100 } = {}) {
      assertNs(ns)
      const rows = [...backing.values()].filter((r) => r.ns === ns && r.key.startsWith(keyPrefix) && r.key.endsWith(keySuffix) && live(r))
      rows.sort((a, b) => (a.createdAt === b.createdAt ? (a.key < b.key ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1))
      return rows.slice(0, Math.max(1, Math.min(limit, 1000))).map(out)
    },
  }
}

/**
 * מימוש MongoDB. כל רשומה במסמך אחד: _id = "ns\u0000key" (ייחודי), version שעולה בכל החלפה.
 * @param {{ getCollection: () => Promise<import('mongodb').Collection>, now?: () => number }} opts
 */
export function createMongoStore({ getCollection, now = Date.now }) {
  let ready
  async function collection() {
    const c = await getCollection()
    ready ??= Promise.all([
      c.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      c.createIndex({ ns: 1, createdAt: -1 }),
    ]).catch((error) => { ready = null; throw error })
    await ready
    return c
  }
  const id = (ns, key) => `${ns}\u0000${key}`
  const toRecord = (d) => (d ? { ns: d.ns, key: d.key, value: d.value, version: d.version, createdAt: iso(d.createdAt.getTime()), updatedAt: iso(d.updatedAt.getTime()), expiresAt: d.expiresAt ? iso(d.expiresAt.getTime()) : null } : null)
  // ה-TTL של Mongo רץ כל דקה בערך: רשומה שפג תוקפה מטופלת כאן כנעדרת, בלי להסתמך על המחיקה
  const expired = (d) => d?.expiresAt && d.expiresAt.getTime() <= now()
  let seq = 0
  return {
    async get(ns, key) {
      assertNs(ns, key)
      const d = await (await collection()).findOne({ _id: id(ns, key) })
      return d && !expired(d) ? toRecord(d) : null
    },
    async insertIfAbsent(ns, key, value, { ttlMs } = {}) {
      assertNs(ns, key)
      const c = await collection()
      await c.deleteOne({ _id: id(ns, key), expiresAt: { $lte: new Date(now()) } })
      const t = new Date(now())
      const doc = { _id: id(ns, key), ns, key, value: clone(value), version: 1, createdAt: t, updatedAt: t, ...(ttlMs ? { expiresAt: new Date(now() + ttlMs) } : {}) }
      try {
        await c.insertOne(doc)
        return { inserted: true, record: toRecord(doc) }
      } catch (error) {
        if (error?.code !== 11000) throw error
        const existing = await c.findOne({ _id: id(ns, key) })
        // נמחקה בין הניסיון לקריאה (מרוץ עם TTL / remove): נחשב כנעדרת — המתקשר ינסה שוב
        if (!existing) return { inserted: false, record: null }
        return { inserted: false, record: toRecord(existing) }
      }
    },
    async replaceIfVersion(ns, key, version, value, { ttlMs } = {}) {
      assertNs(ns, key)
      const c = await collection()
      const t = new Date(now())
      const set = { value: clone(value), version: version + 1, updatedAt: t }
      const update = ttlMs ? { $set: { ...set, expiresAt: new Date(now() + ttlMs) } } : { $set: set, $unset: { expiresAt: '' } }
      const r = await c.updateOne({ _id: id(ns, key), version, $or: [{ expiresAt: { $exists: false } }, { expiresAt: { $gt: t } }] }, update)
      const current = await c.findOne({ _id: id(ns, key) })
      return { ok: r.matchedCount === 1, record: current && !expired(current) ? toRecord(current) : null }
    },
    async remove(ns, key) {
      assertNs(ns, key)
      const r = await (await collection()).deleteOne({ _id: id(ns, key) })
      return r.deletedCount === 1
    },
    async append(ns, value) {
      assertNs(ns)
      seq += 1
      const t = new Date(now())
      const key = `${iso(now())}~${String(seq).padStart(8, '0')}~${Math.random().toString(36).slice(2, 10)}`
      const doc = { _id: id(ns, key), ns, key, value: clone(value), version: 1, createdAt: t, updatedAt: t }
      await (await collection()).insertOne(doc)
      return toRecord(doc)
    },
    async list(ns, { keyPrefix = '', keySuffix = '', limit = 100 } = {}) {
      assertNs(ns)
      const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const pattern = `${keyPrefix ? `^${esc(keyPrefix)}` : ''}${keySuffix ? `${esc(keySuffix)}$` : ''}`
      const filter = { ns, ...(pattern ? { key: { $regex: pattern } } : {}), $or: [{ expiresAt: { $exists: false } }, { expiresAt: { $gt: new Date(now()) } }] }
      const rows = await (await collection()).find(filter).sort({ createdAt: -1, key: -1 }).limit(Math.max(1, Math.min(limit, 1000))).toArray()
      return rows.map(toRecord)
    },
  }
}
