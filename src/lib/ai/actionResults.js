/**
 * תוצאות הכלים של פעולות כתיבה שהוכרעו (אישור/דחייה) — לוגיקה טהורה (actionResults.test.mjs).
 *
 * הודעת assistant שממתינה לאישור שומרת את תוצאות כלי הקריאה ב-toolResultsDraft. כשכל הפעולות הוכרעו
 * (או כשנשלחה הודעה חדשה במקום אישור) נוספת הודעת tool_results אחת: הטיוטה + תוצאה לכל פעולה.
 * הטקסטים חוזרים למודל, ולכן באנגלית (כמו שאר תוצאות הכלים).
 */

/** הערה שנשמרת ב-result של פעולה שנדחתה אוטומטית (לתצוגה) */
export const AUTO_REJECTED_NOTE = 'נדחתה אוטומטית: נשלחה הודעה חדשה במקום אישור'

/** result של פעולה שאושרה אבל הביצוע שלה נקטע (התהליך נפל באמצע) — לא ידוע אם הושלמה */
export const INTERRUPTED_ERROR = 'הביצוע נקטע (השרת הופעל מחדש), ולא ידוע אם הפעולה הושלמה. כדאי לבדוק בגיטהאב לפני שמנסים שוב.'

export const REJECTED_TEXT = 'The user rejected this action; it was not executed.'
export const AUTO_REJECTED_TEXT = 'The user sent a new message instead of approving this action; it was not executed.'
export const INTERRUPTED_TEXT =
  'The action was approved, but its execution was interrupted (the server restarted), so it is unknown whether it completed. Check the repository state before retrying.'
export const UNDECIDED_TEXT = 'This action was not approved; it was not executed.'

/** @returns {{ autoRejected: true, note: string }} */
export function autoRejectedResult() {
  return { autoRejected: true, note: AUTO_REJECTED_NOTE }
}

/** result של פעולה שנשארה ב-approved אחרי קריסה (סטטוס failed, אבל למודל — "לא ידוע אם הושלמה") */
export function interruptedResult() {
  return { interrupted: true, error: INTERRUPTED_ERROR }
}

/**
 * result לשמירה על פעולה שבוצעה: התוצאה של executeWriteAction + summary (הטקסט שחוזר למודל).
 * @param {{ ok: boolean, result?: any, summary?: string, error?: string }} r
 * @returns {{ status: 'done'|'failed', result: any }}
 */
export function executionOutcome(r) {
  if (r && r.ok) return { status: 'done', result: { ...(r.result || {}), summary: String(r.summary || '') } }
  return { status: 'failed', result: { error: String(r?.error || 'הפעולה נכשלה') } }
}

/**
 * בלוק tool_result לפעולה אחת לפי הסטטוס שלה.
 * @param {{ toolUseId: string, status: string, result?: any }} a
 */
export function actionToolResult(a) {
  const base = { type: 'tool_result', tool_use_id: a.toolUseId }
  switch (a.status) {
    case 'done': {
      const summary = typeof a.result?.summary === 'string' && a.result.summary ? a.result.summary : JSON.stringify(a.result ?? {})
      return { ...base, content: summary }
    }
    case 'failed':
      if (a.result?.interrupted) return { ...base, is_error: true, content: INTERRUPTED_TEXT }
      return { ...base, is_error: true, content: `The action failed: ${a.result?.error || 'unknown error'}` }
    case 'rejected':
      return { ...base, is_error: true, content: a.result?.autoRejected ? AUTO_REJECTED_TEXT : REJECTED_TEXT }
    case 'approved':
      return { ...base, is_error: true, content: INTERRUPTED_TEXT }
    default:
      return { ...base, is_error: true, content: UNDECIDED_TEXT }
  }
}

/**
 * תוכן הודעת ה-tool_results: הטיוטה (תוצאות כלי הקריאה) ואחריה תוצאה לכל פעולה, בסדר הפעולות.
 * פעולה שכבר יש לה תוצאה בטיוטה (לא אמור לקרות) — לא נוספת פעמיים.
 * @param {any} draft  toolResultsDraft
 * @param {Array<{ toolUseId: string, status: string, result?: any }>|null|undefined} actions
 */
export function buildToolResultsContent(draft, actions) {
  const fromDraft = (Array.isArray(draft) ? draft : []).filter((b) => b?.type === 'tool_result' && typeof b.tool_use_id === 'string')
  const seen = new Set(fromDraft.map((b) => b.tool_use_id))
  const fromActions = []
  for (const a of actions || []) {
    if (!a?.toolUseId || seen.has(a.toolUseId)) continue
    seen.add(a.toolUseId)
    fromActions.push(actionToolResult(a))
  }
  return [...fromDraft, ...fromActions]
}

/** האם נשארה פעולה שעוד לא הוכרעה */
export function hasPendingActions(actions) {
  return (actions || []).some((a) => a?.status === 'pending')
}
