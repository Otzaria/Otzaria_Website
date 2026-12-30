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
  ADMIN_PAGE_SIZE, DUPLICATE_MESSAGE, MISSING_LINK_MESSAGE, MY_SUGGESTIONS_PAGE_SIZE, RATE_LIMIT_MESSAGE, SUGGESTIONS_PER_DAY,
  countUnseenSuggestions, createSuggestion, decideSuggestion, listAdminSuggestions, listMySuggestions, markSuggestionsSeen, prepareReplyMail,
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
  const sameTime = new Date()
  const decided = await decideSuggestion(admin, suggestion._id, { action: 'approve', reply: 'תודה רבה' }, { now: sameTime })
  assert.deepEqual([decided.suggestion.status, decided.suggestion.decidedByName, decided.suggestion.replies[0].byName], ['approved', 'מנהל', 'מנהל'])

  const mine = await listMySuggestions(writer)
  assert.equal(mine.suggestions[0].unseen, true)
  assert.equal(mine.suggestions[0].replies[0].text, 'תודה רבה')
  assert.ok(!JSON.stringify(mine).includes('byName') && !JSON.stringify(mine).includes('decidedBy'))

  // סימון גרסה קודמת או סימון מחשבון אחר אינו מסתיר את התשובה החדשה.
  const old = mine.suggestions.map(({ _id, revision }) => ({ _id, revision }))
  await markSuggestionsSeen(writer, old)
  assert.equal(await countUnseenSuggestions(writer), 0)
  await decideSuggestion(admin, suggestion._id, { action: 'reply', reply: 'נעדכן בהמשך' }, { now: sameTime })
  await markSuggestionsSeen(writer, old)
  assert.equal(await countUnseenSuggestions(writer), 1)
  const current = (await listMySuggestions(writer)).suggestions.map(({ _id, revision }) => ({ _id, revision }))
  await markSuggestionsSeen(other, current)
  assert.equal(await countUnseenSuggestions(writer), 1)
  await markSuggestionsSeen(writer, current)
  assert.equal(await countUnseenSuggestions(writer), 0)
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
  const replied = await decideSuggestion(admin, id, { action: 'reply', reply: 'איזו מהדורה?' })
  assert.deepEqual(await prepareReplyMail(replied.mail), { to: 'a@x.test', bookName: 'אחי וראש', action: 'reply', reply: 'איזו מהדורה?' })
  const rejected = await decideSuggestion(admin, id, { action: 'reject' })
  assert.deepEqual(await prepareReplyMail(rejected.mail), { to: 'a@x.test', bookName: 'אחי וראש', action: 'reject', reply: '' })
  assert.equal((await decideSuggestion(admin, id, { action: 'reopen' })).mail, null)
  await User.updateOne({ _id: writer._id }, { isVerified: false })
  const unverified = await decideSuggestion(admin, id, { action: 'approve' })
  assert.equal(unverified.ok, true)
  assert.equal(await prepareReplyMail(unverified.mail), null)
})

test('רשימת הניהול: ברירת המחדל ממתינות, מונים, עימוד וקלט לא תקין', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const base = { ...body(), user: writer._id, linkStatus: 'ok' }
  await BookSuggestion.create(Array.from({ length: ADMIN_PAGE_SIZE + 1 }, (_, i) => ({ ...base, bookName: `ספר ${i}`, link: `https://hebrewbooks.org/${i + 1}` })))
  await BookSuggestion.create({ ...base, status: 'rejected' })
  const first = await adminList()
  assert.deepEqual([first.suggestions.length, first.total], [ADMIN_PAGE_SIZE, ADMIN_PAGE_SIZE + 1])
  assert.deepEqual(first.counts, { pending: ADMIN_PAGE_SIZE + 1, approved: 0, rejected: 1, all: ADMIN_PAGE_SIZE + 2 })
  assert.equal((await adminList('page=2')).suggestions.length, 1)
  assert.equal((await adminList('status=rejected')).total, 1)
  for (const bad of ['status=x', 'page=0', 'page=a']) assert.equal((await adminList(bad)).status, 400, bad)
})

test('שליחות מקבילות: הצעה כפולה ומקום עשירי נשמרים פעם אחת בלבד', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const race = async (first, second) => {
    const gate = Promise.withResolvers()
    let arrived = 0
    const check = () => {
      if (++arrived === 2) gate.resolve({ status: 'ok' })
      return gate.promise
    }
    return Promise.all([first, second].map((fields) => createSuggestion(writer, body(fields), { check })))
  }
  const duplicate = await race({}, {})
  assert.deepEqual(duplicate.map((result) => result.ok ? 201 : result.status).sort(), [201, 409])
  for (let i = 1; i < SUGGESTIONS_PER_DAY - 1; i += 1) await send(writer, { link: `https://hebrewbooks.org/${100 + i}` })
  const last = await race({ link: 'https://hebrewbooks.org/991' }, { link: 'https://hebrewbooks.org/992' })
  assert.deepEqual(last.map((result) => result.ok ? 201 : result.status).sort(), [201, 429])
  assert.equal(await BookSuggestion.countDocuments(), SUGGESTIONS_PER_DAY)
})

test('רשימה אישית מדופדפת מציגה כל הצעה פעם אחת, כולל הצעות באותה אלפית שנייה', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const createdAt = new Date('2026-01-01T00:00:00Z')
  const base = { ...body(), user: writer._id, linkStatus: 'ok', createdAt, adminUpdatedAt: createdAt }
  await BookSuggestion.create(Array.from({ length: MY_SUGGESTIONS_PAGE_SIZE + 1 }, (_, i) => ({
    ...base, link: `https://hebrewbooks.org/${i + 1}`,
  })))

  const first = await listMySuggestions(writer)
  assert.equal(first.suggestions.length, MY_SUGGESTIONS_PAGE_SIZE)
  assert.equal(await countUnseenSuggestions(writer), MY_SUGGESTIONS_PAGE_SIZE + 1)
  await markSuggestionsSeen(writer, first.suggestions)
  assert.equal(await countUnseenSuggestions(writer), 1)

  const second = await listMySuggestions(writer, first.next)
  assert.equal(second.next, null)
  assert.equal(second.suggestions.length, 1)
  assert.equal(second.suggestions[0].unseen, true)
  assert.equal(new Set([...first.suggestions, ...second.suggestions].map((item) => item._id)).size, MY_SUGGESTIONS_PAGE_SIZE + 1)
  assert.equal((await listMySuggestions(writer, 'invalid')).status, 400)
})

test('מסך ניהול ישן וחזרה שיוצרת הצעה ממתינה כפולה מקבלים 409', async (t) => {
  if (db.skip) return t.skip(db.skip)
  const { suggestion } = await send(writer)
  const { _id, revision } = suggestion
  await decideSuggestion(admin, _id, { action: 'reply', reply: 'איזו מהדורה?', revision })
  assert.equal((await decideSuggestion(admin, _id, { action: 'approve', revision })).status, 409)
  assert.equal((await decideSuggestion(admin, _id, { action: 'approve', revision: revision + 1 })).ok, true)
  assert.equal((await send(writer)).ok, true)
  assert.equal((await decideSuggestion(admin, _id, { action: 'reopen' })).status, 409)
  assert.equal((await BookSuggestion.findById(_id)).status, 'approved')
})
