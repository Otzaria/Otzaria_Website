/**
 * רמות הרשאה (GitHub) מופרדות מתפקיד בפועל: permissions.js. הרצה:
 * node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/lib/devhub/maintainers/permissions.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LEVELS, LEVEL_HE, maxLevel, normalizeLevel, parsePermissionsCsv } from './permissions.js'

test('רמות ההרשאה לפי סדר, עם שמות בעברית', () => {
  assert.deepEqual([...LEVELS], ['read', 'triage', 'write', 'maintain', 'admin'])
  for (const l of [...LEVELS, 'owner']) assert.match(LEVEL_HE[l], /[א-ת]/)
})

test('normalizeLevel: pull/push, רישיות, ערך לא מוכר = null (לא מנוחש)', () => {
  assert.equal(normalizeLevel('pull'), 'read')
  assert.equal(normalizeLevel('push'), 'write')
  assert.equal(normalizeLevel('Admin'), 'admin')
  assert.equal(normalizeLevel('custom-role-x'), null)
  assert.equal(normalizeLevel(''), null)
})

test('maxLevel: הגבוהה ביותר, ריק כשאין', () => {
  assert.equal(maxLevel(['read', 'write', 'triage']), 'write')
  assert.equal(maxLevel([]), null)
  assert.equal(maxLevel(['zzz']), null)
})

const CSV = '﻿repo,login,effective_role,sources,is_org_owner,mismatch,observed_activity\n' +
  'otzaria,alice,admin,"org-owner(admin);direct(admin)",yes,,"merged 5 of sampled PRs"\n' +
  'otzaria,bob,write,team:contributors(write),no,,\n' +
  'otzaria,carol,read,org-base(read),no,,\n' +
  'otzaria-library,bob,triage,direct(triage),no,"reported triage vs explained read",\n' +
  'otzaria-library,dave,,unexplained(base role not readable or custom role),no,,\n'

test('parsePermissionsCsv: שורה לכל (repo, login); הרשאה מהייצוא היא official; פעילות נשארת estimated', () => {
  const rows = parsePermissionsCsv(CSV)
  assert.equal(rows.length, 5)
  assert.deepEqual(rows[0], { repo: 'otzaria', login: 'alice', level: 'admin', isOrgOwner: true, sources: 'org-owner(admin);direct(admin)', mismatch: '', activityNote: 'merged 5 of sampled PRs', source: 'owner-export' })
  assert.equal(rows[1].isOrgOwner, false)
  assert.equal(rows[3].mismatch, 'reported triage vs explained read')
  assert.equal(rows[4].level, null) // הרשאה לא מוסברת: לא ממציאים
})

test('parsePermissionsCsv: קלט ריק או בלי כותרת נדרשת — שגיאה ברורה, לא תוצאה שקטה', () => {
  assert.deepEqual(parsePermissionsCsv(''), [])
  assert.throws(() => parsePermissionsCsv('a,b\n1,2\n'), /effective_role/)
})
