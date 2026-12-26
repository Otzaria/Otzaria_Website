/**
 * פענוח diff מאוחד (unified) לשורות תצוגה — לכרטיס האישור של פעולות גיטהאב (DiffViewer).
 *
 * שני פורמטים נתמכים:
 * - diff מאוחד רגיל: כותרות קובץ (diff --git / index / --- / +++), כותרות חלק `@@ -a,b +c,d @@` שקובעות
 *   את מספרי השורות, ושורות ' ' / '-' / '+'.
 * - הפורמט של lib/ai/githubEdits.js (unifiedDiff): בלי כותרות בכלל; קטע שהושמט מסומן בשורה '…'.
 *   כשהפלט לא מתחיל ב-'…' הוא מתחיל בשורה 1 של שני הקבצים, ולכן המספור מתחיל ב-1; אחרי '…' המספור
 *   לא ידוע (null) עד כותרת `@@` הבאה.
 *
 * `---` / `+++` הם כותרת רק מחוץ לחלק, לפני תוכן, ורק כזוג (--- ואחריו +++); אחרת זו שורה שהוסרה/נוספה
 * (למשל הסרת השורה "-- הערה" נכתבת "--- הערה"). קלט שבור לא זורק — שורה לא מוכרת היא meta.
 */

/** @typedef {'add'|'del'|'context'|'hunk'|'meta'|'note'} DiffLineType */
/** @typedef {{ type: DiffLineType, text: string, oldNo: number|null, newNo: number|null }} DiffLine */

const HUNK_RE = /^@@ -([\d,]+) \+([\d,]+) @@/
const META_PREFIXES = [
  'diff ', 'index ', 'new file mode', 'deleted file mode', 'old mode', 'new mode',
  'similarity index', 'dissimilarity index', 'rename from', 'rename to', 'copy from', 'copy to', 'Binary files ',
]
/** סימן הקטע שהושמט בפורמט של githubEdits */
export const GAP_MARK = '…'

/**
 * @param {string} diff
 * @returns {DiffLine[]}
 */
export function parseUnifiedDiff(diff) {
  if (typeof diff !== 'string' || diff === '') return []
  const rows = diff.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l))
  // שורה ריקה אחרונה — תוצר של '\n' בסוף הקלט, לא שורה
  if (rows.length && rows[rows.length - 1] === '') rows.pop()

  /** @type {DiffLine[]} */
  const out = []
  let oldNo = /** @type {number|null} */ (1)
  let newNo = /** @type {number|null} */ (1)
  // יתרת השורות בחלק הנוכחי (מכותרת @@); null — אין חלק עם ספירה פעיל
  let oldLeft = /** @type {number|null} */ (null)
  let newLeft = /** @type {number|null} */ (null)
  let seenContent = false
  let prevWasMinusHeader = false

  const push = (type, text, o = null, n = null) => out.push({ type, text, oldNo: o, newNo: n })
  const content = (type, text) => {
    seenContent = true
    if (type === 'del') {
      push(type, text, oldNo, null)
      if (oldNo !== null) oldNo++
      if (oldLeft !== null) oldLeft--
    } else if (type === 'add') {
      push(type, text, null, newNo)
      if (newNo !== null) newNo++
      if (newLeft !== null) newLeft--
    } else {
      push(type, text, oldNo, newNo)
      if (oldNo !== null) oldNo++
      if (newNo !== null) newNo++
      if (oldLeft !== null) oldLeft--
      if (newLeft !== null) newLeft--
    }
    // חלק שהסתיים — אפשר שתבוא אחריו כותרת של קובץ הבא (--- / +++ בלי diff --git)
    if (oldLeft === 0 && newLeft === 0) seenContent = false
  }
  const resetSection = () => {
    oldNo = null
    newNo = null
    oldLeft = null
    newLeft = null
    seenContent = false
  }

  for (let i = 0; i < rows.length; i++) {
    const line = rows[i]
    const wasMinusHeader = prevWasMinusHeader
    prevWasMinusHeader = false
    const first = line[0]

    // בתוך חלק עם ספירה — כל שורה מסומנת היא תוכן, גם אם היא נראית ככותרת
    if (oldLeft !== null && newLeft !== null && (oldLeft > 0 || newLeft > 0)) {
      if (first === '\\') { push('note', line); continue }
      if (first === '-') { content('del', line.slice(1)); continue }
      if (first === '+') { content('add', line.slice(1)); continue }
      if (first === ' ') { content('context', line.slice(1)); continue }
      // כלים מסוימים מורידים את הרווח משורת הקשר ריקה
      if (line === '') { content('context', ''); continue }
      // קלט שבור — החלק נגמר מוקדם מהמוצהר; ממשיכים בפענוח הכללי
      oldLeft = null
      newLeft = null
    }

    if (line.startsWith('@@')) {
      const m = HUNK_RE.exec(line)
      const from = m && parseRange(m[1])
      const to = m && parseRange(m[2])
      if (from && to) {
        oldNo = from.start
        newNo = to.start
        oldLeft = from.count
        newLeft = to.count
      } else {
        oldNo = null
        newNo = null
        oldLeft = null
        newLeft = null
      }
      push('hunk', line)
      continue
    }
    if (META_PREFIXES.some((p) => line.startsWith(p))) {
      resetSection()
      push('meta', line)
      continue
    }
    if (line.startsWith('---') && !seenContent && (rows[i + 1] ?? '').startsWith('+++')) {
      resetSection()
      prevWasMinusHeader = true
      push('meta', line)
      continue
    }
    if (line.startsWith('+++') && wasMinusHeader) {
      push('meta', line)
      continue
    }
    if (line === GAP_MARK) {
      oldNo = null
      newNo = null
      push('hunk', line)
      continue
    }
    if (first === '\\') { push('note', line); continue }
    if (first === '-') { content('del', line.slice(1)); continue }
    if (first === '+') { content('add', line.slice(1)); continue }
    if (first === ' ') { content('context', line.slice(1)); continue }
    push('meta', line)
  }
  return out
}

/** "12,5" / "12" (ספירה 1 כברירת מחדל) מכותרת @@; לא תקין — null */
function parseRange(s) {
  const parts = s.split(',')
  if (parts.length > 2 || parts.some((p) => p === '')) return null
  return { start: Number(parts[0]), count: parts.length === 2 ? Number(parts[1]) : 1 }
}

/**
 * ספירת שורות שנוספו / הוסרו.
 * @param {DiffLine[]} lines
 * @returns {{ added: number, removed: number }}
 */
export function diffStats(lines) {
  let added = 0
  let removed = 0
  for (const l of lines || []) {
    if (l.type === 'add') added++
    else if (l.type === 'del') removed++
  }
  return { added, removed }
}
