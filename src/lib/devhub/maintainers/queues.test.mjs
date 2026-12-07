/**
 * תור עבודה לכל מתחזק לפי המאגרים שבאחריותו (queues.js): מקור האחריות מסומן, והערכה מסומנת "לפי פעילות, לא רשמי".
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildResponsibilities, estimatedFromCatalog } from './responsibility.js'
import { buildMaintainerQueue, queueSummaryLine } from './queues.js'

const perms = [
  { repo: 'otzaria', login: 'bob', level: 'write', isOrgOwner: false, source: 'owner-export' },
  { repo: 'otzaria-library', login: 'bob', level: 'triage', isOrgOwner: false, source: 'owner-export' },
]
const designations = [{ repo: 'otzaria', login: 'bob', role: 'maintainer', source: 'owner-declared' }]
const catalog = [{ repo: 'otzaria', maintainersUnconfirmed: ['dave'] }, { repo: 'otzaria-library', maintainersUnconfirmed: ['dave', 'bob'] }]
const R = buildResponsibilities({ permissions: perms, designations, estimated: estimatedFromCatalog(catalog) })

const it = (o) => ({ kind: 'issue', state: 'open', repo: 'otzaria', number: 1, title: 't', waitingOn: 'maintainer', status: 'ממתין לסיווג', assignees: [], requestedReviewers: [], reviewers: [], ci: 'none', draft: false, blocked: false, updatedAt: '2026-12-01T00:00:00Z', ...o })
const items = [
  it({ number: 1 }),
  it({ number: 2, assignees: ['x'], status: 'בעבודה', waitingOn: 'none' }),
  it({ number: 3, kind: 'pr', waitingOn: 'reviewer', requestedReviewers: ['bob'], status: 'בסקירה' }),
  it({ number: 4, kind: 'pr', waitingOn: 'reviewer', requestedReviewers: ['someone'], status: 'בסקירה' }),
  it({ number: 5, kind: 'pr', waitingOn: 'reviewer', requestedReviewers: [], status: 'בסקירה' }),
  it({ number: 6, kind: 'pr', waitingOn: 'author', ci: 'failing' }),
  it({ number: 7, waitingOn: 'info', status: 'ממתין למידע' }),
  it({ number: 8, blocked: true, status: 'מוכן לטיפול' }),
  it({ number: 9, repo: 'otzaria-library' }),
  it({ number: 10, repo: 'other-repo' }),
  it({ number: 11, state: 'closed' }),
  it({ number: 12, kind: 'pr', draft: true, waitingOn: 'author' }),
]

test('התור כולל רק מאגרים שבאחריות המתחזק, ומסמן את בסיס האחריות לכל מאגר', () => {
  const q = buildMaintainerQueue({ login: 'bob', responsibilities: R, items })
  assert.deepEqual(q.repos.map((r) => [r.repo, r.basis]), [['otzaria', 'official'], ['otzaria-library', 'estimated']])
  assert.ok(!q.entries.some((e) => e.repo === 'other-repo'))
  assert.ok(!q.entries.some((e) => e.number === 11)) // סגור
})

test('חלוקה לסלים: סיווג, הבהרה, סקירה שלי, סקירה ללא סוקר, ממתין לכותב/בדיקות, חסום', () => {
  const q = buildMaintainerQueue({ login: 'bob', responsibilities: R, items })
  const nums = (k) => q.sections[k].map((e) => e.number).sort((a, b) => a - b)
  assert.deepEqual(nums('triage'), [1, 9])
  assert.deepEqual(nums('info'), [7])
  assert.deepEqual(nums('reviewMine'), [3])
  assert.deepEqual(nums('reviewUnassigned'), [5])
  assert.deepEqual(nums('ciFailing'), [6])
  assert.deepEqual(nums('blocked'), [8])
  // PR שביקשו סקירה ממישהו אחר — לא בתור של bob
  assert.ok(!Object.values(q.sections).flat().some((e) => e.number === 4))
  // טיוטה לא נספרת
  assert.ok(!Object.values(q.sections).flat().some((e) => e.number === 12))
})

test('פריטים במאגר באחריות מוערכת מסומנים "לפי פעילות, לא רשמי"; רשמיים בלי סימון', () => {
  const q = buildMaintainerQueue({ login: 'bob', responsibilities: R, items })
  const e1 = q.sections.triage.find((e) => e.number === 1)
  const e9 = q.sections.triage.find((e) => e.number === 9)
  assert.equal(e1.basis, 'official')
  assert.equal(e1.basisLabel, null)
  assert.equal(e9.basis, 'estimated')
  assert.equal(e9.basisLabel, 'לפי פעילות, לא רשמי')
})

test('שיוך למתחזק לאחריות אינו מוציא issue מרשימת המשימות הפנויות: stillAvailableAsTask לפי מטפל בפועל', () => {
  const q = buildMaintainerQueue({ login: 'bob', responsibilities: R, items })
  assert.equal(q.sections.triage.find((e) => e.number === 1).stillAvailableAsTask, true)
  assert.equal(q.entries.find((e) => e.number === 2).stillAvailableAsTask, false)
})

test('מתחזק מוערך בלבד (dave) מקבל תור עם הערה שהוא משוער; בלי אחריות — תור ריק עם סיבה', () => {
  const qd = buildMaintainerQueue({ login: 'dave', responsibilities: R, items })
  assert.equal(qd.estimatedOnly, true)
  assert.ok(qd.notice.includes('לפי פעילות, לא רשמי'))
  const qn = buildMaintainerQueue({ login: 'nobody', responsibilities: R, items })
  assert.deepEqual([qn.entries.length, qn.empty], [0, 'no-responsibility'])
})

test('הרשאת Admin בלבד, בלי הצהרה, לא יוצרת תור (הרשאה ≠ אחריות)', () => {
  const R2 = buildResponsibilities({ permissions: [{ repo: 'otzaria', login: 'erin', level: 'admin', isOrgOwner: true, source: 'owner-export' }], designations: [] })
  const q = buildMaintainerQueue({ login: 'erin', responsibilities: R2, items })
  assert.equal(q.empty, 'no-responsibility')
  assert.equal(q.permissionOnlyRepos.length, 1)
})

test('queueSummaryLine: שורה אחת בעברית, עם הערכה מסומנת', () => {
  const q = buildMaintainerQueue({ login: 'bob', responsibilities: R, items })
  assert.equal(queueSummaryLine(q), 'bob: 2 מאגרים (1 רשמי, 1 משוער — לפי פעילות, לא רשמי) | לסיווג 2 | להבהרה 1 | סקירה שלי 1 | סקירה בלי סוקר 1 | בדיקות נכשלו 1 | חסומים 1')
})

test('regression: queueSummaryLine בעברית תקינה למאגר אחד ("מאגר אחד", לא "1 מאגרים")', () => {
  const q = buildMaintainerQueue({ login: 'dave', responsibilities: buildResponsibilities({ permissions: [], designations: [], estimated: estimatedFromCatalog([{ repo: 'otzaria', maintainersUnconfirmed: ['dave'] }]) }), items })
  assert.match(queueSummaryLine(q), /^dave: מאגר אחד \(0 רשמי, 1 משוער — לפי פעילות, לא רשמי\) \|/)
})
