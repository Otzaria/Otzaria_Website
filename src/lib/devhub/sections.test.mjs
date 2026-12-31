/**
 * לשוניות אזור המפתחים, הרשאת הצפייה ומתג ההפעלה (sections.js, flags.js). הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEVHUB_SECTIONS, activeSectionId, canSeeAudience, devhubTabs, groupDevhubSections } from './sections.js'
import { isDevhubEnabled } from './flags.js'

test('isDevhubEnabled: כבוי כברירת מחדל, רק 1/true מפעיל', () => {
  assert.equal(isDevhubEnabled({}), false)
  assert.equal(isDevhubEnabled({ DEVELOPER_HUB_ENABLED: '' }), false)
  assert.equal(isDevhubEnabled({ DEVELOPER_HUB_ENABLED: '0' }), false)
  assert.equal(isDevhubEnabled({ DEVELOPER_HUB_ENABLED: 'yes' }), false)
  assert.equal(isDevhubEnabled({ DEVELOPER_HUB_ENABLED: '1' }), true)
  assert.equal(isDevhubEnabled({ DEVELOPER_HUB_ENABLED: 'TRUE' }), true)
})

test('canSeeAudience: אורח לא רואה כלום; member — כל מחובר; developer — מפתח ומנהל כללי בלבד', () => {
  assert.equal(canSeeAudience(null, 'member'), false)
  assert.equal(canSeeAudience({ role: 'user' }, 'member'), true)
  assert.equal(canSeeAudience({ role: 'user' }, 'developer'), false)
  for (const role of ['admin_books', 'admin_plugins', 'admin_ocr', 'model_trainer', 'private_ocr']) {
    assert.equal(canSeeAudience({ role }, 'developer'), false, role)
  }
  assert.equal(canSeeAudience({ role: 'developer' }, 'developer'), true)
  assert.equal(canSeeAudience({ role: 'admin' }, 'developer'), true)
  // תפקידים מרובים: מספיק שאחד מתיר
  assert.equal(canSeeAudience({ role: 'admin_ocr', roles: ['admin_ocr', 'developer'] }, 'developer'), true)
})

test('devhubTabs: משתמש רגיל רואה רק לשוניות member; אורח — אף אחת', () => {
  const memberIds = DEVHUB_SECTIONS.filter((s) => s.audience === 'member' && !s.requires).map((s) => s.id)
  assert.deepEqual(devhubTabs({ role: 'user' }).map((s) => s.id), memberIds)
  assert.deepEqual(devhubTabs(null), [])
  // לשונית הפעולות — רק כשחבילת הפעולות פועלת, ורק למפתח / מנהל כללי
  assert.deepEqual(devhubTabs({ role: 'developer' }).map((s) => s.id), DEVHUB_SECTIONS.filter((s) => !s.requires).map((s) => s.id))
  assert.deepEqual(devhubTabs({ role: 'developer' }, { actionsEnabled: true, takeEnabled: true, rulesEnabled: true, transferEnabled: true }).map((s) => s.id), DEVHUB_SECTIONS.map((s) => s.id))
  assert.ok(!devhubTabs({ role: 'user' }, { actionsEnabled: true }).some((s) => s.id === 'actions'))
})

test('activeSectionId: ההתאמה הארוכה ביותר, עם או בלי / בסוף', () => {
  assert.equal(activeSectionId('/library/developers'), 'overview')
  assert.equal(activeSectionId('/library/developers/'), 'overview')
  assert.equal(activeSectionId('/library/developers/repos'), 'repos')
  assert.equal(activeSectionId('/library/developers/glossary/x'), 'glossary')
  assert.equal(activeSectionId('/library/developersX'), null)
  assert.equal(activeSectionId('/library'), null)
})

test('כל הלשוניות תחת /library/developers, במזהים ייחודיים', () => {
  const ids = new Set()
  for (const s of DEVHUB_SECTIONS) {
    assert.ok(s.href === '/library/developers' || s.href.startsWith('/library/developers/'), s.href)
    assert.ok(!ids.has(s.id), s.id)
    ids.add(s.id)
  }
})

test('כל /library/developers דורש התחברות (protected-routes)', async () => {
  const { isProtectedPath } = await import('../protected-routes.js')
  assert.equal(isProtectedPath('/library/developers'), true)
  assert.equal(isProtectedPath('/library/developers/repos'), true)
})

test('devhubTabs: "כל האיסויים" ו"כל ה-PR" גלויות לכל משתמש מחובר ולא לאורח', () => {
  for (const id of ['issues', 'prs']) {
    assert.ok(devhubTabs({ role: 'user' }).some((s) => s.id === id), id)
    assert.ok(!devhubTabs(null).some((s) => s.id === id), id)
    assert.equal(activeSectionId(`/library/developers/${id}`), id)
  }
})

test('devhubTabs: מרכז העבודה, המשימות שלי וה-PRs שלי תמיד גלויים למחובר; משימות פנויות וכללי הקצאה רק מאחורי המתג שלהם', () => {
  const ids = (user, opts) => devhubTabs(user, opts).map((s) => s.id)
  for (const id of ['hub', 'mine', 'mine-prs']) assert.ok(ids({ role: 'user' }).includes(id), id)
  assert.ok(!ids({ role: 'user' }).includes('free-tasks'))
  assert.ok(ids({ role: 'user' }, { takeEnabled: true }).includes('free-tasks'))
  assert.ok(!ids({ role: 'user' }, { takeEnabled: true }).includes('rules'))
  // כללי הקצאה: מפתח / מנהל כללי בלבד, ורק כשהמתג דלוק
  assert.ok(!ids({ role: 'developer' }, { takeEnabled: true }).includes('rules'))
  assert.ok(ids({ role: 'developer' }, { rulesEnabled: true }).includes('rules'))
  assert.ok(!ids({ role: 'user' }, { rulesEnabled: true }).includes('rules'))
  // תורי האחריות באותו מתג כמו הכללים: בלעדיו אין לשונית, ורק מפתח רואה
  assert.ok(ids({ role: 'developer' }, { rulesEnabled: true }).includes('queue-config'))
  assert.ok(!ids({ role: 'developer' }, { takeEnabled: true }).includes('queue-config'))
  assert.ok(!ids({ role: 'user' }, { rulesEnabled: true }).includes('queue-config'))
  // העברה ושכפול: מפתח / מנהל כללי בלבד, ורק כשמתג ההעברה דלוק; לא מתבלבלת עם תור ההעברות
  assert.ok(!ids({ role: 'developer' }, { actionsEnabled: true }).includes('transfer-tools'))
  assert.ok(ids({ role: 'developer' }, { transferEnabled: true }).includes('transfer-tools'))
  assert.ok(!ids({ role: 'user' }, { transferEnabled: true }).includes('transfer-tools'))
  assert.equal(activeSectionId('/library/developers/transfer'), 'transfer-tools')
  assert.equal(activeSectionId('/library/developers/queues/transfer'), 'transfer')
  assert.equal(activeSectionId('/library/developers/mine/prs'), 'mine-prs')
  assert.equal(activeSectionId('/library/developers/mine'), 'mine')
  assert.equal(activeSectionId('/library/developers/free-tasks'), 'free-tasks')
})

test('grouped navigation covers each permitted section exactly once and preserves role filtering', () => {
  for (const role of ['developer', 'user']) {
    const tabs = devhubTabs({ role }, { actionsEnabled: true, takeEnabled: true, rulesEnabled: true, transferEnabled: true })
    const groups = groupDevhubSections(tabs)
    assert.equal(groups.length, role === 'developer' ? 5 : 4)
    const ids = groups.flatMap((g) => g.children.map((t) => t.id))
    assert.deepEqual(ids.sort(), tabs.map((t) => t.id).sort())
    assert.ok(groups.find((g) => g.id === 'personal').children.some((t) => t.id === 'account'))
    assert.equal(ids.includes('reports'), role === 'developer')
  }
})
