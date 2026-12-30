import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EMPTY_TEXT, STATUS_TABS, TAB_LABELS, countText, listUrl, pageInfo, parseSuggestionsQuery, serializeSuggestionsQuery } from './adminQuery.js'

test('הכתובת: הלוך ושוב, וערכים לא מוכרים — ברירת המחדל', () => {
  for (const s of ['', '?status=all', '?status=approved&page=3', '?page=2']) {
    assert.equal(serializeSuggestionsQuery(parseSuggestionsQuery(new URLSearchParams(s))), s)
  }
  assert.deepEqual(parseSuggestionsQuery(new URLSearchParams('status=x&page=-4')), { status: 'pending', page: 1 })
  assert.deepEqual(parseSuggestionsQuery(null), { status: 'pending', page: 1 })
  assert.equal(listUrl({ status: 'pending', page: 2 }), '/api/admin/book-suggestions?status=pending&page=2')
})

test('עימוד וניסוח', () => {
  assert.deepEqual(pageInfo(2, 21, 20, 1), { page: 2, pageCount: 2, from: 21, to: 21, total: 21 })
  assert.deepEqual(pageInfo(1, 0, 20, 0), { page: 1, pageCount: 1, from: 0, to: 0, total: 0 })
  assert.equal(countText(1), 'הצעה אחת')
  for (const tab of STATUS_TABS) assert.ok(TAB_LABELS[tab] && EMPTY_TEXT[tab].title, tab)
})
