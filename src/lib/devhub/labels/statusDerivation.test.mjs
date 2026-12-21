/**
 * כלל הגזירה היחיד לסטטוס ולתוויות המראה שלו (statusDerivation.js). הרצה:
 * node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/lib/devhub/labels/statusDerivation.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CANDIDATE_STATUS_LABELS, STATUS, deriveStatus, mirrorLabelsFor, planMirror, resolveEffectiveStatus, validateStatusLabelMap,
} from './statusDerivation.js'
import { PROJECT_STATUSES } from '../projectFields.js'

const MAP = { [STATUS.triage]: 'awaiting-triage', [STATUS.work]: 'in-progress' }
const open = (o = {}) => ({ state: 'open', stateReason: null, assignees: 0, linkedPrs: [], waitingOnReporter: false, ...o })
const closed = (o = {}) => open({ state: 'closed', stateReason: 'completed', ...o })
const pr = (o = {}) => ({ state: 'open', merged: false, draft: false, ...o })

test('שמות הסטטוסים זהים לשדה ה-Project (מקור אחד)', () => {
  assert.deepEqual(Object.values(STATUS), [...PROJECT_STATUSES])
})

test('issue חדש בלי כלום: ממתין לסיווג', () => {
  assert.deepEqual(deriveStatus(open(), { status: null }), { status: STATUS.triage, reason: 'issue חדש, עדיין לא סווג', basis: 'default-new', hard: false })
})

test('הוקצה מטפל ל-issue שממתין לסיווג או מוכן: בעבודה', () => {
  assert.equal(deriveStatus(open({ assignees: 1 }), { status: STATUS.triage }).status, STATUS.work)
  assert.equal(deriveStatus(open({ assignees: 1 }), { status: STATUS.ready }).status, STATUS.work)
  assert.equal(deriveStatus(open({ assignees: 1 }), { status: null }).status, STATUS.work)
})

test('PR בטיוטה: בעבודה. PR מוכן: בסקירה', () => {
  assert.equal(deriveStatus(open({ linkedPrs: [pr({ draft: true })] }), { status: STATUS.triage }).status, STATUS.work)
  assert.equal(deriveStatus(open({ linkedPrs: [pr()] }), { status: STATUS.work }).status, STATUS.review)
  // כמה PR: מוכן מנצח טיוטה
  assert.equal(deriveStatus(open({ linkedPrs: [pr({ draft: true }), pr()] }), { status: STATUS.work }).status, STATUS.review)
})

test('ממתין למדווח: ממתין למידע, ומחזיר לסיווג כשהמדווח ענה (אין מידע ולא קבוע ידנית)', () => {
  assert.equal(deriveStatus(open({ waitingOnReporter: true }), { status: STATUS.triage }).status, STATUS.info)
  assert.equal(deriveStatus(open(), { status: STATUS.info, manual: false }).status, STATUS.triage)
})

test('issue סגור: הושלם; עם PR ממוזג שעדיין לא שוחרר: מוזג – טרם שוחרר', () => {
  assert.equal(deriveStatus(closed(), { status: STATUS.work }).status, STATUS.done)
  assert.equal(deriveStatus(closed({ stateReason: 'not_planned' }), { status: STATUS.triage }).status, STATUS.done)
  assert.equal(deriveStatus(closed({ linkedPrs: [pr({ state: 'closed', merged: true })] }), { status: STATUS.review }).status, STATUS.merged)
  assert.equal(deriveStatus(closed({ linkedPrs: [pr({ state: 'closed', merged: true })], released: true }), { status: STATUS.merged }).status, STATUS.done)
})

test('issue שנפתח מחדש אחרי הושלם חוזר למוכן לטיפול', () => {
  assert.equal(deriveStatus(open({ stateReason: 'reopened' }), { status: STATUS.done }).status, STATUS.ready)
  assert.equal(deriveStatus(open(), { status: STATUS.merged }).status, STATUS.ready)
})

test('החלטה ידנית נשמרת בשינוי רך, ונדרסת רק בעובדה קשה חדשה יותר', () => {
  const manual = { status: STATUS.ready, manual: true, manualAt: '2026-12-01T10:00:00Z' }
  assert.equal(deriveStatus(open({ assignees: 1 }), manual).status, STATUS.ready)
  assert.equal(deriveStatus(open({ assignees: 1 }), manual).basis, 'manual-kept')
  // סגירה אחרי ההחלטה הידנית: גוברת
  assert.equal(deriveStatus(closed({ hardFactAt: '2026-12-02T10:00:00Z' }), manual).status, STATUS.done)
  // סגירה לפני ההחלטה הידנית: ההחלטה הידנית נשמרת
  assert.equal(deriveStatus(closed({ hardFactAt: '2026-11-30T10:00:00Z' }), manual).status, STATUS.ready)
})

test('בעבודה בלי תמיכה בעובדות (אוטומטי, בלי מטפל ובלי PR): חוזר למוכן; ידני נשמר', () => {
  assert.equal(deriveStatus(open(), { status: STATUS.work, manual: false }).status, STATUS.ready)
  assert.equal(deriveStatus(open(), { status: STATUS.work, manual: true }).status, STATUS.work)
})

test('המרה לטיוטה ו-PR שנסגר בלי מיזוג: ללא PR פתוח, לא "בסקירה"', () => {
  assert.equal(deriveStatus(open({ assignees: 1, linkedPrs: [pr({ state: 'closed' })] }), { status: STATUS.review, manual: false }).status, STATUS.work)
})

test('PR ממוזג אבל ה-issue עדיין פתוח: הסטטוס לא זז אוטומטית', () => {
  assert.equal(deriveStatus(open({ assignees: 1, linkedPrs: [pr({ state: 'closed', merged: true })] }), { status: STATUS.review, manual: true }).status, STATUS.review)
})

test('אף נגזרת לא סוגרת: deriveStatus לא מחזיר "הושלם" ל-issue פתוח', () => {
  for (const assignees of [0, 1]) for (const waitingOnReporter of [false, true]) for (const prs of [[], [pr()], [pr({ draft: true })], [pr({ state: 'closed', merged: true })], [pr({ state: 'closed' })]]) {
    for (const status of [null, ...PROJECT_STATUSES]) for (const manual of [false, true]) {
      const r = deriveStatus(open({ assignees, waitingOnReporter, linkedPrs: prs }), { status, manual })
      if (!(manual && status === STATUS.done)) assert.notEqual(r.status, STATUS.done, JSON.stringify({ assignees, waitingOnReporter, prs, status, manual }))
    }
  }
})

test('תוויות מראה: תווית אחת לכל היותר, לפי מפה; בלי מפה (ברירת המחדל) אין תוויות', () => {
  assert.equal(mirrorLabelsFor(STATUS.triage, MAP), 'awaiting-triage')
  assert.equal(mirrorLabelsFor(STATUS.work, MAP), 'in-progress')
  assert.equal(mirrorLabelsFor(STATUS.review, MAP), null)
  assert.equal(mirrorLabelsFor(STATUS.work, {}), null)
  assert.equal(mirrorLabelsFor(STATUS.work), null)
})

test('planMirror: לפני/אחרי מדויק — עוברים מסיווג לעבודה', () => {
  const before = ['bug', 'awaiting-triage']
  const plan = planMirror({ itemLabels: before, status: STATUS.work, map: MAP, repoLabels: ['bug', 'awaiting-triage', 'in-progress'] })
  assert.deepEqual(plan, { add: ['in-progress'], remove: ['awaiting-triage'], blocked: [], desired: 'in-progress' })
  const after = before.filter((l) => !plan.remove.includes(l)).concat(plan.add)
  assert.deepEqual(after, ['bug', 'in-progress'])
})

test('planMirror: תווית שלא קיימת במאגר לא נוצרת, רק חסומה עם סיבה', () => {
  const plan = planMirror({ itemLabels: ['bug'], status: STATUS.triage, map: MAP, repoLabels: ['bug'] })
  assert.deepEqual(plan, { add: [], remove: [], blocked: [{ label: 'awaiting-triage', why: 'missing-in-repo' }], desired: 'awaiting-triage' })
})

test('planMirror: אידמפוטנטי — כשהמצב כבר נכון אין שום פעולה; לא נוגע בתוויות אחרות', () => {
  const plan = planMirror({ itemLabels: ['run-ci', 'in-progress', 'from-app'], status: STATUS.work, map: MAP, repoLabels: ['run-ci', 'in-progress', 'awaiting-triage', 'from-app'] })
  assert.deepEqual(plan, { add: [], remove: [], blocked: [], desired: 'in-progress' })
})

test('planMirror: סטטוס בלי תווית (בסקירה): מסיר את תוויות המראה בלבד', () => {
  const plan = planMirror({ itemLabels: ['bug', 'in-progress', 'automerge'], status: STATUS.review, map: MAP, repoLabels: [] })
  assert.deepEqual(plan, { add: [], remove: ['in-progress'], blocked: [], desired: null })
})

test('planMirror: שתי תוויות מראה יחד (סתירה קיימת) מתוקנות לתווית אחת', () => {
  const plan = planMirror({ itemLabels: ['awaiting-triage', 'in-progress'], status: STATUS.work, map: MAP, repoLabels: ['awaiting-triage', 'in-progress'] })
  assert.deepEqual(plan.remove, ['awaiting-triage'])
  assert.deepEqual(plan.add, [])
})

test('validateStatusLabelMap: אסור למפות על תווית מוגנת, תווית סיווג או תווית של בוט', () => {
  assert.doesNotThrow(() => validateStatusLabelMap(MAP))
  assert.doesNotThrow(() => validateStatusLabelMap({}))
  for (const bad of ['run-ci', 'automerge', 'goldens-approved', 'ui-baseline', 'flaky-ci', 'bug', 'question', 'from-app', 'platform:windows', 'good first issue']) {
    assert.throws(() => validateStatusLabelMap({ [STATUS.work]: bad }), /מוגנת|תווית קיימת/, bad)
  }
  assert.throws(() => validateStatusLabelMap({ 'סטטוס שלא קיים': 'x-y' }), /סטטוס לא מוכר/)
  assert.throws(() => validateStatusLabelMap({ [STATUS.work]: 'same', [STATUS.triage]: 'same' }), /אותה תווית/)
})

test('resolveEffectiveStatus: סטטוס ה-Project הוא האמת; בלעדיו נגזר מעובדות', () => {
  assert.equal(resolveEffectiveStatus({ facts: open({ assignees: 1 }), projectStatus: STATUS.triage, manual: false }).status, STATUS.work)
  assert.equal(resolveEffectiveStatus({ facts: open({ assignees: 1 }), projectStatus: STATUS.ready, manual: true }).status, STATUS.ready)
  assert.equal(resolveEffectiveStatus({ facts: open(), projectStatus: null }).status, STATUS.triage)
})

test('מועמדי התוויות מוגדרים אבל לא פעילים: המפה המוצעת עוברת אימות והתוויות אינן קיימות בארגון', () => {
  assert.doesNotThrow(() => validateStatusLabelMap(CANDIDATE_STATUS_LABELS))
})

test('אי-סתירה (מאפיין): לכל צירוף עובדות, אחרי החלת תוכנית המראה — תווית המראה שבפריט מתאימה לסטטוס האפקטיבי', () => {
  const repoLabels = ['bug', 'awaiting-triage', 'in-progress']
  const itemLabelSets = [[], ['bug'], ['awaiting-triage'], ['in-progress'], ['awaiting-triage', 'in-progress'], ['bug', 'in-progress', 'awaiting-triage']]
  let n = 0
  for (const assignees of [0, 2]) for (const prs of [[], [pr()], [pr({ draft: true })]]) for (const waitingOnReporter of [false, true]) {
    for (const status of [null, ...PROJECT_STATUSES]) for (const manual of [false, true]) for (const labels of itemLabelSets) {
      const eff = resolveEffectiveStatus({ facts: open({ assignees, linkedPrs: prs, waitingOnReporter }), projectStatus: status, manual })
      const plan = planMirror({ itemLabels: labels, status: eff.status, map: MAP, repoLabels })
      const after = labels.filter((l) => !plan.remove.includes(l)).concat(plan.add)
      const mirrors = after.filter((l) => Object.values(MAP).includes(l))
      assert.ok(mirrors.length <= 1, `שתי תוויות מראה: ${JSON.stringify({ labels, after })}`)
      assert.deepEqual(mirrors, plan.desired ? [plan.desired] : [], JSON.stringify({ eff, labels, after }))
      // אחרי החלה, תוכנית נוספת ריקה
      const again = planMirror({ itemLabels: after, status: eff.status, map: MAP, repoLabels })
      assert.deepEqual([again.add, again.remove], [[], []])
      assert.equal(after.includes('bug'), labels.includes('bug'))
      n++
    }
  }
  assert.ok(n > 1000)
})

test('route:* אינה יכולה להיות תווית מראה של סטטוס, ו-planMirror לא נוגע בה לעולם', () => {
  assert.throws(() => validateStatusLabelMap({ [STATUS.work]: 'route:triage' }), /תווית קיימת/)
  const plan = planMirror({ itemLabels: ['route:otzaria', 'awaiting-triage'], status: STATUS.work, map: MAP, repoLabels: ['in-progress'] })
  assert.deepEqual(plan.remove, ['awaiting-triage'])
  assert.ok(![...plan.add, ...plan.remove].some((l) => l.startsWith('route:')))
})


test('status mirror cannot disguise an existing operational label with different casing', () => {
  assert.throws(() => validateStatusLabelMap({ 'בעבודה': 'RUN-CI' }))
  assert.throws(() => validateStatusLabelMap({ 'בעבודה': 'Route:private' }))
  assert.throws(() => validateStatusLabelMap({ 'בעבודה': 'Bug' }))
})
