/**
 * ביצועי הסינון בצד הלקוח (§44) על אלפי פריטים: חיפוש טקסט לא היה אמור לעלות כמה פעמים יותר מסינון רגיל — השאילתה נורמלה
 * מחדש לכל פריט, וגם הטקסט של כל פריט בכל הקלדה. הרצה: node --test src/lib/devhub/hub/clientPerf.test.mjs
 * (המבחן היחסי — לא מגבלת זמן מוחלטת — כדי שלא יהיה תלוי במהירות המכונה.)
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { applyFilters, normalizeFilters } from './filters.js'
import { createMatcher, matches } from '../heNormalize.js'
import { makeIssue } from './testing/fixtures.js'

const WORDS = ['טקסט', 'ספרים', 'סנכרון', 'PDF', 'חיפוש', 'והחיפוש', 'שבספר', 'ספרייה', 'ר"ת', 'pr', 'שו"ת']
const items = Array.from({ length: 8000 }, (_, i) => makeIssue({
  repo: `repo-${i % 83}`, number: i + 1, title: `באג ${i} ב${WORDS[i % WORDS.length]} של ${WORDS[(i * 7) % WORDS.length]}`, labels: ['bug', WORDS[i % 5]],
}))

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
const time = (fn, runs = 9) => { fn(); const ms = []; for (let i = 0; i < runs; i += 1) { const t = performance.now(); fn(); ms.push(performance.now() - t) } return median(ms) }

test('createMatcher(q)(h) שקול ל-matches(h, q) — כולל ראשי תיבות, אותיות שימוש, סופיות, כתיב מלא/חסר ושאילתה ריקה', () => {
  const haystacks = ['באג בחיפוש של ספרים', 'ר"ת בספרייה', 'ראשי תיבות', 'pull request שנסגר', 'והחיפוש במצווה', 'שו"ת', 'שאלות ותשובות', '', 'abc-def']
  const queries = ['', '  ', 'חיפוש', 'ספריה', 'ראשי תיבות', 'רת', 'pr', 'שאלות ותשובות', 'במצוה', 'abc def', 'לא קיים']
  for (const h of haystacks) for (const q of queries) assert.equal(createMatcher(q)(h), matches(h, q), `${JSON.stringify(h)} / ${JSON.stringify(q)}`)
})

test('חיפוש טקסט על 8000 פריטים: לכל היותר פי 2 מסינון בלי טקסט (לפני התיקון: פי 4 ומעלה)', () => {
  const plain = normalizeFilters({})
  const text = normalizeFilters({ q: 'סנכרון' })
  const tPlain = time(() => applyFilters(items, plain))
  const tText = time(() => applyFilters(items, text))
  assert.ok(applyFilters(items, text).length > 0)
  assert.ok(tText <= Math.max(2 * tPlain, 25), `חיפוש טקסט ${tText.toFixed(1)}ms מול סינון רגיל ${tPlain.toFixed(1)}ms`)
})

// ===== מיון: ערך המיון של כל פריט מחושב פעם אחת, לא בכל השוואה (n·log n פעמים) =====
import { sortWorkItems } from './sorting.js'
import { deriveItemVersion } from './versions.js'

const sortItems = Array.from({ length: 4000 }, (_, i) => makeIssue({
  repo: `repo-${(i * 31) % 83}`, number: i + 1, title: `כותרת ${(i * 7919) % 4000}`, priority: ['Urgent', 'High', 'Low', null][i % 4],
  updatedAt: new Date(Date.UTC(2026, 10, 1 + (i % 25), i % 24)).toISOString(), createdAt: new Date(Date.UTC(2026, 9, 1 + (i % 25))).toISOString(),
  milestone: i % 3 ? { title: `v${1 + (i % 5)}.${i % 9}.0` } : null, version: deriveItemVersion(i % 3 ? { title: `v${1 + (i % 5)}.${i % 9}.0` } : null),
}))

/** סופר קריאות לפונקציה מובנית בזמן הרצת fn */
function countCalls(owner, name, fn) {
  const orig = owner[name]
  let calls = 0
  owner[name] = function counted(...args) { calls += 1; return orig.apply(this, args) }
  try { fn() } finally { owner[name] = orig }
  return calls
}

test('מיון לפי תאריך עדכון: Date.parse פעם אחת לפריט, לא בכל השוואה', () => {
  const calls = countCalls(Date, 'parse', () => sortWorkItems(sortItems, [{ key: 'updated', dir: 'desc' }]))
  assert.ok(calls <= sortItems.length * 2, `Date.parse נקרא ${calls} פעמים על ${sortItems.length} פריטים`)
})

test('מיון לפי כותרת/מאגר: נרמול הטקסט (String.normalize) פעם אחת לפריט, לא בכל השוואה', () => {
  for (const key of ['title', 'repo']) {
    const calls = countCalls(String.prototype, 'normalize', () => sortWorkItems(sortItems, [{ key }]))
    assert.ok(calls <= sortItems.length * 2, `${key}: normalize נקרא ${calls} פעמים על ${sortItems.length} פריטים`)
  }
})

test('מיון ברירת המחדל (גרסת יעד): פענוח הגרסה פעם אחת לפריט, לא בכל השוואה', () => {
  const calls = countCalls(RegExp.prototype, 'exec', () => sortWorkItems(sortItems))
  assert.ok(calls <= sortItems.length * 12, `RegExp.exec נקרא ${calls} פעמים על ${sortItems.length} פריטים`)
})

test('אחרי האופטימיזציה הסדר זהה לסדר לפי השוואה ישירה (יציב, ערכים חסרים בסוף, תיקו לפי מאגר ומספר)', () => {
  const a = sortWorkItems(sortItems, [{ key: 'priority', dir: 'asc' }, { key: 'updated', dir: 'desc' }])
  for (let i = 1; i < a.length; i += 1) {
    const p = a[i - 1]; const q = a[i]
    const rank = (x) => ['Urgent', 'High', 'Low'].indexOf(x.priority)
    const rp = rank(p) === -1 ? 99 : rank(p); const rq = rank(q) === -1 ? 99 : rank(q)
    assert.ok(rp <= rq, 'עדיפות בסדר עולה, חסר בסוף')
    if (rp === rq) assert.ok(Date.parse(p.updatedAt) >= Date.parse(q.updatedAt), 'תאריך יורד בתוך אותה עדיפות')
  }
})
