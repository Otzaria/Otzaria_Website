/**
 * איתור שורת הדיווח כשאין נתיב מהימן (גיבוי לפי שם קובץ/ספר) וכשהתגיות בקובץ שונות מאלה שבדיווח. ללא רשת.
 * כל תוצאה מותנית בייחוד; ספק נשאר ידני, ו"כבר תוקן" נסגר רק לפי הכלל המחמיר (already-applied.js).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveSource, matchLineLoose } from './resolver.js';
import { isExactlyApplied } from './already-applied.js';
import { createGitSource } from './git-source.js';
import { ByteLru } from './lru.js';
import { createRepoClient } from '../dicta/github-api.js';
import { FakeGitHub } from './testing/fake-github.js';
import { buildVerifyRequest, routeVerifyDecision, sanitizeEvidence, MAX_EVIDENCE, keepsLibraryTags } from './verify-protocol.js';
import { HANDOFF_REASON_LABELS } from './states.js';

const REPO = 'Otzaria/otzaria-library';
const SRC = { repo: REPO, ref: 'main' };
const ROOT = 'ToratEmetToOtzaria/ספרים/אוצריא';
const PATH = `${ROOT}/תנך/תורה/בראשית.txt`;
const HEAD = '<h1>בראשית</h1>';
const FOOT = 'ויאמר אלהים <sup class="footnote-marker">1</sup> יהי אור ויהי אור בעולם הזה כולו';
const FIXED_FOOT = 'ויאמר אלקים <sup class="footnote-marker">1</sup> יהי אור ויהי אור בעולם הזה כולו';
const FILE_FOOT = 'ויאמר אלהים <sup>1</sup> יהי אור ויהי אור בעולם הזה כולו';
const PAD = ['שורה ראשונה של הפרק הזה בספר', 'שורה שנייה של הפרק הזה בספר', 'שורה שלישית של הפרק הזה בספר'];
const file = (...lines) => [HEAD, ...lines].join('\n');

function setup(files) {
  const gh = new FakeGitHub({ repo: REPO, files });
  const client = createRepoClient({ repo: REPO, token: 't', fetchImpl: gh.fetch });
  return { gh, git: createGitSource({ client, ref: 'main', cache: new ByteLru(1 << 20) }) };
}
const report = (over = {}) => ({
  _id: 'rep1', bookTitle: 'בראשית', currentRef: 'בראשית א', sourceFolder: 'ToratEmetToOtzaria', filePath: 'אוצריא/תנך/תורה/בראשית.txt',
  sourceHint: { sourceFolder: 'ToratEmetToOtzaria', libraryRelativePath: 'אוצריא/תנך/תורה/בראשית.txt' }, location: { lineIndex: 2 }, ...over,
});
const noPath = (over = {}) => report({ location: { lineIndex: 1 }, filePath: '', sourceHint: { sourceFolder: 'ToratEmetToOtzaria' }, ...over });
const rev = (over = {}) => ({ revision: 1, originalLine: PAD[0], originalSelection: null, proposedText: 'שורה ראשונה של הפרק הזה בספר!', ...over });
const resolve = (git, r, v, extra = {}) => resolveSource({ report: r, revision: v, gitSource: git, source: SRC, ...extra });

test('גיבוי לפי שם הספר: אין נתיב בכלל → הקובץ היחיד בשם הספר, ההתאמה מדויקת', async () => {
  const { git } = setup({ [PATH]: file(...PAD), [`${ROOT}/תנך/תורה/שמות.txt`]: file('אחר') });
  const r = await resolve(git, noPath(), rev());
  assert.equal(r.status, 'exact');
  assert.equal(r.path, PATH);
  assert.equal(r.pathMatch, 'name_fallback');
  assert.equal(r.lineIndex, 1);
  assert.equal(r.currentLine, PAD[0]);
});

test('גיבוי לפי שם: נתיב שהתיישן (הקובץ הועבר קטגוריה) → אותו שם קובץ בתיקייה אחרת תחת אותו מקור', async () => {
  const { git } = setup({ [`${ROOT}/תנך/מחברי זמננו/בראשית.txt`]: file(...PAD) });
  const stale = report({ location: { lineIndex: 1 }, filePath: 'אוצריא/תנך/אחרונים/בראשית.txt', sourceHint: { sourceFolder: 'ToratEmetToOtzaria', libraryRelativePath: 'אוצריא/תנך/אחרונים/בראשית.txt' } });
  const r = await resolve(git, stale, rev());
  assert.equal(r.status, 'exact');
  assert.equal(r.path, `${ROOT}/תנך/מחברי זמננו/בראשית.txt`);
  assert.equal(r.pathMatch, 'name_fallback');
});

test('גיבוי לפי שם הספר: קובץ ששונה שמו (שם הקובץ מהנתיב לא קיים) נמצא לפי שם הספר', async () => {
  const { git } = setup({ [`${ROOT}/תנך/תורה/בראשית.txt`]: file(...PAD) });
  const stale = report({ location: { lineIndex: 1 }, filePath: 'אוצריא/תנך/תורה/בראשית ישן.txt', sourceHint: { sourceFolder: 'ToratEmetToOtzaria', libraryRelativePath: 'אוצריא/תנך/תורה/בראשית ישן.txt' } });
  const r = await resolve(git, stale, rev());
  assert.equal(r.status, 'exact');
  assert.equal(r.path, PATH);
});

test('גיבוי לפי שם: כמה קבצים בשם → לא נבחר אף אחד (ידני, כמו היום)', async () => {
  const { git } = setup({ [PATH]: file(...PAD), [`${ROOT}/תנך/אחר/בראשית.txt`]: file(...PAD) });
  const a = await resolve(git, noPath(), rev());
  assert.equal(a.status, 'not_found');
  assert.equal(a.reason, 'no_candidate_path');
  const stale = report({ filePath: 'אוצריא/תנך/אין/בראשית.txt', sourceHint: { sourceFolder: 'ToratEmetToOtzaria', libraryRelativePath: 'אוצריא/תנך/אין/בראשית.txt' } });
  const b = await resolve(git, stale, rev());
  assert.equal(b.status, 'not_found');
  assert.equal(b.reason, 'file_missing_in_repo');
});

test('גיבוי לפי שם: אין קובץ בשם, תיקיית מקור שאינה יעד, או כיבוי הגיבוי → not_found', async () => {
  const { git } = setup({ [PATH]: file(...PAD) });
  assert.equal((await resolve(git, noPath({ bookTitle: 'ספר שאינו קיים' }), rev())).status, 'not_found');
  const sefaria = noPath({ sourceFolder: 'sefariaToOtzaria', sourceHint: { sourceFolder: 'sefariaToOtzaria' } });
  assert.equal((await resolve(git, sefaria, rev())).reason, 'no_candidate_path');
  const off = await resolve(git, noPath(), rev(), { nameFallback: false });
  assert.equal(off.status, 'not_found');
  assert.equal(off.reason, 'no_candidate_path');
  // שם ספר עם תווי נתיב אינו נחפש
  assert.equal((await resolve(git, noPath({ bookTitle: '../בראשית' }), rev())).status, 'not_found');
});

test('גיבוי לפי שם: השורה חוזרת בקובץ → עמום (לא כותרת שנבחרה בטעות), גם כשהאינדקס שנשלח תואם', async () => {
  const { git } = setup({ [PATH]: file(PAD[0], PAD[1], PAD[0]) });
  const r = await resolve(git, noPath({ location: { lineIndex: 1 } }), rev());
  assert.equal(r.status, 'ambiguous');
  assert.equal(r.pathMatch, 'name_fallback');
  // אותה שורה ונתיב שנשלח במלואו — ההתנהגות הקיימת (בלי גיבוי) לא השתנתה
  const hinted = await resolve(git, report({ location: { lineIndex: 1 } }), rev());
  assert.equal(hinted.status, 'exact');
  assert.equal(hinted.pathMatch, 'exact');
});

test('גיבוי לפי שם: הקובץ נמצא אך השורה לא → לא נבחרת שורה אחרת', async () => {
  const { git } = setup({ [PATH]: file('שורה אחרת לגמרי בספר הזה', PAD[1]) });
  const r = await resolve(git, noPath(), rev({ originalLine: 'שורה שאינה קיימת בקובץ בכלל ולא דומה' }));
  assert.notEqual(r.status, 'exact');
  assert.notEqual(r.status, 'relocated');
});

// ---- התאמה שמתעלמת מתגיות ----

test('תגיות: מאפיין בלבד שונה (class) → relocated בייחוד, השינוי מוחל על השורה הנוכחית בקובץ', async () => {
  const { git } = setup({ [PATH]: file(PAD[0], FILE_FOOT, PAD[2]) });
  const r = await resolve(git, report({ location: { lineIndex: 2 } }), rev({ originalLine: FOOT, proposedText: FIXED_FOOT }));
  assert.equal(r.status, 'relocated');
  assert.equal(r.matchBasis, 'tags');
  assert.equal(r.match, 'unique_normalized');
  assert.equal(r.lineIndex, 2);
  assert.equal(r.currentLine, FILE_FOOT);
  assert.equal(r.rebasedNewLine, 'ויאמר אלקים <sup>1</sup> יהי אור ויהי אור בעולם הזה כולו');
  assert.ok(r.context);
});

test('תגיות: השורה זזה והתגיות שונות → נמצאת בייחוד במקומה החדש', async () => {
  const { git } = setup({ [PATH]: file('פתיח', ...PAD, FILE_FOOT) });
  const r = await resolve(git, report({ location: { lineIndex: 2 } }), rev({ originalLine: FOOT, proposedText: FIXED_FOOT }));
  assert.equal(r.status, 'relocated');
  assert.equal(r.lineIndex, 5);
});

test('תגיות: שתי שורות שזהות בלי תגיות → עמום, נשאר source_changed (ידני)', async () => {
  const { git } = setup({ [PATH]: file(PAD[0], FILE_FOOT, PAD[2], FILE_FOOT.replace('<sup>1</sup>', '<sup class="x">1</sup>')) });
  const r = await resolve(git, report({ location: { lineIndex: 2 } }), rev({ originalLine: FOOT, proposedText: FIXED_FOOT }));
  assert.equal(r.status, 'source_changed');
  assert.equal(r.matchBasis, null);
});

test('הבדל ברווחים בלבד → relocated על השורה שבקובץ, והרווח נשמר; תגיות: שורה קצרה או כותרת — אף פעם', async () => {
  const sp = setup({ [PATH]: file(PAD[0], `${FOOT} `) });
  const s = await resolve(sp.git, report({ location: { lineIndex: 2 } }), rev({ originalLine: FOOT, proposedText: FIXED_FOOT }));
  assert.deepEqual([s.status, s.rebasedNewLine], ['relocated', `${FIXED_FOOT} `]);
  assert.equal(matchLineLoose(file('<h3 class="a">יא</h3>'), { originalLine: '<h3>יא</h3>', newLine: '<h3>יב</h3>' }), null);
  assert.equal(matchLineLoose(file('<b>א</b> ב'), { originalLine: '<i>א</i> ב', newLine: '<i>ג</i> ב' }), null);
});

test('תגיות: השינוי נוגע בתגית עצמה שהשתנתה בקובץ → התנגשות, לא מאותר', async () => {
  const orig = 'ויאמר <b>אלהים</b> יהי אור ויהי אור בעולם הזה כולו';
  const inFile = 'ויאמר <big>אלהים</big> יהי אור ויהי אור בעולם הזה כולו';
  const proposed = 'ויאמר <i>אלקים</i> יהי אור ויהי אור בעולם הזה כולו';
  const { git } = setup({ [PATH]: file(PAD[0], inFile) });
  const r = await resolve(git, report({ location: { lineIndex: 2 } }), rev({ originalLine: orig, proposedText: proposed }));
  assert.notEqual(r.status, 'relocated');
  assert.equal(r.rebasedNewLine ?? null, null);
});

test('תגיות: המקור כבר תוקן עם תגיות אחרות → already_applied, נסגר רק לפי הכלל המחמיר', async () => {
  const inFile = 'ויאמר אלקים <sup>1</sup> יהי אור ויהי אור בעולם הזה כולו';
  const { git } = setup({ [PATH]: file(PAD[0], inFile) });
  const v = rev({ originalLine: FOOT, proposedText: FIXED_FOOT });
  const r = await resolve(git, report({ location: { lineIndex: 2 } }), v);
  assert.equal(r.status, 'already_applied');
  assert.equal(r.editApplied, true);
  assert.equal(isExactlyApplied(r, v), true);
  // אותה בדיקה אבל המקור המדווח עדיין בקובץ במקום אחר → לא נסגר
  const both = setup({ [PATH]: file(PAD[0], inFile, PAD[2], FILE_FOOT) });
  const b = await resolve(both.git, report({ location: { lineIndex: 2 } }), v);
  assert.equal(isExactlyApplied(b, v), false);
});

test('תגיות: "כבר תוקן" לא נסגר כששינוי התגיות של ההצעה אינו במקומו', async () => {
  const orig = 'ויאמר <b>אלהים</b> יהי אור ויהי אור בעולם הזה כולו';
  const proposed = 'ויאמר <strong>אלקים</strong> יהי אור ויהי אור בעולם הזה כולו';
  // בקובץ המילה תוקנה אבל התגית ההצעה (strong) לא הוחלה
  const inFile = 'ויאמר <b class="x">אלקים</b> יהי אור ויהי אור בעולם הזה כולו';
  const { git } = setup({ [PATH]: file(PAD[0], inFile) });
  const v = rev({ originalLine: orig, proposedText: proposed });
  const r = await resolve(git, report({ location: { lineIndex: 2 } }), v);
  assert.equal(isExactlyApplied(r, v), false);
  assert.notEqual(r.status, 'relocated');
});

test('תגיות: האישור מתפרסם רק כשהשורה שומרת על תגיות הספרייה, באותו מקום', () => {
  const cur = 'ויאמר אלהים <sup>1</sup> יהי <b>אור</b><i>גדול</i> בעולם';
  assert.equal(keepsLibraryTags(cur, cur.replace('אלהים', 'אלקים')), true);
  assert.equal(keepsLibraryTags(cur, cur.replace('אלהים', 'אלקים').replace('גדול', 'קטן')), true, 'שני תיקונים רחוקים');
  for (const [name, next] of Object.entries({
    'תגית הוסרה': cur.replace('<sup>1</sup>', '1'), 'תכונה של המדווח נכנסה': cur.replace('<sup>', '<sup class="footnote-marker">'),
    'תגית הוחלפה': cur.replace('<b>אור</b>', '<u>אור</u>'), 'תגית נוספה': cur.replace('יהי', '<b>יהי</b>'),
    'תגית זזה ליד מילה': cur.replace('אלהים <sup>', '<sup>אלהים '), 'תגיות צמודות זזו': cur.replace('אור</b><i>גדול', 'אורגדול</b><i>'),
    'בלי שינוי': cur, 'לא טקסט': null,
  })) assert.equal(keepsLibraryTags(cur, next), false, name);
  const approved = { decision: 'approved', reasonKnown: true, approvalScope: 'technical_and_content', change: { originalLine: 'o', newLine: 'x', path: 'p', lineIndex: 1, baseBlobSha: 'b', repo: null } };
  const ctx = { requestedScope: 'technical_and_content', siteAuthority: 'technical_and_content', autoPublish: true, sentNewLine: 'x', sentOriginalLine: 'o', sentPath: 'p', sentLineIndex: 1, sentBlobSha: 'b', sentRepo: REPO, inexactMatch: true };
  assert.deepEqual(routeVerifyDecision(approved, { ...ctx, tagsKept: true }), { route: 'publish' });
  assert.deepEqual(routeVerifyDecision(approved, { ...ctx, tagsKept: false }), { route: 'manual', handoffReason: 'inexact_match_review' });
  assert.deepEqual(routeVerifyDecision(approved, { ...ctx, tagsKept: true, sentOriginalLine: 'אחרת' }), { route: 'manual', handoffReason: 'inexact_match_review' });
});

test('תגיות: אין ספק יוצא למתנדבים — כל התאמה שאינה מדויקת אינה מאשרת/דוחה אוטומטית', () => {
  const approved = { decision: 'approved', reasonKnown: true, approvalScope: 'technical_and_content', change: { newLine: 'x', path: 'p', lineIndex: 1, baseBlobSha: 'b', repo: null } };
  const ctx = { requestedScope: 'technical_and_content', siteAuthority: 'technical_and_content', autoPublish: true, autoRejectAllowed: true, sentNewLine: 'x', sentPath: 'p', sentLineIndex: 1, sentBlobSha: 'b', sentRepo: REPO, manualActive: false, finalState: false };
  assert.deepEqual(routeVerifyDecision(approved, ctx), { route: 'publish' });
  assert.deepEqual(routeVerifyDecision(approved, { ...ctx, inexactMatch: true }), { route: 'manual', handoffReason: 'inexact_match_review' });
  const rejected = { decision: 'rejected', reasonKnown: true };
  assert.deepEqual(routeVerifyDecision(rejected, ctx), { route: 'close_rejected' });
  assert.deepEqual(routeVerifyDecision(rejected, { ...ctx, inexactMatch: true }), { route: 'manual', handoffReason: 'manual_reject_review' });
  assert.ok(HANDOFF_REASON_LABELS.inexact_match_review);
});

test('בקשת האימות: ה-diff נבנה מהשורה הנוכחית בקובץ ומהשינוי המוחל עליה', async () => {
  const { git } = setup({ [PATH]: file(PAD[0], FILE_FOOT, PAD[2]) });
  const v = rev({ originalLine: FOOT, proposedText: FIXED_FOOT });
  const src = await resolve(git, report({ location: { lineIndex: 2 } }), v);
  const req = buildVerifyRequest({ report: { _id: 'r', reportId: 'c', workflowGeneration: 1 }, revision: v, requestId: 'q', requestedScope: 'technical_and_content', source: src });
  assert.equal(req.source.current_line, FILE_FOOT);
  assert.equal(req.source.match, 'unique_normalized');
  assert.match(req.diff.unified, /\+ויאמר אלקים <sup>1<\/sup>/);
  assert.doesNotMatch(req.diff.unified, /footnote-marker/);
});

test('ראיות השירות: סניטציה — חיתוך, supports מוכר בלבד, בלי פריטים ריקים, עד התקרה', () => {
  assert.deepEqual(sanitizeEvidence(undefined), []);
  assert.deepEqual(sanitizeEvidence('x'), []);
  const out = sanitizeEvidence([
    { kind: 'parallel_text', source: 'בר-אילן', page: 12, snippet: 'ש'.repeat(900), supports: 'fix', score: 0.8, extra: 'x' },
    { kind: 'llm', supports: 'מוזר', score: 'גבוה' },
    { source: 'בלי סוג ובלי קטע' },
    null,
    'לא אובייקט',
  ]);
  assert.equal(out.length, 2);
  assert.equal(out[0].snippet.length, 400);
  assert.equal(out[0].page, '12');
  assert.equal(out[0].supports, 'fix');
  assert.equal('extra' in out[0], false);
  assert.equal(out[1].supports, null);
  assert.equal(out[1].score, null);
  assert.equal(sanitizeEvidence(Array.from({ length: 60 }, () => ({ kind: 'lexical' }))).length, MAX_EVIDENCE);
});

// ---- גופי הערות משולבים בגיטהאב (במסד עברו ל-line_note) — #5891 ----

const NOTE = '<i class="footnote">כך כותב בספר <i>הישר</i></i>';
const NOTE2 = '<i class="footnote">הערה שנייה</i>';
const DB_NOTE = 'פטירת לאחי <sup class="footnote-marker">87</sup> (חיה 51 שנה) ואחריה <sup class="footnote-marker">88</sup> שנה לבריאת העולם';
const GIT_NOTE = 'פטירת לאחי <sup class="footnote-marker">87</sup>' + NOTE + ' (חיה 51 שנה) ואחריה <sup class="footnote-marker">88</sup>' + NOTE2 + ' שנה לבריאת העולם';

test('הערות משולבות: שורת המסד בלי גופי ההערות → relocated, השינוי מוחל והגופים נשארים כמו שהם', async () => {
  const { git } = setup({ [PATH]: file(PAD[0], GIT_NOTE, PAD[2]) });
  const r = await resolve(git, report({ location: { lineIndex: 2 } }), rev({ originalLine: DB_NOTE, proposedText: DB_NOTE.replace('לאחי', 'לאה') }));
  assert.equal(r.status, 'relocated');
  assert.equal(r.matchBasis, 'tags');
  assert.equal(r.lineIndex, 2);
  assert.equal(r.currentLine, GIT_NOTE);
  assert.equal(r.rebasedNewLine, GIT_NOTE.replace('לאחי', 'לאה'));
});

test('הערות משולבות: שינוי צמוד לסמן, ותגיות שונות מחוץ להערה → הגופים לא נוגעים', async () => {
  const inFile = GIT_NOTE.replace('פטירת', '<b>פטירת</b>');
  const { git } = setup({ [PATH]: file(PAD[0], inFile) });
  const r = await resolve(git, report({ location: { lineIndex: 2 } }), rev({ originalLine: DB_NOTE, proposedText: DB_NOTE.replace('(חיה', '(חי') }));
  assert.equal(r.status, 'relocated');
  assert.equal(r.rebasedNewLine, inFile.replace('(חיה', '(חי'));
});

test('הערות משולבות: שתי שורות זהות בלי הגופים → עמום, ידני', async () => {
  const other = GIT_NOTE.replace(NOTE, '<i class="footnote">גוף אחר</i>');
  const { git } = setup({ [PATH]: file(PAD[0], GIT_NOTE, PAD[2], other) });
  const r = await resolve(git, report({ location: { lineIndex: 2 } }), rev({ originalLine: DB_NOTE, proposedText: DB_NOTE.replace('לאחי', 'לאה') }));
  assert.equal(r.status, 'source_changed');
  assert.equal(r.rebasedNewLine, null);
});

test('הערות משולבות: דיווח שנושא גוף הערה, או גוף שלא נסגר בקובץ → אין התאמה בלי הגופים', () => {
  assert.equal(matchLineLoose(file(PAD[0], GIT_NOTE), { originalLine: `${DB_NOTE}${NOTE2}`, newLine: `${DB_NOTE.replace('לאחי', 'לאה')}${NOTE2}` }), null);
  const unclosed = GIT_NOTE.replace(`${NOTE2}`, '<i class="footnote">לא נסגר');
  assert.equal(matchLineLoose(file(PAD[0], unclosed), { originalLine: DB_NOTE, newLine: DB_NOTE.replace('לאחי', 'לאה') }), null);
});

test('הערות משולבות: התיקון כבר בקובץ (עם הגופים) → already_applied, נסגר לפי הכלל המחמיר', async () => {
  const { git } = setup({ [PATH]: file(PAD[0], GIT_NOTE.replace('לאחי', 'לאה'), PAD[2]) });
  const v = rev({ originalLine: DB_NOTE, proposedText: DB_NOTE.replace('לאחי', 'לאה') });
  const r = await resolve(git, report({ location: { lineIndex: 2 } }), v);
  assert.equal(r.status, 'already_applied');
  assert.equal(r.lineIndex, 2);
  assert.equal(isExactlyApplied(r, v), true);
});

test('הערות משולבות: sup בלי class בגיטהאב → relocated, ה-sup נשאר כמו שהוא', async () => {
  const inFile = GIT_NOTE.replaceAll(' class="footnote-marker"', '');
  const { git } = setup({ [PATH]: file(PAD[0], inFile) });
  const r = await resolve(git, report({ location: { lineIndex: 2 } }), rev({ originalLine: DB_NOTE, proposedText: DB_NOTE.replace('לאחי', 'לאה') }));
  assert.equal(r.status, 'relocated');
  assert.equal(r.rebasedNewLine, inFile.replace('לאחי', 'לאה'));
});

test('הערות משולבות: התאמה לפי תגיות בשורה אחרת, כשבלי הגופים יש עוד שורה זהה → עמום, ידני', async () => {
  const { git } = setup({ [PATH]: file(PAD[0], GIT_NOTE, DB_NOTE.replace('פטירת', '<b>פטירת</b>')) });
  const r = await resolve(git, report({ location: { lineIndex: 2 } }), rev({ originalLine: DB_NOTE, proposedText: DB_NOTE.replace('לאחי', 'לאה') }));
  assert.notEqual(r.status, 'relocated');
  assert.equal(r.rebasedNewLine, null);
});

test('שורה רגילה זהה ושורה עם גוף משולב שהתאימה בדיווח: אין יעד אוטומטי', async () => {
  const { git } = setup({ [PATH]: file(PAD[0], GIT_NOTE, PAD[2], DB_NOTE) });
  for (const lineIndex of [2, 4]) {
    const r = await resolve(git, report({ location: { lineIndex } }), rev({ originalLine: DB_NOTE, proposedText: DB_NOTE.replace('לאחי', 'לאה') }));
    assert.equal(r.status, 'ambiguous');
    assert.equal(r.rebasedNewLine, null);
  }
});

test('שני מקורות עם הערות נבדלים רק בעיצוב אחרי הוצאת הגופים: אין העדפה להתאמה המילולית', async () => {
  const formatted = GIT_NOTE.replace('פטירת', '<b>פטירת</b>');
  const { git } = setup({ [PATH]: file(PAD[0], GIT_NOTE, PAD[2], formatted) });
  const r = await resolve(git, report(), rev({ originalLine: DB_NOTE, proposedText: DB_NOTE.replace('לאחי', 'לאה') }));
  assert.equal(r.status, 'source_changed');
});

test('עותק מתוקן בשורה המדווחת אינו סוגר טעות שזזה והערותיה מסתירות את ההקשר', async () => {
  const note = '<i class="footnote">' + 'טקסט ארוך של הערת שוליים '.repeat(25) + '</i>';
  const original = 'בראשית ברא את כל הדברים בשנה הראשונה ובעולם הזה כולו';
  const target = original.replace('הדברים', 'הספרים');
  const hidden = original.split(' ').map((word) => word + note).join(' ');
  for (const fixed of [target, target.replace('בראשית', '<b>בראשית</b>')]) {
    const { git } = setup({ [PATH]: file(PAD[0], fixed, PAD[2], hidden) });
    const v = rev({ originalLine: original, proposedText: target });
    const r = await resolve(git, report(), v);
    assert.equal(isExactlyApplied(r, v), false);
  }
});

test('שינוי זהות הסמן של גוף נסתר דורש בדיקת מתנדב', async () => {
  const { git } = setup({ [PATH]: file(PAD[0], GIT_NOTE, PAD[2]) });
  const v = rev({ originalLine: DB_NOTE, proposedText: DB_NOTE.replace('87', '89') });
  const r = await resolve(git, report(), v);
  assert.equal(r.rebasedNewLine, null);
  assert.equal(r.status, 'source_changed');
});

test('סמן ללא גוף משלו משאיר את כל גופי השורה במקור לפי LineNoteIndex', () => {
  const orphan = ' ועוד <sup class="footnote-marker">90</sup>';
  assert.equal(matchLineLoose(file(PAD[0], GIT_NOTE + orphan), {
    originalLine: DB_NOTE + orphan, newLine: DB_NOTE.replace('לאחי', 'לאה') + orphan,
  }), null);
});

test('הערה בתוך הסמן נותרת בדיווח לצד גוף חיצוני שהועבר למסד', async () => {
  const marker = '<i class="footnote">87</i>';
  const original = DB_NOTE.replace('87', marker);
  const full = GIT_NOTE.replace('87', marker);
  const { git } = setup({ [PATH]: file(PAD[0], full, PAD[2]) });
  const r = await resolve(git, report(), rev({ originalLine: original, proposedText: original.replace('לאחי', 'לאה') }));
  assert.equal(r.status, 'relocated');
  assert.equal(r.rebasedNewLine, full.replace('לאחי', 'לאה'));
});

// ---- שורה שנערכה מאז הדיווח (matchBasis 'rebased') ----
const PARA = 'ואמר רבי שמעון כי הדבר הזה נאמר בגמרא בפרק שני ונראה שהכונה היא לדין המבואר לעיל בארוכה';
const PARA_OTHER = PARA.replace('בגמרא', 'בגמרה'); // מילה אחרת בשורה — "תוקנה" מאז שהמדווח קרא (כאן: הפוך, לצורך הבדיקה)
const PARA_FIX = PARA.replace('ונראה', 'ונראה לי');
const OTHER_LINES = ['פרק ראשון בענין הזה כאן', 'והנה מצאתי בספר אחר דברים אחרים לגמרי שאין להם קשר', 'סוף הפרק'];

test('rebased: השורה נערכה במקום אחר בה מאז הדיווח → relocated על השורה הנוכחית, התיקון האחר נשמר', async () => {
  const { git } = setup({ [PATH]: file(OTHER_LINES[0], PARA_OTHER, OTHER_LINES[1], OTHER_LINES[2]) });
  const r = await resolve(git, report({ location: { lineIndex: 2 } }), rev({ originalLine: PARA, proposedText: PARA_FIX }));
  assert.equal(r.status, 'relocated');
  assert.equal(r.matchBasis, 'rebased');
  assert.equal(r.lineIndex, 2);
  assert.equal(r.currentLine, PARA_OTHER);
  assert.equal(r.rebasedNewLine, PARA_OTHER.replace('ונראה', 'ונראה לי'), 'העריכה של המדווח על השורה שבקובץ, בלי לדרוס את השינוי האחר');
  const req = buildVerifyRequest({ report: report(), revision: rev({ originalLine: PARA, proposedText: PARA_FIX }), requestId: 'x', requestedScope: 'technical_and_content', source: r });
  assert.equal(req.source.current_line, PARA_OTHER);
  assert.match(req.diff.unified, /^\+.*ונראה לי/m);
});

test('rebased: גם כשהשורה זזה (שורות נוספו לפניה)', async () => {
  const { git } = setup({ [PATH]: file('הקדמה', 'הקדמה שנייה', OTHER_LINES[0], PARA_OTHER, OTHER_LINES[1]) });
  const r = await resolve(git, report({ location: { lineIndex: 2 } }), rev({ originalLine: PARA, proposedText: PARA_FIX }));
  assert.deepEqual([r.status, r.matchBasis, r.lineIndex], ['relocated', 'rebased', 4]);
});

test('rebased: כל ספק נשאר source_changed (ידני)', async () => {
  const cases = {
    'הטעות בשתי שורות': [PARA_OTHER, OTHER_LINES[1], PARA_OTHER.replace('רבי שמעון', 'רבי יהודה')],
    'פסקה כמעט זהה נוספת (בלי הטעות בהקשרה)': [PARA_OTHER, PARA.replace('ונראה שהכונה', 'ונראה דהכונה').replace('רבי שמעון', 'רבי יהודה')],
    'השורה שונה מדי': [PARA_OTHER.replace('ואמר רבי שמעון כי הדבר הזה', 'ובספר אחר כתבו שהענין').replace('בארוכה', 'בקיצור נמרץ מאד מאד')],
    'רחוקה מהמקום המדווח': [...Array.from({ length: 250 }, (_, i) => `שורת מילוי מספר ${i} בספר`), PARA_OTHER],
  };
  for (const [name, lines] of Object.entries(cases)) {
    const { git } = setup({ [PATH]: file(...lines) });
    const r = await resolve(git, report({ location: { lineIndex: 1 } }), rev({ originalLine: PARA, proposedText: PARA_FIX }));
    assert.equal(r.status, 'source_changed', name);
    assert.equal(r.matchBasis, null, name);
  }
});

test('rebased: ההקשר של התיקון מופיע גם בשורה אחרת, אבל הפסקה המדווחת מזוהה לפי כל הטקסט שלה והטעות עדיין בה → relocated', async () => {
  const { git } = setup({ [PATH]: file(PARA_OTHER, OTHER_LINES[1], 'וכתב עוד בזה בפרק שני ונראה לי שהכונה היא לדין אחר') });
  const r = await resolve(git, report({ location: { lineIndex: 1 } }), rev({ originalLine: PARA, proposedText: PARA_FIX }));
  assert.deepEqual([r.status, r.matchBasis, r.lineIndex, r.rebasedNewLine], ['relocated', 'rebased', 1, PARA_OTHER.replace('ונראה', 'ונראה לי')]);
});

test('rebased: מתנדב שבחר שורה (override) — אין איתור מחדש; וכלל התגיות קודם לו', async () => {
  const { git } = setup({ [PATH]: file(OTHER_LINES[0], PARA_OTHER) });
  const r = await resolve(git, report(), rev({ originalLine: PARA, proposedText: PARA_FIX }), { override: { path: PATH, lineIndex: 2, expectedLine: PARA } });
  assert.notEqual(r.matchBasis, 'rebased');
  const t = setup({ [PATH]: file('פתיח', ...PAD, FILE_FOOT) });
  const r2 = await resolve(t.git, report({ location: { lineIndex: 2 } }), rev({ originalLine: FOOT, proposedText: FIXED_FOOT }));
  assert.equal(r2.matchBasis, 'tags');
});
