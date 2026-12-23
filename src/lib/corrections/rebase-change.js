/**
 * מיזוג תלת-כיווני ברמת מילים: מחיל על השורה העדכנית בגיטהאב (current) רק את ההבדלים
 * שהמשתמש דיווח (reportedOriginal → reportedNew). כל מה שהשתנה בגיטהאב בינתיים נשאר כפי שהוא.
 *
 * טהור (בלי DOM/רשת) — משמש את מסך הטיפול בדיווח ואת הטסט הצמוד.
 */

const TOKEN_RE = /[\p{L}\p{N}\p{M}]+|\s+|[^\p{L}\p{N}\p{M}\s]/gu;
// שתי מטריצות נבנות בכל מיזוג. תקרה שמרנית מונעת הקצאה/לולאה שעלולות להקפיא את לשונית המתנדב.
// מעליה היישור נעשה לפי מספר ההבדלים (alignTokens), ורק שורות שונות מאוד חוזרות ללא שינוי למיזוג ידני.
export const MAX_CELLS = 1_000_000;

export function tokenize(s) {
  return String(s ?? '').match(TOKEN_RE) || [];
}

/** LCS בין שתי רשימות; מחזיר זוגות [i, j] תואמים בסדר עולה, או null אם הקלט גדול מדי. */
export function matchPairs(a, b, maxCells = MAX_CELLS) {
  let lo = 0;
  while (lo < a.length && lo < b.length && a[lo] === b[lo]) lo++;
  let ea = a.length;
  let eb = b.length;
  while (ea > lo && eb > lo && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
  const n = ea - lo;
  const m = eb - lo;
  if ((n + 1) * (m + 1) > maxCells) return null;
  const w = m + 1;
  const t = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      t[i * w + j] = a[lo + i] === b[lo + j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
    }
  }
  const pairs = [];
  for (let i = 0; i < lo; i++) pairs.push([i, i]);
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[lo + i] === b[lo + j]) { pairs.push([lo + i, lo + j]); i++; j++; }
    else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) i++;
    else j++;
  }
  for (let k = 0; k < a.length - ea; k++) pairs.push([ea + k, eb + k]);
  return pairs;
}

/** תקרת מספר ההבדלים ביישור החסכוני (alignTokens): הזמן והזיכרון גדלים בריבוע שלה, ולא באורך השורה. */
const MAX_DIFFS = 1200;

/**
 * כמו matchPairs, גם לשורה ארוכה שהמטריצה שלה עוברת את התקרה: יישור לפי מספר ההבדלים (Myers) ולא לפי אורך השורה. פסקה של
 * עשרים אלף תווים שתוקנו בה כמה מילים מיושרת במיידי. null רק כשהשורות שונות באמת (יותר מ-MAX_DIFFS הבדלים).
 */
export function alignTokens(a, b, maxCells = MAX_CELLS) {
  const pairs = matchPairs(a, b, maxCells);
  if (pairs) return pairs;
  const [n, m] = [a.length, b.length];
  const max = Math.min(n + m, MAX_DIFFS);
  if (Math.abs(n - m) > max) return null;
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace = [];
  for (let d = 0; d <= max; d++) {
    trace.push(v.slice(off - d - 1, off + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      while (x < n && x - k < m && a[x] === b[x - k]) x++;
      v[off + k] = x;
      if (x < n || x - k < m) continue;
      // נמצא: חזרה לאחור על המסלול
      const out = [];
      let [i, j] = [n, m];
      for (let e = d; e >= 0; e--) {
        const t = trace[e]; // t[c + e + 1] — הערך של אלכסון c לפני צעד e
        const c = i - j;
        const down = c === -e || (c !== e && t[c + e] < t[c + e + 2]);
        const pc = down ? c + 1 : c - 1;
        const px = e === 0 ? 0 : t[pc + e + 1];
        const start = e === 0 ? 0 : down ? px : px + 1;
        while (i > start) out.push([--i, --j]);
        [i, j] = [px, px - pc];
      }
      return out.reverse();
    }
  }
  return null;
}

/**
 * הצ'אנקים בין שתי רשימות אסימונים — "איפה העריכה" (משותף למיזוג כאן ולאיתור ב-locate-edit.js):
 * [{s, e, repl, ns, ne}] — הטווח [s, e) ב-a מוחלף ב-repl = b[ns, ne) (s === e: הוספה). null כשהקלט גדול מדי.
 */
export function diffHunks(a, b, pairs = matchPairs(a, b)) {
  if (!pairs) return null;
  const hunks = [];
  let pi = 0;
  let pj = 0;
  for (const [i, j] of [...pairs, [a.length, b.length]]) {
    if (i > pi || j > pj) hunks.push({ s: pi, e: i, repl: b.slice(pj, j), ns: pj, ne: j });
    pi = i + 1;
    pj = j + 1;
  }
  return hunks;
}

/**
 * maxCells — תקרת תאי היישור; אחרת מברירת המחדל רק בהרצה ידנית בתהליך נפרד (relocate-backlog.js), לעולם לא באתר.
 * @returns {{line:string, applied:number, skipped:number, conflicts:number, clean:boolean}}
 *  applied — תיקונים שהוחלו; skipped — כבר מתוקנים בגיטהאב; conflicts — לא ניתן למקם (נשארו כמו בגיטהאב).
 *  clean=false כשהמיזוג לא אפשרי כלל (קלט ענק) ולכן הוחזרה current ללא שינוי.
 */
export function rebaseLineChange(reportedOriginal, reportedNew, current, { maxCells = MAX_CELLS } = {}) {
  if (current === reportedOriginal) return { line: reportedNew, applied: 1, skipped: 0, conflicts: 0, clean: true };
  if (current === reportedNew) return { line: current, applied: 0, skipped: 1, conflicts: 0, clean: true };

  const base = tokenize(reportedOriginal);
  const mine = tokenize(reportedNew);
  const cur = tokenize(current);
  const bm = alignTokens(base, mine, maxCells);
  const bc = alignTokens(base, cur, maxCells);
  if (!bm || !bc) return { line: current, applied: 0, skipped: 0, conflicts: 0, clean: false };

  // base → current (או -1 אם המילה שונתה/נמחקה בגיטהאב)
  const toCur = new Array(base.length).fill(-1);
  for (const [i, j] of bc) toCur[i] = j;

  // הנקודות שבהן base ו-mine שונים = "הצ'אנקים" של המשתמש
  const hunks = diffHunks(base, mine, bm);

  const edits = [];
  let applied = 0;
  let skipped = 0;
  let conflicts = 0;
  const alreadyAppliedBetweenAnchors = (h) => {
    // בודקים רק בין עוגני base הסמוכים לשינוי. חיפוש בכל השורה עלול למצוא מופע זהה ולא קשור.
    const left = h.s === 0 ? -1 : toCur[h.s - 1];
    const right = h.e === base.length ? cur.length : toCur[h.e];
    if (left === -1 || right === -1 || left >= right) return false;
    const candidate = cur.slice(left + 1, right);
    if (candidate.length !== h.repl.length) return false;
    return candidate.every((token, i) => token === h.repl[i]);
  };
  for (const h of hunks) {
    let range = null;
    if (h.e > h.s) {
      let ok = true;
      for (let i = h.s; i < h.e; i++) {
        if (toCur[i] === -1 || (i > h.s && toCur[i] !== toCur[i - 1] + 1)) { ok = false; break; }
      }
      if (ok) range = [toCur[h.s], toCur[h.e - 1] + 1];
    } else {
      const left = h.s === 0 ? 0 : toCur[h.s - 1] === -1 ? null : toCur[h.s - 1] + 1;
      const right = h.s === base.length ? cur.length : toCur[h.s] === -1 ? null : toCur[h.s];
      if (left !== null && right !== null) { if (left === right) range = [left, left]; }
      else if (left !== null || right !== null) range = [left ?? right, left ?? right];
    }
    if (range) { edits.push({ from: range[0], to: range[1], repl: h.repl }); applied++; }
    else if (h.repl.length && alreadyAppliedBetweenAnchors(h)) skipped++;
    else conflicts++;
  }

  const out = cur.slice();
  edits.sort((a, b) => b.from - a.from);
  for (const e of edits) out.splice(e.from, e.to - e.from, ...e.repl);
  return { line: out.join(''), applied, skipped, conflicts, clean: true };
}
