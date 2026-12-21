/**
 * ראיית פיילוט להעברת דיווח אמיתי. הדגל DEVELOPER_HUB_TRANSFER_FIX_VERIFIED הוא החלטה של הבעלים, לא הוכחה שהפיילוט רץ.
 * ההוכחה היא רשומה במסד (מרחב transfer-pilot) שנכתבת רק כש-transfer-verify עבר במלואו (אפס כשלים ואפס "לא ידוע") על דיווח
 * בדיקה שהועבר בין מאגרי בדיקה מיועדים, ובלי מתג חירום. השער (gate.js) דורש גם את הדגל וגם את הרשומה. בלי מסד — אין ראיה.
 * הרשומה מכילה רק שמות מאגרים, מזהה דיווח, מפתח תצוגה וספירות; לא תוכן ולא פרטי מדווח.
 */
import { allInTestRepos, isTransferKilled } from './flags.js'

export const PILOT_NS = 'transfer-pilot'

/**
 * @param {{ store: any, env?: object, snapshotKey: string, snapshot: { sourceRepo: string, sourceNumber: number, reportId?: string|null },
 *   location: { repo: string, number: number }|null, verification: { ok: boolean, failures: number, unknown: number, checks: { status: string }[] },
 *   actor?: string|null, now?: () => number }} input
 * @returns {Promise<{ recorded: boolean, reason?: string }>}
 */
export async function recordPilotEvidence({ store, env = process.env, snapshotKey, snapshot, location, verification, actor = null, now = Date.now }) {
  if (!store) return { recorded: false, reason: 'no_store' }
  if (isTransferKilled(env)) return { recorded: false, reason: 'killed' }
  if (!snapshot?.reportId) return { recorded: false, reason: 'no_report' }
  if (!verification?.ok || verification.failures !== 0 || verification.unknown !== 0) return { recorded: false, reason: 'not_verified' }
  if (!location || !allInTestRepos([snapshot.sourceRepo, location.repo], env)) return { recorded: false, reason: 'not_test_repos' }
  const count = (s) => (verification.checks || []).filter((c) => c.status === s).length
  const value = {
    ok: true, at: new Date(now()).toISOString(), sourceRepo: snapshot.sourceRepo, targetRepo: location.repo,
    reportId: snapshot.reportId, snapshotKey, pass: count('pass'), skipped: count('skipped'), actor: actor ?? null,
  }
  const r = await store.insertIfAbsent(PILOT_NS, `p-${snapshotKey}`, value)
  return { recorded: r.inserted || r.record?.value?.ok === true }
}

/** הראיה החדשה ביותר שעברה, או null */
export async function loadPilotEvidence({ store }) {
  if (!store) return null
  const rows = await store.list(PILOT_NS, { limit: 20 })
  const hit = (rows || []).find((r) => r?.value?.ok === true)
  return hit ? hit.value : null
}
