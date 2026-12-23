/**
 * בדיקות טהורות: השוואת השורות (changedBlocks), הראיה מקומיט (commitEditEvidence, fixHeldIn), והתוכנית לבנייה מחדש של
 * PR מתנגש (planRebuild, openPullConflict). הרצה: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changedBlocks, commitEditEvidence, fixHeldIn, findCommitEvidence } from './commit-evidence.js';
import { planRebuild, openPullConflict, effectiveBase } from './pr-heal.js';
import { commitRefs, classifyCloseNote } from './close-note.js';
import { createRepoClient } from '../dicta/github-api.js';
import { createGitSource } from './git-source.js';
import { ByteLru } from './lru.js';
import { gitBlobShaOfBytes } from './git-source.js';
import { FakeGitHub } from './testing/fake-github.js';

const L = [
  '<h1>ספר</h1>',
  '(א) בתחלה נברא העולם בחסד ובאמת לשמש מקום מנוחה לכל',
  '(ב) הארץ היתה שוממה וריקה וחשכה כיסתה תהומות עמוקים',
  '(ג) ציוה הבורא שיופיע אור גדול ויאיר לכל היצורים בעולמו',
  '(ד) ראה המלך כי הדבר נאה ויפריד בין יום ללילה כראוי',
  'סוף',
];
const P = L[1];
const X = P.replace('בתחלה', 'בתחילה'); // תיקון אחר באותה פסקה, רחוק
const Y = P.replace('מנוחה', 'מנוחת'); // התיקון של הדיווח
const XY = X.replace('מנוחה', 'מנוחת');
const NEAR = P.replace('ובאמת', 'באמת'); // תיקון אחר בתוך ההקשר של עריכה ב"בחסד"
const C = { originalLine: P, newLine: Y, lineIndex: 1 };
const fileOf = (lines) => `${lines.join('\r\n')}\r\n`;
const withLine = (i, text, lines = L) => lines.map((l, k) => (k === i ? text : l));

/** השחזור: b = a אחרי החלפת כל בלוק — ההשוואה נכונה. */
function rebuild(a, b, blocks) {
  const out = [];
  let i = 0;
  for (const blk of blocks) {
    out.push(...a.slice(i, blk.a0), ...b.slice(blk.b0, blk.b1));
    i = blk.a1;
  }
  return [...out, ...a.slice(i)];
}

test('changedBlocks: הבלוקים משחזרים את הצד השני; שורות זהות לא נכללות; שינוי באמצע קובץ ארוך', () => {
  const cases = [
    [['a', 'b', 'c'], ['a', 'B', 'c']],
    [['x', 'a', 'b', 'c', 'd', 'e', 'f'], ['x', 'a', 'B', 'c', 'd', 'E', 'f', 'g']],
    [['1', '2', '3'], ['3', '2', '1']],
    [[], ['a']],
    [['a', 'a', 'a'], ['a', 'b', 'a']],
    [['a', 'b'], ['a', 'b']],
  ];
  for (const [a, b] of cases) assert.deepEqual(rebuild(a, b, changedBlocks(a, b)), b, JSON.stringify([a, b]));
  const big = Array.from({ length: 20_000 }, (_, i) => `שורה ${i}`);
  const after = big.map((l, i) => (i === 7_000 || i === 15_000 ? `${l} תוקן` : l));
  assert.deepEqual(changedBlocks(big, after), [{ a0: 7_000, a1: 7_001, b0: 7_000, b1: 7_001 }, { a0: 15_000, a1: 15_001, b0: 15_000, b1: 15_001 }]);
});

test('commitEditEvidence: הקומיט החיל את העריכה (גם יחד עם תיקונים אחרים באותה פסקה) → applied', () => {
  assert.equal(commitEditEvidence(L, withLine(1, Y), C).status, 'applied');
  const ev = commitEditEvidence(L, withLine(1, XY), C);
  assert.equal(ev.status, 'applied');
  assert.deepEqual(ev.hits, [{ before: 1, after: 1 }]);
  // הקומיט תיקן בפסקה רק מילה אחרת — אינו ראיה, גם לא נגדית
  assert.equal(commitEditEvidence(L, withLine(1, X), C).status, 'none');
  // הקומיט לא נגע בפסקה
  assert.equal(commitEditEvidence(L, withLine(2, `${L[2]} נוסף`), C).status, 'none');
});

test('commitEditEvidence: כל ספק → ambiguous (ההקשר השתנה, פיצול/איחוד, שני הנוסחים)', () => {
  // המילה תוקנה אחרת מההצעה
  assert.equal(commitEditEvidence(L, withLine(1, P.replace('מנוחה', 'מנוחות')), C).reason, 'changed_otherwise');
  // הפסקה פוצלה לשתי שורות
  const split = [...L.slice(0, 1), Y.slice(0, 20), Y.slice(20), ...L.slice(2)];
  assert.equal(commitEditEvidence(L, split, C).status, 'ambiguous');
  // בשורה החדשה גם המקור וגם התיקון (עריכה באמצע השורה)
  const mid = { originalLine: P, newLine: P.replace('בחסד', 'בחסדו') };
  assert.equal(commitEditEvidence(L, withLine(1, `${mid.newLine} ${P}`), mid).reason, 'changed_otherwise');
});

test('fixHeldIn: המקור בשום מקום, התיקון בהקשרו ישנו', () => {
  assert.deepEqual(fixHeldIn(withLine(1, XY), C), { ok: true, detail: null });
  assert.equal(fixHeldIn(withLine(1, X), C).detail, 'original_in_main');
  // עותק נוסף של הפסקה עם הטעות, במקום אחר בקובץ
  assert.equal(fixHeldIn([...withLine(1, Y), P], C).detail, 'original_in_main');
  // ההקשר עצמו השתנה (גם המקור וגם התיקון אינם)
  assert.equal(fixHeldIn(withLine(1, P.replace('מקום מנוחה', 'מקום-מנוחה')), C).detail, 'fix_not_in_main');
});

test('planRebuild: במקום / פסקה שנערכה (REBASE_RULE) / כבר תוקן / ספק', () => {
  assert.deepEqual(planRebuild(fileOf(withLine(2, `${L[2]} נוסף`)), L, C), { kind: 'write', lineIndex: 1, current: P, newLine: Y, rule: 'in_place' });
  // שורה נוספה לפני הפסקה: השורה כלשונה זזה
  const moved = [L[0], 'פסקה חדשה לגמרי שלא הייתה בבסיס בכלל', ...L.slice(1)];
  assert.deepEqual(planRebuild(fileOf(moved), L, C), { kind: 'write', lineIndex: 2, current: P, newLine: Y, rule: 'relocated' });
  // תיקון אחר באותה פסקה מוזג קודם: העריכה מוחלת על השורה הנוכחית ושומרת את התיקון האחר
  assert.deepEqual(planRebuild(fileOf(withLine(1, X)), L, C), { kind: 'write', lineIndex: 1, current: X, newLine: XY, rule: 'rebased' });
  assert.equal(planRebuild(fileOf(withLine(1, XY)), L, C).kind, 'fixed');
  assert.equal(planRebuild(fileOf(withLine(1, Y)), L, C).kind, 'fixed');
  // תיקון אחר במילה הסמוכה לעריכה: הפסקה מזוהה לפי כל הטקסט שלה, והעריכה מוחלת במקומה
  const c2 = { originalLine: P, newLine: P.replace('בחסד', 'בחסדו'), lineIndex: 1 };
  assert.deepEqual(planRebuild(fileOf(withLine(1, NEAR)), L, c2), { kind: 'write', lineIndex: 1, current: NEAR, newLine: NEAR.replace('בחסד', 'בחסדו'), rule: 'edited' });
  // נוסח שלישי במקום העריכה עצמו → לא ניתן להחיל
  assert.equal(planRebuild(fileOf(withLine(1, P.replace('בחסד', 'בחסדי'))), L, c2).kind, 'none');
  // הפסקה נמחקה
  assert.equal(planRebuild(fileOf(L.filter((_, i) => i !== 1)), L, C).kind, 'none');
  // שבירת שורה בהצעה
  assert.equal(planRebuild(fileOf(L), L, { ...C, newLine: `${P}\nעוד` }).reason, 'structural_change');
});

test('openPullConflict: אותו קובץ — אין; השורה במקומה — אין, אלא אם GitHub אומר "מתנגש" והראש שלנו', () => {
  const sha = (lines) => gitBlobShaOfBytes(Buffer.from(fileOf(lines), 'utf8'));
  const change = { ...C, baseBlobSha: sha(L) };
  const r = { publish: { commitSha: 'c1' } };
  assert.equal(openPullConflict(r, { headSha: 'c1' }, change, { content: fileOf(L), blobSha: sha(L) }).conflict, false);
  const adj = withLine(2, `${L[2]} נוסף`);
  const f = { content: fileOf(adj), blobSha: sha(adj) };
  assert.equal(openPullConflict(r, { headSha: 'c1', mergeable: true }, change, f).conflict, false);
  assert.equal(openPullConflict(r, { headSha: 'c1', mergeable: false }, change, f).reason, 'github_not_mergeable');
  // ראש ה-PR אינו שלנו (מנהל הספרייה דחף אליו): mergeable אינו מפעיל בנייה מחדש
  assert.equal(openPullConflict(r, { headSha: 'other', mergeable: false }, change, f).conflict, false);
  const ch = withLine(1, X);
  assert.equal(openPullConflict(r, { headSha: 'c1' }, change, { content: fileOf(ch), blobSha: sha(ch) }).reason, 'line_changed');
  // אחרי בנייה מחדש: הבסיס הוא השורה שנכתבה אז
  const r2 = { publish: { commitSha: 'c2', rebuilt: { blobSha: sha(ch), lineIndex: 1, line: X, newLine: XY } } };
  assert.deepEqual(effectiveBase(r2, change), { blobSha: sha(ch), lineIndex: 1, line: X, newLine: XY });
  assert.equal(openPullConflict(r2, { headSha: 'c2' }, change, { content: fileOf(ch), blobSha: sha(ch) }).conflict, false);
  assert.equal(openPullConflict(r, { headSha: 'c1' }, change, null).reason, 'target_missing');
});

test('close-note: קידומות קומיט (7–40), בלי מילים ובלי מספרים קצרים; הסיווג לא השתנה', () => {
  assert.deepEqual(commitRefs('התיקון נבדק ונקלט בקומיט 0f5f75a29 ונדחף ל-main. תודה!'), ['0f5f75a29']);
  assert.deepEqual(commitRefs('PR #2050 ושורה 123456'), []);
  assert.equal(classifyCloseNote('התיקון נבדק ונקלט בקומיט 0f5f75a29 ונדחף ל-main. תודה!'), 'applied_commit');
  assert.equal(classifyCloseNote('התיקון נבדק ונקלט בקומיט מקומי, ייכנס ל-main בקרוב. תודה!'), 'applied_local_commit');
  assert.equal(classifyCloseNote('לא נקלט: הנוסח הנכון הוא המקורי'), 'rejected');
});

test('findCommitEvidence: הקומיט המצוטט קודם; קומיט שלפני החבילה אינו נבדק; המקור עדיין ב-main → בלי בדיקת קומיטים', async () => {
  const PATH = 'ToratEmetToOtzaria/ספרים/אוצריא/תנך/תורה/בראשית.txt';
  const gh = new FakeGitHub({ files: { [PATH]: fileOf(L) } });
  const client = createRepoClient({ repo: gh.repo, token: 't', fetchImpl: gh.fetch });
  const git = createGitSource({ client, ref: 'main', cache: new ByteLru(8 * 1024 * 1024) });
  const createdAt = new Date();
  await new Promise((r) => setTimeout(r, 5));
  gh.pushExternal('main', { [PATH]: fileOf(withLine(1, XY)) }, 'consolidated');
  const consolidated = gh.headSha('main');
  gh.pushExternal('main', { [PATH]: fileOf(withLine(3, `${L[3]} נוסף`)) }, 'later');
  const head = gh.headSha('main');
  const mainTexts = withLine(3, `${L[3]} נוסף`, withLine(1, XY));
  const change = { ...C, path: PATH, createdAt };
  const ev = await findCommitEvidence({ client, git, headSha: head, change, mainTexts, note: `נקלט בקומיט ${consolidated.slice(0, 9)}` });
  assert.equal(ev.verified, true);
  assert.equal(ev.commit, consolidated);
  assert.equal(ev.cited, true);
  // בלי הערה — הקומיטים שאחרי החבילה מהישן לחדש: הקומיט המרוכז נבדק ראשון (גם כשאחריו עוד קומיטים)
  const ev2 = await findCommitEvidence({ client, git, headSha: head, change, mainTexts, note: null });
  assert.equal(ev2.commit, consolidated);
  assert.equal(ev2.checked, 1);
  const ev3 = await findCommitEvidence({ client, git, headSha: head, change, mainTexts, note: null, limits: { maxBytes: 1 << 24, maxCommits: 1 } });
  assert.equal(ev3.commit, consolidated);
  // חבילה שנבנתה אחרי הקומיטים: אין קומיט לבדוק
  const late = await findCommitEvidence({ client, git, headSha: head, change: { ...change, createdAt: new Date(Date.now() + 7_200_000) }, mainTexts });
  assert.deepEqual([late.verified, late.detail], [false, 'no_commit_since_package']);
  // המקור עדיין בקובץ (עותק נוסף): לא נבדק אף קומיט
  const still = await findCommitEvidence({ client, git, headSha: head, change, mainTexts: [...mainTexts, P] });
  assert.deepEqual([still.verified, still.detail, still.checked], [false, 'original_in_main', 0]);
  // קובץ גדול מהמגבלה: לא נקרא
  const big = await findCommitEvidence({ client, git, headSha: head, change, mainTexts, limits: { maxBytes: 10, maxCommits: 5 } });
  assert.deepEqual([big.verified, big.detail], [false, 'file_too_large']);
});
