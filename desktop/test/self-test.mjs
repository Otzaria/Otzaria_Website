// בדיקה עצמית של האפליקציה הבנויה, ב-webview האמיתי של מערכת ההפעלה (רצה ב-CI בכל מערכת).
//
//   node test/self-test.mjs <קובץ ההפעלה> features
//     מגיש אתר מקומי (http://localhost הוא secure context) עם ה-Service Worker האמיתי של
//     האתר (public/library/books/offline-worker.js), מריץ את האפליקציה מולו ובודק שכל מה
//     שהעריכה בלי רשת צריכה עובד: Service Worker, Cache Storage, Web Locks, localStorage.
//
//   node test/self-test.mjs <קובץ ההפעלה> offline
//     מריץ מול פורט שאף אחד לא מאזין לו ובודק שמוצג מסך "אין חיבור" המקומי.
//
//   node test/self-test.mjs <קובץ ההפעלה> close-dirty|close-clean|close-hung|close-quit-dirty
//     סגירת חלון (src-tauri/src/close.rs): הדף נרשם ל-beforeunload לפי המצב, והאפליקציה סוגרת
//     את החלון (או יוצאת מהתפריט) באותו מסלול כמו לחיצה על X. בודק את ההחלטה (לשאול או לסגור),
//     שהדף קיבל pagehide לפני שנסגר (שם האתר שולח שמירות אחרונות), ושהתהליך יצא.
//
//   --portable (בנוסף לאחד המצבים): קובץ ההפעלה (או ה-AppImage) נמצא בפריסה של הגרסה הניידת,
//     עם תיקיית OtzariaEditorData לידו. בודק שהאפליקציה שמרה את נתוני ה-webview בתיקייה הזו,
//     ושלא נוצר ולא השתנה דבר בתיקיות הנתונים של המשתמש (%LOCALAPPDATA%, ~/.local/share, ~/.cache).
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

// מה מצופה בכל מצב של בדיקת הסגירה. hung: הדף תקוע, ולכן אין לו pagehide (נהרס בלי לעזוב)
const CLOSE_MODES = {
  'close-dirty': { scope: 'window', probe: 'dirty', decision: 'ask-unsaved', pagehide: true },
  'close-clean': { scope: 'window', probe: 'clean', decision: 'close', pagehide: true },
  'close-hung': { scope: 'window', probe: 'timeout', decision: 'ask-unresponsive', pagehide: false },
  'close-quit-dirty': { scope: 'quit', probe: 'dirty', decision: 'ask-unsaved', pagehide: true },
}

const options = process.argv.slice(2)
const portable = options.includes('--portable')
const [binary, mode] = options.filter(option => option !== '--portable')
if (!binary || !['features', 'offline', ...Object.keys(CLOSE_MODES)].includes(mode)) {
  console.error(`usage: node test/self-test.mjs <binary> features|offline|${Object.keys(CLOSE_MODES).join('|')} [--portable]`)
  process.exit(64)
}
const closing = CLOSE_MODES[mode]
let pagehideBeacon = false

// הגרסה הניידת: תיקיית הנתונים ליד הקובץ, ותמונת מצב של תיקיות הנתונים הרגילות לפני ההרצה
const DATA_DIR_NAME = 'OtzariaEditorData'
const portableDir = join(dirname(resolve(binary)), DATA_DIR_NAME)
const { identifier, mainBinaryName } = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'))
// התיקיות שהאפליקציה עלולה ליצור שם: לפי המזהה (Tauri), ולפי שם התוכנה (ברירת המחדל של WebKitGTK)
const ownedByApp = name => name.startsWith(identifier) || name.startsWith(mainBinaryName) || name.startsWith('webkitgtk')
const userDataRoots = process.platform === 'win32'
  ? [process.env.LOCALAPPDATA].filter(Boolean)
  : [process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), process.env.XDG_CACHE_HOME || join(homedir(), '.cache')]
const snapshotUserData = () => new Map(userDataRoots.flatMap(root => {
  if (!existsSync(root)) return []
  return readdirSync(root).filter(ownedByApp).map(name => [join(root, name), statSync(join(root, name)).mtimeMs])
}))
const userDataBefore = portable ? snapshotUserData() : null
if (portable && !existsSync(portableDir)) {
  console.error(`portable layout expected: ${portableDir} does not exist`)
  process.exit(1)
}

const worker = readFileSync(new URL('../../public/library/books/offline-worker.js', import.meta.url))
const page = '<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>self-test</title></head><body>self-test</body></html>'
const server = createServer((request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname
  if (path === '/__self-test-pagehide') {
    pagehideBeacon = true
    response.writeHead(204)
    return response.end()
  }
  if (path === '/library/books/offline-worker.js') {
    response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' })
    return response.end(worker)
  }
  if (path.startsWith('/api/') || path === '/favicon.ico') {
    response.writeHead(404)
    return response.end()
  }
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
  response.end(page)
})
await new Promise(resolve => server.listen(0, resolve))
const { port } = server.address()
if (mode === 'offline') await new Promise(resolve => server.close(resolve))

// בגרסה הניידת משתנה הסביבה הזה לא אמור להשפיע (האפליקציה מסירה אותו): מכוונים אותו לתיקייה
// זמנית ובודקים בסוף שהיא נשארה ריקה
const decoyDir = portable && process.platform === 'win32' ? mkdtempSync(join(tmpdir(), 'otzaria-decoy-udf-')) : null
const childEnv = () => decoyDir ? { ...process.env, WEBVIEW2_USER_DATA_FOLDER: decoyDir } : process.env

const resultFile = join(mkdtempSync(join(tmpdir(), 'otzaria-self-test-')), 'result.json')
const args = [`--origin=http://localhost:${port}`, `--self-test=${resultFile}`]
if (closing) args.push(`--self-test-close=${mode.slice('close-'.length)}`)
console.log(`running ${binary} ${args.join(' ')}`)
const exitCode = await new Promise((resolve, reject) => {
  const child = spawn(binary, args, { stdio: 'inherit', env: childEnv() })
  const timer = setTimeout(() => { child.kill(); reject(new Error('the app did not exit within 200 seconds')) }, 200_000)
  child.on('error', reject)
  child.on('exit', code => { clearTimeout(timer); resolve(code) })
})
// הבקשה של pagehide נשלחה לפני שהתהליך יצא, אבל ייתכן שהשרת עוד לא עיבד אותה
if (closing?.pagehide && !pagehideBeacon) await new Promise(resolve => setTimeout(resolve, 1000))
if (mode !== 'offline') server.close()

let report
try {
  report = JSON.parse(readFileSync(resultFile, 'utf8'))
} catch (error) {
  console.error(`no result file (exit code ${exitCode}): ${error.message}`)
  process.exit(1)
}
console.log(JSON.stringify(report, null, 2))

const failures = []
if (closing) {
  if (report.kind !== 'close') failures.push(`expected a close report, got ${report.kind}`)
  for (const key of ['scope', 'probe', 'decision']) {
    if (report[key] !== closing[key]) failures.push(`${key} = ${JSON.stringify(report[key])}, expected ${JSON.stringify(closing[key])}`)
  }
  if (closing.pagehide && report.left !== true) failures.push('the page did not leave in time (the webview is probably showing its own beforeunload question)')
  if (closing.pagehide && !pagehideBeacon) failures.push('the page did not get pagehide before the window closed')
  console.log(`pagehide beacon received: ${pagehideBeacon}`)
} else if (mode === 'offline') {
  if (report.kind !== 'offline') failures.push(`expected the offline screen, got ${report.kind}`)
} else if (report.kind !== 'probe') {
  failures.push(`expected a probe report, got ${report.kind}`)
} else {
  const required = ['secureContext', 'serviceWorker', 'caches', 'locks', 'randomUUID', 'localStorage', 'cacheRoundTrip', 'locksWork', 'serviceWorkerActive', 'desktopMarker']
  // ב-Windows האפליקציה מאשרת לאתר אחסון קבוע (src-tauri/src/storage.rs). ב-WebKit אין לזה ממשק, ושם זה לידיעה בלבד
  if (process.platform === 'win32') required.push('storagePersist', 'storagePersisted')
  // הורדת blob (גיבוי טיוטה, תמונת עמוד). ב-Windows ההורדות באחריות WebView2 והאפליקציה לא מדווחת עליהן
  if (process.platform !== 'win32') {
    const downloads = report.downloads ?? []
    if (downloads.length !== 1 || !existsSync(downloads[0])) failures.push(`blob download: ${JSON.stringify(downloads)}, expected one existing file`)
    for (const file of downloads) rmSync(file, { force: true })
  }
  for (const key of required) if (report.result?.[key] !== true) failures.push(`${key} = ${JSON.stringify(report.result?.[key])}${report.result?.[key + 'Error'] ? ` (${report.result[key + 'Error']})` : ''}`)
}
if (portable) {
  const webviewDir = join(portableDir, 'webview')
  if (mode === 'features' && report.webviewDataDir !== webviewDir) failures.push(`webviewDataDir = ${JSON.stringify(report.webviewDataDir)}, expected ${JSON.stringify(webviewDir)}`)
  const written = existsSync(webviewDir) ? readdirSync(webviewDir) : []
  console.log(`portable data folder ${webviewDir}: ${written.join(', ') || '(empty)'}`)
  if (!written.length) failures.push(`nothing was written to ${webviewDir}`)
  if (process.platform === 'win32' && !written.includes('EBWebView')) failures.push(`WebView2 did not use ${webviewDir} (no EBWebView)`)
  if (decoyDir && readdirSync(decoyDir).length) failures.push(`WEBVIEW2_USER_DATA_FOLDER (${decoyDir}) was used: ${readdirSync(decoyDir).join(', ')}`)
  if (decoyDir) rmSync(decoyDir, { recursive: true, force: true })
  const after = snapshotUserData()
  for (const [path, mtime] of after) {
    if (!userDataBefore.has(path)) failures.push(`created outside the portable folder: ${path}`)
    else if (userDataBefore.get(path) !== mtime) failures.push(`modified outside the portable folder: ${path}`)
  }
}
if (exitCode !== 0) failures.push(`exit code ${exitCode}`)
if (failures.length) {
  console.error(`self-test (${mode}) failed:\n  ${failures.join('\n  ')}`)
  process.exit(1)
}
console.log(`self-test (${mode}${portable ? ', portable' : ''}) passed`)
