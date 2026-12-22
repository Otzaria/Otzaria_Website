import test from 'node:test'
import assert from 'node:assert/strict'
import { validateModels, diffModels, normalizeAllowlist, checkPrivateRepos, validateSettingsPatch, parseUsd, LIMITS } from './adminSettings.js'
import { BUILTIN_MODELS, resolveModels } from './models.js'

/** הרשימה המלאה כפי שהמסך שולח: כל המודלים המובנים במצבם הנוכחי */
const fullList = (overrides = {}, extra = []) => [
  ...resolveModels(undefined).map((m) => ({ id: m.id, label: m.label, enabled: m.enabled, effort: m.effort, inputPrice: m.input, outputPrice: m.output, ...(overrides[m.id] || {}) })),
  ...extra,
]

test('parseUsd: מספר בטווח, מעוגל לסנטים; מחרוזת/שלילי/מעל התקרה — null', () => {
  assert.equal(parseUsd(2.345, 10), 2.35)
  assert.equal(parseUsd(0, 10), 0)
  assert.equal(parseUsd('2', 10), null)
  assert.equal(parseUsd(-1, 10), null)
  assert.equal(parseUsd(11, 10), null)
  assert.equal(parseUsd(Infinity, 10), null)
})

test('validateModels: רשימה מלאה תקינה; מחיר מובנה ששווה למחירון נשמר null', () => {
  const r = validateModels(fullList())
  assert.equal(r.ok, true)
  const opus = r.entries.find((e) => e.id === 'claude-opus-5-5')
  assert.equal(opus.inputPrice, null)
  assert.equal(opus.outputPrice, null)
  const custom = validateModels(fullList({ 'claude-opus-5-5': { inputPrice: 3.5 } })).entries.find((e) => e.id === 'claude-opus-5-5')
  assert.equal(custom.inputPrice, 3.5)
})

test('validateModels: אי אפשר להסיר מודל מובנה — רק להשבית', () => {
  const list = fullList().filter((m) => m.id !== 'claude-haiku-5-5')
  const r = validateModels(list)
  assert.equal(r.ok, false)
  assert.match(r.error, /Haiku 5\.5/)
  assert.equal(validateModels(fullList({ 'claude-haiku-5-5': { enabled: false } })).ok, true)
})

test('validateModels: מודל מותאם — מזהה תקין ומחירים חובה', () => {
  assert.equal(validateModels(fullList({}, [{ id: 'claude-new-6', enabled: true, effort: 'high', inputPrice: 3, outputPrice: 15 }])).ok, true)
  assert.match(validateModels(fullList({}, [{ id: 'claude-new-6', inputPrice: 3 }])).error, /חובה להזין מחיר/)
  assert.match(validateModels(fullList({}, [{ id: 'gpt-4', inputPrice: 1, outputPrice: 1 }])).error, /מזהה מודל לא תקין/)
  assert.match(validateModels(fullList({}, [{ id: 'claude-X', inputPrice: 1, outputPrice: 1 }])).error, /מזהה מודל לא תקין/)
})

test('validateModels: שדות לא תקינים נדחים', () => {
  assert.match(validateModels(fullList({ 'claude-opus-5-5': { effort: 'turbo' } })).error, /רמת המאמץ/)
  assert.match(validateModels(fullList({ 'claude-opus-5-5': { inputPrice: -1 } })).error, /המחיר/)
  assert.match(validateModels(fullList({ 'claude-opus-5-5': { inputPrice: LIMITS.pricePerMillion + 1 } })).error, /המחיר/)
  assert.match(validateModels(fullList({ 'claude-opus-5-5': { enabled: 'yes' } })).error, /מצב ההפעלה/)
  assert.match(validateModels(fullList({ 'claude-opus-5-5': { secret: 1 } })).error, /שדה לא מוכר/)
  assert.match(validateModels([...fullList(), fullList()[0]]).error, /פעמיים/)
  assert.match(validateModels('x').error, /אינה תקינה/)
})

test('validateModels: חייב להישאר מודל מופעל', () => {
  const off = Object.fromEntries(BUILTIN_MODELS.map((m) => [m.id, { enabled: false }]))
  assert.match(validateModels(fullList(off)).error, /לפחות מודל מופעל/)
})

test('diffModels: נוסף, הוסר ושדות שהשתנו', () => {
  const before = validateModels(fullList({}, [{ id: 'claude-old-1', inputPrice: 1, outputPrice: 2 }])).entries
  const after = validateModels(fullList({ 'claude-opus-5-5': { enabled: false, effort: 'high' } }, [{ id: 'claude-new-6', inputPrice: 3, outputPrice: 15 }])).entries
  const d = diffModels(before, after)
  assert.deepEqual(d.added, ['claude-new-6'])
  assert.deepEqual(d.removed, ['claude-old-1'])
  assert.deepEqual(d.changed['claude-opus-5-5'], { enabled: { from: true, to: false }, effort: { from: 'medium', to: 'high' } })
  assert.equal(diffModels(undefined, validateModels(fullList()).entries).hasChanges, false)
})

test('normalizeAllowlist: שמות קיימים נשמרים בלי בדיקה, חדשים לבדיקה, הוסרו', () => {
  const r = normalizeAllowlist(['Secret-Repo', 'new-one', 'new-one'], ['secret-repo', 'gone'])
  assert.equal(r.ok, true)
  assert.deepEqual(r.names, ['secret-repo', 'new-one'])
  assert.deepEqual(r.newNames, ['new-one'])
  assert.deepEqual(r.removed, ['gone'])
  assert.match(normalizeAllowlist(['../x'], []).error, /שם מאגר לא תקין/)
  assert.match(normalizeAllowlist('x', []).error, /אינה תקינה/)
})

test('checkPrivateRepos: חדש חייב להיות מאגר פרטי קיים; שם קנוני מ-GitHub', () => {
  const repos = [{ name: 'Private-A', private: true }, { name: 'public-b', private: false }]
  assert.deepEqual(checkPrivateRepos(['old', 'private-a'], ['private-a'], repos), { ok: true, names: ['old', 'Private-A'] })
  assert.match(checkPrivateRepos(['public-b'], ['public-b'], repos).error, /ציבורי/)
  assert.match(checkPrivateRepos(['nope'], ['nope'], repos).error, /לא נמצא/)
})

test('validateSettingsPatch: שדה לא מוכר (למשל מפתח) נדחה', () => {
  assert.match(validateSettingsPatch({ apiKey: 'sk-ant-x' }, {}).error, /שדה לא מוכר: apiKey/)
  assert.equal(validateSettingsPatch(null, {}).ok, false)
  assert.equal(validateSettingsPatch([], {}).ok, false)
})

test('validateSettingsPatch: כללי — רק מה שהשתנה, ויומן בלי תוכן ההוראות', () => {
  const settings = { webTools: true, githubTools: true, defaultSessionLimitUsd: 2, defaultWeeklyLimitUsd: 10, monthlyBudgetUsd: 100, extraInstructions: 'abc' }
  const r = validateSettingsPatch({ webTools: false, githubTools: true, defaultSessionLimitUsd: 3, monthlyBudgetUsd: 100, extraInstructions: ' שלום \r\n' }, settings)
  assert.equal(r.ok, true)
  assert.deepEqual(r.update, { webTools: false, defaultSessionLimitUsd: 3, extraInstructions: 'שלום' })
  assert.deepEqual(r.audit.general, { webTools: { from: true, to: false }, defaultSessionLimitUsd: { from: 2, to: 3 }, extraInstructions: { fromLength: 3, toLength: 4 } })
  assert.equal(r.audit.models, null)
})

test('validateSettingsPatch: ערכים לא תקינים', () => {
  assert.match(validateSettingsPatch({ monthlyBudgetUsd: -5 }, {}).error, /תקרת ההוצאה/)
  assert.match(validateSettingsPatch({ defaultWeeklyLimitUsd: LIMITS.weeklyUsd + 1 }, {}).error, /השבועית/)
  assert.match(validateSettingsPatch({ webTools: 'on' }, {}).error, /המתג/)
  assert.match(validateSettingsPatch({ extraInstructions: 'א'.repeat(LIMITS.extraInstructions + 1) }, {}).error, /ארוכות מדי/)
  assert.match(validateSettingsPatch({ expectedUpdatedAt: 'not a date' }, {}).error, /גרסת ההגדרות/)
})

test('validateSettingsPatch: ברירת מחדל חייבת להיות מודל מופעל', () => {
  assert.match(validateSettingsPatch({ defaultModel: 'claude-fable-5-2' }, {}).error, /חייב להיות מופעל/)
  assert.match(validateSettingsPatch({ defaultModel: 'claude-unknown-1' }, {}).error, /אינו ברשימת/)
  const ok = validateSettingsPatch({ defaultModel: 'claude-sonnet-5-5' }, {})
  assert.deepEqual(ok.update, { defaultModel: 'claude-sonnet-5-5' })
  assert.deepEqual(ok.audit.models, { defaultModel: { from: 'claude-opus-5-5', to: 'claude-sonnet-5-5' } })
  // השבתת ברירת המחדל הנוכחית בלי להחליף אותה
  assert.match(validateSettingsPatch({ models: fullList({ 'claude-opus-5-5': { enabled: false } }) }, {}).error, /חייב להיות מופעל/)
  // השבתה + החלפה באותה בקשה
  const both = validateSettingsPatch({ models: fullList({ 'claude-opus-5-5': { enabled: false } }), defaultModel: 'claude-sonnet-5-5' }, {})
  assert.equal(both.ok, true)
  assert.equal(both.update.defaultModel, 'claude-sonnet-5-5')
  assert.ok(both.update.models)
})

test('validateSettingsPatch: רשימת מאגרים — מוחזרת לבדיקה רק כשהשתנתה', () => {
  assert.equal(validateSettingsPatch({ privateRepoAllowlist: ['a'] }, { privateRepoAllowlist: ['a'] }).allowlist, null)
  const r = validateSettingsPatch({ privateRepoAllowlist: ['b'] }, { privateRepoAllowlist: ['a'] })
  assert.deepEqual(r.allowlist, { names: ['b'], newNames: ['b'], removed: ['a'], ok: true })
  const d = validateSettingsPatch({ expectedUpdatedAt: '2026-12-22T10:00:00.000Z' }, {})
  assert.equal(d.expectedUpdatedAt.toISOString(), '2026-12-22T10:00:00.000Z')
})
