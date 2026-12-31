import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  HIDE_ALL_ERROR, canSeeHiddenPages, firstVisiblePage, formatHiddenRanges, hiddenPageConditions, hiddenPagesCount,
  isPageHidden, isPageHiddenFrom, normalizeHiddenRanges, parseHiddenPagesInput, rangesFromPageNumbers,
} from './hiddenPages.js'

test('parseHiddenPagesInput: מספרים וטווחים, ממוינים ומאוחדים', () => {
  assert.deepEqual(parseHiddenPagesInput('20 - 30, 8; 1–5, 6'), { ok: true, ranges: [{ from: 1, to: 6 }, { from: 8, to: 8 }, { from: 20, to: 30 }] })
  assert.deepEqual(parseHiddenPagesInput('   '), { ok: true, ranges: [] })
})

test('parseHiddenPagesInput: קלט שגוי', () => {
  for (const bad of ['אבג', '5-', '0', '7-3', '1.5']) assert.equal(parseHiddenPagesInput(bad).ok, false, bad)
})

test('גבולות הספר: מעבר לסוף, והסתרת הכל', () => {
  assert.equal(parseHiddenPagesInput('11', { total: 10 }).ok, false)
  assert.deepEqual(parseHiddenPagesInput('1-5, 6-10', { total: 10 }), { ok: false, error: HIDE_ALL_ERROR })
  assert.equal(parseHiddenPagesInput('1-9', { total: 10 }).ok, true)
})

test('normalizeHiddenRanges: JSON בלבד', () => {
  assert.deepEqual(normalizeHiddenRanges(null), { ok: true, ranges: [] })
  assert.equal(normalizeHiddenRanges('1-5').ok, false)
  assert.equal(normalizeHiddenRanges([{ from: '1', to: 2 }]).ok, false)
  assert.equal(normalizeHiddenRanges([{ from: 3, to: 2 }]).ok, false)
  assert.deepEqual(normalizeHiddenRanges([{ from: 3, to: 4, junk: 1 }, { from: 1, to: 2 }]).ranges, [{ from: 1, to: 4 }])
})

test('מי רואה עמוד מוסתר', () => {
  const book = { ownerId: 'u1', hiddenPageRanges: [{ from: 2, to: 3 }] }
  assert.equal(isPageHiddenFrom(book, 2, { userId: 'u2' }), true)
  assert.equal(isPageHiddenFrom(book, 4, { userId: 'u2' }), false)
  assert.equal(isPageHiddenFrom(book, 2, { userId: 'u1' }), false)
  assert.equal(isPageHiddenFrom(book, 2, { isAdmin: true }), false)
  assert.equal(isPageHiddenFrom(book, 2, {}), true)
  assert.equal(canSeeHiddenPages({}, { userId: undefined }), false)
  assert.equal(isPageHiddenFrom({}, 2, {}), false)
})

test('ספירה, תצוגה, תנאי שאילתה ועמוד ראשון', () => {
  const ranges = [{ from: 1, to: 3 }, { from: 7, to: 7 }]
  assert.equal(hiddenPagesCount(ranges), 4)
  assert.equal(hiddenPagesCount(ranges, 2), 2)
  assert.equal(formatHiddenRanges(ranges), '1-3, 7')
  assert.equal(isPageHidden(undefined, 1), false)
  assert.deepEqual(hiddenPageConditions([{ from: 2, to: 4 }]), [{ pageNumber: { $gte: 2, $lte: 4 } }])
  assert.equal(firstVisiblePage(ranges), 4)
  assert.equal(firstVisiblePage([{ from: 2, to: 3 }]), 1)
  assert.equal(firstVisiblePage(undefined), 1)
  assert.deepEqual(rangesFromPageNumbers([5, 3, 4, 9]), [{ from: 3, to: 5 }, { from: 9, to: 9 }])
})
