/**
 * עריכה של מדווח על שורה שנערכה מאז שקרא אותה (תיקונים אחרים באותה פסקה, או הגהה של הספר כולו). טהור.
 *
 * הבעיה: שורה כאן היא פסקה שלמה, ולכן כמעט כל ספר שמטפלים בו מקבל כמה דיווחים על אותה שורה. הכללים שמשווים את השורה כולה,
 * או את הטעות עם 12 תווים מכל צד, נכשלים כשגם מילה סמוכה תוקנה — והדיווח מסומן "התנגשות" אף שאין שום סתירה בין התיקונים.
 *
 * הכלל: שלוש גרסאות (מה שהמדווח קרא, מה שהציע, ומה שיש היום) מיושרות מילה במילה, וכל שינוי של המדווח נבדק במקומו בלבד:
 * - pending — המילים שהמדווח החליף עדיין שם: אפשר להחיל את השינוי בלי לגעת בתיקונים של אחרים.
 * - applied — באותו מקום עומד בדיוק מה שהמדווח הציע: כבר תוקן.
 * - conflict — באותו מקום עומד משהו שלישי: סתירה אמיתית, לאדם.
 */
import { tokenize, alignTokens, diffHunks } from './rebase-change.js';
import { lineIndex as indexLines, canonTokens } from './locate-edit.js';

const WORD = /[\p{L}\p{N}]/u;
const isWord = (t) => WORD.test(t);
// סימני ספק שמדווחים מוסיפים להצעה ("מאחד?") ואינם חלק מהנוסח
const DOUBT_MARKS = new Set(['?', '!']);

/** דמיון אסימונים (Dice, עם חזרות). */
export function tokenDice(a, b) {
  if (!a.length && !b.length) return 1;
  const m = new Map();
  for (const t of a) m.set(t, (m.get(t) || 0) + 1);
  let c = 0;
  for (const t of b) {
    const n = m.get(t);
    if (n) {
      c += 1;
      m.set(t, n - 1);
    }
  }
  return (2 * c) / (a.length + b.length);
}

const sameList = (a, b) => a.length === b.length && a.every((t, i) => t === b[i]);

const words = (list) => list.filter((t) => t.trim() !== '');
/** במקום השינוי עומד מה שהמדווח הציע; סימן ספק (?/!) שהוסיף, ורווח שנשאר ליד מילה שתוקנה, אינם הבדל בנוסח. */
function isApplied(removed, repl, there) {
  if (sameList(there, repl)) return true;
  const wanted = words(removed.some((t) => DOUBT_MARKS.has(t)) ? repl : repl.filter((t) => !DOUBT_MARKS.has(t)));
  return wanted.some(isWord) && !sameList(words(removed), wanted) && sameList(words(there), wanted);
}

/**
 * מצב כל אחד מהשינויים של המדווח בשורה הנוכחית.
 * תנאי העיגון: המילה הסמוכה לשינוי (מצד אחד לפחות) עומדת בשורה הנוכחית צמודה לו בדיוק כמו בשורה שהמדווח קרא; כשהשינוי
 * הוא הוספה בלבד או מחיקה שכבר הוחלה — אין במקומו שום טקסט שיעיד עליו, ולכן נדרשות שתי המילים הסמוכות.
 * @returns {{applied:number, pending:number, conflicts:number, line:string}|null} line — השורה הנוכחית אחרי החלת ה-pending;
 *   null כשהשורות שונות מכדי ליישר
 */
export function mapEdit(original, proposed, current) {
  const base = tokenize(original);
  const mine = tokenize(proposed);
  const now = tokenize(current);
  const bm = alignTokens(base, mine);
  const bc = alignTokens(base, now);
  if (!bm || !bc) return null;
  const toCur = new Array(base.length).fill(-1);
  for (const [i, j] of bc) toCur[i] = j;

  // גבולות המקום של השינוי בשורה הנוכחית: לפי המילה הסמוכה, כשהיא עומדת שם וכל מה שבינה לבין השינוי (רווח, פיסוק) לא השתנה
  // (held). תחילת השורה וסופה הם עוגן כמו מילה. בלי מילה כזו — לפי האסימון הסמוך בלבד (רווח יכול להתיישר לרווח אחר).
  const leftEdge = (s) => {
    let k = s - 1;
    while (k >= 0 && !isWord(base[k])) k--;
    const at = k < 0 ? 0 : toCur[k] + 1;
    const from = at + (s - 1 - k);
    if ((k < 0 || toCur[k] !== -1) && sameList(now.slice(at, from), base.slice(k + 1, s))) return { pos: from, held: true };
    return { pos: s > 0 && toCur[s - 1] !== -1 ? toCur[s - 1] + 1 : null, held: false };
  };
  const rightEdge = (e) => {
    let k = e;
    while (k < base.length && !isWord(base[k])) k++;
    const at = k === base.length ? now.length : toCur[k];
    const to = at - (k - e);
    if (at !== -1 && to >= 0 && sameList(now.slice(to, at), base.slice(e, k))) return { pos: to, held: true };
    return { pos: e < base.length && toCur[e] !== -1 ? toCur[e] : null, held: false };
  };

  const edits = [];
  const out = { applied: 0, pending: 0, conflicts: 0, line: current };
  for (const h of diffHunks(base, mine, bm)) {
    const left = leftEdge(h.s);
    const right = rightEdge(h.e);
    const removed = base.slice(h.s, h.e);
    const there = left.pos !== null && right.pos !== null && left.pos <= right.pos ? now.slice(left.pos, right.pos) : null;
    const [one, both] = [left.held || right.held, left.held && right.held];
    // המילים שהמדווח החליף עדיין במקומן
    let from = there && sameList(there, removed) ? left.pos : null;
    if (from === null && removed.length && toCur[h.s] !== -1 && removed.every((_, i) => toCur[h.s + i] === toCur[h.s] + i)) from = toCur[h.s];
    if (from !== null) {
      const beside = (left.held && left.pos === from) || (right.held && right.pos === from + removed.length);
      if (removed.length ? beside : both) {
        edits.push({ from, to: from + removed.length, repl: h.repl });
        out.pending += 1;
      } else out.conflicts += 1;
      continue;
    }
    out[there && isApplied(removed, h.repl, there) && (removed.length && h.repl.length ? one : both) ? 'applied' : 'conflicts'] += 1;
  }
  const line = now.slice();
  for (const e of edits.sort((a, b) => b.from - a.from)) line.splice(e.from, e.to - e.from, ...e.repl);
  out.line = line.join('');
  return out;
}

/**
 * ספי הזיהוי של השורה: דמיון האסימונים לשורת הדיווח, והפער מהשורה הדומה הבאה בקובץ. רחוק מהמקום המדווח (maxDistance;
 * שורות נוספו או הוסרו בהגהה) — רק בדמיון ובפער גבוהים יותר. דמיון נמוך יותר (nearSim; הושלם בשורה טקסט חסר) — רק בפער הגבוה
 * וקרוב למקום המדווח.
 */
export const EDITED_RULE = Object.freeze({ minSim: 0.9, margin: 0.25, maxDistance: 200, farSim: 0.95, farMargin: 0.4, nearSim: 0.8, minTokens: 8, gram: 3, maxElsewhere: 0.3, piece: 0.5, longLine: 40 });

/**
 * השורה היחידה בקובץ שהיא שורת הדיווח אחרי עריכות אחרות. @returns {{at:number, sim:number}|null}
 * @param {string[]} texts שורות הקובץ (להשוואה בלבד)
 */
export function findEditedLine(texts, original, lineIndex = null) {
  const { toks } = indexLines(texts);
  const own = canonTokens(original);
  if (own.length < EDITED_RULE.minTokens) return null;
  const [lo, hi] = [own.length * 0.5, own.length * 1.5];
  let at = -1;
  let sim = 0;
  let next = 0;
  for (let i = 0; i < toks.length; i++) {
    if (toks[i].length < lo || toks[i].length > hi) continue;
    const d = tokenDice(own, toks[i]);
    if (d > sim) {
      next = sim;
      sim = d;
      at = i;
    } else if (d > next) next = d;
  }
  const gap = sim - next;
  if (at === -1 || sim < EDITED_RULE.nearSim || gap < EDITED_RULE.margin) return null;
  const known = Number.isSafeInteger(lineIndex) && lineIndex >= 0;
  const far = known && Math.abs(at - lineIndex) > EDITED_RULE.maxDistance;
  if (sim < EDITED_RULE.minSim && (!known || far || gap < EDITED_RULE.farMargin)) return null;
  if (far && (sim < EDITED_RULE.farSim || gap < EDITED_RULE.farMargin)) return null;
  return seenElsewhere(toks, own, at) > EDITED_RULE.maxElsewhere ? null : { at, sim };
}

/**
 * שורה הזהה להצעה כולה, שהמאתר הסתפק בה: בשורה קצרה היא עלולה להיות עותק, והפסקה המדווחת נחתכה לקטעים זעירים. בשורה ארוכה
 * שאין לה זכר במקום אחר (findEditedLine) אין ספק כזה.
 */
export const isTrustedCopy = (line) => canonTokens(line).length >= EDITED_RULE.longLine;

/**
 * איזה חלק מרצפי המילים של השורה מופיע במקום אחר כפסקה: בשורה אחת אחרת (הפסקה אוחדה עם שכנתה), או בשורות שרובן ממנה (היא
 * פוצלה). אז השורה הדומה היא עותק — שאולי כבר תוקן — ולא השורה שעליה דיווחו. צירופים נפוצים שמפוזרים בספר אינם נספרים.
 */
function seenElsewhere(toks, own, at) {
  const n = EDITED_RULE.gram;
  const gram = (list, i) => list.slice(i, i + n).join(' ');
  const mine = new Set();
  for (let i = 0; i + n <= own.length; i++) mine.add(gram(own, i));
  if (!mine.size) return 1;
  const words = new Set(own);
  const pieces = new Set();
  let most = 0;
  for (let l = 0; l < toks.length; l++) {
    const t = toks[l];
    if (l === at || t.length < n) continue;
    const here = new Set();
    let hits = 0;
    let run = 0; // כמה מילים רצופות עד כאן הן ממילות השורה — רק רצף שכולו כזה יכול להיות שלה
    for (let i = 0; i < t.length; i++) {
      run = words.has(t[i]) ? run + 1 : 0;
      if (run < n) continue;
      const g = gram(t, i - n + 1);
      if (mine.has(g)) {
        hits += 1;
        here.add(g);
      }
    }
    if (here.size > most) most = here.size;
    if (hits >= (t.length - n + 1) * EDITED_RULE.piece) for (const g of here) pieces.add(g);
  }
  return Math.max(most, pieces.size) / mine.size;
}
