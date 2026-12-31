// כל עמוד באתר חייב כותרת לשונית משלו — אחרת הוא יורש את הכותרת הכללית של ה-layout שמעליו, ובלשוניות
// ובהיסטוריית הדפדפן אי אפשר לדעת באיזה עמוד מדובר. הכותרת: metadata / generateMetadata בעמוד עצמו,
// או (לעמוד לקוח, שאינו יכול לייצא metadata) ב-layout שבאותה תיקייה. ראו src/lib/pageTitle.js.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const APP_DIR = path.dirname(fileURLToPath(import.meta.url))

// עמודים שרק מפנים לכתובת אחרת — אין להם תצוגה
const REDIRECT_ONLY = new Set([
  'library/admin/reminders',
  'library/page-proof/books',
  'library/page-proof/books/[gid]',
])

const files = fs.readdirSync(APP_DIR, { recursive: true }).map((file) => String(file).replaceAll('\\', '/'))
const read = (file) => fs.readFileSync(path.join(APP_DIR, file), 'utf8')
const definesTitle = (source) =>
  /export (async )?function generateMetadata/.test(source) ||
  (/export const metadata\b/.test(source) && /\btitle\b/.test(source))

const pages = files.filter((file) => /(^|\/)page\.(jsx?|tsx?)$/.test(file))
const dirOf = (file) => path.posix.dirname(file)

test('לכל עמוד יש כותרת משלו', () => {
  assert.ok(pages.length > 50, 'הסריקה מצאה את העמודים')
  const missing = pages.filter((page) => {
    const dir = dirOf(page)
    if (REDIRECT_ONLY.has(dir) || definesTitle(read(page))) return false
    const layout = files.find((file) => dirOf(file) === dir && /(^|\/)layout\.(jsx?|tsx?)$/.test(file))
    return !layout || !definesTitle(read(layout))
  })
  assert.deepEqual(missing, [], 'עמודים בלי כותרת משלהם')
})

test('הפטורים מכותרת הם באמת עמודי הפניה בלבד', () => {
  for (const dir of REDIRECT_ONLY) {
    const page = pages.find((file) => dirOf(file) === dir)
    assert.ok(page, `${dir}: העמוד כבר לא קיים — להסיר מהרשימה`)
    assert.match(read(page), /\bredirect\(/)
  }
})
