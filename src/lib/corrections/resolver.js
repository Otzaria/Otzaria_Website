/**
 * איתור מקור הדיווח במאגר otzaria-library (CONTRACT §1.1). כל רמז מהלקוח הוא לא
 * מהימן: הנתיב מחושב מחדש, נבדק מול הריפו, והשורה מותאמת בדיוק. ספק = ידני.
 */
import { splitSourceLines } from './source-text.js';
import { computeNewLine } from './payload.js';
import { extractLineContext, DEFAULT_DIFF_CONTEXT_LINES } from './unified-diff.js';
import { reachesOtzariaInbox } from './report-email.js';
import { lineIndex as indexLines, locateEdit, locateLimits, canon, rawCanon, canonTokens, LOCATE } from './locate-edit.js';
import { rawPartHeld, editState, lineEdit } from './absorption.js';
import { rebaseLineChange } from './rebase-change.js';
import { isDistinctiveLine } from './already-applied.js';
import { mapEdit, findEditedLine, isTrustedCopy, tokenDice } from './edited-line.js';
import { hasNoteBodies, splitNoteBodies } from './inline-notes.js';

const LIB_PREFIX = 'אוצריא/';
const BOOKS_SEGMENT = 'ספרים/אוצריא';
const FOLDER_RE = /^[A-Za-z0-9_-]{1,100}$/;
const SPECIAL_ROOTS = {
  DictaToOtzaria: ['DictaToOtzaria/ערוך/ספרים/אוצריא'],
};

function safeSegments(rel) {
  if (typeof rel !== 'string' || !rel || rel.length > 1000) return null;
  if (rel.startsWith('/') || rel.includes('\\') || rel.includes('//')) return null;
  if (/[\u0000-\u001f\u007f]/.test(rel)) return null;
  const segs = rel.split('/');
  if (segs.some((s) => !s || s === '.' || s === '..' || s.trim() !== s)) return null;
  return segs;
}

export function rootsForFolder(folder) {
  if (typeof folder !== 'string' || !FOLDER_RE.test(folder)) return null;
  // תיקייה שדיווחיה לא מגיעים לאוצריא (ספריא) אינה יעד כתיבה, גם בבחירה ידנית או מרמז.
  if (!reachesOtzariaInbox(folder)) return null;
  return SPECIAL_ROOTS[folder] || [`${folder}/${BOOKS_SEGMENT}`];
}

/** נתיב Git מותר ליעד כתיבה/קריאה: תחת אחד משורשי הספרים, בלי traversal, קבצי txt בלבד. */
export function isAllowedRepoPath(path) {
  const segs = safeSegments(path);
  if (!segs || !path.toLowerCase().endsWith('.txt')) return false;
  const folder = segs[0];
  const roots = rootsForFolder(folder);
  if (!roots) return false;
  return roots.some((r) => path.startsWith(`${r}/`) && path.length > r.length + 1);
}

/** שורשי הספרים בריפו ומקטעי הנתיב היחסי מהרמזים, או null כשהרמזים לא תקינים. */
function hintedLocation({ sourceFolder, libraryRelativePath }) {
  if (typeof libraryRelativePath !== 'string' || !libraryRelativePath.startsWith(LIB_PREFIX)) return null;
  const rest = libraryRelativePath.slice(LIB_PREFIX.length);
  const segs = safeSegments(rest);
  if (!segs || !rest.toLowerCase().endsWith('.txt')) return null;
  const roots = rootsForFolder(sourceFolder);
  return roots ? { roots, rest, segs } : null;
}

/** מועמדי נתיב Git מהרמזים. לעולם אינו מאמת קיום — רק מחשב. */
export function candidatePaths(hints) {
  const loc = hintedLocation(hints);
  if (!loc) return [];
  return loc.roots.map((r) => `${r}/${loc.rest}`).filter(isAllowedRepoPath);
}

// מחולל ה-DB (SeforimLibrary, Generator.kt: normalizeHebrewLabel/normalizeCategorySegments) משנה את
// שמות התיקיות והספרים: מירכאות הופכות לגרשיים, "שות"/"תנך" מקבלים גרשיים, "תלמוד ירושלים" הופך
// ל"תלמוד ירושלמי". הנתיב שהאפליקציה שולחת הוא של ה-DB, ולכן בריפו התיקייה "שות" ולא "שו״ת".
const SEGMENT_ALIASES = new Map([['תלמוד ירושלים', 'תלמוד ירושלמי']]);

/** מפתח השוואה לשם תיקייה/קובץ: בלי מירכאות, גרשיים וגרש, ורווחים מאוחדים. */
export function comparableSegment(name) {
  const s = name.normalize('NFC').replace(/["״'׳`“”‘’]/g, '').replace(/\s+/g, ' ').trim();
  return SEGMENT_ALIASES.get(s) ?? s;
}

/**
 * הנתיב בריפו לנתיב ספרייה שאויית אחרת (ראו comparableSegment). בכל רמה שם זהה קודם, ואחרת שם
 * יחיד שזהה אחרי נרמול; יותר מאחד או אף אחד = null, כדי שספק יישאר ידני.
 */
export async function findNormalizedPath(gitSource, root, segs, commitSha) {
  let dir = root;
  for (const [i, seg] of segs.entries()) {
    const entries = await gitSource.listDir(dir, commitSha);
    if (!entries) return null;
    const pool = entries.filter((e) => e.type === (i === segs.length - 1 ? 'file' : 'dir'));
    let hit = pool.find((e) => e.name === seg);
    if (!hit) {
      const key = comparableSegment(seg);
      const same = pool.filter((e) => comparableSegment(e.name) === key);
      if (same.length !== 1) return null;
      hit = same[0];
    }
    dir = `${dir}/${hit.name}`;
  }
  return isAllowedRepoPath(dir) ? dir : null;
}

/**
 * רמז שהוא שם קובץ בלבד — האפליקציה לא ידעה את נתיב הקטגוריה של הספר (ספר שנפתח
 * מקישור/חיפוש). מחזיר את שורשי התיקייה ושם הקובץ, או null.
 */
function bareFileHint({ sourceFolder, libraryRelativePath }) {
  const segs = safeSegments(libraryRelativePath);
  if (!segs || segs.length !== 1 || !libraryRelativePath.toLowerCase().endsWith('.txt')) return null;
  const roots = rootsForFolder(sourceFolder);
  return roots ? { roots, name: segs[0] } : null;
}

/**
 * כל הקבצים בשם הזה מתחת לשורשי התיקייה: שם זהה קודם, ואחרת זהה אחרי נרמול
 * (comparableSegment). הקורא מחליט: אחד = נמצא, יותר = עמום (ידני).
 */
export async function findByFileName(gitSource, { roots, name }, commitSha) {
  const key = comparableSegment(name);
  const exact = [];
  const loose = [];
  for (const root of roots) {
    const files = await gitSource.listTxtFilesUnder(root, commitSha);
    for (const rel of files || []) {
      const path = `${root}/${rel}`;
      if (!isAllowedRepoPath(path)) continue;
      const base = rel.slice(rel.lastIndexOf('/') + 1);
      if (base === name) exact.push(path);
      else if (comparableSegment(base) === key) loose.push(path);
    }
  }
  return exact.length ? exact : loose;
}

/**
 * שמות קובץ לחיפוש כשאין נתיב מהימן: שם הקובץ מהנתיב שנשלח (קובץ שהועבר), ושם הספר (נתיב חסר, או קובץ ששונה שמו).
 * null כשאין שורשי חיפוש תקינים לתיקיית המקור, או שגיט-המקור אינו תומך ברשימת קבצים.
 */
function nameFallback(report, hints, gitSource) {
  if (typeof gitSource.listTxtFilesUnder !== 'function') return null;
  const roots = rootsForFolder(hints.sourceFolder);
  if (!roots) return null;
  const names = [];
  const segs = safeSegments(hints.libraryRelativePath);
  if (segs && hints.libraryRelativePath.toLowerCase().endsWith('.txt')) names.push(segs[segs.length - 1]);
  const title = typeof report.bookTitle === 'string' ? report.bookTitle.trim() : '';
  if (title && title.length <= 200 && !/[\\/\u0000-\u001f]/.test(title)) names.push(`${title}.txt`);
  return names.length ? { roots, names: [...new Set(names)] } : null;
}

/**
 * הקובץ היחיד שנקרא בשם (לפי הסדר: שם הקובץ מהנתיב, ואז שם הספר). שם שנמצאו לו כמה קבצים (גם אחרי נרמול) —
 * עמום: null, והדיווח נשאר ידני כמו קודם. שם שלא נמצא — עוברים לשם הבא.
 */
async function findByBookName(gitSource, fb, commitSha) {
  if (!fb) return null;
  for (const name of fb.names) {
    const hits = await findByFileName(gitSource, { roots: fb.roots, name }, commitSha);
    if (hits.length === 1) return hits[0];
    if (hits.length > 1) return null;
  }
  return null;
}

// מגבלות חישוב מפורשות (limits של resolveSource) → תקרת תאי היישור במיזוג; בלעדיהן — ברירת המחדל של rebase-change.js
const mergeOpts = (limits) => (limits ? { maxCells: locateLimits(limits).maxCells } : {});

const normalizeLoose =(s) => s.normalize('NFC').replace(/\s+/g, ' ').trim();

function findCandidates(lines, original, selection, limit = 5) {
  const out = [];
  const needleNorm = normalizeLoose(original);
  const sel = typeof selection === 'string' && selection.trim().length >= 2 ? selection : null;
  for (let i = 0; i < lines.length && out.length < limit; i++) {
    const t = lines[i].text;
    if (normalizeLoose(t) === needleNorm || (sel && t.includes(sel))) out.push({ lineIndex: i, line: t });
  }
  return out;
}

/**
 * התאמת שורת הדיווח בתוכן הקובץ.
 * @returns {{status:string, lineIndex:(number|null), currentLine:(string|null), match:string, candidates:Array}}
 */
export function matchLine(content, args) {
  const parsed = splitSourceLines(content);
  const texts = parsed.lines.map((l) => l.text);
  return matchExactLines(parsed, texts, args);
}

function matchExactLines({ bom, lines }, texts, { originalLine, lineIndex, newLine, originalSelection, limits = null }, evidenceTexts = texts) {
  // שורה 0 ב-DB עשויה לכלול את ה-BOM; ההשוואה נעשית בלעדיו.
  const orig = bom && originalLine.startsWith('\ufeff') ? originalLine.slice(1) : originalLine;
  const target = typeof newLine === 'string' && bom && newLine.startsWith('\ufeff') ? newLine.slice(1) : newLine;

  if (Number.isSafeInteger(lineIndex) && lineIndex >= 0 && lineIndex < texts.length) {
    const cur = texts[lineIndex];
    if (cur === orig) return { status: 'exact', lineIndex, currentLine: cur, match: 'exact', candidates: [], originalLine: orig, newLine: target };
    if (typeof target === 'string' && cur === target) {
      // כמה פעמים כל שורה מופיעה בקובץ: שגיאה שזזה (שורות נוספו לפניה) או שורה שחוזרת (כותרת סעיף)
      // נראות כאן בדיוק כמו תיקון שהוחל — הסגירה האוטומטית בודקת זאת (already-applied.js).
      const occurrences = { original: countLines(evidenceTexts, orig), proposed: countLines(evidenceTexts, target) };
      // הפסקה המדווחת עצמה (locate-edit.js — הכלל של "נקלט"): זוהתה בקובץ, ובכל עותקיה במקום העריכה ההצעה ולא
      // המקור. נבדק כאן כי רק כאן יש את הקובץ כולו; already-applied.js דורש fixed באזור שכולל את המקום המדווח.
      const loc = locateEdit({ original: orig, proposed: target, current: indexLines(evidenceTexts), limits });
      // האיתור מנורמל (בלי תגיות) ומזהה את הפסקה בלבד. rawHeld — יש בקובץ עותק שבו המילה תוקנה ושינוי התגיות שאושר
      // לא (absorption.js, אותו כלל כמו במפרסם וב"נקלט"): שורה זהה להצעה במקום המדווח אינה מכסה עליו.
      const located = { status: loc.status, reason: loc.reason, lines: loc.lines, rawHeld: rawPartHeld({ originalLine: orig, newLine: target }, evidenceTexts, null, mergeOpts(limits)) };
      return { status: 'already_applied', lineIndex, currentLine: cur, match: 'none', candidates: [], originalLine: orig, newLine: target, occurrences, located };
    }
  }

  const exactIdx = [];
  for (let i = 0; i < texts.length && exactIdx.length < 2; i++) if (texts[i] === orig) exactIdx.push(i);
  if (exactIdx.length === 1) {
    const i = exactIdx[0];
    return { status: Number.isSafeInteger(lineIndex) ? 'relocated' : 'exact', lineIndex: i, currentLine: texts[i], match: 'exact', candidates: [], originalLine: orig, newLine: target };
  }
  if (exactIdx.length > 1) {
    return { status: 'ambiguous', lineIndex: null, currentLine: null, match: 'ambiguous', candidates: findCandidates(lines, orig, originalSelection, 10).filter((c) => c.line === orig) };
  }
  const candidates = findCandidates(lines, orig, originalSelection);
  const lineExists = Number.isSafeInteger(lineIndex) && lineIndex < texts.length;
  return {
    status: lineExists ? 'source_changed' : 'selection_not_found',
    lineIndex: lineExists ? lineIndex : null,
    currentLine: lineExists ? texts[lineIndex] : null,
    match: candidates.length === 1 && normalizeLoose(candidates[0].line) === normalizeLoose(orig) ? 'unique_normalized' : 'none',
    candidates,
  };
}

const BOM_CHAR = '﻿';
const countLines = (texts, line) => texts.reduce((n, t) => (t === line ? n + 1 : n), 0);

function projectNotes(texts, originalLine, newLine) {
  if (typeof newLine !== 'string') return null;
  for (const reportLine of [originalLine, newLine]) {
    if (hasNoteBodies(reportLine) && splitNoteBodies(reportLine)?.bodies.length !== 0) return null;
  }
  const notes = new Map();
  for (const [i, line] of texts.entries()) {
    if (!line.includes('footnote')) continue;
    const part = splitNoteBodies(line);
    if (part?.bodies.length) notes.set(i, part);
  }
  if (!notes.size) return null;
  return { notes, texts: texts.map((t, i) => notes.get(i)?.text ?? t) };
}

/**
 * התאמה שמתעלמת מתגיות ומתכונות תגיות (class="footnote-marker" ועוד), כשההתאמה המדויקת נכשלה. ספק = null (ידני), וכל
 * תוצאה מותנית בייחוד: שורה אחת בלבד בקובץ שהמקור המנורמל שלה זהה, ושורת הדיווח ארוכה מספיק (לא כותרת).
 * - relocated: המקור לא תוקן, והשורה שאותרה נושאת תגיות אחרות. השינוי מוחל על השורה *הנוכחית* (rebaseLineChange, בלי
 *   התנגשויות) ולא על שורת המשתמש, כדי לא לדרוס את שינוי התגיות שנעשה בקובץ; rebasedNewLine היא השורה שתיכתב.
 * - already_applied: ההצעה כבר בקובץ, אך עם תגיות אחרות. נסגר רק לפי אותם כללים של already-applied.js: האיתור קובע
 *   fixed, העריכה (editState) מוחלת, ושינוי התגיות של ההצעה כולו במקומו (rawPartHeld). בלי editApplied — לא נסגר.
 * @returns {object|null} תוצאה בצורת matchLine, או null
 */
export function matchLineLoose(content, { originalLine, newLine }) {
  if (typeof originalLine !== 'string' || typeof newLine !== 'string') return null;
  const { bom, lines } = splitSourceLines(content);
  const orig = bom && originalLine.startsWith(BOM_CHAR) ? originalLine.slice(1) : originalLine;
  const target = bom && newLine.startsWith(BOM_CHAR) ? newLine.slice(1) : newLine;
  const texts = lines.map((l) => l.text);
  return matchLooseLines(texts, orig, target, projectNotes(texts, orig, target));
}

const looseBase = (orig, target) => ({ originalLine: orig, newLine: target, candidates: [], match: 'unique_normalized', matchBasis: 'tags' });

function matchLooseLines(texts, orig, target, projection, limits = null) {
  if (typeof target !== 'string' || !isDistinctiveLine(orig) || target === orig || /[\r\n]/.test(target)) return null;
  if (!projection) return matchLooseIn(texts, orig, target, null, limits);
  const stripped = projection.texts;
  const exact = stripped.indexOf(orig);
  let match;
  if (exact >= 0 && projection.notes.has(exact)) {
    // גם תאום בעיצוב אחר הוא אותו טקסט מבחינת המדווח.
    const key = canon(orig);
    if (stripped.some((text, i) => i !== exact && canon(text) === key)) return null;
    match = { ...looseBase(orig, target), status: 'relocated', lineIndex: exact, rebasedNewLine: target };
  } else {
    match = matchLooseIn(stripped, orig, target, projection.notes, limits);
  }
  if (!match) return null;
  const part = projection.notes.get(match.lineIndex);
  if (!part) return match;

  const cur = texts[match.lineIndex];
  if (match.status === 'already_applied') {
    return isDistinctiveLine(part.text) ? { ...match, currentLine: cur } : null;
  }
  const merged = rebaseLineChange(orig, target, cur, mergeOpts(limits));
  if (!merged.clean || merged.conflicts !== 0 || merged.applied < 1) return null;
  const after = splitNoteBodies(merged.line);
  if (!after || after.text !== match.rebasedNewLine || after.bodies.length !== part.bodies.length) return null;
  if (after.bodies.some((body, i) => body !== part.bodies[i] || after.markers[i] !== part.markers[i])) return null;
  return { ...match, currentLine: cur, rebasedNewLine: merged.line };
}

function matchLooseIn(texts, orig, target, notes = null, limits = null) {
  const index = indexLines(texts);
  const loc = locateEdit({ original: orig, proposed: target, current: index, limits });
  const base = looseBase(orig, target);

  if (loc.status === LOCATE.FIXED) {
    const [from, to] = loc.lines ?? [null, null];
    if (from === null || from !== to) return null;
    const cur = texts[from];
    // שורה זהה להצעה (גם אם זזה) היא עניינו של הכלל המדויק (matchLine/isExactlyApplied) — כאן רק שורה בתגיות אחרות.
    // העריכה נבדקת בנרמול בלי תגיות (כמו האיתור); שינוי התגיות של ההצעה עצמה נבדק בנפרד (rawPartHeld).
    if ((cur === target && !notes?.has(from)) || editState(canon(cur), lineEdit(canon(orig), canon(target))) !== 'applied' || rawPartHeld({ originalLine: orig, newLine: target }, texts, null, mergeOpts(limits))) return null;
    return {
      ...base, status: 'already_applied', lineIndex: from, currentLine: cur, match: 'none', editApplied: true,
      occurrences: { original: countLines(texts, orig), proposed: countLines(texts, target) },
      located: { status: loc.status, reason: loc.reason, lines: loc.lines, rawHeld: false },
    };
  }
  if (loc.status !== LOCATE.NOT_FIXED) return null;
  const hits = index.byCanon.get(canon(orig)) ?? [];
  if (hits.length !== 1) return null;
  const at = hits[0];
  const cur = texts[at];
  if (loc.lines?.[0] !== at || loc.lines?.[1] !== at || cur === orig || /[\r\n]/.test(cur)) return null;
  // הבדל ברווחים בלבד אינו שינוי תגיות — נשאר ידני כמו קודם (matchLine: unique_normalized)
  if (rawCanon(cur) === rawCanon(orig)) return null;
  const merged = rebaseLineChange(orig, target, cur, mergeOpts(limits));
  if (!merged.clean || merged.conflicts !== 0 || merged.applied < 1 || merged.line === cur || /[\r\n]/.test(merged.line)) return null;
  // הטקסט (בלי תגיות) של השורה אחרי השינוי חייב להיות בדיוק מה שהמשתמש הציע
  if (canon(merged.line) !== canon(target)) return null;
  return { ...base, status: 'relocated', lineIndex: at, currentLine: cur, rebasedNewLine: merged.line };
}

// ---- שורה שנערכה מאז שהמדווח קרא אותה (תיקונים אחרים באותה פסקה) ----
/**
 * ספי הכלל (rebased): דמיון האסימונים (Dice) של השורה לשורת הדיווח, הפער מהשורה הדומה הבאה בקובץ, והמרחק המרבי מהמקום
 * המדווח. שורה שאינה בטווח האורכים [½, 1½] משורת הדיווח אינה נבדקת (אינה יכולה לעבור את הסף).
 */
export const REBASE_RULE = Object.freeze({ minSim: 0.9, margin: 0.25, maxDistance: 200 });

export { tokenDice };

/**
 * הפסקה המדווחת נמצאת בקובץ, אבל מילים אחרות בה תוקנו מאז שהמדווח קרא אותה (בדרך כלל דיווח אחר על אותה שורה שכבר פורסם):
 * השורה המדויקת אינה בקובץ, והעריכה של המדווח עדיין לא הוחלה. כמו בתגיות (matchLooseIn), השינוי מוחל על השורה *הנוכחית*
 * (rebaseLineChange), ולעולם לא דורס את התיקונים האחרים. כל ספק = null (ידני, כמו קודם). מותנה בכל אלה:
 *  1. שורת הדיווח ייחודית (isDistinctiveLine), אינה בקובץ כלשונה, וההצעה שונה ממנה ובלי שבירת שורה.
 *  2. הטעות בהקשרה (lineEdit: עד 12 תווים מכל צד) נמצאת בשורה אחת בלבד בקובץ, ובה בלבד (editState 'original');
 *     והתיקון בהקשרו אינו בשום שורה (אחרת אולי הפסקה הועתקה/תוקנה במקום אחר).
 *  3. השורה הזו דומה לשורת הדיווח (Dice ≥ minSim), כל שורה אחרת בקובץ רחוקה ממנה בפער ≥ margin, והיא במרחק ≤ maxDistance
 *     מהמקום המדווח (כשהוא ידוע).
 *  4. השורה שונה משורת הדיווח בטקסט (לא רק ברווחים או בתגיות — אלה נשארים כמו קודם: ידני / matchLooseIn).
 *  5. המיזוג נקי: בלי התנגשויות, בלי "כבר מתוקן", לפחות שינוי אחד; והתוצאה היא בדיוק העריכה של המדווח (editState 'applied',
 *     ואותו הפרש אורך).
 * התוצאה: relocated עם matchBasis 'rebased' ו-rebasedNewLine — השורה שתיכתב. השירות מקבל את השורה הנוכחית, ומחיל בעצמו את
 * אותו מיזוג (אישור ששורתו שונה → ידני, service_modified_proposal). אישור כזה מתפרסם תמיד כ-PR (worker.js).
 */
export function matchRebasedLines(texts, orig, target, lineIndex = null, limits = null) {
  if (typeof target !== 'string' || target === orig || /[\r\n]/.test(target) || !isDistinctiveLine(orig)) return null;
  if (texts.includes(orig)) return null;
  const edit = lineEdit(orig, target);
  if (!edit.removed && !edit.inserted) return null;
  let at = -1;
  for (let i = 0; i < texts.length; i++) {
    const st = editState(texts[i], edit);
    if (st === 'applied' || st === 'both') return null;
    if (st === 'original') {
      if (at !== -1) return null;
      at = i;
    }
  }
  if (at === -1) return null;
  if (Number.isSafeInteger(lineIndex) && lineIndex >= 0 && Math.abs(at - lineIndex) > REBASE_RULE.maxDistance) return null;
  const cur = texts[at];
  if (/[\r\n]/.test(cur) || canon(cur) === canon(orig)) return null;
  const own = canonTokens(orig);
  const sim = tokenDice(own, canonTokens(cur));
  if (sim < REBASE_RULE.minSim) return null;
  const [lo, hi] = [orig.length * 0.5, orig.length * 1.5];
  for (let i = 0; i < texts.length; i++) {
    if (i === at || texts[i].length < lo || texts[i].length > hi) continue;
    if (tokenDice(own, canonTokens(texts[i])) > sim - REBASE_RULE.margin) return null;
  }
  const merged = rebaseLineChange(orig, target, cur, mergeOpts(limits));
  if (!merged.clean || merged.conflicts !== 0 || merged.skipped !== 0 || merged.applied < 1 || merged.line === cur || /[\r\n]/.test(merged.line)) return null;
  if (editState(merged.line, edit) !== 'applied' || merged.line.length - cur.length !== target.length - orig.length) return null;
  return {
    originalLine: orig, newLine: target, candidates: [], match: 'unique_normalized', matchBasis: 'rebased',
    status: 'relocated', lineIndex: at, currentLine: cur, rebasedNewLine: merged.line,
  };
}

// גוף הערה שהמדווח לא ראה (המסד מוציא אותו מהשורה) והסמן שלו נשארים בדיוק כמו שהם
function keepsNotes(orig, cur, next) {
  if (!hasNoteBodies(cur) || hasNoteBodies(orig)) return true;
  const [was, is] = [splitNoteBodies(cur), splitNoteBodies(next)];
  return Boolean(was && is) && sameJson(was.bodies, is.bodies) && sameJson(was.markers, is.markers);
}
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * השורה נערכה מאז הדיווח, וגם מילה סמוכה לטעות השתנתה — ולכן matchRebasedLines (הטעות עם 12 תווים מכל צד) לא מצא אותה. השורה
 * מזוהה לפי כל הטקסט שלה (findEditedLine), וכל שינוי של המדווח נבדק במקומו (edited-line.js):
 * - אף שינוי אינו בסתירה, ויש מה להחיל → relocated ('rebased', PR בלבד; 'tags' כשרק התגיות שונות). שינויים שכבר הוחלו מדולגים.
 * - כל השינויים כבר במקומם → already_applied ('edited'): הטעות תוקנה, ובשורה יש גם תיקונים אחרים (isExactlyApplied סוגר).
 * - סתירה כלשהי → null (ידני): באותו מקום נוסח שלישי.
 * @param {string[]} [locateTexts] השורות לזיהוי בלבד (בלי גופי הערות); השינוי עצמו תמיד על texts
 */
export function matchEditedLines(texts, orig, target, lineIndex = null, locateTexts = texts) {
  if (typeof target !== 'string' || target === orig || /[\r\n]/.test(target) || !isDistinctiveLine(orig) || texts.includes(orig)) return null;
  const found = findEditedLine(locateTexts, orig, lineIndex);
  if (!found) return null;
  const cur = texts[found.at];
  const m = /[\r\n]/.test(cur) ? null : mapEdit(orig, target, cur);
  if (!m || m.conflicts || !(m.applied + m.pending)) return null;
  const base = { originalLine: orig, newLine: target, candidates: [], lineIndex: found.at, currentLine: cur };
  if (!m.pending) {
    if (!isDistinctiveLine(cur) || (canon(cur) === canon(target) && !isTrustedCopy(cur))) return null;
    return { ...base, status: 'already_applied', match: 'none', matchBasis: 'edited', editApplied: true, occurrences: { original: 0, proposed: countLines(texts, target) }, located: null };
  }
  // בדיקה עצמית: אחרי ההחלה כל השינויים של המדווח במקומם
  const after = mapEdit(orig, target, m.line);
  if (m.line === cur || !after || after.conflicts || after.pending || !keepsNotes(orig, cur, m.line)) return null;
  return { ...base, status: 'relocated', match: 'unique_normalized', matchBasis: canon(cur) === canon(orig) ? 'tags' : 'rebased', rebasedNewLine: m.line };
}

// ---- פסקה שאוחדה עם שכנתה או פוצלה (ייבוא מחדש): רק בסקריפט האיתור (relocate-backlog.js), לא באתר ----
/**
 * ספי הכלל (reshaped): כמה מאסימוני השורה האחת נמצאים באחרת (הכלה, לא Dice — בשורה שאוחדה רוב האסימונים חדשים), המרחק
 * המרבי מהמקום המדווח (ייבוא מחדש מזיז שורות רבות), ומספר האסימונים המזערי בשורה שאותרה.
 */
export const RESHAPE_RULE = Object.freeze({ minContain: 0.9, maxDistance: 1000, minTokens: 8 });

/** איזה חלק מאסימוני a נמצא ב-b (עם חזרות). */
export function tokenContainment(a, b) {
  if (!a.length) return 0;
  const m = new Map();
  for (const t of b) m.set(t, (m.get(t) || 0) + 1);
  let c = 0;
  for (const t of a) {
    const n = m.get(t);
    if (n) {
      c += 1;
      m.set(t, n - 1);
    }
  }
  return c / a.length;
}

/**
 * הפסקה המדווחת אוחדה עם שכנתה (joined: השורה הנוכחית מכילה את שורת הדיווח) או פוצלה (split: שורת הדיווח מכילה את השורה
 * הנוכחית), בדרך כלל בייבוא מחדש — ולכן matchRebasedLines (Dice) אינו מזהה אותה. אותם תנאים כמו שם, חוץ מהדמיון:
 *  1. שורת הדיווח ייחודית ואינה בקובץ כלשונה; ההצעה שונה ממנה ובלי שבירת שורה.
 *  2. הטעות בהקשרה (lineEdit) נמצאת בשורה אחת בלבד בקובץ, והתיקון בהקשרו בשום שורה.
 *  3. השורה הזו אינה דומה מספיק לכלל הרגיל (Dice < REBASE_RULE.minSim — אחרת זה עניינו, והוא כבר סירב), אבל ≥ minContain
 *     מאסימוני האחת נמצאים באחרת; השורה ייחודית (isDistinctiveLine) ובה ≥ minTokens אסימונים; ובמרחק ≤ maxDistance.
 *  4. המיזוג נקי ונותן בדיוק את העריכה של המדווח (כמו ב-matchRebasedLines).
 * התוצאה: relocated עם matchBasis 'rebased' (PR בלבד) ו-reshape. השירות מחליט מחדש על השורה הנוכחית.
 */
export function matchReshapedLines(texts, orig, target, lineIndex = null, limits = null) {
  if (typeof target !== 'string' || target === orig || /[\r\n]/.test(target) || !isDistinctiveLine(orig)) return null;
  if (texts.includes(orig)) return null;
  const edit = lineEdit(orig, target);
  if (!edit.removed && !edit.inserted) return null;
  let at = -1;
  for (let i = 0; i < texts.length; i++) {
    const st = editState(texts[i], edit);
    if (st === 'applied' || st === 'both') return null;
    if (st === 'original') {
      if (at !== -1) return null;
      at = i;
    }
  }
  if (at === -1) return null;
  if (Number.isSafeInteger(lineIndex) && lineIndex >= 0 && Math.abs(at - lineIndex) > RESHAPE_RULE.maxDistance) return null;
  const cur = texts[at];
  if (/[\r\n]/.test(cur) || !isDistinctiveLine(cur)) return null;
  const own = canonTokens(orig);
  const now = canonTokens(cur);
  if (now.length < RESHAPE_RULE.minTokens || tokenDice(own, now) >= REBASE_RULE.minSim) return null;
  const joined = now.length > own.length && tokenContainment(own, now) >= RESHAPE_RULE.minContain;
  const split = now.length < own.length && tokenContainment(now, own) >= RESHAPE_RULE.minContain;
  if (!joined && !split) return null;
  const merged = rebaseLineChange(orig, target, cur, mergeOpts(limits));
  if (!merged.clean || merged.conflicts !== 0 || merged.skipped !== 0 || merged.applied < 1 || merged.line === cur || /[\r\n]/.test(merged.line)) return null;
  if (editState(merged.line, edit) !== 'applied' || merged.line.length - cur.length !== target.length - orig.length) return null;
  return {
    originalLine: orig, newLine: target, candidates: [], match: 'unique_normalized', matchBasis: 'rebased', reshape: joined ? 'joined' : 'split',
    status: 'relocated', lineIndex: at, currentLine: cur, rebasedNewLine: merged.line,
  };
}

/** סטטוסים שמהם מותר לבנות חבילת שינוי. */
export const USABLE_STATUSES = new Set(['exact', 'relocated']);

/**
 * @param {object} args
 * @param {object} args.report      מסמך הדיווח (sourceFolder, sourceHint, filePath, location)
 * @param {object} args.revision    גרסת ההצעה (originalLine, originalSelection, ...)
 * @param {{getHead:()=>Promise<{commitSha:string}>, getFile:(path:string, commitSha:string)=>Promise<{blobSha:string, content:string}|null>}} args.gitSource
 * @param {{repo:string, ref:string}} args.source
 * @param {{path:string, lineIndex:number}} [args.override]  בחירה ידנית של מתנדב
 * @param {number} [args.contextLines]  שורות הקשר ל-diff (רק כשהשורה אותרה בוודאות)
 * @param {object|null} [args.limits]  מגבלות חישוב גדולות יותר (locateLimits) — רק מסקריפט בתהליך נפרד (relocate-backlog.js);
 *   האתר וה-worker לעולם אינם מעבירים אותן. אותם כללי הכרעה בדיוק, ופחות "לא אותר" בשורות ארוכות ובקבצים צפופים
 * @param {boolean} [args.nameFallback]  גיבוי לפי שם הקובץ/הספר כשאין נתיב או שהתיישן (ברירת מחדל: כן)
 */
export async function resolveSource({ report, revision, gitSource, source, override = null, contextLines = DEFAULT_DIFF_CONTEXT_LINES, nameFallback: useNameFallback = true, limits = null }) {
  const base = { repo: source.repo, ref: source.ref, commitSha: null, path: null, blobSha: null, lineIndex: null, currentLine: null, match: 'none', candidates: [] };
  const folder = report.sourceHint?.sourceFolder || report.sourceFolder;
  if (!revision || typeof revision.originalLine !== 'string') return { ...base, status: 'no_proposal', reason: 'free_text' };

  let paths;
  let byName = null;
  const hints = { sourceFolder: folder, libraryRelativePath: report.sourceHint?.libraryRelativePath || report.filePath };
  if (override) {
    if (!isAllowedRepoPath(override.path)) return { ...base, status: 'invalid_path', reason: 'path_not_allowed' };
    paths = [override.path];
  } else {
    paths = candidatePaths(hints);
    if (!paths.length && typeof gitSource.listTxtFilesUnder === 'function') byName = bareFileHint(hints);
    if (!paths.length && !byName && !(useNameFallback && nameFallback(report, hints, gitSource))) return { ...base, status: 'not_found', reason: 'no_candidate_path' };
  }

  const head = await gitSource.getHead();
  const withHead = { ...base, commitSha: head.commitSha };
  const found = [];
  for (const p of paths) {
    const f = await gitSource.getFile(p, head.commitSha);
    if (f) found.push({ path: p, ...f });
  }
  let pathMatch = 'exact';
  // רק שם קובץ: מחפשים אותו בכל עומק תחת תיקיית המקור. כמה התאמות = עמום, לבחירה ידנית.
  if (byName) {
    const hits = await findByFileName(gitSource, byName, head.commitSha);
    if (hits.length > 1) return { ...withHead, status: 'ambiguous', reason: 'source_ambiguous', match: 'ambiguous', candidates: hits.map((path) => ({ path })) };
    const f = hits.length === 1 && (await gitSource.getFile(hits[0], head.commitSha));
    if (f) found.push({ path: hits[0], ...f });
    pathMatch = 'filename';
  }
  // הנתיב כלשונו לא קיים: מחפשים אותו לפי שמות התיקיות בפועל (האיות של ה-DB שונה מזה של הריפו)
  if (!found.length && paths.length && !override && typeof gitSource.listDir === 'function') {
    const loc = hintedLocation(hints);
    for (const root of loc.roots) {
      const p = await findNormalizedPath(gitSource, root, loc.segs, head.commitSha);
      const f = p && (await gitSource.getFile(p, head.commitSha));
      if (f) found.push({ path: p, ...f });
    }
    if (found.length) pathMatch = 'normalized';
  }
  // אין נתיב, או שהנתיב התיישן (הקובץ הועבר קטגוריה / שונה שמו): לפי שם הקובץ מהנתיב ולפי שם הספר, רק כשהתוצאה יחידה
  const fb = !found.length && !override && useNameFallback ? await findByBookName(gitSource, nameFallback(report, hints, gitSource), head.commitSha) : null;
  if (fb) {
    const f = await gitSource.getFile(fb, head.commitSha);
    if (f) {
      found.push({ path: fb, ...f });
      pathMatch = 'name_fallback';
    }
  }
  if (!found.length) {
    return paths.length || byName
      ? { ...withHead, status: 'not_found', reason: 'file_missing_in_repo', candidates: paths.map((p) => ({ path: p })) }
      : { ...withHead, status: 'not_found', reason: 'no_candidate_path' };
  }
  if (found.length > 1) return { ...withHead, status: 'ambiguous', reason: 'source_ambiguous', match: 'ambiguous', candidates: found.map((f) => ({ path: f.path })) };

  const file = found[0];
  if (file.lossy) return { ...withHead, path: file.path, blobSha: file.blobSha, status: 'manual_only', reason: 'non_utf8_source' };
  const lineIndex = override ? override.lineIndex : report.location?.lineIndex ?? null;
  const newLine = computeNewLine(revision) ?? revision.newLine ?? null;
  const parsed = splitSourceLines(file.content);
  const texts = parsed.lines.map((l) => l.text);
  const orig = override?.expectedLine ?? revision.originalLine;
  const projection = !override && file.content.includes('footnote') ? projectNotes(texts, orig, newLine) : null;
  let m = matchExactLines(parsed, texts, { originalLine: orig, lineIndex, newLine, originalSelection: revision.originalSelection, limits }, projection?.texts);
  if (projection && USABLE_STATUSES.has(m.status)) {
    // ההתאמה המדויקת יכולה לבחור עותק רגיל בשורה אחרת, כשהמקור האמיתי כולל גוף שהמסד השמיט.
    const key = canon(m.originalLine);
    for (const [i, part] of projection.notes) {
      if (i !== m.lineIndex && canon(part.text) === key) {
        m = { status: 'ambiguous', lineIndex: null, currentLine: null, match: 'ambiguous', candidates: [] };
        break;
      }
    }
  }
  // קובץ שאותר לפי שם (לא לפי נתיב שנשלח): גם התאמה מדויקת חייבת להיות המופע היחיד של השורה בקובץ
  if (pathMatch === 'name_fallback' && USABLE_STATUSES.has(m.status) && countLines(texts, m.originalLine ?? revision.originalLine) > 1) {
    m = { ...m, status: 'ambiguous', lineIndex: null, currentLine: null, match: 'ambiguous', candidates: [] };
  }
  // התאמה מדויקת נכשלה: התאמה שמתעלמת מתגיות (רק בייחוד מלא; ללא override — מתנדב שבחר שורה אחראי עליה)
  if (!override && (m.status === 'source_changed' || m.status === 'selection_not_found')) {
    const sourceText = parsed.bom && orig.startsWith(BOM_CHAR) ? orig.slice(1) : orig;
    const targetText = parsed.bom && typeof newLine === 'string' && newLine.startsWith(BOM_CHAR) ? newLine.slice(1) : newLine;
    m = matchLooseLines(texts, sourceText, targetText, projection, limits) ?? m;
    // עדיין לא אותר: אולי השורה נערכה במקום אחר בה מאז (תיקונים אחרים) — רק בלי הערות שוליים מפוצלות (projection)
    if ((m.status === 'source_changed' || m.status === 'selection_not_found') && !projection && pathMatch !== 'name_fallback') {
      m = matchRebasedLines(texts, sourceText, targetText, lineIndex, limits) ?? m;
    }
    if (m.status === 'source_changed' || m.status === 'selection_not_found') {
      m = matchEditedLines(texts, sourceText, targetText, lineIndex, projection?.texts) ?? m;
    }
  } else if (!override && m.status === 'already_applied' && m.located?.status === LOCATE.UNCERTAIN && m.located.rawHeld === false) {
    // השורה המוצעת עצמה במקום המדווח, והמאתר לא הכריע (מגבלת חישוב, או הזזת תגיות): אותה הכרעה, לפי זיהוי השורה
    const edited = matchEditedLines(texts, m.originalLine, m.newLine, lineIndex, projection?.texts);
    if (edited?.status === 'already_applied' && edited.lineIndex === m.lineIndex) m = edited;
  }
  return {
    ...withHead,
    path: file.path,
    blobSha: file.blobSha,
    status: m.status,
    reason: m.status,
    lineIndex: m.lineIndex,
    currentLine: m.currentLine,
    match: m.match,
    candidates: (m.candidates || []).map((c) => ({ path: file.path, ...c })),
    bomAdjusted: m.originalLine !== undefined && m.originalLine !== revision.originalLine,
    occurrences: m.occurrences ?? null,
    located: m.located ?? null,
    pathMatch,
    matchBasis: m.matchBasis ?? null,
    rebasedNewLine: m.rebasedNewLine ?? null,
    editApplied: m.editApplied ?? false,
    resolvedBy: override ? 'volunteer' : 'auto',
    context: USABLE_STATUSES.has(m.status) ? extractLineContext(parsed, m.lineIndex, contextLines) : null,
  };
}
