/** בדיקות קובצי ההורדה של עורך הספרים לשולחן העבודה. הרצה: npm run test:node */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  bookEditorVersion, detectEditorDevice, isArm64EditorDevice, parseBookEditorAssets, pickBookEditorRelease, selectBookEditorFiles,
} from './bookEditorDownloads.js'

// שמות הקבצים כמו ב-desktop-v1.1.0
const NAMES = [
  'linux-arm64-portable.zip', 'linux-arm64.AppImage', 'linux-arm64.deb', 'linux-x64-portable.zip', 'linux-x64.AppImage',
  'linux-x64.deb', 'mac-universal.dmg', 'win-arm64-portable.zip', 'win-arm64.exe', 'win-x64-portable.zip', 'win-x64.exe',
]
const asset = (name) => ({ name, browser_download_url: `https://downloads.example/${name}`, size: 42 })
const files = parseBookEditorAssets(NAMES.map((name) => asset(`otzaria-book-editor-1.1.0-${name}`)))
const chosen = (platform, usage) => selectBookEditorFiles(files, platform, usage)
  .map((file) => file.url.replace('https://downloads.example/otzaria-book-editor-1.1.0-', ''))

test('הקובץ הראשי לכל מערכת ושימוש, ואחריו החלופות', () => {
  assert.deepEqual(chosen('windows', 'installed'), ['win-x64.exe', 'win-arm64.exe'])
  assert.deepEqual(chosen('windows', 'portable'), ['win-x64-portable.zip', 'win-arm64-portable.zip'])
  assert.deepEqual(chosen('macos', 'installed'), ['mac-universal.dmg'])
  assert.deepEqual(chosen('macos', 'portable'), [])
  assert.deepEqual(chosen('linux', 'installed'), ['linux-x64.deb', 'linux-x64.AppImage', 'linux-arm64.deb', 'linux-arm64.AppImage'])
  assert.deepEqual(chosen('linux', 'portable'), ['linux-x64-portable.zip', 'linux-arm64-portable.zip'])
})

test('קבצים בשם לא מוכר מושמטים', () => {
  assert.deepEqual(parseBookEditorAssets(['latest.yml', 'otzaria-book-editor-1.0.1-win.exe', 'otzaria-windows.exe'].map(asset)), [])
})

test('קובץ ללא כתובת הורדה, או שהעלאתו לא הסתיימה, אינו מוצג', () => {
  const win = 'otzaria-book-editor-1.1.0-win-x64.exe'
  assert.deepEqual(parseBookEditorAssets([
    null,
    { name: win },
    { ...asset(win), state: 'starter' },
  ]), [])
})

test('ARM של 64 סיביות מזוהה לפי דיווח מפורש ומועדף כשיש קובץ מתאים', () => {
  assert.equal(isArm64EditorDevice({ platform: 'Linux aarch64', userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' }), true)
  assert.equal(isArm64EditorDevice({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; ARM64)' }), true)
  assert.equal(isArm64EditorDevice({ platform: 'Linux armv8l' }), false)
  assert.equal(selectBookEditorFiles(files, 'linux', 'installed', 'arm64')[0].arch, 'arm64')
  assert.equal(selectBookEditorFiles(files, 'macos', 'installed', 'arm64')[0].arch, 'universal')
})

test('הגרסה: רק תגית desktop-v, בלי טיוטות וגרסאות ניסיון', () => {
  const releases = [
    { tag_name: 'v9.0.0' },
    { tag_name: 'desktop-v1.3.0', draft: true },
    { tag_name: 'desktop-v1.2.0', prerelease: true },
    { tag_name: 'desktop-v1.1.0' },
    { tag_name: 'desktop-v1.0.1' },
  ]
  assert.equal(pickBookEditorRelease(releases).tag_name, 'desktop-v1.1.0')
  assert.equal(pickBookEditorRelease([{ tag_name: 'v1.0.0' }]), null)
  assert.equal(bookEditorVersion('desktop-v1.1.0'), '1.1.0')
  assert.equal(bookEditorVersion('v1.1.0'), null)
})

test('זיהוי המחשב: טלפון, iPad שמתחזה ל-Mac ומערכת לא נתמכת אינם מחשב מתאים', () => {
  const mac = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel' }
  assert.deepEqual(detectEditorDevice({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', platform: 'Win32' }), { platform: 'windows', mobile: false })
  assert.deepEqual(detectEditorDevice(mac), { platform: 'macos', mobile: false })
  assert.deepEqual(detectEditorDevice({ ...mac, maxTouchPoints: 5 }), { platform: null, mobile: true })
  assert.deepEqual(detectEditorDevice({ userAgent: 'Mozilla/5.0 (Linux; Android 14) Mobile' }), { platform: null, mobile: true })
  assert.deepEqual(detectEditorDevice({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' }), { platform: 'linux', mobile: false })
  assert.deepEqual(detectEditorDevice({ userAgent: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0)' }), { platform: null, mobile: false })
})
