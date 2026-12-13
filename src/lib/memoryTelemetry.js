/**
 * memoryTelemetry — שורת זיכרון אחת ללוג של pm2 בכל מרווח (ברירת מחדל: 15 דקות).
 *
 * למה: תהליך האתר תופח לאורך ימים (1.8GB ב-RSS ועוד כ-2GB ב-swap אחרי 89 שעות), ובייצור אסור
 * לחבר inspector או לצלם heap. השורה מפרידה בין שלושה מקורות אפשריים בלי שום עלות ממשית:
 *  • heapUsedMb עולה לאורך זמן (גם אחרי GC)        → דליפה ב-JS (אובייקטים שנשמרים).
 *  • externalMb / arrayBuffersMb עולים              → Buffers שנשמרים מ-JS.
 *  • untrackedMb עולה, וה-heap יציב                  → זיכרון native: פיצול של malloc ב-glibc,
 *    או ספרייה native (sharp/libvips, canvas). את זה V8 אינו רואה כלל.
 * untrackedMb = rss + swap − heapTotal − external (קירוב: כולל גם קוד וערימות של threads).
 *
 * MEMORY_LOG_INTERVAL_MINUTES: מספר דקות (1–1440); 0 או ערך לא תקין — כבוי.
 * הפורמט: `[memory] {...}` — JSON בשורה אחת עם חותמת זמן (ללוגים של pm2 אין חותמת זמן).
 */
import v8 from 'node:v8'
import { readFileSync } from 'node:fs'

export const DEFAULT_INTERVAL_MINUTES = 15
const MAX_INTERVAL_MINUTES = 24 * 60
const MB = 1024 * 1024
const STATE_KEY = Symbol.for('otzaria.memoryTelemetry')

/** המרווח במילישניות; 0 = כבוי. */
export function telemetryIntervalMs(env = process.env) {
  const raw = env.MEMORY_LOG_INTERVAL_MINUTES
  if (raw === undefined || String(raw).trim() === '') return DEFAULT_INTERVAL_MINUTES * 60_000
  const minutes = Number(raw)
  if (!Number.isFinite(minutes) || minutes <= 0) return 0
  return Math.min(Math.max(minutes, 1), MAX_INTERVAL_MINUTES) * 60_000
}

/** VmSwap ו-VmHWM מ-/proc/self/status (לינוקס בלבד; במקום אחר — null). */
export function readProcStatus(read = () => readFileSync('/proc/self/status', 'utf8')) {
  let text
  try {
    text = read()
  } catch {
    return { swapMb: null, hwmMb: null }
  }
  const mbOf = (key) => {
    const match = new RegExp(`^${key}:\\s+(\\d+)\\s+kB`, 'm').exec(text)
    return match ? Math.round(Number(match[1]) / 1024) : null
  }
  return { swapMb: mbOf('VmSwap'), hwmMb: mbOf('VmHWM') }
}

const toMb = (bytes) => Math.round(bytes / MB)

/** תמונת זיכרון — ערכים במגה-בייט שלמים. כל התלויות ניתנות להחלפה בבדיקות. */
export function memorySnapshot({
  now = new Date(),
  usage = process.memoryUsage(),
  heap = v8.getHeapStatistics(),
  spaces = v8.getHeapSpaceStatistics(),
  proc = readProcStatus(),
  uptimeSeconds = process.uptime(),
} = {}) {
  const space = (name) => {
    const s = spaces.find((x) => x.space_name === name)
    return s ? toMb(s.space_used_size) : null
  }
  const rssMb = toMb(usage.rss)
  const heapTotalMb = toMb(usage.heapTotal)
  const externalMb = toMb(usage.external)
  return {
    at: now.toISOString(),
    uptimeH: Math.round((uptimeSeconds / 3600) * 10) / 10,
    rssMb,
    swapMb: proc.swapMb,
    hwmMb: proc.hwmMb,
    heapUsedMb: toMb(usage.heapUsed),
    heapTotalMb,
    heapLimitMb: toMb(heap.heap_size_limit),
    oldSpaceMb: space('old_space'),
    largeObjectMb: space('large_object_space'),
    externalMb,
    arrayBuffersMb: toMb(usage.arrayBuffers),
    untrackedMb: rssMb + (proc.swapMb ?? 0) - heapTotalMb - externalMb,
  }
}

/**
 * מפעיל את הרישום פעם אחת לתהליך (גם אם כמה bundles טוענים את המודול). מחזיר true כשהופעל עכשיו.
 * שורה ראשונה מיד (קו בסיס), ואחריה אחת בכל מרווח. הטיימר unref — אינו מחזיק את התהליך בחיים.
 */
export function startMemoryTelemetry({ env = process.env, log = console.log, snapshot = memorySnapshot, setIntervalImpl = setInterval, store = globalThis } = {}) {
  if (store[STATE_KEY]) return false
  const everyMs = telemetryIntervalMs(env)
  if (!everyMs) return false
  const emit = () => {
    try {
      log(`[memory] ${JSON.stringify(snapshot())}`)
    } catch {
      // רישום אבחוני בלבד — לעולם אינו מפיל את השרת
    }
  }
  emit()
  const timer = setIntervalImpl(emit, everyMs)
  timer?.unref?.()
  store[STATE_KEY] = { timer, everyMs }
  return true
}
