/**
 * ראיה מקומיט: מנהל הספרייה מחיל PRs של תיקונים בקומיט מרוכז משלו (ולפעמים כותב את ה-sha בהערת הסגירה), ובקובץ גדול או
 * צפוף שלב האיתור של "נקלט" (absorption.js → locate-edit.js) אינו מכריע. כאן הראיה מגיעה מהקומיט עצמו: בהשוואה בין הקובץ
 * בהורה של הקומיט לקובץ בקומיט, שורה שבה העריכה המאושרת (בהקשרה — lineEdit/editState של absorption.js) במצב "מקורי" הוחלפה,
 * באותו מקום, בשורה שבה היא במצב "הוחל". זה מחליף את האיתור בקובץ ענק ומשתנה בעובדה: איזו שורה הקומיט שינה ולמה.
 * "נקלט לפי קומיט" רק כשכל אלה מתקיימים:
 *  1. הקומיט בהיסטוריה של main, נגע בקובץ, ונכתב אחרי שחבילת השינוי נבנתה; יש לו הורה אחד.
 *  2. בהשוואה (changedBlocks) יש לפחות זוג שורות באותו מקום בבלוק שגודלו זהה משני הצדדים, שבו השורה הקודמת היא הפסקה
 *     המדווחת (זהה לשורת המקור, או דמיון אסימונים ≥ REBASE_RULE.minSim) עם העריכה במצב "מקורי", והשורה החדשה — במצב "הוחל".
 *  3. אין בקומיט שינוי אחר של פסקה כזו (דומה + במצב "מקורי" או "שניהם") שאינו העריכה הזו, ואין פיצול/איחוד של פסקה כזו.
 *  4. ב-main עכשיו: המקור (השורה כולה, או העריכה בהקשרה, גולמית או מנורמלת — originalPresent) אינו בשום מקום בקובץ; התיקון
 *     בהקשרו ישנו; ואין עותק שבו המילה תוקנה ושינוי התגיות לא (rawPartHeld).
 * כל ספק — לא נקלט (ההתנהגות הקיימת ממשיכה: המתנה ואז ידני). הערת הסגירה רק מסדרת את סדר הבדיקה (הקומיט שהיא מצטטת קודם,
 * ואחריו הקומיטים שאחרי החבילה מהישן לחדש).
 */
import { splitSourceLines } from './source-text.js';
import { editState, lineEdit, originalPresent, rawPartHeld } from './absorption.js';
import { canonTokens } from './locate-edit.js';
import { REBASE_RULE, tokenDice } from './resolver.js';
import { commitRefs } from './close-note.js';

const BOM = '﻿';
const noBom = (s) => (String(s ?? '').startsWith(BOM) ? String(s).slice(1) : String(s ?? ''));
const linesOf = (content) => splitSourceLines(content).lines.map((l) => l.text);

/** ה-LIS (לפי j) של זוגות [i, j] שממוינים לפי i — העוגנים של patience diff. */
function longestIncreasing(pairs) {
  const tails = [];
  const prev = new Array(pairs.length);
  for (let k = 0; k < pairs.length; k++) {
    const j = pairs[k][1];
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairs[tails[mid]][1] < j) lo = mid + 1;
      else hi = mid;
    }
    prev[k] = lo > 0 ? tails[lo - 1] : -1;
    tails[lo] = k;
  }
  const out = [];
  for (let k = tails.length ? tails[tails.length - 1] : -1; k !== -1; k = prev[k]) out.push(pairs[k]);
  return out.reverse();
}

const uniques = (lines, from, to) => {
  const m = new Map();
  for (let i = from; i < to; i++) m.set(lines[i], m.has(lines[i]) ? -1 : i);
  return m;
};

/**
 * השוואת שורות (patience diff): הבלוקים שהשתנו בין a ל-b, כל אחד {a0, a1, b0, b1} — השורות [a0, a1) ב-a הוחלפו ב-[b0, b1) ב-b.
 * עוגנים: שורות שמופיעות פעם אחת בכל צד; בלי עוגן בטווח — הטווח כולו בלוק אחד. זמן כמעט ליניארי גם בקובץ של מאות אלפי שורות.
 */
export function changedBlocks(a, b) {
  const out = [];
  const stack = [[0, a.length, 0, b.length]];
  while (stack.length) {
    let [a0, a1, b0, b1] = stack.pop();
    while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) { a0++; b0++; }
    while (a1 > a0 && b1 > b0 && a[a1 - 1] === b[b1 - 1]) { a1--; b1--; }
    if (a0 === a1 && b0 === b1) continue;
    if (a0 === a1 || b0 === b1) {
      out.push({ a0, a1, b0, b1 });
      continue;
    }
    const ua = uniques(a, a0, a1);
    const ub = uniques(b, b0, b1);
    const pairs = [];
    for (let i = a0; i < a1; i++) {
      if (ua.get(a[i]) !== i) continue;
      const j = ub.get(a[i]);
      if (j !== undefined && j >= 0) pairs.push([i, j]);
    }
    const anchors = longestIncreasing(pairs);
    if (!anchors.length) {
      out.push({ a0, a1, b0, b1 });
      continue;
    }
    let pa = a0;
    let pb = b0;
    for (const [i, j] of anchors) {
      stack.push([pa, i, pb, j]);
      pa = i + 1;
      pb = j + 1;
    }
    stack.push([pa, a1, pb, b1]);
  }
  return out.sort((x, y) => x.a0 - y.a0 || x.b0 - y.b0);
}

/** מצב העריכה בשורה, כמו ב-evaluateAbsorption: השורה כולה (מקור/הצעה), ואחרת העריכה בהקשרה. */
function stateOf(line, change, edit) {
  if (line === change.newLine) return 'applied';
  if (line === change.originalLine) return 'original';
  return editState(line, edit);
}

/**
 * מה הקומיט עשה לפסקה המדווחת: 'applied' — לפחות זוג אחד (מקור → הוחל) באותו מקום, ושום שינוי אחר בפסקה דומה; 'ambiguous' —
 * פסקה דומה עם המקור שהשתנתה כך שהעריכה בהקשרה אינה עוד לא "מקור" ולא "הוחל" (או שניהם), פוצלה או אוחדה; 'none' — הקומיט לא
 * החיל את העריכה הזו (גם כשתיקן בפסקה מילים אחרות).
 * @param {string[]} before הקובץ בהורה של הקומיט  @param {string[]} after הקובץ בקומיט
 * @param {{originalLine:string, newLine:string}} change
 */
export function commitEditEvidence(before, after, change) {
  const c = { originalLine: noBom(change.originalLine), newLine: noBom(change.newLine) };
  const edit = lineEdit(c.originalLine, c.newLine);
  if (!edit.removed && !edit.inserted) return { status: 'none', hits: [], reason: 'empty_edit' };
  const own = canonTokens(c.originalLine);
  const reported = (line) => line === c.originalLine || tokenDice(own, canonTokens(line)) >= REBASE_RULE.minSim;
  const hits = [];
  let bad = null;
  for (const blk of changedBlocks(before, after)) {
    const same = blk.a1 - blk.a0 === blk.b1 - blk.b0;
    for (let i = blk.a0; i < blk.a1 && !bad; i++) {
      const was = stateOf(before[i], c, edit);
      if (was !== 'original' && was !== 'both') continue;
      if (!reported(before[i])) continue;
      if (!same || was === 'both') {
        bad = same ? 'both_before' : 'split_or_joined';
        break;
      }
      const j = blk.b0 + (i - blk.a0);
      const now = stateOf(after[j], c, edit);
      // הקומיט תיקן בפסקה משהו אחר, והטעות הזו עדיין שם — הקומיט הזה אינו ראיה (גם לא נגדית)
      if (now === 'original') continue;
      if (now !== 'applied') {
        bad = 'changed_otherwise';
        break;
      }
      hits.push({ before: i, after: j });
    }
    if (bad) return { status: 'ambiguous', hits, reason: bad };
  }
  return hits.length ? { status: 'applied', hits, reason: null } : { status: 'none', hits, reason: 'not_in_commit' };
}

/** התיקון ב-main עכשיו (תנאי 4): המקור אינו בשום מקום, התיקון בהקשרו ישנו, ושינוי התגיות כולו במקומו. */
export function fixHeldIn(texts, change) {
  const orig = noBom(change.originalLine);
  const fresh = noBom(change.newLine);
  if (originalPresent(texts, orig, fresh)) return { ok: false, detail: 'original_in_main' };
  const edit = lineEdit(orig, fresh);
  if (!texts.some((t) => stateOf(t, { originalLine: orig, newLine: fresh }, edit) === 'applied')) return { ok: false, detail: 'fix_not_in_main' };
  if (rawPartHeld({ originalLine: orig, newLine: fresh }, texts)) return { ok: false, detail: 'raw_part_not_applied' };
  return { ok: true, detail: null };
}

/** הקובץ בקומיט, רק כשגודלו (מרשימת התיקייה) עד maxBytes. null — אינו קיים; {tooLarge} — גדול מדי. */
async function fileAt(git, path, commitSha, maxBytes) {
  const cut = path.lastIndexOf('/');
  const entries = await git.listDir(path.slice(0, cut), commitSha);
  const entry = entries?.find((e) => e.name === path.slice(cut + 1) && e.type === 'file');
  if (!entry) return null;
  if (maxBytes && Number(entry.size) > maxBytes) return { tooLarge: true };
  const blob = await git.loadBlob(entry.sha);
  return blob.lossy ? { lossy: true } : { blobSha: entry.sha, texts: linesOf(blob.content) };
}

/** מגבלות ברירת המחדל (ה-worker, בתהליך האתר — הזיכרון בשרת מוגבל): קובץ עד 8MB, עד 5 קומיטים לבדיקה. */
export const COMMIT_EVIDENCE_LIMITS = Object.freeze({ maxBytes: 8 * 1024 * 1024, maxCommits: 5 });
const HISTORY_PAGES = 3;

/**
 * הראיה מקומיט ב-main לשינוי של דיווח. קריאה בלבד.
 * @param {object} a
 * @param {object} a.client  לקוח הריפו (listCommits, getCommit)
 * @param {object} a.git     מקור git לאותו ריפו (listDir, loadBlob)
 * @param {string} a.headSha ראש main שנבדק
 * @param {{path:string, originalLine:string, newLine:string, createdAt?:Date}} a.change
 * @param {string[]} a.mainTexts הקובץ ב-main (headSha)
 * @param {string|null} [a.note] הערת הסגירה (הקומיטים שהיא מצטטת נבדקים ראשונים)
 * @returns {Promise<{verified:boolean, detail:string, commit?:string, hits?:Array, checked:number}>}
 */
export async function findCommitEvidence({ client, git, headSha, change, mainTexts, note = null, limits = COMMIT_EVIDENCE_LIMITS }) {
  const held = fixHeldIn(mainTexts, change);
  if (!held.ok) return { verified: false, detail: held.detail, checked: 0 };
  // קומיט מלפני בניית החבילה לא יכול לתקן את מה שעוד היה בבסיס שלה (החמצה כאן = "לא אומת", לעולם לא סגירה)
  const since = change.createdAt ? new Date(change.createdAt) : null;
  if (!since) return { verified: false, detail: 'no_package_time', checked: 0 };
  // הקומיטים שנגעו בקובץ מאז החבילה (עד HISTORY_PAGES עמודים). התיקון נעשה אחרי החבילה, ובקובץ "עמוס" (ייבוא מחדש,
  // עוד תיקונים) הוא בדרך כלל מהראשונים שאחריה — לכן מהישן לחדש; המצוטט בהערה תמיד ראשון.
  const history = [];
  for (let page = 1; page <= HISTORY_PAGES; page++) {
    const list = await client.listCommits({ sha: headSha, path: change.path, perPage: 100, page, since });
    history.push(...list);
    if (list.length < 100) break;
  }
  const refs = commitRefs(note);
  const cited = history.filter((h) => refs.some((r) => h.sha.startsWith(r)));
  const order = [...cited, ...history.filter((h) => !cited.includes(h)).reverse()];
  if (!order.length) return { verified: false, detail: 'no_commit_since_package', checked: 0 };
  let checked = 0;
  // התקציב נספר בקומיטים שנבדקו בפועל; קומיט מיזוג או קובץ חסר אינם נספרים, אבל גם הם מוגבלים
  for (const { sha } of order.slice(0, limits.maxCommits * 3)) {
    if (checked >= limits.maxCommits) break;
    const meta = await client.getCommit(sha);
    if (meta.parents?.length !== 1) continue;
    const before = await fileAt(git, change.path, meta.parents[0], limits.maxBytes);
    const after = await fileAt(git, change.path, sha, limits.maxBytes);
    if (before?.tooLarge || after?.tooLarge) return { verified: false, detail: 'file_too_large', checked };
    if (!before?.texts || !after?.texts) continue;
    checked += 1;
    const ev = commitEditEvidence(before.texts, after.texts, change);
    if (ev.status === 'ambiguous') return { verified: false, detail: `commit_${ev.reason}`, commit: sha, checked };
    if (ev.status === 'applied') return { verified: true, detail: 'commit_applied_edit', commit: sha, cited: cited.some((h) => h.sha === sha), hits: ev.hits.map((h) => ({ before: h.before, after: h.after })), checked };
  }
  return { verified: false, detail: 'edit_not_in_commits', checked };
}
