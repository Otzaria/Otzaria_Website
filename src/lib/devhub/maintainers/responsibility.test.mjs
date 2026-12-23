/**
 * אחריות על מאגרים: הרשאה ≠ מתחזק בפועל ≠ אחראי תחום ≠ סוקר ≠ תורם; פעילות היא הערכה בלבד (responsibility.js).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ACTIVITY_LABEL, ROLES, authorityOf, buildResponsibilities, estimatedFromCatalog, validateDesignationChange } from './responsibility.js'

const perms = [
  { repo: 'otzaria', login: 'alice', level: 'admin', isOrgOwner: true, source: 'owner-export' },
  { repo: 'otzaria', login: 'bob', level: 'write', isOrgOwner: false, source: 'owner-export' },
  { repo: 'otzaria', login: 'carol', level: 'triage', isOrgOwner: false, source: 'owner-export' },
]
const designations = [
  { repo: 'otzaria', login: 'bob', role: 'maintainer', source: 'owner-declared' },
  { repo: 'otzaria', login: 'carol', role: 'reviewer', source: 'codeowners' },
  { repo: 'otzaria', login: 'bob', role: 'domain-owner', area: 'חיפוש', source: 'owner-declared' },
]
const catalog = [{ repo: 'otzaria', maintainersUnconfirmed: ['dave', 'bob'] }, { repo: 'otzaria-library', maintainersUnconfirmed: ['dave'] }]

test('התפקידים הרשמיים מוגדרים ומופרדים מרמות ההרשאה', () => {
  assert.deepEqual([...ROLES], ['maintainer', 'domain-owner', 'reviewer', 'contributor', 'backup'])
  assert.equal(ACTIVITY_LABEL, 'לפי פעילות, לא רשמי')
})

test('הרשאת Admin/Owner בלבד אינה הופכת לאדם מתחזק בפועל', () => {
  const r = buildResponsibilities({ permissions: perms, designations })
  const alice = r.find((x) => x.login === 'alice')
  assert.equal(alice.permission.level, 'admin')
  assert.equal(alice.designations.length, 0)
  assert.equal(authorityOf(alice), 'permission-only')
})

test('הצהרה רשמית: מתחזק בפועל ואחראי תחום נקראים בנפרד מהרשאת Write', () => {
  const r = buildResponsibilities({ permissions: perms, designations })
  const bob = r.find((x) => x.login === 'bob' && x.repo === 'otzaria')
  assert.equal(bob.permission.level, 'write')
  assert.deepEqual(bob.designations.map((d) => d.role).sort(), ['domain-owner', 'maintainer'])
  assert.ok(bob.designations.every((d) => d.official === true))
  assert.equal(authorityOf(bob), 'official')
  assert.equal(bob.designations.find((d) => d.role === 'domain-owner').area, 'חיפוש')
  assert.equal(authorityOf(r.find((x) => x.login === 'carol')), 'official') // סוקר רשמי
})

test('פעילות לבדה (מיזוגים/קומיטים) לעולם לא נותנת סמכות: estimated בלבד, עם התווית "לפי פעילות, לא רשמי"', () => {
  const r = buildResponsibilities({ permissions: [], designations: [], estimated: estimatedFromCatalog(catalog) })
  const dave = r.find((x) => x.login === 'dave' && x.repo === 'otzaria')
  assert.equal(dave.permission, null)
  assert.equal(authorityOf(dave), 'estimated')
  assert.deepEqual(dave.estimated, [{ role: 'maintainer', official: false, source: 'activity-estimate', label: 'לפי פעילות, לא רשמי' }])
  assert.equal(dave.designations.length, 0)
})

test('הערכה ורשמי יחד: הרשמי גובר, ההערכה נשמרת כסימון נפרד ולא מוסיפה סמכות', () => {
  const r = buildResponsibilities({ permissions: perms, designations, estimated: estimatedFromCatalog(catalog) })
  const bob = r.find((x) => x.login === 'bob' && x.repo === 'otzaria')
  assert.equal(authorityOf(bob), 'official')
  assert.equal(bob.estimated.length, 1)
  const dave = r.find((x) => x.login === 'dave' && x.repo === 'otzaria-library')
  assert.equal(authorityOf(dave), 'estimated')
})

test('תורם בלי הרשאה: רשום כ-contributor רק כשהוצהר; אחרת אין סמכות', () => {
  const r = buildResponsibilities({ permissions: [{ repo: 'otzaria', login: 'zed', level: 'read', isOrgOwner: false, source: 'owner-export' }], designations: [] })
  assert.equal(authorityOf(r[0]), 'permission-only')
  const r2 = buildResponsibilities({ permissions: [], designations: [{ repo: 'otzaria', login: 'zed', role: 'contributor', source: 'owner-declared' }] })
  assert.equal(authorityOf(r2[0]), 'official')
  assert.equal(r2[0].permission, null)
})

test('הצהרה עם תפקיד לא מוכר נדחית (לא מתעלמים בשקט)', () => {
  assert.throws(() => buildResponsibilities({ permissions: [], designations: [{ repo: 'a', login: 'b', role: 'boss', source: 'owner-declared' }] }), /boss/)
})

test('מקור הצהרה לא רשמי (activity) לא מתקבל כהצהרה', () => {
  assert.throws(() => buildResponsibilities({ permissions: [], designations: [{ repo: 'a', login: 'b', role: 'maintainer', source: 'activity-estimate' }] }), /מקור/)
})

test('הוספת מתחזק נוסף או גיבוי: רק Owner (למתחזק) או מתחזק רשמי של אותו מאגר (לגיבוי/סוקר); לא משתמש רגיל ולא מי שרק מיזג', () => {
  const r = buildResponsibilities({ permissions: perms, designations, estimated: estimatedFromCatalog(catalog) })
  const ask = (actor, change) => validateDesignationChange({ actor, change, responsibilities: r })
  assert.deepEqual(ask('alice', { repo: 'otzaria', login: 'eve', role: 'maintainer' }), { allowed: true, reason: 'owner' })
  assert.equal(ask('bob', { repo: 'otzaria', login: 'eve', role: 'maintainer' }).allowed, false) // מתחזק רשמי אינו ממנה מתחזק
  assert.deepEqual(ask('bob', { repo: 'otzaria', login: 'eve', role: 'backup' }), { allowed: true, reason: 'official-maintainer' })
  assert.deepEqual(ask('bob', { repo: 'otzaria', login: 'eve', role: 'reviewer' }), { allowed: true, reason: 'official-maintainer' })
  assert.equal(ask('bob', { repo: 'otzaria-library', login: 'eve', role: 'reviewer' }).allowed, false) // מאגר אחר
  assert.equal(ask('dave', { repo: 'otzaria', login: 'eve', role: 'reviewer' }).allowed, false) // רק הערכת פעילות
  assert.equal(ask('carol', { repo: 'otzaria', login: 'eve', role: 'reviewer' }).allowed, false) // סוקר
  assert.match(ask('dave', { repo: 'otzaria', login: 'eve', role: 'reviewer' }).reason, /פעילות/)
  assert.equal(ask('nobody', { repo: 'otzaria', login: 'eve', role: 'reviewer' }).allowed, false)
})
