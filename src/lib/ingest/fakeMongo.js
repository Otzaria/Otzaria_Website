/**
 * db מזויף בזיכרון עם תת-קבוצה מינימלית של ה-API של הדרייבר (רק מה ש-store.mongo.js משתמש בו), לבדיקות בלבד.
 * נאכפת ייחודיות `_id` (שגיאה 11000), עדכונים מותנים, upsert, $set/$inc/$setOnInsert/$addToSet, ומיון.
 */
const clone = (v) => (v === undefined ? v : structuredClone(v))

function matchValue(actual, cond) {
  if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
    for (const [op, v] of Object.entries(cond)) {
      if (op === '$exists') { if ((actual !== undefined) !== v) return false } else if (op === '$lte') { if (!(actual <= v)) return false } else if (op === '$lt') { if (!(actual < v)) return false } else if (op === '$gte') { if (!(actual >= v)) return false } else if (op === '$gt') { if (!(actual > v)) return false } else if (op === '$ne') { if (actual === v) return false } else if (op === '$in') { if (!v.includes(actual)) return false } else throw new Error(`fakeMongo: unsupported operator ${op}`)
    }
    return true
  }
  return actual === cond
}
function matches(doc, filter) {
  for (const [k, cond] of Object.entries(filter)) {
    if (k === '$or') { if (!cond.some((f) => matches(doc, f))) return false } else if (k === '$and') { if (!cond.every((f) => matches(doc, f))) return false } else if (!matchValue(doc[k], cond)) return false
  }
  return true
}
function applyUpdate(doc, update, inserting) {
  for (const [op, spec] of Object.entries(update)) {
    if (op === '$set') Object.assign(doc, clone(spec))
    else if (op === '$setOnInsert') { if (inserting) Object.assign(doc, clone(spec)) }
    else if (op === '$inc') for (const [k, v] of Object.entries(spec)) doc[k] = (doc[k] ?? 0) + v
    else if (op === '$addToSet') for (const [k, v] of Object.entries(spec)) { doc[k] = doc[k] ?? []; if (!doc[k].includes(v)) doc[k].push(v) }
    else throw new Error(`fakeMongo: unsupported update ${op}`)
  }
}
const sortDocs = (docs, sort) => {
  const keys = Object.entries(sort ?? {})
  return keys.length ? [...docs].sort((a, b) => { for (const [k, dir] of keys) { if (a[k] < b[k]) return -dir; if (a[k] > b[k]) return dir } return 0 }) : docs
}

class Collection {
  constructor() { this.docs = new Map(); this.seq = 0 }
  _all(filter = {}) { return [...this.docs.values()].filter((d) => matches(d, filter)) }
  async createIndex() {}
  async findOne(filter) { return clone(this._all(filter)[0] ?? null) }
  find(filter = {}) {
    let docs = this._all(filter); let s; let l
    const cur = {
      sort(x) { s = x; return cur }, limit(n) { l = n; return cur },
      async toArray() { const r = sortDocs(docs, s); return clone(l ? r.slice(0, l) : r) },
    }
    return cur
  }
  async insertOne(doc) {
    if (doc._id === undefined) doc = { ...doc, _id: `auto${++this.seq}` }
    if (this.docs.has(doc._id)) { const e = new Error(`E11000 duplicate key ${doc._id}`); e.code = 11000; throw e }
    this.docs.set(doc._id, clone(doc))
    return { insertedId: doc._id }
  }
  async replaceOne(filter, doc, { upsert = false } = {}) {
    const cur = this._all(filter)[0]
    if (cur) { this.docs.delete(cur._id); this.docs.set(doc._id ?? cur._id, clone({ ...doc, _id: doc._id ?? cur._id })); return { matchedCount: 1, upsertedCount: 0 } }
    if (!upsert) return { matchedCount: 0, upsertedCount: 0 }
    this.docs.set(doc._id, clone(doc)); return { matchedCount: 0, upsertedCount: 1 }
  }
  async updateOne(filter, update, { upsert = false } = {}) {
    const cur = this._all(filter)[0]
    if (cur) { applyUpdate(cur, update, false); return { matchedCount: 1, upsertedCount: 0 } }
    if (!upsert) return { matchedCount: 0, upsertedCount: 0 }
    const doc = { ...Object.fromEntries(Object.entries(filter).filter(([k, v]) => !k.startsWith('$') && typeof v !== 'object')) }
    applyUpdate(doc, update, true)
    if (doc._id === undefined) doc._id = `auto${++this.seq}`
    this.docs.set(doc._id, doc); return { matchedCount: 0, upsertedCount: 1 }
  }
  async findOneAndUpdate(filter, update, { upsert = false, sort, returnDocument = 'before' } = {}) {
    const cur = sortDocs(this._all(filter), sort)[0]
    if (!cur) {
      if (!upsert) return null
      await this.updateOne(filter, update, { upsert: true })
      const created = this._all(filter)[0]
      return clone(returnDocument === 'after' ? created : null)
    }
    const before = clone(cur)
    applyUpdate(cur, update, false)
    return clone(returnDocument === 'after' ? cur : before)
  }
  async deleteOne(filter) { const cur = this._all(filter)[0]; if (cur) this.docs.delete(cur._id); return { deletedCount: cur ? 1 : 0 } }
  async deleteMany(filter) { const m = this._all(filter); for (const d of m) this.docs.delete(d._id); return { deletedCount: m.length } }
  async countDocuments(filter = {}) { return this._all(filter).length }
}

export function createFakeMongoDb() {
  const cols = new Map()
  return { collection(name) { if (!cols.has(name)) cols.set(name, new Collection()); return cols.get(name) } }
}
