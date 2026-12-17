/**
 * פירוק גופי הערות לפי InlineNotes.kt ו־LineNoteIndex.kt. רק הגופים שהמסד מוציא
 * מהשורה משתתפים בהתאמה. השורה המקורית נשמרת תמיד לכתיבה.
 */

const ITALIC_START = /<i\b/gi;
const FOOTNOTE_CLASS = /\bclass\s*=\s*"footnote"/i;
const ITALIC_TAG = /<i\b|<\/i>/gi;
const ANY_SUP = /<sup\b[^>]*>[\s\S]*?<\/sup>/gi;
const MARKER = /<sup\b[^>]*\bclass\s*=\s*"footnote-marker"[^>]*>[\s\S]*?<\/sup>/gi;
const HAS_MARKER_CLASS = /^<sup\b[^>]*\bclass\s*=\s*"footnote-marker"/i;
const ANCHOR_GAP = /^(?:\s|&nbsp;|&#160;|&#xa0;)*$/i;

/**
 * תגית הפתיחה הבאה של גוף הערה (`<i ... class="footnote" ...>`) החל מ-from. סריקה לינארית: מציאת ה-`>` הראשון
 * ובדיקת ה-class בתוך התגית בלבד. ביטוי אחד עם `[^>]*` משני צידי ה-class נתקע בקלט עוין (תגיות בלי `>`).
 * @returns {{index:number, end:number}|null} end — מיד אחרי ה-`>` של תגית הפתיחה
 */
function findNoteOpen(line, from = 0) {
  ITALIC_START.lastIndex = from;
  let gt = -1;
  for (let m = ITALIC_START.exec(line); m; m = ITALIC_START.exec(line)) {
    if (gt < m.index) {
      gt = line.indexOf('>', m.index);
      if (gt < 0) return null; // אין `>` אחרי נקודה זו, ולכן אין עוד תגית שלמה.
    }
    if (FOOTNOTE_CLASS.test(line.slice(m.index, gt))) return { index: m.index, end: gt + 1 };
  }
  return null;
}

export function hasNoteBodies(line) {
  if (typeof line !== 'string' || !line.includes('footnote')) return false;
  return findNoteOpen(line) !== null;
}

function matchingClose(line, openAt) {
  ITALIC_TAG.lastIndex = openAt;
  let depth = 0;
  let gt = -1;
  for (let m = ITALIC_TAG.exec(line); m; m = ITALIC_TAG.exec(line)) {
    if (m[0].startsWith('</')) {
      depth--;
      if (depth === 0) return m.index + m[0].length;
      continue;
    }
    // תגית פתיחה נצרכת עד ה-`>` הראשון (לינארי; בלי `>` אין גם סגירה אחריה).
    if (gt < m.index) gt = line.indexOf('>', m.index);
    if (gt < 0) return -1;
    depth++;
    ITALIC_TAG.lastIndex = gt + 1;
  }
  return -1;
}

/** null — המסד משאיר את השורה כלשונה בגלל גוף שלא נסגר או סמן יתום. */
export function splitNoteBodies(line) {
  const bodies = [];
  const markers = [];
  if (!hasNoteBodies(line)) return { text: line, bodies, markers };
  const sups = line.matchAll(ANY_SUP);
  let sup = sups.next().value;
  let previousSup = null;
  let previousEnd = -1;
  let cursor = 0;
  let text = '';
  let anchoredWithClass = 0;
  let addedMarkerClass = false;
  let scanFrom = 0;
  for (let open = findNoteOpen(line); open; open = findNoteOpen(line, scanFrom)) {
    const start = open.index;
    const end = matchingClose(line, start);
    if (end < 0) return null;
    scanFrom = end;
    while (sup && sup.index + sup[0].length <= start) {
      previousSup = sup;
      previousEnd = sup.index + sup[0].length;
      sup = sups.next().value;
    }
    if (sup && sup.index <= start) continue; // גוף בתוך sup שייך לסמן.
    const attached = previousEnd >= cursor && ANCHOR_GAP.test(line.slice(previousEnd, start));
    const marker = attached ? previousSup[0] : null;
    if (marker) {
      if (HAS_MARKER_CLASS.test(marker)) anchoredWithClass++;
      else addedMarkerClass = true;
    }
    markers.push(marker);
    bodies.push(line.slice(start, end));
    text += line.slice(cursor, start);
    cursor = end;
  }
  text += line.slice(cursor);
  // המסד מוסיף class לסמנים צמודים ללא class. הם מוסיפים אחד לשני צידי ההשוואה.
  if (bodies.length) {
    const hasClass = addedMarkerClass || text.includes('footnote-marker'); // כמו countMarkers אחרי strip במסד.
    const markerCount = hasClass ? [...text.matchAll(MARKER)].length : 0;
    if (markerCount !== anchoredWithClass) return null;
  }
  return { text, bodies, markers };
}
