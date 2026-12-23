/** שורה שנערכה מאז הדיווח: מיפוי כל שינוי למקומו, זיהוי השורה, והמסלולים שנשענים עליהם. בלי מסד ובלי רשת. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findEditedLine, mapEdit } from './edited-line.js';
import { alignTokens, matchPairs, rebaseLineChange, tokenize } from './rebase-change.js';
import { matchEditedLines } from './resolver.js';
import { isExactlyApplied } from './already-applied.js';
import { evaluateAbsorption } from './absorption.js';
import { resolveRebased } from './publisher.js';
import { sentProposal } from './verify-protocol.js';
import { computeNewLine } from './payload.js';
import { alreadyAppliedUpdate, resubmitToServiceUpdate } from './store.js';

const P = 'ואמר רבי שמעון כי הדבר הזה נאמר בגמרא בפרק שני ונראה שהכונה היא לדין המבואר לעיל בארוכה';
const FIX = P.replace('נאמר', 'נאמרו');
const counts = (m) => m && [m.applied, m.pending, m.conflicts];
const FILL = ['פתיחת הספר הזה כאן', 'והנה מצאתי בספר אחר דברים אחרים לגמרי שאין להם שום קשר לכאן', 'סוף הפרק'];

test('mapEdit: המילה הסמוכה השתנתה — להחלה; כבר הוחל; נוסח שלישי; הוספה ומחיקה דורשות את שני הצדדים', () => {
  const near = P.replace('הזה', 'ההוא');
  assert.deepEqual([counts(mapEdit(P, FIX, near)), mapEdit(P, FIX, near).line], [[0, 1, 0], near.replace('נאמר', 'נאמרו')]);
  const done = near.replace('נאמר', 'נאמרו');
  assert.deepEqual([counts(mapEdit(P, FIX, done)), mapEdit(P, FIX, done).line], [[1, 0, 0], done]);
  assert.deepEqual(counts(mapEdit(P, FIX, P.replace('נאמר', 'נאמרה'))), [0, 0, 1]);
  const ins = P.replace('ונראה', 'ונראה לי');
  assert.deepEqual(counts(mapEdit(P, ins, P.replace('בגמרא', 'בגמרה'))), [0, 1, 0]);
  assert.deepEqual(counts(mapEdit(P, ins, P.replace('ונראה', 'ומשמע'))), [0, 0, 1]);
  // שני שינויים: אחד כבר בקובץ, השני לא
  const two = FIX.replace('המבואר', 'המבוארת');
  assert.deepEqual([counts(mapEdit(P, two, FIX)), mapEdit(P, two, FIX).line], [[1, 1, 0], two]);
});

test('mapEdit: סימן "?" שהמדווח הוסיף אינו מונע זיהוי של תיקון שכבר נעשה', () => {
  assert.deepEqual(counts(mapEdit(P, P.replace('נאמר', 'נאמרו?'), FIX.replace('הזה', 'ההוא'))), [1, 0, 0]);
});

test('findEditedLine: יחידה ודומה; עותק נוסף, פסקה שאוחדה או פוצלה ושורה קצרה — null', () => {
  const near = P.replace('הזה', 'ההוא');
  assert.equal(findEditedLine([FILL[0], near, ...FILL.slice(1)], P, 1).at, 1);
  assert.equal(findEditedLine([near, FILL[1], P.replace('שמעון', 'יהודה')], P, 0), null, 'שתי שורות דומות');
  assert.equal(findEditedLine([near, FILL[1], `${P} ${FILL[1]} ${FILL[1]} ${FILL[1]}`], P, 0), null, 'הפסקה אוחדה, והדומה היא עותק');
  const w = P.split(' ');
  assert.equal(findEditedLine([near, w.slice(0, 6).join(' '), FILL[1], w.slice(6, 12).join(' '), w.slice(12).join(' ')], P, 0), null, 'הפסקה פוצלה');
  assert.equal(findEditedLine(['אמר רבי שמעון בגמרא'], 'אמר רבי שמעון בגמרה', 0), null);
});

test('matchEditedLines: להחלה → PR בלבד; כל השינויים במקומם → נסגר; שורה הזהה להצעה → לא כאן', () => {
  const near = P.replace('הזה', 'ההוא');
  const send = matchEditedLines([FILL[0], near, FILL[1]], P, FIX, 1);
  assert.deepEqual([send.status, send.matchBasis, send.lineIndex, send.rebasedNewLine], ['relocated', 'rebased', 1, near.replace('נאמר', 'נאמרו')]);
  const done = matchEditedLines([FILL[0], near.replace('נאמר', 'נאמרו'), FILL[1]], P, FIX, 1);
  const rev = { originalLine: P, originalSelection: null, proposedText: FIX, contextBefore: '', contextAfter: '' };
  assert.deepEqual([done.status, done.matchBasis, isExactlyApplied({ ...done, bomAdjusted: false }, rev)], ['already_applied', 'edited', true]);
  assert.equal(isExactlyApplied({ ...done, bomAdjusted: false, editApplied: false }, rev), false);
  assert.equal(matchEditedLines([FILL[0], FIX, FILL[1]], P, FIX, 1), null);
  assert.equal(matchEditedLines([FILL[0], P.replace('נאמר', 'נאמרה'), FILL[1]], P, FIX, 1), null, 'נוסח שלישי');
  assert.equal(matchEditedLines([P, near], P, FIX, 1), null, 'השורה כלשונה עדיין בקובץ');
});

test('alignTokens: מעל התקרה של matchPairs היישור נעשה לפי הבדלים, והמיזוג מצליח', () => {
  const words = Array.from({ length: 1500 }, (_, i) => `מילה${i}`);
  const [orig, cur, next] = [words.join(' '), words.with(3, 'אחרת').with(1490, 'שונה').join(' '), words.with(700, 'תוקן').join(' ')];
  assert.equal(matchPairs(tokenize(orig), tokenize(cur)), null);
  assert.ok(alignTokens(tokenize(orig), tokenize(cur)));
  const m = rebaseLineChange(orig, next, cur);
  assert.deepEqual([m.clean, m.line], [true, words.with(3, 'אחרת').with(1490, 'שונה').with(700, 'תוקן').join(' ')]);
});

test('evaluateAbsorption: פסקה ארוכה שהמאתר לא הכריע בה — נקלט רק כשכל השינויים במקומם והמקור אינו בקובץ', () => {
  const base = [...Array.from({ length: 6 }, (_, i) => `לפני ${i} מילוי ${i}`), P, ...Array.from({ length: 6 }, (_, i) => `אחרי ${i} מילוי ${i}`)];
  const change = { lineIndex: 6, originalLine: P, newLine: FIX, base: { before: base.slice(0, 6), after: base.slice(7) }, baseLines: base };
  const run = (line, extra = []) => evaluateAbsorption({ texts: [...base.with(6, line), ...extra] }, change, { relocationLines: 50, requireBase: true, locateLimits: { maxWork: 1 } });
  const done = FIX.replace('הזה', 'ההוא');
  assert.deepEqual([run(done).outcome, run(done).detail, run(done).lineIndex], ['absorbed', 'edited_line_mapped', 6]);
  assert.notEqual(run(P.replace('הזה', 'ההוא')).outcome, 'absorbed');
  assert.notEqual(run(done, ['ועוד שם הדבר הזה נאמר בגמרא בפרק אחר']).outcome, 'absorbed');
  assert.notEqual(run(P.replace('נאמר', 'נאמרה')).outcome, 'absorbed');
});

test('המפרסם: השינוי בקובץ במקום אחר, והשורה שאושרה כמו שהיא → היעד הוא השורה עצמה גם כשהמאתר מוגבל; עותק נוסף — לא', () => {
  const long = Array.from({ length: 9000 }, (_, i) => `תיבה${i % 700}`).join(' ');
  const line = `${long} השגיאה ${long}`;
  const base = ['ראש', line, 'סוף הפרק'];
  const change = { originalLine: line, newLine: line.replace('השגיאה', 'השגחה'), lineIndex: 1 };
  assert.deepEqual(resolveRebased(['פתיח חדש', ...base].join('\n'), base, change), { status: 'target', line: 2 });
  assert.notEqual(resolveRebased(['ראש', line, line, 'סוף הפרק'].join('\n'), base, change).status, 'target');
});

test('sentProposal: שורה שנערכה — השירות מקבל את השורה הנוכחית ואת השורה שתיכתב, והבחירה נשמרת כשהיא במקומה', () => {
  const sel = 'נאמר';
  const start = P.indexOf(sel);
  const rev = { originalLine: P, originalSelection: sel, selectionOffset: { unit: 'utf16_code_units', start, end: start + sel.length }, proposedText: 'נאמרו', contextBefore: P.slice(0, start), contextAfter: P.slice(start + sel.length) };
  assert.equal(computeNewLine(rev), FIX);
  const cur = P.replace('רבי שמעון', 'רבי שמעון בן יוחאי').replace('בארוכה', 'באריכות');
  const next = cur.replace('נאמר', 'נאמרו');
  const p = sentProposal(rev, { currentLine: cur, rebasedNewLine: next });
  assert.deepEqual([p.original_line, p.original_selection, p.proposed_text], [cur, sel, 'נאמרו']);
  assert.equal(cur.slice(p.selection_offset.start, p.selection_offset.end), sel);
  assert.equal(p.context_before + p.original_selection + p.context_after, cur);
  assert.equal(p.context_before + p.proposed_text + p.context_after, next);
  // הבחירה עצמה השתנתה מאז → השורה כולה
  const wide = { ...rev, originalSelection: P, selectionOffset: { unit: 'utf16_code_units', start: 0, end: P.length }, proposedText: FIX, contextBefore: '', contextAfter: '' };
  const q = sentProposal(wide, { currentLine: cur, rebasedNewLine: next });
  assert.deepEqual([q.original_line, q.original_selection, q.selection_offset, q.proposed_text], [cur, null, null, next]);
  // שורה שלא נערכה — כמו שדווח
  assert.equal(sentProposal(rev, { currentLine: P }).original_line, P);
});

test('שליחה מחדש לשירות וסגירה כ"כבר תוקן" מנקות סיבת התנגשות ישנה', () => {
  const now = new Date();
  assert.equal(resubmitToServiceUpdate({ verify: { requestedScope: 'technical_only' } }).$set['publish.conflictReason'], null);
  assert.equal(alreadyAppliedUpdate({ revision: 1, generation: 1, now }).$set['publish.conflictReason'], null);
});
