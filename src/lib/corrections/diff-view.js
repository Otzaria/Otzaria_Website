/**
 * diff לתצוגה: ברמת מילה (diffWords הקיים), ובתוך זוג מילים שהוחלפו — ברמת תו לפי
 * גרפמות (אות+ניקוד+טעמים יחד), כדי לא לפצל אות מהניקוד שלה. פלט = טקסט בלבד.
 */
import { diffWords } from '../dicta/text-diff.js';

const MAX_GRAPHEMES = 400;
// תקרת התאים של טבלת LCS אחת (זהה לזו של diffWords); מעליה הקטע מפוצל לפני שקוראים ל-diffWords.
const MAX_WORD_CELLS = 1500 * 1500;
// גודל פרוסה (בטוקנים) כשאין אף מילה משותפת לעגן לפיה.
const CHUNK_TOKENS = 500;
const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('he', { granularity: 'grapheme' }) : null;

export function graphemes(s) {
  if (!segmenter) return Array.from(s);
  return Array.from(segmenter.segment(s), (g) => g.segment);
}

function lcsDiff(a, b) {
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  }
  const out = [];
  const push = (type, text) => {
    const last = out[out.length - 1];
    if (last && last.type === type) last.text += text;
    else out.push({ type, text });
  };
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { push('equal', a[i]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) push('del', a[i++]);
    else push('add', b[j++]);
  }
  while (i < n) push('del', a[i++]);
  while (j < m) push('add', b[j++]);
  return out;
}

/** diff גרפמות בין שני קטעים קצרים; ארוכים מדי — הקצוות המשותפים נחתכים, והאמצע (אם עדיין ארוך) בלוק אחד. */
export function diffGraphemes(before, after) {
  const a = graphemes(before);
  const b = graphemes(after);
  if (a.length <= MAX_GRAPHEMES && b.length <= MAX_GRAPHEMES) return lcsDiff(a, b);
  const min = Math.min(a.length, b.length);
  let start = 0;
  while (start < min && a[start] === b[start]) start++;
  let end = 0;
  while (end < min - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const midA = a.slice(start, a.length - end);
  const midB = b.slice(start, b.length - end);
  const mid = midA.length <= MAX_GRAPHEMES && midB.length <= MAX_GRAPHEMES
    ? lcsDiff(midA, midB)
    : [...(midA.length ? [{ type: 'del', text: midA.join('') }] : []), ...(midB.length ? [{ type: 'add', text: midB.join('') }] : [])];
  return [
    ...(start ? [{ type: 'equal', text: a.slice(0, start).join('') }] : []),
    ...mid,
    ...(end ? [{ type: 'equal', text: a.slice(a.length - end).join('') }] : []),
  ];
}

/** עוגנים: מילים שמופיעות פעם אחת בדיוק בכל צד, בסדר עולה בשני הצדדים (patience — LIS ב-O(n log n)). */
function uniqueAnchors(a, b) {
  const index = (tokens) => {
    const at = new Map();
    tokens.forEach((t, i) => { if (/\S/.test(t)) at.set(t, at.has(t) ? -1 : i); });
    return at;
  };
  const inB = index(b);
  const pairs = [];
  for (const [t, i] of index(a)) {
    const j = inB.get(t);
    if (i >= 0 && j !== undefined && j >= 0) pairs.push({ i, j, prev: null });
  }
  // Map שומר את סדר ההופעה הראשונה, ולכן pairs כבר ממוין לפי i.
  const tails = [];
  for (const p of pairs) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tails[mid].j < p.j) lo = mid + 1;
      else hi = mid;
    }
    p.prev = lo ? tails[lo - 1] : null;
    tails[lo] = p;
  }
  const out = [];
  for (let p = tails[tails.length - 1] ?? null; p; p = p.prev) out.push(p);
  return out.reverse();
}

/**
 * diff מילים שאינו מוותר על שורה ארוכה: עד התקרה — diffWords כמו שהוא; מעליה השורה נחתכת בעוגנים וכל קטע
 * שביניהם מושווה לבדו. בלי עוגנים (כל המילים השתנו או חוזרות) — פרוסות יחסיות. כל טבלה חסומה, והעבודה כמעט ליניארית.
 */
function diffWordsLong(before, after) {
  const out = [];
  const push = (type, text) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last && last.type === type) last.text += text;
    else out.push({ type, text });
  };
  const small = (a, b) => { for (const s of diffWords(a.join(''), b.join(''))) push(s.type, s.text); };
  const walk = (a, b) => {
    if (a.length * b.length <= MAX_WORD_CELLS) { small(a, b); return; }
    const anchors = uniqueAnchors(a, b);
    if (!anchors.length) {
      const chunks = Math.ceil(Math.max(a.length, b.length) / CHUNK_TOKENS);
      const cut = (list, k) => list.slice(Math.floor((list.length * k) / chunks), Math.floor((list.length * (k + 1)) / chunks));
      for (let k = 0; k < chunks; k++) small(cut(a, k), cut(b, k));
      return;
    }
    let i = 0;
    let j = 0;
    for (const p of anchors) {
      walk(a.slice(i, p.i), b.slice(j, p.j));
      push('equal', a[p.i]);
      i = p.i + 1;
      j = p.j + 1;
    }
    walk(a.slice(i), b.slice(j));
  };
  const tokenize = (s) => s.match(/\s+|\S+/g) || [];
  walk(tokenize(before), tokenize(after));
  return out;
}

/** אורך הקידומת והסיומת המשותפות, מקוצר לגבול רווח כדי לא לפצל מילה (או אות מהניקוד שלה). */
function commonEdges(a, b) {
  const min = Math.min(a.length, b.length);
  let prefix = 0;
  while (prefix < min && a[prefix] === b[prefix]) prefix++;
  if (prefix === a.length && prefix === b.length) return { prefix, suffix: 0 };
  while (prefix > 0 && !/\s/.test(a[prefix - 1])) prefix--;
  let suffix = 0;
  while (suffix < min - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++;
  while (suffix > 0 && !/\s/.test(a[a.length - suffix])) suffix--;
  return { prefix, suffix };
}

/**
 * @returns {Array<{type:'equal'|'del'|'add'|'change', text?:string, before?:Array, after?:Array}>}
 * change = מילה שהוחלפה, עם פירוט תווים לכל צד.
 */
export function buildDiffView(before, after) {
  const a = before ?? '';
  const b = after ?? '';
  // קידומת/סיומת משותפת נחתכות (בגבול רווח) לפני ה-diff. זה לא מספיק כשהתיקונים מפוזרים לאורך שורה ארוכה:
  // האמצע עצמו חורג מתקרת הטוקנים של diffWords, שמחזיר אז הכול כבלוק אחד — ולכן diffWordsLong.
  const { prefix, suffix } = commonEdges(a, b);
  const words = [
    ...(prefix ? [{ type: 'equal', text: a.slice(0, prefix) }] : []),
    ...diffWordsLong(a.slice(prefix, a.length - suffix), b.slice(prefix, b.length - suffix)),
    ...(suffix ? [{ type: 'equal', text: a.slice(a.length - suffix) }] : []),
  ];
  const out = [];
  for (let k = 0; k < words.length; k++) {
    const w = words[k];
    const next = words[k + 1];
    if (w.type === 'del' && next?.type === 'add') {
      const chars = diffGraphemes(w.text, next.text);
      out.push({
        type: 'change',
        before: chars.filter((c) => c.type !== 'add'),
        after: chars.filter((c) => c.type !== 'del'),
      });
      k++;
    } else {
      out.push({ type: w.type, text: w.text });
    }
  }
  return out;
}

const INVISIBLE = { '\u00a0': '⍽', '\u200f': '‹RLM›', '\u200e': '‹LRM›', '\t': '⇥', '\u200b': '‹ZWSP›', '\u200c': '‹ZWNJ›', '\u200d': '‹ZWJ›', '\u00ad': '‹SHY›', '\u034f': '‹CGJ›', '\ufeff': '‹BOM›' };
// תווי עיצוב ובקרה, וכל רווח שאינו הרווח הרגיל או ירידת שורה.
const INVISIBLE_RE = /[\p{Cf}\u034f]|(?![\n\r])\p{Cc}|(?![ \n\r])\s/gu;

/** מחליף תווים בלתי נראים בסימן גלוי (לתצוגת שינויים בלבד). */
export function revealInvisible(text) {
  return String(text).replace(INVISIBLE_RE, (c) => INVISIBLE[c] ?? `‹U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}›`);
}

export function hasInvisible(text) {
  INVISIBLE_RE.lastIndex = 0;
  return INVISIBLE_RE.test(String(text));
}

// סוגי ההבדל שהעין מפספסת, לפי סדר ההסרה: תגיות לפני רווחים (רווח בתוך תגית שייך לתגית).
const SUBTLE = [
  { label: 'בקידוד התווים', strip: (s) => s.normalize('NFC') },
  { label: 'בתגיות עיצוב (HTML)', strip: (s) => s.replace(/<\/?[a-z][^<>]*>/gi, '') },
  { label: 'בניקוד או בטעמים', strip: (s) => s.replace(/[\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7]/g, '') },
  { label: 'בתווים בלתי נראים', strip: (s) => s.replace(/[\p{Cf}\u034f]|(?!\s)\p{Cc}/gu, '') },
  { label: 'ברווחים', strip: (s) => s.replace(/\s+/g, '') },
];

/**
 * הודעה למתנדב כשאין בין הנוסחים הבדל באותיות או בפיסוק, אלא רק במה שקל לפספס. null = יש הבדל גלוי (או טקסט זהה).
 */
export function subtleChangeNote(before, after) {
  const a = String(before ?? '');
  const b = String(after ?? '');
  if (a === b) return null;
  const same = (kinds) => kinds.reduce((s, k) => k.strip(s), a) === kinds.reduce((s, k) => k.strip(s), b);
  if (!same(SUBTLE)) return null;
  // סוג נחשב חלק מההבדל רק אם בלי להסיר אותו הנוסחים עדיין שונים.
  const labels = SUBTLE.filter((k) => !same(SUBTLE.filter((x) => x !== k))).map((k) => k.label);
  const what = labels.length ? labels.join(' ו') : SUBTLE[3].label;
  return `ההבדל הוא ${what} בלבד — האותיות והפיסוק זהים בשני הנוסחים.`;
}

/**
 * פירוק שורה שהוסרה ושורה שנוספה לחלקים מודגשים: level 0 = זהה, 1 = בתוך מילה שהוחלפה,
 * 2 = התו/המילה שהשתנו בפועל. חיבור החלקים מחזיר בדיוק את השורה.
 */
export function lineDiffParts(before, after) {
  const removed = [];
  const added = [];
  const push = (arr, text, level) => {
    if (!text) return;
    const last = arr[arr.length - 1];
    if (last && last.level === level) last.text += text;
    else arr.push({ text, level });
  };
  for (const s of buildDiffView(before, after)) {
    if (s.type === 'equal') { push(removed, s.text, 0); push(added, s.text, 0); }
    else if (s.type === 'del') push(removed, s.text, 2);
    else if (s.type === 'add') push(added, s.text, 2);
    else {
      for (const c of s.before) push(removed, c.text, c.type === 'equal' ? 1 : 2);
      for (const c of s.after) push(added, c.text, c.type === 'equal' ? 1 : 2);
    }
  }
  return { removed, added };
}

/**
 * מודל תצוגת diff בסגנון סקירת קוד: הקשר מהקובץ (אם אותר בוודאות), שורה שהוסרה ושורה שנוספה.
 * context = extractLineContext של אותו blob; null → רק שורות הדיווח, בלי מספרי שורות מנוחשים.
 */
export function buildUnifiedRows({ context, lineIndex, originalLine, newLine }) {
  const hasFileContext = Boolean(context) && Number.isSafeInteger(lineIndex) && context.firstLineIndex + context.before.length === lineIndex;
  const lineNumber = hasFileContext ? lineIndex + 1 : null;
  const rows = [];
  if (hasFileContext) context.before.forEach((text, i) => rows.push({ kind: 'context', lineNumber: context.firstLineIndex + i + 1, marker: ' ', text }));
  const noProposal = typeof newLine !== 'string';
  if (noProposal) {
    rows.push({ kind: 'reported', lineNumber, marker: ' ', text: originalLine ?? '', parts: [{ text: originalLine ?? '', level: 0 }] });
  } else {
    const { removed, added } = lineDiffParts(originalLine ?? '', newLine);
    rows.push({ kind: 'removed', lineNumber, marker: '−', text: originalLine ?? '', parts: removed });
    rows.push({ kind: 'added', lineNumber, marker: '+', text: newLine, parts: added });
  }
  if (hasFileContext) context.after.forEach((text, i) => rows.push({ kind: 'context', lineNumber: lineIndex + i + 2, marker: ' ', text }));
  const canExpand = hasFileContext && (context.firstLineIndex > 0 || lineIndex + context.after.length + 1 < context.lineCount);
  return { rows, hasFileContext, noProposal, emptied: newLine === '', canExpand };
}
