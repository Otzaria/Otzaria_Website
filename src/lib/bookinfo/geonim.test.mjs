import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BOOK_INFO_GENERATION_OPTIONS,
  BOOK_INFO_SUB_GENERATION_OPTIONS
} from '../book-info-constants.js'
import { normalizeBookInfoUpdates } from '../book-info-utils.js'
import { exportBookInfoCsv, listBookInfo, parseBookInfoCsv } from './csv.js'
import { applyChangeSet, validateChangeSet } from './changes.js'

const HEADER = 'bookName,authorName,generationName,subGenerationName,startYear,endYear\n'
const EMUNOT = '"האמונות והדעות","רב סעדיה גאון","גאונים","","882","942"\n'
const SHERIRA = '"אגרת רב שרירא גאון","רב שרירא גאון","גאונים","גאונים","",""\n'

test('גאונים מופיעים בין חז״ל לראשונים, בלי כפילות ברשימת דורות המשנה', () => {
  assert.deepEqual(BOOK_INFO_GENERATION_OPTIONS, [
    'תורה שבכתב', 'חז"ל', 'גאונים', 'ראשונים', 'אחרונים', 'מחברי זמננו'
  ])
  assert.equal(BOOK_INFO_SUB_GENERATION_OPTIONS.filter((name) => name === 'גאונים').length, 1)
})

test('קריאה וכתיבה משמרות את הדור החדש, הזהויות והשנים בשני סוגי הרשומות', () => {
  const state = parseBookInfoCsv(HEADER + EMUNOT + SHERIRA)
  const rows = listBookInfo(state)
  assert.equal(rows.length, 2)
  const emunot = rows.find((row) => row.bookName === 'האמונות והדעות')
  assert.equal(emunot.authorName, 'רב סעדיה גאון')
  assert.equal(emunot.generationName, 'גאונים')
  assert.equal(emunot.subGenerationName, null)
  assert.equal(emunot.startYear, 882)
  assert.equal(emunot.endYear, 942)
  assert.equal(rows.find((row) => row.bookName === 'אגרת רב שרירא גאון').subGenerationName, 'גאונים')
  const output = exportBookInfoCsv(state)
  assert.deepEqual(listBookInfo(parseBookInfoCsv(output)), rows)
  assert.equal(exportBookInfoCsv(parseBookInfoCsv(output)), output)
})

test('קידום גאונים מדור המשנה הישן משנה רק את שדה הדור ונשאר ניתן להחלה חוזרת', () => {
  const legacy = SHERIRA.replace('"גאונים","גאונים"', '"ראשונים","גאונים"')
  const state = parseBookInfoCsv(HEADER + legacy)
  const before = listBookInfo(state)[0]
  const change = validateChangeSet([{
    book: before.bookName,
    author: before.authorName,
    updates: { generationName: 'גאונים' }
  }], state)
  assert.equal(change.error, undefined)
  assert.deepEqual(change.ops[0].changes, { generationName: 'גאונים' })
  const applied = applyChangeSet(state, change.ops)
  assert.equal(applied.results[0].status, 'applied')
  assert.deepEqual(listBookInfo(applied.state)[0], { ...before, generationName: 'גאונים' })
  assert.equal(applyChangeSet(applied.state, change.ops).results[0].status, 'noop')
  assert.deepEqual(listBookInfo(state)[0], before)
})

test('עריכת שדה אחר ברשומת גאונים אינה מחייבת שינוי דור או זהות', () => {
  const state = parseBookInfoCsv(HEADER + EMUNOT)
  const change = validateChangeSet([{
    book: 'האמונות והדעות',
    author: 'רב סעדיה גאון',
    updates: { endYear: 943 }
  }], state)
  assert.equal(change.error, undefined)
  assert.deepEqual(change.ops[0].changes, { endYear: 943 })
  const applied = applyChangeSet(state, change.ops)
  assert.equal(applied.results[0].status, 'applied')
  const row = listBookInfo(parseBookInfoCsv(exportBookInfoCsv(applied.state)))[0]
  assert.equal(row.generationName, 'גאונים')
  assert.equal(row.bookName, 'האמונות והדעות')
  assert.equal(row.authorName, 'רב סעדיה גאון')
  assert.equal(row.endYear, 943)
})

test('הטופס מקבל גאונים עם דור משנה קיים או ריק, ושומר תאימות לנתונים הישנים', () => {
  for (const generationName of ['גאונים', 'ראשונים']) {
    for (const subGenerationName of ['', 'גאונים']) {
      const result = normalizeBookInfoUpdates({ generationName, subGenerationName })
      assert.deepEqual(result.errors, [])
      assert.equal(result.updates.generationName, generationName)
      assert.equal(result.updates.subGenerationName, subGenerationName || null)
    }
  }
})

test('דור משנה מתקופה אחרת נדחה גם תחת קבוצת הגאונים החדשה', () => {
  assert.throws(() => parseBookInfoCsv(HEADER + SHERIRA.replace('"גאונים","גאונים"', '"גאונים","ראשוני הראשונים"')), /Subgeneration/)
  const invalid = normalizeBookInfoUpdates({ generationName: 'גאונים', subGenerationName: 'אמוראים' })
  assert.deepEqual(invalid.errors, ['דור המשנה לא תואם לדור שנבחר'])
})

test('רשומת ראשונים ישנה עם דור משנה גאונים נשארת קריאה וניתנת לייצוא', () => {
  const legacy = SHERIRA.replace('"גאונים","גאונים"', '"ראשונים","גאונים"')
  const state = parseBookInfoCsv(HEADER + legacy)
  const row = listBookInfo(state)[0]
  assert.equal(row.generationName, 'ראשונים')
  assert.equal(row.subGenerationName, 'גאונים')
  assert.equal(exportBookInfoCsv(state), HEADER + legacy)
})

test('ערך דור לא מוכר וצימוד ישן שגוי עדיין נדחים', () => {
  assert.throws(() => parseBookInfoCsv(HEADER + EMUNOT.replace('"גאונים"', '"תקופה לא מוכרת"')), /Unsupported generation/)
  const invalid = normalizeBookInfoUpdates({ generationName: 'ראשונים', subGenerationName: 'אמוראים' })
  assert.deepEqual(invalid.errors, ['דור המשנה לא תואם לדור שנבחר'])
})
