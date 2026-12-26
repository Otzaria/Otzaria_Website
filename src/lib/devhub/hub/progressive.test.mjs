/**
 * מיזוג שלבי הטעינה המדורגת בלקוח (progressive.js): פריטים לפי key בלי כפילויות, סיכום מאגרים, וחישוב מחדש של partial
 * והסיבות — הרשימה מוצגת כשלמה רק כשכל ההמשכים הסתיימו והפריטים הייחודיים תואמים את totalCount.
 * הרצה: node --test src/lib/devhub/hub/progressive.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyCi, applyMore, failCi, failMore, pendingCi, startProgress, summarize } from './progressive.js'
import { makeIssue } from './testing/fixtures.js'

const OPTS = { maxPages: 15, maxItems: 8000 }
const items = (repo, from, to) => Array.from({ length: to - from + 1 }, (_, i) => makeIssue({ repo, number: from + i }))
const stage1 = (over = {}) => ({
  items: [...items('big', 1, 30), ...items('small', 1, 3)],
  repos: [{ repo: 'big', ok: true, count: 30, truncated: false }, { repo: 'small', ok: true, count: 3, truncated: false }],
  continuation: [{ repo: 'big', cursor: 'c30', pages: 1 }], totals: { big: 100, small: 3 }, ciDegraded: false, capped: false, ...over,
})

test('אחרי שלב 1 הרשימה חלקית ("עדיין נטענים"), לא שלמה', () => {
  const view = summarize(startProgress(stage1()), OPTS)
  assert.equal(view.partial, true)
  assert.equal(view.pending, 1)
  assert.deepEqual(view.reasons.map((r) => r.code), ['loading-more'])
  assert.equal(view.total, 33)
})

test('מיזוג המשך: הפריטים מתווספים, הספירה למאגר מצטברת, וכשאין continuation והפריטים תואמים totalCount — שלם', () => {
  const p = applyMore(startProgress(stage1()), {
    items: items('big', 31, 100), repos: [{ repo: 'big', ok: true, count: 70, truncated: false }], continuation: null, totals: { big: 100 },
  })
  const view = summarize(p, OPTS)
  assert.equal(view.partial, false)
  assert.equal(view.total, 103)
  assert.deepEqual(view.repos.find((r) => r.repo === 'big'), { repo: 'big', ok: true, count: 100, truncated: false })
})

test('כפילות בין שלבים (פריט שזז) נספרת פעם אחת, וחוסר מול totalCount מסמן truncated — לא שלם', () => {
  const dup = [...items('big', 30, 99)] // 30 כבר נמסר בשלב 1, ו-100 לא הגיע אף פעם
  const p = applyMore(startProgress(stage1()), { items: dup, repos: [{ repo: 'big', ok: true, count: 70, truncated: false }], continuation: null, totals: { big: 100 } })
  const view = summarize(p, OPTS)
  assert.equal(view.total, 33 + 69, 'הכפילות לא נספרת פעמיים')
  assert.equal(view.partial, true)
  assert.equal(view.repos.find((r) => r.repo === 'big').truncated, true)
  assert.ok(view.reasons.some((r) => r.code === 'truncated' && /big/.test(r.he)))
})

test('פריט שחזר בשלב מאוחר מחליף את הקודם (המעודכן יותר) ושומר על המיקום', () => {
  const p = applyMore(startProgress(stage1()), { items: [makeIssue({ repo: 'big', number: 2, title: 'עודכן' })], repos: [{ repo: 'big', ok: true, count: 1, truncated: false }], continuation: [{ repo: 'big', cursor: 'c60', pages: 2 }], totals: { big: 100 } })
  const view = summarize(p, OPTS)
  assert.equal(view.items.find((i) => i.key === 'big#2').title, 'עודכן')
  assert.equal(view.items.findIndex((i) => i.key === 'big#2'), 1)
  assert.equal(view.items.length, 33)
})

test('כישלון בשלב ההמשך: מאגר ok:false (עם פריטי שלב 1 שנשמרים) ו-failMore מסמן "הטעינה ברקע נכשלה"', () => {
  const failed = applyMore(startProgress(stage1()), { items: [], repos: [{ repo: 'big', ok: false, count: 0, truncated: false, failKind: 'unavailable' }], continuation: null, totals: {} })
  const v1 = summarize(failed, OPTS)
  assert.equal(v1.partial, true)
  assert.ok(v1.reasons.some((r) => r.code === 'repo-failed'))
  assert.equal(v1.total, 33, 'מה שכבר נטען נשאר מוצג')

  const net = summarize(failMore(startProgress(stage1())), OPTS)
  assert.equal(net.partial, true)
  assert.deepEqual(net.reasons.map((r) => r.code), ['more-failed'])
  assert.equal(net.pending, 0)
})

test('תקרת פריטים (capped) נדלקת וכבה רק לפי השרת, ומונעת את בדיקת ה-totalCount הכפולה', () => {
  const p = applyMore(startProgress(stage1()), { items: items('big', 31, 40), repos: [{ repo: 'big', ok: true, count: 10, truncated: true }], continuation: null, totals: { big: 100 }, capped: true })
  const view = summarize(p, OPTS)
  assert.deepEqual(view.reasons.map((r) => r.code), ['max-items'])
})

test('ciDegraded מצטבר בין שלבים ואינו משפיע על השלמות', () => {
  const p = applyMore(startProgress(stage1()), { items: items('big', 31, 100), repos: [{ repo: 'big', ok: true, count: 70, truncated: false }], continuation: null, totals: { big: 100 }, ciDegraded: true })
  const view = summarize(p, OPTS)
  assert.equal(view.partial, false)
  assert.ok(view.reasons.some((r) => r.code === 'ci-unavailable'))
})

test('טעינה שלמה בשלב אחד (בלי continuation) — שלמה מיד', () => {
  const view = summarize(startProgress({ items: items('a', 1, 4), repos: [{ repo: 'a', ok: true, count: 4, truncated: false }], continuation: null, totals: { a: 4 } }), OPTS)
  assert.equal(view.partial, false)
  assert.deepEqual(view.reasons, [])
})

test('מצב CI: ciRepos מהשלב הראשון ממתינים (הערה, לא חלקיות); applyCi מחיל על linkedPrs ומחשב מחדש "ממתין ל-"; failCi — "לא ידוע"', () => {
  const issue = makeIssue({ repo: 'big', number: 1, linkedPrs: [{ key: 'big#9', state: 'open', merged: false, draft: false, ci: 'unknown' }], waitingOn: 'reviewer' })
  const p0 = startProgress({ items: [issue], repos: [{ repo: 'big', ok: true, count: 1, truncated: false }], continuation: null, totals: { big: 1 }, ciRepos: ['big'] })
  assert.deepEqual(pendingCi(p0), ['big'])
  const v0 = summarize(p0, OPTS)
  assert.equal(v0.partial, false, 'CI ממתין לא הופך את הרשימה לחלקית')
  assert.deepEqual(v0.reasons.map((r) => [r.code, r.affectsCompleteness]), [['ci-pending', false]])

  const p1 = applyCi(p0, { prs: [{ key: 'big#9', ci: 'failing', draft: false }], degraded: false }, ['big'])
  assert.deepEqual(pendingCi(p1), [])
  const v1 = summarize(p1, OPTS)
  assert.equal(v1.items[0].linkedPrs[0].ci, 'failing')
  assert.equal(v1.items[0].waitingOn, 'author')
  assert.deepEqual(v1.reasons, [])
  assert.equal(p0.items.get('big#1').linkedPrs[0].ci, 'unknown', 'המצב המקורי לא משתנה')

  const v2 = summarize(failCi(p0, ['big']), OPTS)
  assert.equal(v2.items[0].linkedPrs[0].ci, 'unknown')
  assert.deepEqual(v2.reasons.map((r) => r.code), ['ci-unavailable'])
  assert.equal(v2.partial, false)
})
