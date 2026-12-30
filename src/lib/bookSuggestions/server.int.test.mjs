/**
 * הצעות ספרים (server.js) מול MongoDB אמיתי: שליחה, קישור שבור, כפילות ומגבלת קצב, "ההצעות שלי" ותשובה חדשה,
 * רשימת הניהול והכרעות מקבילות. הרצה: npm run test:node
 */
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import User from '../../models/User.js'
import BookSuggestion from '../../models/BookSuggestion.js'
import { startMongo } from '../corrections/testing/mongo.js'
import {
  ADMIN_PAGE_SIZE, DUPLICATE_MESSAGE, MISSING_LINK_MESSAGE, RATE_LIMIT_MESSAGE, SUGGESTIONS_PER_DAY,
  createSuggestion, decideSuggestion, listAdminSuggestions, listMySuggestions, markSuggestionsSeen,
} from './server.js'

let db
before(async () => { db = await startMongo() })
after(async () => { if (!db.skip) await db.stop() })

let writer, other, admin
const who = (u) => ({ _id: String(u._id), name: u.name })
beforeEach(async () => {
  if (db.skip) return
  await db.reset()
  const users = await User.create([
    { name: 'מציע', email: 'a@x.test', isVerified: true },
    { name: 'אחר', email: 'b@x.test', isVerified: true },
    { name: 'מנהל', email: 'c@x.test', isVerified: true },
  ])
  ;[writer, other, admin] = users.map(who)
})

const body = (extra) => ({
  bookName: 'אחי וראש', authorEra: 'אחרונים', link: 'https://hebrewbooks.org/14', confirmedNew: true,
  pagesCommitment: '20', clarity: 'clear', scriptType: 'rashi', textStreams: '2', ...extra,
})
const check = (status) => async () => ({ status })
const send = (user, extra, status = 'ok') => createSuggestion(user, body(extra), { check: check(status) })
const adminList = (query = '') => listAdminSuggestions(new URLSearchParams(query))

test('שליחה: נשמרת עם כל השדות, ומופיעה רק אצל המציע', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const sent = await send(writer, {}, 'unverified')
  assert.equal(sent.ok, true)
  const saved = await BookSuggestion.findById(sent.suggestion._id).lean()
  assert.deepEqual(
    [saved.bookName, saved.pagesCommitment, saved.textStreams, saved.linkStatus, saved.userName, saved.status, saved.confirmedNew],
    ['אחי וראש', 20, 2, 'unverified', 'מציע', 'pending', true]
  )
  assert.equal((await listMySuggestions(writer)).suggestions.length, 1)
  assert.equal((await listMySuggestions(other)).suggestions.length, 0)
})

test('שדה חסר או קישור שלא קיים — לא נשמר כלום, והשגיאה מצביעה על השדה', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const missing = await send(writer, { scriptType: '' })
  assert.deepEqual([missing.status, missing.field], [400, 'scriptType'])
  assert.deepEqual(await send(writer, {}, 'missing'), { ok: false, status: 400, error: MISSING_LINK_MESSAGE, field: 'link' })
  assert.equal(await BookSuggestion.countDocuments(), 0)
})

test('אותו קישור פעמיים בהמתנה — נדחה; משתמש אחר יכול; מגבלה יומית', async (t) => {
  if (db.skip) return t.skip(db.skip)
  await send(writer)
  assert.equal((await send(writer)).error, DUPLICATE_MESSAGE)
  assert.equal((await send(other)).ok, true)
  for (let i = 1; i < SUGGESTIONS_PER_DAY; i += 1) assert.equal((await send(writer, { link: `https://hebrewbooks.org/${100 + i}` })).ok, true)
  assert.equal((await send(writer, { link: 'https://hebrewbooks.org/999' })).error, RATE_LIMIT_MESSAGE)
})

test('תשובת מנהל: המציע רואה אותה בלי שם המנהל, כ"חדשה" עד שנראתה', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const { suggestion } = await send(writer)
  const decided = await decideSuggestion(admin, suggestion._id, { action: 'approve', reply: 'תודה רבה' })
  assert.deepEqual([decided.suggestion.status, decided.suggestion.decidedByName, decided.suggestion.replies[0].byName], ['approved', 'מנהל', 'מנהל'])

  const mine = await listMySuggestions(writer)
  assert.equal(mine.suggestions[0].unseen, true)
  assert.equal(mine.suggestions[0].replies[0].text, 'תודה רבה')
  assert.ok(!JSON.stringify(mine).includes('byName') && !JSON.stringify(mine).includes('decidedBy'))

  // תשובה שהגיעה אחרי הטעינה (asOf) נשארת חדשה
  const early = new Date(Date.now() - 60_000).toISOString()
  await markSuggestionsSeen(writer, early)
  assert.equal((await listMySuggestions(writer)).suggestions[0].unseen, true)
  await markSuggestionsSeen(other, mine.asOf)
  assert.equal((await listMySuggestions(writer)).suggestions[0].unseen, true)
  await markSuggestionsSeen(writer, mine.asOf)
  assert.equal((await listMySuggestions(writer)).suggestions[0].unseen, false)
  assert.equal((await markSuggestionsSeen(writer, 'x')).status, 400)
})

test('הכרעות: תגובה בלבד לא משנה מצב; הכרעה שנייה — 409; החזרה לממתינות', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const { suggestion: { _id: id } } = await send(writer)
  assert.equal((await decideSuggestion(admin, id, { action: 'reply', reply: 'איזו מהדורה?' })).suggestion.status, 'pending')
  const both = await Promise.all([decideSuggestion(admin, id, { action: 'approve' }), decideSuggestion(admin, id, { action: 'reject', reply: 'לא' })])
  assert.deepEqual(both.map((r) => r.ok).sort(), [false, true])
  assert.equal(both.find((r) => !r.ok).status, 409)
  assert.equal((await decideSuggestion(admin, id, { action: 'reopen' })).suggestion.status, 'pending')
  assert.equal((await decideSuggestion(admin, 'nope', { action: 'approve' })).status, 404)
  assert.equal((await decideSuggestion(admin, 'a'.repeat(24), { action: 'approve' })).status, 404)
})

test('מייל למציע: רק מי שביקש ורק לכתובת מאומתת, על הכרעה או תגובה ולא על החזרה לממתינות', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const { suggestion: { _id: quiet } } = await send(writer)
  assert.equal((await decideSuggestion(admin, quiet, { action: 'approve', reply: 'כן' })).mail, null)

  const { suggestion: { _id: id } } = await send(writer, { notifyByEmail: true, link: 'https://hebrewbooks.org/15' })
  assert.deepEqual((await decideSuggestion(admin, id, { action: 'reply', reply: 'איזו מהדורה?' })).mail, { to: 'a@x.test', bookName: 'אחי וראש', action: 'reply', reply: 'איזו מהדורה?' })
  assert.deepEqual((await decideSuggestion(admin, id, { action: 'reject' })).mail, { to: 'a@x.test', bookName: 'אחי וראש', action: 'reject', reply: '' })
  assert.equal((await decideSuggestion(admin, id, { action: 'reopen' })).mail, null)
  await User.updateOne({ _id: writer._id }, { isVerified: false })
  const unverified = await decideSuggestion(admin, id, { action: 'approve' })
  assert.deepEqual([unverified.ok, unverified.mail], [true, null])
})

test('רשימת הניהול: ברירת המחדל ממתינות, מונים, עימוד וקלט לא תקין', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const base = { ...body(), user: writer._id, linkStatus: 'ok' }
  await BookSuggestion.create(Array.from({ length: ADMIN_PAGE_SIZE + 1 }, (_, i) => ({ ...base, bookName: `ספר ${i}` })))
  await BookSuggestion.create({ ...base, status: 'rejected' })
  const first = await adminList()
  assert.deepEqual([first.suggestions.length, first.total], [ADMIN_PAGE_SIZE, ADMIN_PAGE_SIZE + 1])
  assert.deepEqual(first.counts, { pending: ADMIN_PAGE_SIZE + 1, approved: 0, rejected: 1, all: ADMIN_PAGE_SIZE + 2 })
  assert.equal((await adminList('page=2')).suggestions.length, 1)
  assert.equal((await adminList('status=rejected')).total, 1)
  for (const bad of ['status=x', 'page=0', 'page=a']) assert.equal((await adminList(bad)).status, 400, bad)
})
