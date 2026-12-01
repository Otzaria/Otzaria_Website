/**
 * נתוני הדמה של אזור המפתחים (testing/fakeGithub.js) הם לבדיקות בלבד: אף קובץ שאינו בדיקה לא מייבא
 * אותם, והלקוח המדומה מסרב לפעול בבניית production — כך שנתוני דמה לא יוצגו כנתונים אמיתיים.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createFakeGithub } from './testing/fakeGithub.js'

const SRC = fileURLToPath(new URL('../../', import.meta.url))
const TEST_FILE = /\.(test|int\.test)\.(mjs|js|jsx|ts|tsx)$/

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) yield* walk(p)
    else if (/\.(mjs|js|jsx|ts|tsx)$/.test(name)) yield p
  }
}

test('אף קובץ שאינו בדיקה לא מייבא את testing/ של אזור המפתחים', () => {
  const offenders = []
  for (const file of walk(SRC)) {
    if (TEST_FILE.test(file) || file.includes(join('devhub', 'testing'))) continue
    const text = readFileSync(file, 'utf8')
    if (/from\s+['"][^'"]*devhub\/testing\//.test(text) || (file.includes(join('lib', 'devhub')) && /from\s+['"]\.\/testing\//.test(text))) offenders.push(file)
  }
  assert.deepEqual(offenders, [])
})

test('createFakeGithub מסרב לפעול כש-NODE_ENV=production', () => {
  const prev = process.env.NODE_ENV
  try {
    process.env.NODE_ENV = 'production'
    assert.throws(() => createFakeGithub(), /test-only/)
  } finally {
    if (prev === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = prev
  }
  assert.ok(createFakeGithub().calls)
})
