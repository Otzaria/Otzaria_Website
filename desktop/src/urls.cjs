'use strict'
// לוגיקה טהורה של כתובות באפליקציה (בלי electron) — נבדקת ב-node:test (desktop/test).

const DEFAULT_ORIGIN = 'https://otzaria.org'
const WORKSPACE_PATH = '/library/books/offline-workspace'

// מארחים של התחברות עם Google: ההתחברות חייבת לקרות בתוך חלון האפליקציה, כדי שה-cookie
// יישמר במחיצה של האפליקציה (ולא בדפדפן החיצוני).
const AUTH_HOSTS = new Set(['accounts.google.com', 'accounts.youtube.com'])

function normalizeOrigin(value) {
  const url = new URL(value)
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
    throw new Error(`כתובת האתר חייבת להיות https (או http://localhost לפיתוח): ${value}`)
  }
  return url.origin
}

/** --origin=<url> בשורת הפקודה, אחריו OTZARIA_EDITOR_ORIGIN, ואחריו האתר הרשמי */
function resolveOrigin(argv = [], env = {}) {
  const flag = argv.find(arg => typeof arg === 'string' && arg.startsWith('--origin='))
  return normalizeOrigin(flag ? flag.slice('--origin='.length) : env.OTZARIA_EDITOR_ORIGIN || DEFAULT_ORIGIN)
}

const workspaceUrl = origin => origin + WORKSPACE_PATH

/**
 * app — נשאר בחלון האפליקציה (האתר עצמו, וזרימת ההתחברות של Google);
 * external — נפתח בדפדפן ברירת המחדל (http/https/mailto בלבד);
 * blocked — כל scheme אחר (file:, javascript:, data: וכו').
 */
function classifyUrl(raw, origin) {
  let url
  try { url = new URL(raw) } catch { return 'blocked' }
  if ((url.protocol === 'https:' || url.protocol === 'http:') && url.origin === origin) return 'app'
  if (url.protocol === 'https:' && !url.port && AUTH_HOSTS.has(url.hostname)) return 'app'
  if (url.protocol === 'https:' || url.protocol === 'http:' || url.protocol === 'mailto:') return 'external'
  return 'blocked'
}

/**
 * האם הכתובת שייכת לאתר. Electron מעביר לבדיקת ההרשאות כתובת עם / בסוף
 * (https://otzaria.org/), ולכן משווים origin ולא מחרוזות.
 */
function isSameOrigin(value, origin) {
  try { return new URL(value).origin === origin } catch { return false }
}

// שגיאות רשת של Chromium שבהן מציגים את מסך "אין חיבור" המקומי (אם גם ה-Service Worker לא עזר)
const NETWORK_ERRORS = new Set([-2, -7, -21, -100, -101, -102, -104, -105, -106, -109, -118, -130, -137])
const isNetworkFailure = code => NETWORK_ERRORS.has(code)

/** User-Agent בלי "Electron/…" ושם האפליקציה — Google חוסמת התחברות מדפדפנים מוטמעים מזוהים */
function chromeUserAgent(userAgent) {
  // שם האפליקציה מופיע כ-OtzariaBookEditor (productName בלי רווחים) או כשם החבילה
  return userAgent.replace(/\s(?:Electron|otzaria-?book-?editor)\/\S+/gi, '')
}

module.exports = { DEFAULT_ORIGIN, WORKSPACE_PATH, normalizeOrigin, resolveOrigin, workspaceUrl, classifyUrl, isSameOrigin, isNetworkFailure, chromeUserAgent }
