/**
 * Idempotency שנשען על האחסון המשותף (store.js), לא על Map של תהליך: שני תהליכים, או אותו תהליך אחרי הפעלה מחדש,
 * רואים את אותה רשומה. רק hash של המפתח ושל הקלט נשמר.
 *
 * מצבים: executed (בוצע עכשיו) / replayed (אותה בקשה, תוצאה שמורה) / in_progress (תהליך אחר בפעולה, או שהתהליך
 * שהתחיל קרס — רשומה "pending" לעולם אינה פוקעת לבד: ייתכן שהכתיבה כבר יצאה) / conflict (אותו מפתח, קלט אחר) /
 * unknown (הניסיון הקודם נכשל בלי שאפשר לדעת אם נכתב — דורש בדיקה ידנית ב-GitHub לפני ניסיון חדש).
 * תוצאה מוצלחת נשמרת ttlMs (חלון ניסיון-חוזר מוגבל, לא "exactly-once" לנצח).
 */
import { createHash } from 'node:crypto'

export const sha256 = (s) => createHash('sha256').update(String(s)).digest('hex')

/** JSON יציב (מפתחות ממוינים) — כדי שאותו קלט ייתן תמיד אותו fingerprint */
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  return `{${Object.keys(value).filter((k) => value[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`
}

/**
 * @param {{ store: ReturnType<typeof import('./store.js').createMemoryStore>, ttlMs?: number, ns?: string }} opts
 */
export function createIdempotentRunner({ store, ttlMs = 10 * 60_000, ns = 'idempotency' }) {
  return {
    /**
     * @template T
     * @param {string} key  מפתח הבקשה (כולל תחום: משתמש / פעולה)
     * @param {unknown} fingerprint  הקלט המנורמל — אותו מפתח עם קלט אחר הוא conflict
     * @param {() => Promise<T>} perform
     * @returns {Promise<{ state: 'executed'|'replayed'|'in_progress'|'conflict'|'unknown', result?: T }>}
     */
    async run(key, fingerprint, perform) {
      const k = sha256(key)
      const fp = sha256(stableStringify(fingerprint))
      let ins = await store.insertIfAbsent(ns, k, { fp, status: 'pending' })
      if (!ins.inserted && !ins.record) ins = await store.insertIfAbsent(ns, k, { fp, status: 'pending' })
      if (!ins.inserted) {
        const prev = ins.record
        if (!prev || prev.value.fp !== fp) return { state: 'conflict' }
        if (prev.value.status === 'done') return { state: 'replayed', result: prev.value.result }
        if (prev.value.status === 'unknown') return { state: 'unknown' }
        return { state: 'in_progress' }
      }
      let result
      try {
        result = await perform()
      } catch {
        await store.replaceIfVersion(ns, k, ins.record.version, { fp, status: 'unknown' })
        return { state: 'unknown' }
      }
      // ביצוע שדווח כלא-ודאי (uncertain) נשאר בלי תפוגה, כמו כישלון — אסור שיהפוך לרשות לכתוב שוב
      if (result?.uncertain) {
        await store.replaceIfVersion(ns, k, ins.record.version, { fp, status: 'unknown' })
        return { state: 'executed', result }
      }
      const saved = await store.replaceIfVersion(ns, k, ins.record.version, { fp, status: 'done', result }, { ttlMs })
      if (!saved.ok) throw new Error('Lost idempotency claim; verify GitHub before retrying')
      return { state: 'executed', result }
    },
  }
}
