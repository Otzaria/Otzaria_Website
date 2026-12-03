/**
 * גופי הערות שוליים שמשולבים בשורת המקור: `<sup class="footnote-marker">M</sup><i class="footnote">BODY</i>`.
 * בבניית המסד (SeforimLibrary, InlineNotes.kt + LineNoteIndex.kt) הגופים עוברים לטבלת line_note, ולכן שורת הדיווח
 * נושאת את הסמן בלבד. כאן מזהים את אותם גופים באותו כלל, כדי להתאים את שורת הדיווח לשורה שבגיטהאב.
 * טהור (בלי DOM/רשת).
 */

const NOTE_OPEN = /<i\b[^>]*\bclass\s*=\s*"footnote"[^>]*>/gi;
const ITALIC_TAG = /<i\b[^>]*>|<\/i>/gi;
const ANY_SUP = /<sup\b[^>]*>[\s\S]*?<\/sup>/gi;

/** האם יש בשורה גוף הערה משולב (בדיקה זולה לפני parse). */
export function hasNoteBodies(line) {
  if (typeof line !== 'string' || !line.includes('footnote')) return false;
  NOTE_OPEN.lastIndex = 0;
  return NOTE_OPEN.test(line);
}

function matchingClose(line, openAt) {
  ITALIC_TAG.lastIndex = openAt;
  let depth = 0;
  for (let m = ITALIC_TAG.exec(line); m; m = ITALIC_TAG.exec(line)) {
    depth += m[0].startsWith('</') ? -1 : 1;
    if (depth === 0) return m.index + m[0].length;
  }
  return -1;
}

/**
 * טווחי `<i class="footnote">…</i>` ברמה העליונה, לפי סדר הקריאה; `<i>` מקונן בגוף שייך לגוף.
 * הערה שנמצאת בתוך `<sup>` היא חלק מהסמן ואינה נספרת (כמו ב-InlineNotes.kt). null — גוף שלא נסגר.
 * @returns {Array<{start:number, end:number}>|null}
 */
export function noteBodyRanges(line) {
  if (!hasNoteBodies(line)) return [];
  const sups = [...line.matchAll(ANY_SUP)].map((m) => [m.index, m.index + m[0].length]);
  const out = [];
  NOTE_OPEN.lastIndex = 0;
  for (let open = NOTE_OPEN.exec(line); open; open = NOTE_OPEN.exec(line)) {
    const end = matchingClose(line, open.index);
    if (end < 0) return null;
    if (!sups.some(([s, e]) => open.index >= s && open.index < e)) out.push({ start: open.index, end });
    NOTE_OPEN.lastIndex = end;
  }
  return out;
}

/** השורה בלי גופי ההערות, וגופי ההערות עצמם לפי הסדר. null — שורה שאי אפשר לפרק בבטחה. */
export function splitNoteBodies(line) {
  const ranges = noteBodyRanges(line);
  if (ranges === null) return null;
  let text = '';
  let cursor = 0;
  const bodies = [];
  for (const { start, end } of ranges) {
    text += line.slice(cursor, start);
    bodies.push(line.slice(start, end));
    cursor = end;
  }
  return { text: text + line.slice(cursor), bodies };
}
