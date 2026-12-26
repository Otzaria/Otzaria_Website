/**
 * תצוגת כללי ההקצאה (rulesView.js): המרת טופס ↔ כלל (הלוך ושוב), תיאורים בעברית, מצב מפורש (לא רק צבע), ויומן.
 * הרצה: node --test src/lib/devhub/automation/rulesView.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { RULE_ACTION_LABELS as SERVER_LABELS, RULE_ACTION_TYPES as SERVER_TYPES, validateRule } from './rules.js'
import { RULE_ACTION_LABELS, RULE_ACTION_TYPES, describeAction, describeAudit, describeConditions, draftToRule, emptyDraft, ruleStatus, ruleToDraft } from './rulesView.js'

const QUEUES = { search: { he: 'חיפוש', owners: ['maint'] } }

test('טיוטה → כלל → אימות השרת, וחזרה לטיוטה (הלוך ושוב בלי איבוד)', () => {
  const d = { ...emptyDraft(), id: 'search-bugs', name: 'באגים בחיפוש', description: 'באגים בחיפוש עוברים לתור החיפוש', priority: '10', repos: 'otzaria, otzaria-library', labelsAny: 'bug, crash', labelsNone: 'wontfix', areas: ['חיפוש'], sources: ['human'], actions: [{ type: 'routingQueue', queue: 'search' }, { type: 'assign', login: '@dev-a' }, { type: 'addLabel', label: ' triaged ' }] }
  const rule = draftToRule(d)
  assert.deepEqual(rule.conditions.repos, ['otzaria', 'otzaria-library'])
  assert.deepEqual(rule.conditions.labels, { any: ['bug', 'crash'], all: [], none: ['wontfix'] })
  assert.equal(rule.priority, 10)
  assert.deepEqual(rule.actions[1], { type: 'assign', login: 'dev-a' })
  const v = validateRule(rule, { queues: QUEUES })
  assert.equal(v.ok, true, v.errors?.join())
  assert.deepEqual([v.rule.enabled, v.rule.dryRun], [false, true], 'טיוטה חדשה: כבויה ו-dry-run')
  const back = ruleToDraft({ ...v.rule, enabled: true, dryRun: true })
  assert.equal(back.repos, 'otzaria, otzaria-library')
  assert.deepEqual(draftToRule(back).conditions, rule.conditions)
})

test('טיוטה ריקה נדחית בשרת (בלי תנאים / בלי תיאור בעברית) — המסך לא מחליש את האימות', () => {
  const v = validateRule(draftToRule(emptyDraft()), { queues: QUEUES })
  assert.equal(v.ok, false)
  assert.ok(v.errors.length >= 2)
})

test('תיאורים בעברית: תנאים, ותור ניתוב מוצג עם התווית ועם ההבהרה שאינו מפתח מבצע', () => {
  const rule = { conditions: { repos: ['otzaria'], labels: { any: ['bug'], all: [], none: ['no-automation'] }, reportSources: ['app'], sources: [], issueTypes: [], areas: [] } }
  assert.deepEqual(describeConditions(rule), ['מאגרים: otzaria', 'אחת מהתגיות: bug', 'בלי התגיות: no-automation', 'מקור הדיווח: דיווח מהתוכנה'])
  const q = describeAction({ type: 'routingQueue', queue: 'search' }, QUEUES)
  assert.match(q, /route:search/)
  assert.match(q, /אחראי ניתוב, לא מפתח מבצע/)
  assert.match(describeAction({ type: 'assign', login: 'dev-a' }), /מפתח מבצע/)
  assert.match(describeAction({ type: 'routingQueue', queue: 'unknown' }, {}), /unknown/)
})

test('מצב הכלל: טקסט מפורש לכל מצב, ו"מבצע" רק כשגם הכלל וגם המערכת לא ב-dry-run', () => {
  assert.equal(ruleStatus({ enabled: false, dryRun: false }, false).id, 'off')
  assert.equal(ruleStatus({ enabled: true, dryRun: true }, false).id, 'dry')
  assert.equal(ruleStatus({ enabled: true, dryRun: false }, true).id, 'dry-global')
  assert.equal(ruleStatus({ enabled: true, dryRun: false }, false).id, 'live')
  for (const s of [ruleStatus({ enabled: true, dryRun: true }, false), ruleStatus({ enabled: false }, false)]) assert.ok(s.label && s.detail)
})

test('יומן: ניסוח בעברית עם הכלל והפריט; תוצאה לא מוכרת — כפי שהיא', () => {
  assert.deepEqual(describeAudit({ at: 'T', actor: 'maint', outcome: 'enabled', ruleId: 'search-bugs' }), { at: 'T', actor: 'maint', text: 'הופעל — search-bugs' })
  assert.equal(describeAudit({ outcome: 'inventory-approved' }).actor, 'מערכת')
  assert.equal(describeAudit({ outcome: 'weird', itemKey: 'otzaria#1' }).text, 'weird (otzaria#1)')
})

test('רשימות סוגי הפעולה והתוויות בצד הלקוח זהות לאלה של השרת (rules.js לא נטען בלקוח בגלל node:crypto)', () => {
  assert.deepEqual([...RULE_ACTION_TYPES], [...SERVER_TYPES])
  assert.deepEqual({ ...RULE_ACTION_LABELS }, { ...SERVER_LABELS })
})
