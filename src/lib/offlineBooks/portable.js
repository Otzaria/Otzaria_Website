// עריכת עמוד במחשב אחר, שמעולם לא היה מחובר לאתר: קובץ HTML יחיד ובו הטקסט, צילום העמוד ועורך
// פשוט, שנפתח ישירות מהדיסק. Service Worker ו-CacheStorage אינם עוברים בין מחשבים, ולכן העותק
// הרגיל אינו מספיק. הקובץ מפיק גיבוי בפורמט הקיים (backup.js), והחזרה היא דרך "שחזור מגיבוי":
// גרסת הבסיס המקורית נשמרת בו, ולכן בדיקות החשבון, ההרשאה וההתנגשות נשארות כולן בשרת.
import { saveBlob } from './store'

const TEXT_FIELDS = ['content', 'rightColumn', 'leftColumn', 'rightColumnName', 'leftColumnName']

// רץ בתוך הקובץ המיוצא, בלי רשת ובלי תלות בקוד האתר. נשמר כמחרוזת כדי שהבנייה לא תשנה אותו.
const PAGE_SCRIPT = String.raw`
const pkg = JSON.parse(document.getElementById('page-data').textContent)
const draft = pkg.backup.draft
const byId = id => document.getElementById(id)
const storageKey = 'otzaria:portable-page:' + pkg.id
const status = text => { byId('status').textContent = text }
let undownloaded = false
document.title = pkg.title
byId('title').textContent = pkg.title
byId('scan').src = pkg.scan
try {
  const saved = JSON.parse(localStorage.getItem(storageKey))
  if (saved) { Object.assign(draft, saved); undownloaded = true; status('שוחזרה עבודה קודמת מהמחשב הזה') }
} catch { /* אחסון חסום: עובדים בלעדיו */ }
const fields = draft.twoColumns
  ? [['rightColumn', draft.rightColumnName], ['leftColumn', draft.leftColumnName]] : [['content', 'טקסט העמוד']]
for (const [field, name] of fields) {
  const label = document.createElement('label')
  const area = document.createElement('textarea')
  label.append(name, area)
  area.value = draft[field]
  area.dir = 'rtl'
  area.spellcheck = false
  area.addEventListener('input', () => {
    draft[field] = area.value
    undownloaded = true
    try {
      localStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(fields.map(([key]) => [key, draft[key]]))))
      status('נשמר בדפדפן הזה. בסיום יש להוריד את קובץ התוצאה')
    } catch { status('הדפדפן אינו שומר את העבודה. הורידו את קובץ התוצאה לפני הסגירה') }
  })
  byId('text').append(label)
}
let zoom = 100
const setZoom = change => { zoom = Math.min(400, Math.max(50, zoom + change)); byId('scan').style.width = zoom + '%' }
byId('zoom-in').addEventListener('click', () => setZoom(25))
byId('zoom-out').addEventListener('click', () => setZoom(-25))
byId('save').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(pkg.backup, null, 2)], { type: 'application/json;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = pkg.resultName
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  undownloaded = false
  status('קובץ התוצאה הורד. העבירו אותו למחשב המחובר')
})
window.addEventListener('beforeunload', event => { if (undownloaded) { event.preventDefault(); event.returnValue = '' } })
`

const PAGE_STYLE = `
* { box-sizing: border-box }
body { margin: 0; height: 100vh; display: flex; flex-direction: column; font: 16px/1.5 Arial, sans-serif; color: #1f1a14; background: #faf6ee }
header { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid #d8cbb5 }
h1 { margin: 0; font-size: 18px }
#status { flex: 1; color: #6b4b16 }
button { font: inherit; padding: 6px 14px; border: 1px solid #8a5a12; border-radius: 8px; background: #fff; cursor: pointer }
#save { background: #7a4d0b; color: #fff }
details { padding: 6px 12px; border-bottom: 1px solid #d8cbb5 }
main { flex: 1; min-height: 0; display: flex }
#text, #scan-pane { flex: 1; min-width: 0; padding: 8px }
#text { display: flex; gap: 8px }
label { flex: 1; min-width: 0; display: flex; flex-direction: column; font-weight: bold }
textarea { flex: 1; width: 100%; resize: none; padding: 10px; font: 20px/1.7 'David', 'Times New Roman', serif }
#scan-pane { overflow: auto; border-inline-start: 1px solid #d8cbb5 }
#scan { display: block; width: 100% }
`

/** בונה את קובץ ה-HTML. scan — צילום העמוד כ-data URL; id מבדיל בין שני ייצואים של אותו עמוד. */
export function buildPortablePage(record, scan, id) {
  const pkg = {
    id, scan,
    title: `${record.book.name} · עמוד ${record.pageNumber}`,
    resultName: `אוצריא-${record.bookPath}-${record.pageNumber}-תוצאה.json`,
    backup: {
      version: 1, user: { id: record.user.id }, bookPath: record.bookPath, pageNumber: record.pageNumber,
      baseVersion: record.baseVersion,
      draft: {
        ...Object.fromEntries(TEXT_FIELDS.map(field => [field, record.data[field] || ''])),
        twoColumns: Boolean(record.data.twoColumns), ocrWordReview: record.data.ocrWordReview || null,
      },
    },
  }
  // "<" מקודד כדי שתוכן העמוד (הכולל תגיות) לא יוכל לסגור את תגית ה-script.
  const json = JSON.stringify(pkg).replaceAll('<', '\\u003c')
  return `<!doctype html>
<html lang="he" dir="rtl">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>אוצריא</title><style>${PAGE_STYLE}</style></head>
<body>
<header><h1 id="title"></h1><span id="status" role="status"></span>
<button type="button" id="zoom-out" aria-label="הקטנת הצילום">−</button><button type="button" id="zoom-in" aria-label="הגדלת הצילום">+</button>
<button type="button" id="save">הורדת קובץ התוצאה</button></header>
<details><summary>איך מחזירים את העבודה לאתר?</summary><ol>
<li>בסיום לחצו "הורדת קובץ התוצאה" והעבירו את הקובץ למחשב מחובר.</li>
<li>התחברו לאתר באותו חשבון, פתחו את אותו עמוד ולחצו "אופליין". אם העמוד לא הוכן בדפדפן הזה, הכינו אותו תחילה.</li>
<li>לחצו "שחזור מגיבוי" ובחרו את קובץ התוצאה. אם העמוד השתנה בינתיים באתר, תוצג השוואה ושום גרסה לא תידרס.</li>
</ol></details>
<main><section id="text" aria-label="טקסט העמוד"></section><section id="scan-pane" aria-label="צילום העמוד"><img id="scan" alt="צילום העמוד"></section></main>
<script type="application/json" id="page-data">${json}</script>
<script>${PAGE_SCRIPT}</script>
</body></html>`
}

const toDataUrl = blob => new Promise((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(reader.result)
  reader.onerror = () => reject(reader.error)
  reader.readAsDataURL(blob)
})

export async function downloadPortablePage(record) {
  // טיוטה שעוד לא סונכרנה תקדם את הגרסה בשרת אחרי הייצוא, והתוצאה תחזור כהתנגשות מיותרת.
  if (record.draft || record.inFlight) throw new Error('יש שינויים שטרם סונכרנו. סנכרנו את העמוד לפני העברתו למחשב אחר.')
  const cache = await caches.open(record.cacheName)
  const scan = await cache.match(new URL(record.data.thumbnail, location.origin).href)
  if (!scan) throw new Error('צילום העמוד חסר בעותק המקומי. הסירו את העותק והכינו אותו מחדש.')
  const html = buildPortablePage(record, await toDataUrl(await scan.blob()), crypto.randomUUID())
  saveBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), `אוצריא-${record.bookPath}-${record.pageNumber}-לעריכה.html`)
}
