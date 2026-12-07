/**
 * יומן פעולות האוטומציה — הוספה בלבד ל-store (מרחב audit), בנוסף ללוג השרת. כל רשומה מתארת מי / מה / על איזה פריט /
 * מה התוצאה, בלי טוקנים ובלי תוכן של issue. כישלון בכתיבת היומן אינו מפיל את הפעולה אבל מדווח (לא נבלע).
 */
const SAFE_KEYS = ['kind', 'actor', 'actorKind', 'origin', 'itemKey', 'nodeId', 'ruleId', 'ruleVersion', 'outcome', 'dryRun', 'reason', 'planned', 'skipped', 'from', 'to', 'digest', 'claimId', 'detail']

/** רק מפתחות מוכרים נכנסים ליומן — אי אפשר לשפוך אליו בטעות אובייקט עם סודות */
export function sanitizeAuditEntry(entry) {
  const out = {}
  for (const k of SAFE_KEYS) if (entry?.[k] !== undefined) out[k] = entry[k]
  return JSON.parse(JSON.stringify(out))
}

/**
 * @param {{ store: any, logger?: { info: Function, warn: Function }, now?: () => number }} deps
 * @param {object} entry
 * @returns {Promise<{ ok: boolean }>}
 */
export async function writeAudit({ store, logger = console, now = Date.now }, entry) {
  const record = { ...sanitizeAuditEntry(entry), at: new Date(now()).toISOString() }
  try {
    await store.append('audit', record)
    logger.info('[devhub-automation]', JSON.stringify(record))
    return { ok: true }
  } catch (error) {
    logger.warn('[devhub-automation] audit write failed', String(error?.message || '').slice(0, 120), JSON.stringify(record))
    return { ok: false }
  }
}
