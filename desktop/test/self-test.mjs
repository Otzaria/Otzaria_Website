// בדיקה עצמית של האפליקציה הבנויה, ב-webview האמיתי של מערכת ההפעלה (רצה ב-CI בכל מערכת).
//
//   node test/self-test.mjs <קובץ ההפעלה> features
//     מגיש אתר מקומי (http://localhost הוא secure context) עם ה-Service Worker האמיתי של
//     האתר (public/library/books/offline-worker.js), מריץ את האפליקציה מולו ובודק שכל מה
//     שהעריכה בלי רשת צריכה עובד: Service Worker, Cache Storage, Web Locks, localStorage.
//
//   node test/self-test.mjs <קובץ ההפעלה> offline
//     מריץ מול פורט שאף אחד לא מאזין לו ובודק שמוצג מסך "אין חיבור" המקומי.
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const [binary, mode] = process.argv.slice(2)
if (!binary || !['features', 'offline'].includes(mode)) {
  console.error('usage: node test/self-test.mjs <binary> features|offline')
  process.exit(64)
}

const worker = readFileSync(new URL('../../public/library/books/offline-worker.js', import.meta.url))
const page = '<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>self-test</title></head><body>self-test</body></html>'
const server = createServer((request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname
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

const resultFile = join(mkdtempSync(join(tmpdir(), 'otzaria-self-test-')), 'result.json')
const args = [`--origin=http://localhost:${port}`, `--self-test=${resultFile}`]
console.log(`running ${binary} ${args.join(' ')}`)
const exitCode = await new Promise((resolve, reject) => {
  const child = spawn(binary, args, { stdio: 'inherit' })
  const timer = setTimeout(() => { child.kill(); reject(new Error('the app did not exit within 200 seconds')) }, 200_000)
  child.on('error', reject)
  child.on('exit', code => { clearTimeout(timer); resolve(code) })
})
if (mode === 'features') server.close()

let report
try {
  report = JSON.parse(readFileSync(resultFile, 'utf8'))
} catch (error) {
  console.error(`no result file (exit code ${exitCode}): ${error.message}`)
  process.exit(1)
}
console.log(JSON.stringify(report, null, 2))

const failures = []
if (mode === 'offline') {
  if (report.kind !== 'offline') failures.push(`expected the offline screen, got ${report.kind}`)
} else if (report.kind !== 'probe') {
  failures.push(`expected a probe report, got ${report.kind}`)
} else {
  const required = ['secureContext', 'serviceWorker', 'caches', 'locks', 'randomUUID', 'localStorage', 'cacheRoundTrip', 'locksWork', 'serviceWorkerActive', 'desktopMarker']
  for (const key of required) if (report.result?.[key] !== true) failures.push(`${key} = ${JSON.stringify(report.result?.[key])}${report.result?.[key + 'Error'] ? ` (${report.result[key + 'Error']})` : ''}`)
}
if (exitCode !== 0) failures.push(`exit code ${exitCode}`)
if (failures.length) {
  console.error(`self-test (${mode}) failed:\n  ${failures.join('\n  ')}`)
  process.exit(1)
}
console.log(`self-test (${mode}) passed`)
