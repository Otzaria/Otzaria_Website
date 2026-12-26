// לוגיקה טהורה לתצוגת Markdown של צ'אט ה-AI (בלי React/DOM): שפת בלוק קוד, טקסט מעץ hast
// והקשחת קישורים. פלט המודל אינו אמין — כל כתובת עוברת כאן לפני שהיא הופכת לקישור.

/** אורך מרבי לתווית השפה (מחרוזת אחרי ```), כדי שמודל לא ימלא את הכותרת בטקסט ארוך */
const MAX_LANGUAGE_LENGTH = 24

/**
 * שם השפה מתוך מחלקות אלמנט ה-code ש-react-markdown מייצר ("language-js").
 * @param {string | string[] | undefined | null} className
 * @returns {string} שם השפה, או מחרוזת ריקה כשאין
 */
export function codeLanguage(className) {
  const classes = Array.isArray(className) ? className : String(className ?? '').split(/\s+/)
  for (const cls of classes) {
    if (typeof cls !== 'string' || !cls.startsWith('language-')) continue
    const lang = cls.slice('language-'.length)
    if (lang) return lang.slice(0, MAX_LANGUAGE_LENGTH)
  }
  return ''
}

/**
 * הסרת ירידת שורה אחת בסוף הקוד: react-markdown משאיר '\n' בסוף כל בלוק מגודר.
 * @param {string} code
 */
export function stripTrailingNewline(code) {
  const text = String(code ?? '')
  if (text.endsWith('\r\n')) return text.slice(0, -2)
  if (text.endsWith('\n')) return text.slice(0, -1)
  return text
}

/**
 * כל הטקסט שבתוך צומת hast (כמו textContent).
 * @param {any} node
 * @returns {string}
 */
export function hastText(node) {
  if (!node) return ''
  if (node.type === 'text') return String(node.value ?? '')
  if (Array.isArray(node.children)) return node.children.map(hastText).join('')
  return ''
}

/**
 * אלמנט הצאצא הראשון בשם תג מסוים (למשל code בתוך pre).
 * @param {any} node
 * @param {string} tagName
 */
export function findChildElement(node, tagName) {
  if (!node || !Array.isArray(node.children)) return undefined
  return node.children.find((child) => child?.type === 'element' && child.tagName === tagName)
}

/**
 * טקסטי החלופה של כל התמונות בתוך צומת (לקישור שעוטף תמונה: [![alt](src)](href)).
 * @param {any} node
 * @returns {string[] | null} null כשאין תמונה בתוך הצומת
 */
export function imageAlts(node) {
  const alts = []
  let found = false
  const walk = (n) => {
    if (!n || typeof n !== 'object') return
    if (n.type === 'element' && n.tagName === 'img') {
      found = true
      const alt = n.properties?.alt
      if (typeof alt === 'string' && alt.trim()) alts.push(alt.trim())
      return
    }
    if (Array.isArray(n.children)) n.children.forEach(walk)
  }
  walk(node)
  return found ? alts : null
}

const LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:'])
const IMAGE_PROTOCOLS = new Set(['http:', 'https:'])

/**
 * כתובת מוחלטת ובטוחה, כפי שהדפדפן יפרש אותה, או undefined.
 * הדפדפן מסיר רווחים/תווי בקרה בקצוות ו-TAB/LF/CR מכל מקום — הבדיקה נעשית על הצורה הזו.
 * כתובת יחסית (בלי scheme) אינה מתקבלת: בפלט של מודל אין לה משמעות (אין "דף בסיס").
 * @param {unknown} href
 * @param {Set<string>} protocols
 */
function absoluteUrl(href, protocols) {
  if (typeof href !== 'string') return undefined
  const normalized = href.replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, '').replace(/[\t\n\r]/g, '')
  if (!normalized || !/^[a-z][a-z\d+.-]*:/i.test(normalized)) return undefined
  let url
  try {
    url = new URL(normalized)
  } catch {
    return undefined
  }
  if (!protocols.has(url.protocol)) return undefined
  // http(s) בלי מארח ("https:foo") — לא כתובת אמיתית
  if (url.protocol !== 'mailto:' && !url.hostname) return undefined
  return url.href
}

/**
 * יעד קישור מותר בתשובת המודל: רק http:, https: ו-mailto: מוחלטים. אחרת undefined (טקסט רגיל).
 * @param {unknown} href
 * @returns {string | undefined} הכתובת המנורמלת
 */
export function safeLinkHref(href) {
  return absoluteUrl(href, LINK_PROTOCOLS)
}

/**
 * כתובת תמונה שמותר להציג כקישור (לא נטענת!): רק http: ו-https: מוחלטים.
 * @param {unknown} src
 * @returns {string | undefined}
 */
export function safeImageHref(src) {
  return absoluteUrl(src, IMAGE_PROTOCOLS)
}

/** mailto: נפתח באפליקציית הדואר — לא בלשונית חדשה */
export function isMailto(href) {
  return typeof href === 'string' && href.toLowerCase().startsWith('mailto:')
}
