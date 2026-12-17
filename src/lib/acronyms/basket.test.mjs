/** בדיקות סל השינויים בדף הכינויים. הרצה: npm test */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addToBasket, basketOps, bookView, derivedChips, filterBooks, removeFromBasket, unmergedAliases } from './basket.js'

const B = 'ברכות'

test('adding then removing the same new alias cancels out', () => {
  let basket = addToBasket([], { type: 'add', book: B, alias: 'ברכ' })
  basket = addToBasket(basket, { type: 'remove', book: B, alias: 'ברכ' })
  assert.deepEqual(basket, [])
})

test('removing then re-adding an existing alias cancels out', () => {
  let basket = addToBasket([], { type: 'remove', book: B, alias: 'ברכ' })
  basket = addToBasket(basket, { type: 'add', book: B, alias: 'ברכ' })
  assert.deepEqual(basket, [])
})

test('an add is normalized and not duplicated by a quote variant', () => {
  let basket = addToBasket([], { type: 'add', book: B, alias: ' בר״כ ' })
  basket = addToBasket(basket, { type: 'add', book: B, alias: "בר'כ" })
  assert.deepEqual(basketOps(basket), [{ type: 'add', book: B, alias: 'בר"כ' }])
})

test('amud variants stay separate in the basket', () => {
  let basket = addToBasket([], { type: 'add', book: B, alias: 'תוס\' נדרים' })
  basket = addToBasket(basket, { type: 'add', book: B, alias: 'תוס. נדרים' })
  basket = addToBasket(basket, { type: 'add', book: B, alias: 'תוס: נדרים' })
  assert.equal(basket.length, 3)
  const removed = [{ type: 'remove', book: B, alias: 'תוס. נדרים' }]
  assert.deepEqual(addToBasket(removed, { type: 'add', book: B, alias: 'תוס: נדרים' }), [
    ...removed,
    { type: 'add', book: B, alias: 'תוס: נדרים' },
  ])
})

test('renaming a basket-only alias edits the add itself', () => {
  let basket = addToBasket([], { type: 'add', book: B, alias: 'ברכ' })
  basket = addToBasket(basket, { type: 'rename', book: B, from: 'ברכ', to: 'ברכו' })
  assert.deepEqual(basketOps(basket), [{ type: 'add', book: B, alias: 'ברכו' }])
})

test('renaming twice keeps one rename, and renaming back drops it', () => {
  let basket = addToBasket([], { type: 'rename', book: B, from: 'א', to: 'ב' })
  basket = addToBasket(basket, { type: 'rename', book: B, from: 'ב', to: 'ג' })
  assert.deepEqual(basketOps(basket), [{ type: 'rename', book: B, from: 'א', to: 'ג' }])
  basket = addToBasket(basket, { type: 'rename', book: B, from: 'ג', to: 'א' })
  assert.deepEqual(basket, [])
})

test('deleting a renamed alias becomes a delete of the original', () => {
  let basket = addToBasket([], { type: 'rename', book: B, from: 'א', to: 'ב' })
  basket = addToBasket(basket, { type: 'remove', book: B, alias: 'ב' })
  assert.deepEqual(basketOps(basket), [{ type: 'remove', book: B, alias: 'א' }])
})

test('bookView shows the book as it will be after the basket', () => {
  const basket = [
    { type: 'remove', book: B, alias: 'א' },
    { type: 'rename', book: B, from: 'ב', to: 'ב2' },
    { type: 'add', book: B, alias: 'ד' },
    { type: 'add', book: 'אחר', alias: 'ה' },
  ]
  assert.deepEqual(bookView(['א', 'ב', 'ג'], basket, B), [
    { text: 'א', state: 'removed' },
    { text: 'ב2', from: 'ב', state: 'renamed' },
    { text: 'ג', state: 'kept' },
    { text: 'ד', state: 'added' },
  ])
})

test('removeFromBasket drops one item by index', () => {
  assert.deepEqual(removeFromBasket([1, 2, 3], 1), [1, 3])
})

test('filterBooks matches titles and aliases regardless of quotes', () => {
  const books = [{ title: 'רעק"א', aliases: [] }, { title: 'ברכות', aliases: ['בר"כ'] }, { title: 'שבת', aliases: [] }]
  assert.deepEqual(filterBooks(books, 'רעקא').map((b) => b.title), ['רעק"א'])
  assert.deepEqual(filterBooks(books, "בר'כ").map((b) => b.title), ['ברכות'])
  assert.equal(filterBooks(books, '  ').length, 3)
})

test('search also finds books by aliases waiting in the basket or in an open PR', () => {
  const books = [{ title: 'ברכות', aliases: [] }, { title: 'שבת', aliases: ['שב'] }, { title: 'עירובין', aliases: [] }]
  const basket = [{ type: 'add', book: 'ברכות', alias: 'מס׳ ברכות' }, { type: 'rename', book: 'שבת', from: 'שב', to: 'שבת קודש' }]
  const pending = [{ ops: [{ type: 'add', book: 'עירובין', alias: 'ערו"ב' }, { type: 'remove', book: 'שבת', alias: 'שב' }] }]
  const extra = unmergedAliases(basket, pending)
  assert.deepEqual(filterBooks(books, "מס' ברכות", extra).map((b) => b.title), ['ברכות'])
  assert.deepEqual(filterBooks(books, 'קודש', extra).map((b) => b.title), ['שבת'])
  assert.deepEqual(filterBooks(books, 'ערוב', extra).map((b) => b.title), ['עירובין'])
  assert.deepEqual(filterBooks(books, 'קודש').map((b) => b.title), [])
})

test('rule ops: adding and removing the same rule cancel out, repeats are ignored, and they reach the server as is', () => {
  const rule = { kind: 'phrase', pattern: 'תוספות', replacement: 'תוס' }
  let basket = addToBasket([], { type: 'rule-add', ...rule, id: 9 })
  assert.deepEqual(addToBasket(basket, { type: 'rule-add', ...rule }), basket)
  assert.deepEqual(basketOps(basket), [{ type: 'rule-add', ...rule }])
  assert.deepEqual(addToBasket(basket, { type: 'rule-remove', ...rule }), [])
  basket = addToBasket([{ type: 'add', book: B, alias: 'ברכ' }], { type: 'rule-remove', kind: 'novellae_prefix', pattern: 'חידושי' })
  assert.deepEqual(basket[1], { type: 'rule-remove', kind: 'novellae_prefix', pattern: 'חידושי', replacement: '' })
  assert.deepEqual(bookView([], basket, B).map((c) => c.text), ['ברכ'])
  assert.deepEqual([...unmergedAliases(basket, []).keys()], [B])
})

test('derivedChips: rule-derived aliases after the basket, without the ones that are already literal', () => {
  const d = (alias, form = alias) => ({ alias, form, ids: [1] })
  const { chips, covered } = derivedChips([d('תוס על ברכות', 'תוס ברכות'), d('ישן')], [d('תוס על ברכות', 'תוס ברכות'), d('חדש')], ["תוס' ברכות"])
  assert.deepEqual(chips.map((c) => [c.alias, c.state]), [['חדש', 'added'], ['ישן', 'removed']])
  assert.deepEqual([...covered], ["תוס' ברכות"])
})
