import { buildInlineBody, describeInlineResult, validateInlineInput } from './inlineActions.js'

// Two requests per item (preview and commit), within the existing 30/minute limit.
export const BULK_LIMIT = 10
// Account-wide refusals (kill switch, role, link, CSRF, session): further items would fail the same way, so the batch stops.
const BATCH_HALTING_ERRORS = new Set(['not_found', 'action_disabled', 'forbidden_role', 'github_not_linked', 'csrf_rejected', 'unauthorized', 'not_configured'])
export const BULK_ACTION_IDS = Object.freeze(['set-status', 'set-area', 'set-priority', 'set-effort', 'set-issue-type', 'assign', 'set-labels'])

/** Build an immutable preview snapshot. Every request retains its own expected value and key. */
export function buildBulkRequests(items, action, input, newKey) {
  if (!BULK_ACTION_IDS.includes(action) || !items.length || items.length > BULK_LIMIT ||
      items.some((item) => item.kind !== 'issue') || new Set(items.map((item) => item.key)).size !== items.length) {
    throw new Error('בחרו עד 10 איסויים שונים ופעולה נתמכת.')
  }
  return items.map((item) => {
    const validation = validateInlineInput(action, input, item)
    if (!validation.ok) return { item, error: validation.error }
    return { item, body: buildInlineBody(item, action, input, { idempotencyKey: newKey(), dryRun: true }) }
  })
}

/** Sequential, no retries on unknown outcomes. Only successfully previewed writes may execute. */
export async function runBulkRequests(requests, { preview, send, onResult = () => {} }) {
  const results = []
  let stopped = false
  for (const entry of requests) {
    let result
    if (entry.error) result = { kind: 'error', title: entry.error }
    else if (!preview && entry.result?.kind !== 'plan') result = { kind: 'skipped', title: 'לא נדרש ביצוע או שהתצוגה המקדימה לא עברה.' }
    else if (stopped) result = { kind: 'skipped', title: 'לא נשלח: האצווה נעצרה. בדקו את התוצאות לפני ניסיון נוסף.' }
    else {
      try {
        const { status, body } = await send({ ...entry.body, dryRun: preview })
        result = describeInlineResult(status, body)
        if (status === 429 || status === 0 || result.uncertain || BATCH_HALTING_ERRORS.has(body?.error)) stopped = true
      } catch {
        result = { kind: 'error', title: 'לא התקבלה תשובה. בדקו ב-GitHub לפני ניסיון נוסף.', uncertain: !preview, refresh: !preview }
        stopped = true
      }
    }
    const record = { ...entry, result }
    results.push(record)
    onResult(record)
  }
  return results
}
