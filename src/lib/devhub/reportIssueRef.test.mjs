/**
 * המיקום הנוכחי של ה-issue של דיווח (reportIssueRef.js): ריפו + מספר, אחרי כל מספר העברות, בלי לבלבל בין
 * אותו מספר בשני ריפואים. דיווח שלא הועבר — בדיוק כמו קודם (הריפו של המוצר). הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { reportIssueRef, shortRepo } from './reportIssueRef.js'

test('דיווח שלא הועבר: הריפו של המוצר והמספר', () => {
  assert.deepEqual(reportIssueRef({ product: 'otzaria', issueNumber: 5 }), { repo: 'Otzaria/otzaria', number: 5, url: 'https://github.com/Otzaria/otzaria/issues/5' })
  // דיווח ישן בלי product שייך לאוצריא
  assert.deepEqual(reportIssueRef({ issueNumber: 5 }), { repo: 'Otzaria/otzaria', number: 5, url: 'https://github.com/Otzaria/otzaria/issues/5' })
  assert.deepEqual(reportIssueRef({ product: 'offline-update', issueNumber: 3 }), { repo: 'Otzaria/Otzaria_Offline_update', number: 3, url: 'https://github.com/Otzaria/Otzaria_Offline_update/issues/3' })
})

test('בלי מספר issue — אין מיקום (גם אם נשאר issueRepo)', () => {
  assert.equal(reportIssueRef({ product: 'otzaria', issueNumber: null }), null)
  assert.equal(reportIssueRef({ product: 'otzaria', issueRepo: 'Otzaria/otzaria-library' }), null)
  assert.equal(reportIssueRef(null), null)
})

test('הועבר לריפו שאינו של מוצר (issueRepo): הקישור לריפו החדש ולמספר החדש', () => {
  const ref = reportIssueRef({ product: 'otzaria', issueRepo: 'Otzaria/otzaria-library', issueNumber: 77, issueUrl: 'https://github.com/Otzaria/otzaria-library/issues/77' })
  assert.deepEqual(ref, { repo: 'Otzaria/otzaria-library', number: 77, url: 'https://github.com/Otzaria/otzaria-library/issues/77' })
})

test('הועבר לריפו של מוצר אחר: product מתעדכן, issueRepo ריק — הקישור לריפו של המוצר החדש', () => {
  const ref = reportIssueRef({ product: 'offline-update', issueRepo: null, issueNumber: 9, locationHistory: [{ product: 'otzaria', repo: 'Otzaria/otzaria', issueNumber: 5 }] })
  assert.equal(ref.url, 'https://github.com/Otzaria/Otzaria_Offline_update/issues/9')
})

test('A→B→C: רק המיקום האחרון, גם כשחזר לריפו של המוצר המקורי', () => {
  const history = [
    { product: 'otzaria', repo: 'Otzaria/otzaria', issueNumber: 5 },
    { product: 'otzaria', repo: 'Otzaria/otzaria-library', issueNumber: 77 },
  ]
  const atC = reportIssueRef({ product: 'otzaria', issueRepo: 'Otzaria/Otzaria_Website', issueNumber: 4, locationHistory: history })
  assert.deepEqual(atC, { repo: 'Otzaria/Otzaria_Website', number: 4, url: 'https://github.com/Otzaria/Otzaria_Website/issues/4' })
  const back = reportIssueRef({ product: 'otzaria', issueRepo: null, issueNumber: 6, locationHistory: [...history, { product: 'otzaria', repo: 'Otzaria/Otzaria_Website', issueNumber: 4 }] })
  assert.equal(back.url, 'https://github.com/Otzaria/otzaria/issues/6')
})

test('אותו מספר בשני ריפואים אינו אותו issue', () => {
  const a = reportIssueRef({ product: 'otzaria', issueNumber: 5 })
  const b = reportIssueRef({ product: 'otzaria', issueRepo: 'Otzaria/otzaria-library', issueNumber: 5 })
  assert.equal(a.number, b.number)
  assert.notEqual(a.repo, b.repo)
  assert.notEqual(a.url, b.url)
})

test('shortRepo: בלי שם הארגון; ערך לא תקין — מחרוזת ריקה', () => {
  assert.equal(shortRepo('Otzaria/otzaria-library'), 'otzaria-library')
  assert.equal(shortRepo('otzaria'), 'otzaria')
  assert.equal(shortRepo(null), '')
})
