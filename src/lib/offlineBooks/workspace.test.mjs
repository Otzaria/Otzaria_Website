import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildWorkspace, describeSyncResult, editorHref, localPageState, mergeWorkspace, pagesToPrepare, summarizeWorkspace } from './workspace.js'

const user = 'u1'
const publicBook = { _id: 'b1', name: 'בית יוסף', slug: 'beit-yosef', totalPages: 10 }
const hiddenBook = { _id: 'b2', name: 'מוסתר', slug: 'hidden', isHidden: true }
const personal = { _id: 'b3', name: 'אישי', slug: 'mine', ownerId: 'u1', isPrivate: true, totalPages: 3 }

test('buildWorkspace: claimed public pages and editable personal pages, personal books first', () => {
  const books = buildWorkspace({
    userId: user,
    books: [publicBook, hiddenBook, personal],
    claimedPages: [
      { book: 'b1', pageNumber: 4, status: 'in-progress', claimedBy: 'u1' },
      { book: 'b2', pageNumber: 1, status: 'in-progress', claimedBy: 'u1' },
    ],
    personalPages: [
      { book: 'b3', pageNumber: 2, status: 'available', claimedBy: null },
      { book: 'b3', pageNumber: 1, status: 'in-progress', claimedBy: 'u1' },
      { book: 'b3', pageNumber: 3, status: 'in-progress', claimedBy: 'other' },
    ],
  })
  assert.deepEqual(books.map(b => b.path), ['mine', 'beit-yosef'])
  assert.equal(books[0].personal, true)
  assert.deepEqual(books[0].pages.map(p => p.pageNumber), [1, 2])
  assert.deepEqual(books[1].pages, [{ pageNumber: 4, status: 'in-progress', mine: true }])
})

test('buildWorkspace: hidden books are visible to library admins only', () => {
  const args = { userId: user, books: [hiddenBook], claimedPages: [{ book: 'b2', pageNumber: 1, status: 'in-progress', claimedBy: 'u1' }] }
  assert.equal(buildWorkspace(args).length, 0)
  assert.equal(buildWorkspace({ ...args, isAdmin: true }).length, 1)
})

test('buildWorkspace: completed pages are not offered and an empty personal book still appears', () => {
  const books = buildWorkspace({ userId: user, books: [personal], personalPages: [{ book: 'b3', pageNumber: 1, status: 'completed', claimedBy: 'u1' }] })
  assert.equal(books.length, 1)
  assert.deepEqual(books[0].pages, [])
})

test('localPageState orders problem > draft > ready', () => {
  assert.equal(localPageState(null), 'not-prepared')
  assert.equal(localPageState({}), 'ready')
  assert.equal(localPageState({ draft: {} }), 'draft')
  assert.equal(localPageState({ inFlight: {} }), 'draft')
  assert.equal(localPageState({ draft: {}, problem: { code: 'x' } }), 'problem')
})

test('mergeWorkspace keeps local drafts the server no longer lists', () => {
  const server = [{ id: 'b1', name: 'בית יוסף', path: 'beit-yosef', pages: [{ pageNumber: 4, status: 'in-progress', mine: true }] }]
  const records = [
    { bookPath: 'beit-yosef', pageNumber: 4, draft: { content: 'x' } },
    { bookPath: 'beit-yosef', pageNumber: 9, data: { status: 'available' } },
    { bookPath: 'other', pageNumber: 2, book: { name: 'אחר' }, data: {} },
  ]
  const merged = mergeWorkspace(server, records)
  assert.deepEqual(merged[0].pages.map(p => [p.pageNumber, p.state, p.orphan]), [[4, 'draft', false], [9, 'ready', true]])
  assert.equal(merged[1].name, 'אחר')
  assert.equal(merged[1].pages[0].orphan, true)
})

test('mergeWorkspace offline (no server list) shows only local copies, not as orphans', () => {
  const merged = mergeWorkspace(null, [{ bookPath: 'a', pageNumber: 1, book: { name: 'א' }, data: {} }])
  assert.equal(merged.length, 1)
  assert.equal(merged[0].pages[0].orphan, false)
})

test('summarizeWorkspace and pagesToPrepare', () => {
  const books = [
    { path: 'a', pages: [{ pageNumber: 1, state: 'ready' }, { pageNumber: 2, state: 'not-prepared' }] },
    { path: 'b', pages: [{ pageNumber: 5, state: 'not-prepared' }, { pageNumber: 6, state: 'draft' }] },
  ]
  assert.deepEqual(summarizeWorkspace(books), { total: 4, 'not-prepared': 2, ready: 1, draft: 1, problem: 0 })
  assert.deepEqual(pagesToPrepare(books), [{ bookPath: 'a', pageNumber: 2 }, { bookPath: 'b', pageNumber: 5 }])
  assert.deepEqual(pagesToPrepare(books, { bookPath: 'b' }), [{ bookPath: 'b', pageNumber: 5 }])
})

test('editorHref encodes Hebrew book paths like the service worker expects', () => {
  assert.equal(editorHref('בית יוסף', 3), '/library/books/%D7%91%D7%99%D7%AA%20%D7%99%D7%95%D7%A1%D7%A3/3')
})

test('describeSyncResult: הודעות לפי תוצאת הסנכרון', () => {
  assert.match(describeSyncResult({ pending: 0, sent: 0, problems: 0 }).text, /הכול כבר מסונכרן/)
  assert.equal(describeSyncResult({ pending: 3, sent: 3, problems: 0 }).text, 'הסנכרון הושלם: נשלחו 3 עמודים.')
  assert.equal(describeSyncResult({ pending: 1, sent: 1, problems: 0 }).text, 'הסנכרון הושלם: נשלח עמוד אחד.')
  const partial = describeSyncResult({ pending: 3, sent: 1, problems: 2 })
  assert.equal(partial.tone, 'warning')
  assert.equal(partial.text, 'נשלח עמוד אחד. 2 עמודים דורשים טיפול (הפרטים מופיעים ליד כל עמוד).')
  // נעצר באמצע (שרת/רשת): גם העמודים שלא הגיע אליהם נספרים כלא נשלחו
  assert.equal(describeSyncResult({ pending: 5, sent: 1, problems: 1 }).text,
    'נשלח עמוד אחד. עמוד אחד דורש טיפול (הפרטים מופיעים ליד העמוד). 3 עמודים לא נשלחו: השינויים שמורים במכשיר, נסו שוב בעוד רגע.')
  assert.equal(describeSyncResult({ pending: 1, sent: 0, problems: 0 }).text, 'עמוד אחד לא נשלח: השינויים שמורים במכשיר, נסו שוב בעוד רגע.')
  assert.match(describeSyncResult({ pending: 2, sent: 0, problems: 0 }).text, /^2 עמודים לא נשלחו/)
  assert.match(describeSyncResult({ skipped: true }).text, /אין חיבור/)
})
