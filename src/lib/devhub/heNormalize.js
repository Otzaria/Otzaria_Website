/**
 * נרמול טקסט עברי לחיפוש באזור המפתחים (קטלוג, מילון, תורים) — טהור, משמש גם בצד הלקוח.
 * מועבר מסקר הארגון (implementation/site/he-normalize.mjs) עם הבדיקות שלו.
 *
 * מסיר ניקוד וטעמים, מאחד אותיות סופיות, יו"ד/וי"ו כפולות (כתיב מלא וחסר), גרשיים/גרש/מירכאות,
 * מקף ופיסוק, רישיות ורווחים; ומרחיב טבלת ראשי תיבות קטנה, כך ש-ר"ת מוצא "ראשי תיבות" ולהפך.
 */
export const ABBREV = Object.freeze({ 'רת': 'ראשי תיבות', 'שות': 'שאלות ותשובות', 'שוע': 'שולחן ערוך', 'פר': 'פול ריקווסט', pr: 'pull request' })
const FINALS = { 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' }

export function norm(s) {
  return String(s ?? '')
    .normalize('NFKD')
    // מקף/פסק/סוף-פסוק נמצאים בתוך טווח הניקוד: קודם הופכים אותם לרווח
    .replace(/[־׀׃]/g, ' ')
    .replace(/[֑-ׇ]/g, '')
    .replace(/[״׳"'`‘’“”]/g, '')
    .replace(/[־\-–—_/\\.,:;()[\]{}!?]+/g, ' ')
    .replace(/[ךםןףץ]/g, (c) => FINALS[c])
    // כתיב מלא וחסר: "ספרייה" = "ספריה", "מצווה" = "מצוה"
    .replace(/([יו])\1+/g, '$1')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** כל צורות השאילתה: כמו שהיא, ועם ראשי תיבות מורחבים או מקוצרים */
export function expand(q) {
  const n = norm(q)
  const out = new Set([n])
  for (const [k, v] of Object.entries(ABBREV)) {
    const nv = norm(v)
    const words = n.split(' ')
    if (words.includes(k)) out.add(words.map((w) => (w === k ? nv : w)).join(' '))
    if (n.includes(nv)) out.add(n.replace(nv, k))
  }
  return [...out]
}

// אותיות השימוש (ו ה ב ל מ ש כ, עד שתיים: "והחיפוש", "שבספר") — צורות חלופיות של המילה,
// בתנאי שנשארות לפחות שתי אותיות
const PREFIX = /^[והבלמשכ]{1,2}(?=[א-ת]{2})/
function forms(w) {
  const out = [w]
  const m = PREFIX.exec(w)
  if (m) {
    out.push(w.slice(1))
    if (m[0].length === 2) out.push(w.slice(2))
  }
  return out
}

/**
 * האם הטקסט מתאים לשאילתה: כל מילה של (אחת מצורות) השאילתה היא תחילית של מילה בטקסט
 * (או של המילה בלי אותיות השימוש). שאילתה ריקה מתאימה לכל טקסט.
 */
export function matches(haystack, query) {
  return createMatcher(query)(haystack)
}

const WORDS_CACHE_MAX = 20000
const wordsCache = new Map()
/** מילות הטקסט המנורמלות (עם צורות בלי אותיות שימוש), במטמון חסום — כך שהקלדה נוספת בחיפוש לא מנרמלת מחדש אלפי פריטים */
function wordsOf(haystack) {
  const key = String(haystack ?? '')
  let words = wordsCache.get(key)
  if (!words) {
    words = norm(key).split(' ').flatMap(forms)
    if (wordsCache.size >= WORDS_CACHE_MAX) wordsCache.clear()
    wordsCache.set(key, words)
  }
  return words
}

/**
 * מתאם מהודר לשאילתה אחת: הנרמול וההרחבה של השאילתה נעשים פעם אחת (לא לכל פריט — על אלפי פריטים זה העלות הדומיננטית),
 * ומילות הטקסט נשמרות במטמון. התוצאה זהה ל-matches(haystack, query).
 * @param {string} query
 * @returns {(haystack: string) => boolean}
 */
export function createMatcher(query) {
  if (!norm(query)) return () => true
  const variants = expand(query).map((q) => q.split(' ').filter(Boolean))
  return (haystack) => {
    const words = wordsOf(haystack)
    return variants.some((ws) => ws.every((w) => words.some((x) => x.startsWith(w))))
  }
}

/** השוואה למיון בעברית (בלי ניקוד/גרשיים), יציבה למחרוזות ריקות */
const collator = new Intl.Collator('he', { sensitivity: 'base', numeric: true })
export function compareHe(a, b) {
  return collator.compare(norm(a), norm(b))
}

/** כמו compareHe על ערכים שכבר נורמלו (norm) — למיון של אלפי פריטים: מנרמלים פעם אחת לפריט ולא בכל השוואה */
export function compareNormalized(a, b) {
  return collator.compare(a, b)
}
