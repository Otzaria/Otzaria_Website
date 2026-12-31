/**
 * מסך הפעולות: מהטופס לגוף הבקשה, והטקסט בעברית לכל תוצאה. טהור (נבדק ב-form.test.mjs).
 */
const list = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean)
const orNull = (s) => (String(s ?? '').trim() ? String(s).trim() : null)

/** תיאור הפעולות לטופס: אילו שדות כל אחת צריכה, ומה פירוש "הערך הנוכחי" */
export const ACTION_FORMS = Object.freeze({
  'triage-decision': { label: 'אישור / דחייה של המלצת סיווג', fields: ['repo', 'number', 'decision', 'recommendedArea'], expected: 'pair' },
  'set-area': { label: 'שינוי תחום', fields: ['repo', 'number', 'area'], expected: 'value' },
  'set-labels': { label: 'שינוי תוויות', fields: ['repo', 'number', 'add', 'remove'], expected: 'list' },
  'set-priority': { label: 'שינוי עדיפות', fields: ['repo', 'number', 'priority'], expected: 'value' },
  assign: { label: 'שיוך למפתח', fields: ['repo', 'number', 'assignee'], expected: 'list' },
  unassign: { label: 'שחרור משימה (הסרת שיוך)', fields: ['repo', 'number', 'assignee'], expected: 'list' },
  'set-status': { label: 'שינוי Status בלוח העבודה', fields: ['repo', 'number', 'status'], expected: 'value' },
  'set-effort': { label: 'שינוי Effort', fields: ['repo', 'number', 'effort'], expected: 'value' },
  'set-issue-type': { label: 'שינוי סוג', fields: ['repo', 'number', 'issueType'], expected: 'value' },
  'set-milestone': { label: 'שינוי גרסת יעד (Milestone)', fields: ['repo', 'number', 'milestone'], expected: 'number' },
  'add-to-project': { label: 'שיוך ללוח העבודה', fields: ['repo', 'number'], expected: 'value' },
  'add-comment': { label: 'פרסום תגובה', fields: ['repo', 'number', 'kind', 'value'], expected: 'value' },
  'link-reference': { label: 'קישור ל-PR או ל-issue אחר', fields: ['repo', 'number', 'reference'], expected: 'value' },
  'link-report': { label: 'קישור דיווח מהתוכנה ל-issue קיים', fields: ['reportId', 'number'], expected: 'number' },
  'approve-transfer': { label: 'אישור העברה למאגר אחר', fields: ['repo', 'number', 'targetRepo'], expected: 'repo' },
})

/**
 * @param {Record<string,string>} f  ערכי הטופס (מחרוזות)
 * expectedValue — מה שהמשתמש רואה כרגע (ריק = "אין ערך"); expectedArea/expectedStatus — להמלצת סיווג.
 */
export function buildActionBody(f, { dryRun, idempotencyKey }) {
  const action = f.action
  const form = ACTION_FORMS[action]
  if (!form) return null
  const body = { action, dryRun: Boolean(dryRun), idempotencyKey }
  if (form.fields.includes('repo')) body.repo = String(f.repo || '').trim()
  body.number = Number(f.number)
  if (action === 'add-comment') { body.kind = f.kind; body.value = f.value }
  if (action === 'set-area') body.value = f.area
  if (action === 'set-status') body.value = f.status
  if (action === 'set-priority') body.value = f.priority
  if (action === 'set-labels') { body.add = list(f.add); body.remove = list(f.remove) }
  if (action === 'assign' || action === 'unassign') body.assignee = String(f.assignee || '').trim()
  if (action === 'triage-decision') { body.decision = f.decision; body.recommendedArea = f.recommendedArea }
  if (action === 'approve-transfer') body.targetRepo = String(f.targetRepo || '').trim()
  if (action === 'link-report') body.reportId = String(f.reportId || '').trim()
  body.expected = form.expected === 'list' ? list(f.expectedValue)
    : form.expected === 'pair' ? { area: orNull(f.expectedArea), status: orNull(f.expectedStatus) }
      : form.expected === 'number' ? (orNull(f.expectedValue) ? Number(f.expectedValue) : null)
        : orNull(f.expectedValue)
  return body
}

/** הערך הנוכחי מתשובת conflict/noop בחזרה לשדות "הערך הנוכחי" של הטופס */
export function expectedFromCurrent(action, current) {
  const form = ACTION_FORMS[action]
  if (!form) return {}
  if (form.expected === 'pair') return { expectedArea: current?.area || '', expectedStatus: current?.status || '' }
  if (form.expected === 'list') return { expectedValue: (current || []).join(', ') }
  return { expectedValue: current == null ? '' : String(current) }
}

/** {tone, title} לתצוגה */
export function resultSummary(status, body) {
  if (body?.result === 'dry-run') return { tone: 'info', title: 'תוכנית בלבד — לא נשלח דבר ל-GitHub' }
  if (body?.result === 'noop') return { tone: 'neutral', title: 'הערך כבר כזה — לא נשלח דבר' }
  if (body?.result === 'done') return { tone: 'success', title: body.replay ? 'כבר בוצע (אותה בקשה)' : 'בוצע' }
  if (status === 409) return { tone: 'warning', title: body?.message || 'הערך שונה בידי מישהו אחר' }
  return { tone: 'error', title: body?.message || 'הפעולה נכשלה' }
}
