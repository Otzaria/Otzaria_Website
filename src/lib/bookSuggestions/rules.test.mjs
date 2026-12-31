import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  FIELD_ORDER, LIMITS, decisionConflict, firstErrorField, normalizeDecision, normalizeLink, statusAfter, validateSuggestion,
} from './rules.js'

const FULL = {
  bookName: '  אחי   וראש ', authorEra: 'אחרונים', link: 'https://hebrewbooks.org/14', confirmedNew: true,
  pagesCommitment: '20', clarity: 'clear', scriptType: 'rashi', textStreams: '2',
}

test('טופס מלא — תקין, מנורמל ועם מספרים', () => {
  assert.deepEqual(validateSuggestion(FULL), {
    ok: true,
    value: {
      bookName: 'אחי וראש', authorEra: 'אחרונים', link: 'https://hebrewbooks.org/14', confirmedNew: true,
      pagesCommitment: 20, clarity: 'clear', scriptType: 'rashi', textStreams: 2, notifyByEmail: false,
    },
  })
})

test('כל שדה חובה: בלי אף אחד מהם אי אפשר לשלוח', () => {
  for (const field of FIELD_ORDER) {
    const { [field]: _omitted, ...rest } = FULL
    const result = validateSuggestion(rest)
    assert.equal(result.ok, false, field)
    assert.deepEqual(Object.keys(result.errors), [field])
  }
  for (const empty of [undefined, null, {}]) assert.deepEqual(Object.keys(validateSuggestion(empty).errors), [...FIELD_ORDER])
})

test('ערכים שאינם תקינים: רווחים בלבד, ארוך מדי, מספר מחוץ לטווח, בחירה לא מוכרת, אישור שאינו true', () => {
  const bad = {
    bookName: ['   ', 'א'.repeat(LIMITS.bookName + 1), 7],
    pagesCommitment: ['', '-1', '1.5', 'עשר', LIMITS.pagesCommitment + 1, null],
    textStreams: ['0', '21', 'שניים'],
    clarity: ['yes', ''],
    scriptType: ['latin'],
    confirmedNew: ['true', 1, false],
  }
  for (const [field, values] of Object.entries(bad)) {
    for (const value of values) assert.ok(validateSuggestion({ ...FULL, [field]: value }).errors?.[field], `${field}: ${value}`)
  }
})

test('פחות מ-5 עמודים — אי אפשר לשלוח', () => {
  for (const pages of ['0', '4', 4]) assert.match(validateSuggestion({ ...FULL, pagesCommitment: pages }).errors.pagesCommitment, /לפחות 5 עמודים/)
  assert.equal(validateSuggestion({ ...FULL, pagesCommitment: '5' }).ok, true)
})

test('מייל על התשובה — לא חובה, ורק true ממש מפעיל', () => {
  assert.equal(validateSuggestion({ ...FULL, notifyByEmail: true }).value.notifyByEmail, true)
  assert.equal(validateSuggestion({ ...FULL, notifyByEmail: 'yes' }).value.notifyByEmail, false)
})

test('קישור: השלמת https, ודחיית מה שאינו כתובת של ספר', () => {
  assert.equal(normalizeLink(' hebrewbooks.org/14 ').value, 'https://hebrewbooks.org/14')
  assert.equal(normalizeLink('https://books.google.co.il/books?id=abc').ok, true)
  assert.equal(normalizeLink('https://www.nli.org.il/he/books/NNL_ALEPH001/NLI').ok, true)
  for (const link of ['', 'סתם טקסט', 'javascript:alert(1)', 'ftp://a.com/b', 'file:///etc/passwd', 'https://u:p@a.com/x', 'https://a.com:8080/x', 'http://localhost/x']) {
    assert.equal(normalizeLink(link).ok, false, link)
  }
  for (const home of ['https://hebrewbooks.org/', 'https://hebrewbooks.org', 'https://www.nli.org.il/he', 'https://books.google.co.il/']) {
    assert.match(normalizeLink(home).error, /דף הבית/, home)
  }
})

test('השדה השגוי הראשון — לפי סדר הטופס', () => {
  assert.equal(firstErrorField({ textStreams: 'x', link: 'y' }), 'link')
  assert.equal(firstErrorField({}), null)
})

test('פעולות מנהל', () => {
  assert.deepEqual(normalizeDecision({ action: 'approve' }), { ok: true, value: { action: 'approve', reply: '' } })
  assert.deepEqual(normalizeDecision({ action: 'reply', reply: ' תודה ' }).value, { action: 'reply', reply: 'תודה' })
  assert.equal(normalizeDecision({ action: 'reply', reply: '  ' }).ok, false)
  assert.equal(normalizeDecision({ action: 'delete' }).ok, false)
  assert.equal(normalizeDecision(null).ok, false)
  assert.equal(normalizeDecision({ action: 'reject', reply: 'א'.repeat(LIMITS.reply + 1) }).ok, false)
  assert.deepEqual(['approve', 'reject', 'reply', 'reopen'].map((a) => statusAfter(a, 'approved')), ['approved', 'rejected', 'approved', 'pending'])
  assert.equal(decisionConflict('approve', 'pending'), null)
  assert.ok(decisionConflict('approve', 'rejected'))
  assert.ok(decisionConflict('reopen', 'pending'))
  assert.equal(decisionConflict('reply', 'rejected'), null)
})
