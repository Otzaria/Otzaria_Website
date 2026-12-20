/** תכונות העיצוב שאלמנט מראה (mirror) מעתיק מ-textarea כדי שהטקסט יישבר לשורות בדיוק כמוהו */
export const TEXTAREA_MIRROR_PROPERTIES = [
  'boxSizing',
  'width',
  'height',
  'overflowX',
  'overflowY',
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'fontStyle',
  'fontVariant',
  'fontWeight',
  'fontStretch',
  'fontSize',
  'fontSizeAdjust',
  'lineHeight',
  'fontFamily',
  'textAlign',
  'textTransform',
  'textIndent',
  'textDecoration',
  'letterSpacing',
  'wordSpacing',
  'tabSize',
  'MozTabSize'
]

/**
 * חישוב מיקום מדויק של הסמן (caret) ב-textarea
 * הפונקציה יוצרת אלמנט מראה (mirror) כדי לחשב את המיקום האנכי של הסמן
 * 
 * @param {HTMLTextAreaElement} textarea - אלמנט ה-textarea
 * @param {number} position - מיקום הסמן (index) בטקסט
 * @returns {number} המיקום האנכי של הסמן בפיקסלים
 */
export function getTextareaCaretTop(textarea, position) {
  // השדה המעוצב (RichTextArea) מודד את הסמן בעצמו — אותה משמעות (מראש התוכן, כולל גלילה)
  const rich = textarea && textarea.__richTextarea
  if (rich) return rich.caretTop(position) ?? 0
  const computedStyle = window.getComputedStyle(textarea)
  const mirror = document.createElement('div')
  const span = document.createElement('span')

  mirror.dir = textarea.dir || 'rtl'
  mirror.style.position = 'absolute'
  mirror.style.visibility = 'hidden'
  mirror.style.whiteSpace = 'pre-wrap'
  mirror.style.overflowWrap = 'break-word'
  mirror.style.wordBreak = 'break-word'

  TEXTAREA_MIRROR_PROPERTIES.forEach((property) => {
    mirror.style[property] = computedStyle[property]
  })

  mirror.textContent = textarea.value.slice(0, position)
  span.textContent = textarea.value.slice(position, position + 1) || '.'
  mirror.appendChild(span)
  document.body.appendChild(mirror)

  const caretTop = span.offsetTop
  document.body.removeChild(mirror)
  return caretTop
}
