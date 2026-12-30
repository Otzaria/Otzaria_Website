import test from 'node:test'
import assert from 'node:assert/strict'
import { bookNameFromPath, libraryTitle } from './pageTitle.js'

test('libraryTitle — המיוחד לעמוד קודם, ושם האתר בסוף', () => {
  assert.equal(libraryTitle('מידע על ספרים'), 'מידע על ספרים | ספריית אוצריא')
  assert.equal(libraryTitle('עמוד 5', 'ברכות'), 'עמוד 5 – ברכות | ספריית אוצריא')
})

test('libraryTitle — חלקים ריקים מושמטים', () => {
  assert.equal(libraryTitle('עמוד 5', ''), 'עמוד 5 | ספריית אוצריא')
  assert.equal(libraryTitle(null, ' ', undefined), 'ספריית אוצריא')
})

test('bookNameFromPath — שם הספר מהכתובת, מקודדת או לא', () => {
  assert.equal(bookNameFromPath(encodeURIComponent('שולחן-ערוך-1')), 'שולחן ערוך 1')
  assert.equal(bookNameFromPath('ברכות'), 'ברכות')
})

test('bookNameFromPath — מזהה או קידוד שבור אינם שם', () => {
  assert.equal(bookNameFromPath('65f0c0ffee65f0c0ffee65f0'), '')
  assert.equal(bookNameFromPath('%E0%A4%A'), '')
  assert.equal(bookNameFromPath(undefined), '')
})
