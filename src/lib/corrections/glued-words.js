/**
 * אזהרה למתנדב: ההצעה מדביקה שתי מילים של המקור, כי הרווח שליד התיקון אבד (בדרך כלל בסימון הטקסט באפליקציה):
 * ובש"כ שם → ובש"ךשם. תצוגה בלבד — אינה חוסמת אישור, כי לפעמים החיבור הוא התיקון עצמו.
 * טהור (בלי DOM/רשת) — משמש את מסך הטיפול ואת הבדיקות.
 */
import { diffHunks } from './rebase-change.js';

const MAX_FOUND = 5;
const LETTER = /\p{L}/gu;
const wordsOf = (s) => String(s ?? '').replace(/<[^<>]*>/g, '').split(/\s+/).filter(Boolean);
const letters = (w) => (w.match(LETTER) || []).length;
// אות בודדת אינה מילה (ס קית → סדקית: החיבור מכוון); אות עם גרש (י') כן
const isWhole = (w) => letters(w) >= 2 || (letters(w) === 1 && /['׳"״]/.test(w));
/** מה שנשאר מהמילה השנייה אחרי התיקון עדיין דומה לה (תו משותף ואורך קרוב) — אחרת היא הוחלפה או נמחקה, לא הודבקה. */
const resembles = (rest, word) => rest !== '' && Math.abs(rest.length - word.length) <= 2 && [...rest].some((ch) => word.includes(ch));

/**
 * @param {string} original שורת המקור
 * @param {string} proposed השורה המוצעת
 * @returns {Array<{from:string, to:string}>} from — שתי המילים במקור; to — המילה המודבקת בהצעה. ריק כשאין (או שהשורה ענקית)
 */
export function gluedWords(original, proposed) {
  if (typeof original !== 'string' || typeof proposed !== 'string' || original === proposed) return [];
  const A = wordsOf(original);
  const found = [];
  for (const h of diffHunks(A, wordsOf(proposed)) || []) {
    // הדבקה תמיד מורידה את מספר המילים באזור שהשתנה
    if (h.e - h.s <= h.repl.length) continue;
    for (let i = h.s; i + 1 < h.e; i++) {
      const [left, right] = [A[i], A[i + 1]];
      if (!isWhole(left) || !isWhole(right)) continue;
      const to = h.repl.find((w) => (w.endsWith(right) && resembles(w.slice(0, -right.length), left))
        || (w.startsWith(left) && resembles(w.slice(left.length), right)));
      if (to) found.push({ from: `${left} ${right}`, to });
      if (found.length >= MAX_FOUND) return found;
    }
  }
  return found;
}
