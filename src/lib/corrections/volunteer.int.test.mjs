/**
 * בדיקות אינטגרציה של ממשק המתנדבים (הרשאות, תנאי גרסה, אישור ופרסום) מול MongoDB
 * אמיתי ו-GitHub מדומה. הרצה: npm test
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ErrorReport from '../../models/ErrorReport.js';
import ChangePackage from '../../models/ChangePackage.js';
import CorrectionEvent from '../../models/CorrectionEvent.js';
import User from '../../models/User.js';
import { handleReportingErrorsPost } from './reporting-handler.js';
import { getCorrectionsConfig } from './config.js';
import { runWorkerBatch } from './worker.js';
import { runReportAction } from './actions.js';
import { listReports, getReportDetail, listFilterOptions } from './volunteer.js';
import { handleCorrectionsRequest, checkSameOrigin } from './http.js';
import { deriveLabels } from './labels.js';
import { FakeGitHub } from './testing/fake-github.js';
import { startMongo } from './testing/mongo.js';

let db;
before(async () => { db = await startMongo(); });
after(async () => { if (!db.skip) await db.stop(); });
beforeEach(async () => { if (!db.skip) await db.reset(); });

const REPO = 'Otzaria/otzaria-library';
const PATH = 'ToratEmetToOtzaria/ספרים/אוצריא/תנך/תורה/בראשית.txt';
const LINE = '(א) <big>בְּ</big>רֵאשִׁ֖ית בָּרָ֣א אֱלֹהִ֑ים';
const NEW = '(א) <big>בְּ</big>רֵאשִׁ֖ית בָּרָ֣א אֱלֹקִ֑ים';
const FILE = `<h1>בראשית</h1>\r\n\r\n${LINE}\r\nסוף\r\n`;
const SEL = 'אֱלֹהִ֑ים';
const START = LINE.indexOf(SEL);
const CONFIG = getCorrectionsConfig({ DICTA_LIBRARY_GITHUB_TOKEN: 't' }, { publishMode: 'pr' });
const T0 = new Date('2026-09-15T10:00:00Z');
const at = (sec) => new Date(T0.getTime() + sec * 1000);

let gh;
let users;
beforeEach(async () => {
  if (db.skip) return;
  gh = new FakeGitHub({ repo: REPO, files: { [PATH]: FILE } });
  users = {
    a: await User.create({ name: 'מתנדב א', email: 'a@example.org', password: 'x', isCorrectionsVolunteer: true }),
    b: await User.create({ name: 'מתנדב ב', email: 'b@example.org', password: 'x', isCorrectionsVolunteer: true }),
    admin: await User.create({ name: 'מנהל', email: 'admin@example.org', password: 'x', role: 'admin' }),
    plain: await User.create({ name: 'רגיל', email: 'u@example.org', password: 'x' }),
  };
});

async function ingest(id, over = {}, correction = {}) {
  const body = {
    schema_version: 2, report_id: id, report_kind: 'text_correction', book_title: 'בראשית', current_ref: 'בראשית א', line_number: 3,
    selected_text: 'בראשית', error_details: 'שם', context_text: '', file_path: 'אוצריא/תנך/תורה/בראשית.txt', source_folder: 'ToratEmetToOtzaria',
    library_version: '27', location: { line_index: 2, library_build_id: '27' },
    source_hint: { source_folder: 'ToratEmetToOtzaria', library_relative_path: 'אוצריא/תנך/תורה/בראשית.txt' },
    correction: { original_line: LINE, original_selection: SEL, selection_offset: { unit: 'utf16_code_units', start: START, end: START + SEL.length }, proposed_text: 'אֱלֹקִ֑ים', context_before: LINE.slice(0, START), context_after: '', ...correction },
    ...over,
  };
  const res = await handleReportingErrorsPost(new Request('http://x/api/reportingerrors', { method: 'POST', body: JSON.stringify(body) }), {
    connectDB: async () => {}, config: CONFIG, rateLimit: () => true, notify: async () => ({ emailSent: false, duplicate: false }),
  });
  assert.equal(res.status, 200);
  return String((await ErrorReport.findOne({ reportId: id }).lean())._id);
}

const act = (user, id, body, now = T0, config = CONFIG) => runReportAction({ user, id, body, config, deps: { githubFetch: gh.fetch }, now });
const detail = (user, id, config = CONFIG) => getReportDetail({ user, id, config, deps: { githubFetch: gh.fetch } });
const gen = async (id) => (await ErrorReport.findById(id).lean()).workflowGeneration;
const work = (now, config = CONFIG) => runWorkerBatch({ config, workerId: 'w', deps: { githubFetch: gh.fetch, random: () => 0 }, now });
const writes = () => gh.calls.filter((c) => c.method !== 'GET').length;

async function claimAndApprove(user, id, now = T0) {
  const c = await act(user, id, { action: 'claim' }, now);
  assert.equal(c.status, 200, JSON.stringify(c.body));
  const d = await detail(user, id);
  return act(user, id, { action: 'approve', generation: c.body.generation, revision: d.body.report.currentRevision, seenBlobSha: d.body.source?.blobSha }, now);
}

test('[T28] ידני מלא מקצה לקצה בלי שירות: רשימה → פרטים → לקיחה → אישור → PR → מיזוג', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const id = await ingest('t28');
  const list = await listReports({ user: users.a, query: { view: 'queued' } });
  assert.equal(list.body.items.length, 1);
  assert.equal(list.body.items[0].manual.handoffReason, 'service_disabled');
  const d = await detail(users.a, id);
  assert.equal(d.body.source.status, 'exact');
  assert.equal(d.body.source.currentLine, LINE);
  assert.equal(d.body.report.proposals[0].newLine, NEW);
  const res = await claimAndApprove(users.a, id);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  let r = await ErrorReport.findById(id).lean();
  assert.equal(r.approval.authority, 'volunteer');
  assert.equal(r.publish.status, 'ready');
  assert.ok(deriveLabels(r).some((l) => l.text === 'אושר וממתין לפרסום'));
  assert.equal(r.state, 'open', 'אישור מתנדב אינו "פורסם"');
  assert.equal((await listReports({ user: users.a, query: { view: 'queued' } })).body.total, 0, 'מאושר אינו בתור הממתינים');
  assert.equal((await listReports({ user: users.a, query: { view: 'publishing' } })).body.total, 1);
  await work(at(1));
  r = await ErrorReport.findById(id).lean();
  assert.equal(r.publish.status, 'pr_opened');
  assert.equal(gh.readFile(r.publish.branch, PATH), FILE.replace(LINE, NEW));
  assert.equal((await listReports({ user: users.a, query: { view: 'all' } })).body.total, 0, 'PR פתוח אינו ב"הכל" — רק ב"אושרו / בפרסום"');
  assert.equal((await listReports({ user: users.a, query: { view: 'publishing' } })).body.total, 1);
  gh.mergePull(r.publish.prNumber);
  await work(at(2));
  r = await ErrorReport.findById(id).lean();
  assert.equal(r.state, 'closed_published');
  assert.equal(r.inclusion.status, 'merged_to_main', 'מוזג לענף הראשי — לא "נכלל בגרסה"');
  const types = (await CorrectionEvent.find({ report: id }).lean()).map((e) => e.type);
  for (const tp of ['report_received', 'claimed', 'approved', 'publish_outcome', 'pr_merged']) assert.ok(types.includes(tp), tp);
});

test('[T28] דיווח חופשי: לקיחה וסגירה ידנית; דחייה מחייבת סיבה', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const id = await ingest('free', { report_kind: 'free_text', correction: null });
  const id2 = await ingest('free2', { report_kind: 'free_text', correction: null });
  // דיווח חופשי חדש נשאר במייל בלבד; דיווחים חופשיים ישנים עדיין בתור ומטופלים ידנית.
  await ErrorReport.updateMany({ _id: { $in: [id, id2] } }, { $set: { state: 'open', 'manual.status': 'queued', 'manual.handoffReason': 'free_text' } });
  const c = await act(users.a, id, { action: 'claim' });
  assert.equal((await act(users.a, id, { action: 'close_manual', generation: c.body.generation, note: 'טופל' })).status, 200);
  assert.equal((await ErrorReport.findById(id).lean()).state, 'closed_manual');
  const c2 = await act(users.a, id2, { action: 'claim' });
  assert.equal((await act(users.a, id2, { action: 'reject', generation: c2.body.generation, reason: '' })).body.error, 'reason_required');
  assert.equal((await act(users.a, id2, { action: 'reject', generation: c2.body.generation, reason: 'אין טעות' })).status, 200);
  const r = await ErrorReport.findById(id2).lean();
  assert.equal(r.state, 'closed_rejected');
  assert.equal(r.status, 'rejected');
  assert.equal(r.decisions.at(-1).message, 'אין טעות');
});

test('פתיחה מחדש: דיווח שנסגר/נדחה חוזר לתור הידני; תצוגה ישנה ודיווח פתוח נדחים', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const id = await ingest('reopen', { report_kind: 'free_text', correction: null });
  await ErrorReport.updateOne({ _id: id }, { $set: { state: 'open', 'manual.status': 'queued', 'manual.handoffReason': 'free_text' } });
  const c = await act(users.a, id, { action: 'claim' });
  assert.equal((await act(users.a, id, { action: 'reopen', generation: c.body.generation })).body.error, 'not_reopenable', 'דיווח פתוח');
  const closed = await act(users.a, id, { action: 'close_manual', generation: c.body.generation, note: 'טופל' });
  assert.equal((await act(users.b, id, { action: 'reopen', generation: c.body.generation })).body.error, 'stale_view');
  const re = await act(users.b, id, { action: 'reopen', generation: closed.body.generation });
  assert.equal(re.status, 200);
  let r = await ErrorReport.findById(id).lean();
  assert.equal(r.state, 'open');
  assert.equal(r.status, 'pending');
  assert.equal(r.closedAt, null);
  assert.equal(r.manual.status, 'queued');
  assert.equal(r.manual.handoffReason, 'reopened');
  assert.ok((await CorrectionEvent.find({ report: id, type: 'reopened' }).lean()).length === 1);
  // אחרי פתיחה מחדש — אפשר לטפל שוב (כאן: דחייה ושוב פתיחה)
  const c2 = await act(users.b, id, { action: 'claim' });
  const rej = await act(users.b, id, { action: 'reject', generation: c2.body.generation, reason: 'אין טעות' });
  assert.equal((await act(users.a, id, { action: 'reopen', generation: rej.body.generation })).status, 200);
  r = await ErrorReport.findById(id).lean();
  assert.equal(r.state, 'open');
  await ErrorReport.updateOne({ _id: id }, { $set: { state: 'closed_published' } });
  assert.equal((await act(users.a, id, { action: 'reopen', generation: r.workflowGeneration })).body.error, 'not_reopenable', 'פורסם');
});

test('[T17] שני מתנדבים: לקיחה אטומית אחת; אישור כפול מקביל → אחד מצליח, בלי חבילה יתומה', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const id = await ingest('t17');
  const [ca, cb] = await Promise.all([act(users.a, id, { action: 'claim' }), act(users.b, id, { action: 'claim' })]);
  assert.deepEqual([ca.status, cb.status].sort(), [200, 409]);
  const winner = ca.status === 200 ? users.a : users.b;
  const loser = ca.status === 200 ? users.b : users.a;
  const g = (ca.status === 200 ? ca : cb).body.generation;
  const d = await detail(winner, id);
  const body = { action: 'approve', generation: g, revision: 1, seenBlobSha: d.body.source.blobSha };
  const [x, y] = await Promise.all([act(winner, id, body), act(winner, id, body)]);
  assert.deepEqual([x.status, y.status].sort(), [200, 409]);
  assert.equal(await ChangePackage.countDocuments({}), 1);
  const forbidden = await act(loser, id, { ...body, generation: await gen(id) });
  assert.equal(forbidden.status, 409);
});

test('[T19] אחרי אישור אין לקיחה ואין עריכה — רק הגרסה שאושרה מתפרסמת, ב-PR אחד', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const id = await ingest('t19');
  assert.equal((await claimAndApprove(users.a, id)).status, 200);
  const first = (await ErrorReport.findById(id).lean()).approval.changeId;
  const c = await act(users.b, id, { action: 'claim' }, at(1));
  assert.equal(c.body.error, 'approved_locked');
  let r = await ErrorReport.findById(id).lean();
  assert.equal(r.approval.changeId, first, 'האישור לא נפסל');
  const d = await detail(users.b, id);
  const e = await act(users.b, id, { action: 'edit_approve', generation: r.workflowGeneration, revision: 1, baseLine: d.body.report.proposals[0].originalLine, newLine: `${NEW} — מתוקן` }, at(2));
  assert.equal(e.body.error, 'claim_required');
  await work(at(3));
  assert.equal(gh.pulls.length, 1);
  r = await ErrorReport.findById(id).lean();
  assert.equal(gh.readFile(r.publish.branch, PATH), FILE.replace(LINE, NEW));
  assert.equal((await act(users.b, id, { action: 'claim' }, at(4))).body.error, 'approved_locked', 'גם עם PR פתוח');
  await work(at(5));
  assert.equal(gh.pulls.length, 1, 'בלי PR כפול');
});

test('[T20] שינוי מקור לפני אישור → 409; תצוגה ישנה → 409; שינוי בין אישור לפרסום → האישור נפסל', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const id = await ingest('t20');
  const c = await act(users.a, id, { action: 'claim' });
  const d = await detail(users.a, id);
  gh.pushExternal('main', { [PATH]: FILE.replace('סוף', 'סוף ערוך') });
  const stale = await act(users.a, id, { action: 'approve', generation: c.body.generation, revision: 1, seenBlobSha: d.body.source.blobSha });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error, 'stale_view');
  gh.pushExternal('main', { [PATH]: FILE.replace(LINE, `${LINE} *`) });
  const changed = await act(users.a, id, { action: 'approve', generation: c.body.generation, revision: 1 });
  assert.equal(changed.status, 409);
  assert.equal(changed.body.error, 'source_not_resolved');
  assert.equal(await ChangePackage.countDocuments({}), 0);

  const gh2 = new FakeGitHub({ repo: REPO, files: { [PATH]: FILE } });
  gh = gh2;
  const id2 = await ingest('t20b');
  assert.equal((await claimAndApprove(users.a, id2)).status, 200);
  gh.pushExternal('main', { [PATH]: FILE.replace(LINE, `${LINE} [אחר]`) });
  const before = writes();
  await work(at(1));
  const r = await ErrorReport.findById(id2).lean();
  assert.equal(r.approval.authority, 'none');
  assert.equal(r.manual.handoffReason, 'source_changed_after_approval');
  assert.equal(r.publish.conflictReason, 'source_changed');
  assert.ok(deriveLabels(r).some((l) => l.text === 'התנגשות'));
  assert.equal(writes(), before, 'בלי כתיבה ל-GitHub');
});

test('[T21] שינוי לא קשור באותו קובץ בין אישור לפרסום → הפרסום עובר והשינוי הזר נשמר', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const id = await ingest('t21');
  assert.equal((await claimAndApprove(users.a, id)).status, 200);
  gh.pushExternal('main', { [PATH]: FILE.replace('סוף', 'סוף ערוך') });
  await work(at(1));
  const r = await ErrorReport.findById(id).lean();
  assert.equal(r.publish.status, 'pr_opened');
  assert.equal(gh.readFile(r.publish.branch, PATH), FILE.replace(LINE, NEW).replace('סוף', 'סוף ערוך'));
});

// הביקורת (#312): אחרי אישור תקף הפסקה זזה, ובאינדקס הישן שורה זהה מפסקה אחרת — המקור (ישיר) או ההצעה (PR).
for (const mode of ['direct', 'pr']) {
  test(`הביקורת (${mode}): הפסקה זזה אחרי האישור ובאינדקס הישן שורה זהה מפסקה אחרת → האישור נפסל, בלי כתיבה ובלי "כבר תוקן"`, async (t) => {
    if (db.skip) return t.skip(db.skip);
    const config = getCorrectionsConfig({ DICTA_LIBRARY_GITHUB_TOKEN: 't' }, { publishMode: mode });
    const oldLine = 'באמצע הפסקה הייחודית נשארה המילה השגיאה ויש עוד מה להגיה';
    const newLine = oldLine.replace('השגיאה', 'השגחה');
    gh = new FakeGitHub({ repo: REPO, files: { [PATH]: ['הקדמת המחבר', 'הכרעת חכמים בעניין זה', oldLine, 'ועתה ראו חידוש נפלא', 'סיום הספר'].join('\n') } });
    const id = await ingest(`rv-${mode}`, {}, { original_line: oldLine, original_selection: null, selection_offset: null, proposed_text: newLine, context_before: '', context_after: '' });
    const c = await act(users.a, id, { action: 'claim' }, T0, config);
    const d = await detail(users.a, id, config);
    const ok = await act(users.a, id, { action: 'approve', generation: c.body.generation, revision: d.body.report.currentRevision, seenBlobSha: d.body.source?.blobSha }, T0, config);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const impostor = mode === 'direct' ? oldLine : newLine;
    const moved = ['הקדמת המחבר', 'אמרות מפרק אחר', impostor, 'תוספות', 'הכרעת חכמים בעניין זה', oldLine, 'ועתה ראו חידוש נפלא', 'סיום הספר'].join('\n');
    gh.pushExternal('main', { [PATH]: moved });
    const before = writes();
    await work(at(1), config);
    const r = await ErrorReport.findById(id).lean();
    assert.equal(gh.readFile('main', PATH), moved, 'השורה מהפסקה האחרת לא נערכה');
    assert.equal(writes(), before, 'בלי כתיבה ל-GitHub');
    assert.equal(gh.pulls.length, 0);
    assert.deepEqual([r.state, r.manual.handoffReason, r.publish.conflictReason, r.approval.authority], ['open', 'source_changed_after_approval', 'source_not_resolved', 'none']);
  });
}

test('[T22] טקסט חוזר: רק השורה באינדקס; מקור חסר/ששמו השתנה → בחירה ידנית של מקור ועריכה', async (t) => {
  if (db.skip) return t.skip(db.skip);
  gh = new FakeGitHub({ repo: REPO, files: { [PATH]: `${LINE}\n\n${LINE}\n` } });
  const id = await ingest('t22');
  assert.equal((await claimAndApprove(users.a, id)).status, 200);
  await work(at(1));
  let r = await ErrorReport.findById(id).lean();
  assert.equal(gh.readFile(r.publish.branch, PATH), `${LINE}\n\n${NEW}\n`);

  const renamed = 'ToratEmetToOtzaria/ספרים/אוצריא/תנך/תורה/בראשית (מהדורה).txt';
  gh = new FakeGitHub({ repo: REPO, files: { [renamed]: FILE } });
  const id2 = await ingest('t22b');
  const d = await detail(users.a, id2);
  assert.equal(d.body.source.status, 'not_found');
  const c = await act(users.a, id2, { action: 'claim' });
  assert.equal((await act(users.a, id2, { action: 'approve', generation: c.body.generation, revision: 1 })).status, 409);
  // המתנדב אינו יודע את הנתיב החדש: מוצא את הספר לפי שמו
  const s = await act(users.a, id2, { action: 'search_source_books', query: 'מהדורה בראשית' });
  assert.deepEqual(s.body, { books: [{ path: renamed, name: 'בראשית (מהדורה)', folder: 'ToratEmetToOtzaria/ספרים/אוצריא/תנך/תורה' }], total: 1, incomplete: false });
  assert.equal((await act(users.plain, id2, { action: 'search_source_books', query: 'בראשית' })).status, 403);
  const p = await act(users.a, id2, { action: 'preview_source', path: renamed, lineIndex: 2 });
  assert.equal(p.status, 200);
  assert.equal(p.body.line, LINE);
  const e = await act(users.a, id2, { action: 'edit_approve', generation: c.body.generation, revision: 1, baseLine: p.body.line, newLine: NEW, targetPath: renamed, targetLineIndex: 2, seenBlobSha: p.body.blobSha });
  assert.equal(e.status, 200, JSON.stringify(e.body));
  await work(at(2));
  r = await ErrorReport.findById(id2).lean();
  assert.equal(gh.readFile(r.publish.branch, renamed), FILE.replace(LINE, NEW));
});

test('בחירת מקור ידנית: בדיקת הנתיב לפני מספר השורה, ושגיאת שורה עם מספר השורות בקובץ', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const id = await ingest('t22c');
  const ok = await act(users.a, id, { action: 'check_source_path', path: PATH });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.lineCount, 4);
  const missing = await act(users.a, id, { action: 'check_source_path', path: PATH.replace('בראשית.txt', 'בראשיתת.txt') });
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error, 'file_not_found');
  assert.equal((await act(users.a, id, { action: 'check_source_path', path: '.github/workflows/deploy.yml' })).body.error, 'path_not_allowed');
  assert.equal((await act(users.plain, id, { action: 'check_source_path', path: PATH })).status, 403);
  const far = await act(users.a, id, { action: 'preview_source', path: PATH, lineIndex: 99 });
  assert.equal(far.body.error, 'line_out_of_range');
  assert.equal(far.body.lineCount, 4);
});

test('פרסום שנכשל אינו בתור הראשי — רק בלשונית "אושרו / בפרסום"', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const id = await ingest('t22d');
  await ErrorReport.updateOne({ _id: id }, { $set: { state: 'open', 'manual.status': 'queued', 'publish.status': 'failed' } });
  assert.equal((await listReports({ user: users.a, query: { view: 'queued' } })).body.items.some((r) => r.id === id), false);
  assert.equal((await listReports({ user: users.a, query: { view: 'publishing' } })).body.items.some((r) => r.id === id), true);
});

test('[T23] תיקון שכבר הוחל: מתנדב מאשר → נסגר "כבר תוקן" בלי שום כתיבה ל-GitHub', async (t) => {
  if (db.skip) return t.skip(db.skip);
  gh = new FakeGitHub({ repo: REPO, files: { [PATH]: FILE.replace(LINE, NEW) } });
  const id = await ingest('t23');
  const d = await detail(users.a, id);
  assert.equal(d.body.source.status, 'already_applied');
  assert.ok(d.body.report.labels.some((l) => l.text === 'נראה שכבר תוקן במקור'));
  const res = await claimAndApprove(users.a, id);
  assert.equal(res.body.result, 'already_fixed');
  await work(at(1));
  const r = await ErrorReport.findById(id).lean();
  assert.equal(r.state, 'closed_already_fixed');
  assert.equal(r.publish.status, 'skipped_already_fixed');
  assert.equal(writes(), 0);
});

test('[T26] בלי הרשאות: משתמש רגיל 403, בלי session 401, Origin זר 403; נתיב לא מורשה 400', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const id = await ingest('t26', {}, { proposed_text: '<img src=x onerror=alert(1)>', original_selection: null, selection_offset: null, context_before: '' });
  for (const body of [{ action: 'claim' }, { action: 'approve', generation: 1, revision: 1 }, { action: 'reject', generation: 1, reason: 'xxx' }]) {
    assert.equal((await act(users.plain, id, body)).status, 403);
  }
  assert.equal((await listReports({ user: users.plain })).status, 403);
  assert.equal((await detail(users.plain, id)).status, 403);

  const fn = async () => ({ status: 200, body: { ok: true } });
  const deps = { getSession: async () => null, connect: async () => {} };
  assert.equal((await handleCorrectionsRequest(new Request('http://site/api/corrections/reports'), fn, deps)).status, 401);
  const evil = new Request('http://site/api/corrections/reports/x/action', { method: 'POST', headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' } });
  assert.equal((await handleCorrectionsRequest(evil, fn, { ...deps, mutate: true })).status, 403);
  assert.equal(checkSameOrigin(new Request('http://site/x', { method: 'POST', headers: { origin: 'http://site' } })).ok, true);
  assert.equal(checkSameOrigin(new Request('http://site/x', { method: 'POST' })).ok, false);

  const c = await act(users.a, id, { action: 'claim' });
  assert.equal((await act(users.a, id, { action: 'preview_source', path: 'ToratEmetToOtzaria/ספרים/אוצריא/../../../.github/x.txt', lineIndex: 0 })).status, 400);
  assert.equal((await act(users.a, id, { action: 'edit_approve', generation: c.body.generation, revision: 1, baseLine: LINE, newLine: NEW, targetPath: '.github/workflows/deploy.yml', targetLineIndex: 0 })).status, 400);
  const d = await detail(users.a, id);
  assert.equal(d.body.report.proposals[0].proposedText, '<img src=x onerror=alert(1)>', 'נשמר כטקסט, לא מסונן ולא מבוצע');
  assert.equal(JSON.stringify(d.body).includes('a@example.org') || JSON.stringify(d.body).includes('senderEmail'), false, 'פרטי קשר לא נחשפים');
});

test('[T26] ממשק המתנדבים אינו משתמש ב-dangerouslySetInnerHTML', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const dirs = [path.join(root, 'app/library/corrections'), path.join(root, 'components/corrections')];
  const files = [];
  const walk = (d) => { for (const f of readdirSync(d)) { const p = path.join(d, f); if (statSync(p).isDirectory()) walk(p); else files.push(p); } };
  for (const d of dirs) walk(d);
  assert.ok(files.length > 0);
  for (const f of files) assert.equal(readFileSync(f, 'utf8').includes('dangerouslySetInnerHTML'), false, f);
});

test('העברה למטפל אחר, שחרור, ושליחה מחודשת לשירות רק כפעולה מפורשת', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const id = await ingest('re');
  const c = await act(users.a, id, { action: 'claim' });
  assert.equal((await act(users.a, id, { action: 'reassign', generation: c.body.generation, targetUserId: String(users.plain._id) })).body.error, 'target_not_authorized');
  const ra = await act(users.a, id, { action: 'reassign', generation: c.body.generation, targetUserId: String(users.b._id) });
  assert.equal(ra.status, 200);
  assert.equal(String((await ErrorReport.findById(id).lean()).manual.assignee), String(users.b._id));
  assert.equal((await act(users.b, id, { action: 'resubmit', generation: ra.body.generation })).body.error, 'service_disabled');
  const on = getCorrectionsConfig({ CORRECTIONS_VERIFY_ENABLED: '1', CORRECTIONS_VERIFY_URL: 'http://verify.test', CORRECTIONS_VERIFY_SECRET: 's' });
  const rs = await act(users.b, id, { action: 'resubmit', generation: ra.body.generation }, T0, on);
  assert.equal(rs.status, 200);
  const r = await ErrorReport.findById(id).lean();
  assert.equal(r.verification.status, 'queued');
  assert.equal(r.dispatch.verify, true);
  assert.equal(r.manual.status, 'none');
  const id2 = await ingest('rel');
  const c2 = await act(users.a, id2, { action: 'claim' });
  assert.equal((await act(users.b, id2, { action: 'release', generation: c2.body.generation })).status, 409);
  assert.equal((await act(users.a, id2, { action: 'release', generation: c2.body.generation })).status, 200);
  assert.equal((await ErrorReport.findById(id2).lean()).manual.status, 'released');
});

test('תפוגת שיוך: מתנדב אחר יכול לקחת אחרי שפג; המטפל הקודם לא יכול לאשר', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const id = await ingest('lease');
  const c = await act(users.a, id, { action: 'claim' }, T0);
  const later = at(CONFIG.manual.claimMinutes * 60 + 1);
  assert.equal((await act(users.b, id, { action: 'claim' }, later)).status, 200);
  assert.equal((await act(users.a, id, { action: 'approve', generation: c.body.generation, revision: 1 }, later)).status, 409);
});

test('התור מציג פנויים ואת דיווחי המשתמש, ומסתיר שיוך בתוקף של משתמש אחר', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const free = await ingest('queue-free');
  const mine = await ingest('queue-mine');
  const other = await ingest('queue-other');
  const publishing = await ingest('queue-publishing');
  await act(users.a, mine, { action: 'claim' }, T0);
  await act(users.b, other, { action: 'claim' }, T0);
  await act(users.a, publishing, { action: 'claim' }, T0);
  // הגנה גם מפני נתון לא עקבי/ישן: משויך אליי אך כבר בשלב פרסום לא שייך לתור הראשי.
  await ErrorReport.updateOne({ _id: publishing }, { $set: { 'publish.status': 'ready' } });

  const forA = await listReports({ user: users.a, query: { view: 'queued' }, now: T0 });
  assert.deepEqual(new Set(forA.body.items.map((i) => i.id)), new Set([free, mine]));
  const forB = await listReports({ user: users.b, query: { view: 'queued' }, now: T0 });
  assert.deepEqual(new Set(forB.body.items.map((i) => i.id)), new Set([free, other]));

  const afterExpiry = at(CONFIG.manual.claimMinutes * 60 + 1);
  const expired = await listReports({ user: users.a, query: { view: 'queued' }, now: afterExpiry });
  assert.deepEqual(new Set(expired.body.items.map((i) => i.id)), new Set([free, mine, other]));
});

test('mineCount: מה ש"בטיפולי" מציגה, בכל לשונית ובכל סינון, לכל משתמש בנפרד, ויורד אחרי סגירה', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const own = await ingest('count-own');
  const assigned = await ingest('count-assigned');
  await ingest('count-free');
  const c = await act(users.a, own, { action: 'claim' });
  assert.equal((await act(users.admin, assigned, { action: 'reassign', generation: await gen(assigned), targetUserId: String(users.a._id) })).status, 200);
  const count = async (user, query) => (await listReports({ user, query, now: T0 })).body.mineCount;
  assert.equal((await listReports({ user: users.a, query: { view: 'mine' }, now: T0 })).body.total, 2);
  for (const query of [{}, { view: 'mine' }, { view: 'closed' }, { view: 'queued', book: 'אין ספר כזה' }]) assert.equal(await count(users.a, query), 2, JSON.stringify(query));
  assert.equal(await count(users.b, {}), 0);
  assert.equal((await act(users.a, own, { action: 'close_manual', generation: c.body.generation })).status, 200);
  assert.equal(await count(users.a, {}), 1);
});

test('דיווח ישן נסתר עד ה-migration ומתריע בבריאות; אחריה בתור הידני וניתן לסגירה', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { migrateLegacyReports } = await import('./migrate.js');
  const { computeHealth } = await import('./health.js');
  await ErrorReport.collection.insertOne({
    reportId: 'legacy-1', senderEmail: 'x@example.org', subject: 's', bookTitle: 'ספר', currentRef: 'א', lineNumber: 1, selectedText: 't',
    errorDetails: 'e', contextText: 'c', filePath: 'f', sourceFolder: 'MoreBooks', libraryVersion: '20', status: 'pending', emailSent: true, createdAt: new Date(), updatedAt: new Date(),
  });
  assert.equal((await listReports({ user: users.a, query: { view: 'queued' } })).body.items.length, 0);
  assert.ok((await computeHealth({ config: CONFIG })).problems.includes('legacy_not_migrated'));
  await migrateLegacyReports({ apply: true });
  assert.ok(!(await computeHealth({ config: CONFIG })).problems.includes('legacy_not_migrated'));
  const list = await listReports({ user: users.a, query: { view: 'queued' } });
  assert.equal(list.body.items.length, 1);
  assert.equal(list.body.items[0].manual.handoffReason, 'legacy_report');
  const id = list.body.items[0].id;
  const c = await act(users.a, id, { action: 'claim' });
  assert.equal(c.status, 200);
  assert.equal((await act(users.a, id, { action: 'close_manual', generation: c.body.generation })).status, 200);
  const r = await ErrorReport.findById(id).lean();
  assert.equal(r.state, 'closed_manual');
  assert.equal(r.status, 'resolved');
  assert.equal(r.emailSent, true);
});

test('email_only (ספריא): לא בתור, לא ללקיחה, לא לבדיקה ולא לפרסום; ישן מסווג ב-migration באותו כלל', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const id = await ingest('sef', { source_folder: 'sefariaToOtzaria', source_hint: { source_folder: 'sefariaToOtzaria', library_relative_path: 'אוצריא/x.txt' } });
  await ingest('regular');
  assert.equal((await ErrorReport.findById(id).lean()).state, 'email_only');
  const queued = await listReports({ user: users.a, query: { view: 'queued' } });
  assert.deepEqual(queued.body.items.map((i) => i.state), ['open']);
  assert.equal((await act(users.a, id, { action: 'claim' })).status, 409, 'לא נכנס לתור הידני');
  await work(at(1));
  assert.equal(gh.calls.length, 0, 'לעולם לא מגיע ל-GitHub');
  assert.equal((await listReports({ user: users.a, query: { view: 'all' } })).body.total, 1, '"הכל" אינו כולל מייל-בלבד');

  const legacy = { senderEmail: 'x@example.org', subject: 's', bookTitle: 'ספר', currentRef: 'א', filePath: 'f', status: 'pending', createdAt: new Date('2025-01-01') };
  const { insertedIds } = await ErrorReport.collection.insertMany([{ ...legacy, reportId: 'lsef', sourceFolder: 'Sefaria' }, { ...legacy, reportId: 'lwiki', sourceFolder: 'wikiSource' }]);
  await (await import('./migrate.js')).migrateLegacyReports({ apply: true });
  const q2 = await listReports({ user: users.a, query: { view: 'queued' } });
  assert.ok(!q2.body.items.some((i) => i.id === String(insertedIds[0])), 'ספריא ישן אינו בתור');
  assert.ok(q2.body.items.some((i) => i.id === String(insertedIds[1])));
  assert.equal((await detail(users.a, String(insertedIds[0]))).body.report.state, 'email_only');
  assert.equal((await detail(users.a, String(insertedIds[1]))).body.report.state, 'open');
});

test('migration אידמפוטנטית: דיווחים ישנים לא נמחקים ושדותיהם נשמרים; ריצה שנייה לא משנה כלום', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { migrateLegacyReports } = await import('./migrate.js');
  const base = { senderEmail: 'x@example.org', subject: 's', bookTitle: 'ספר', currentRef: 'א', lineNumber: 1, selectedText: 't', errorDetails: 'e', contextText: 'c', filePath: 'f', sourceFolder: 'MoreBooks', emailSent: true, adminNotes: 'הערה', createdAt: new Date('2025-01-01'), updatedAt: new Date('2025-01-01') };
  await ErrorReport.collection.insertMany([
    { ...base, reportId: 'l1', status: 'pending' },
    { ...base, reportId: 'l2', status: 'in_progress' },
    { ...base, reportId: 'l3', status: 'resolved' },
    { ...base, reportId: 'l4', status: 'rejected' },
    { ...base, reportId: 'l5', status: 'pending', sourceFolder: 'sefariaToOtzaria' },
  ]);
  const newId = await ingest('new-after');
  const dry = await migrateLegacyReports({ apply: false });
  assert.equal(dry.matched, 5);
  assert.equal(dry.modified, 0);
  const first = await migrateLegacyReports({ apply: true });
  assert.equal(first.modified, 5);
  const second = await migrateLegacyReports({ apply: true });
  assert.equal(second.matched, 0);
  const docs = await ErrorReport.find({ reportId: { $in: ['l1', 'l2', 'l3', 'l4'] } }).sort({ reportId: 1 }).lean();
  assert.deepEqual(docs.map((d) => d.state), ['open', 'open', 'closed_manual', 'closed_rejected']);
  assert.deepEqual(docs.map((d) => d.status), ['pending', 'in_progress', 'resolved', 'rejected']);
  assert.ok(docs.every((d) => d.adminNotes === 'הערה' && d.emailSent === true));
  assert.equal(docs[0].manual.handoffReason, 'legacy_report');
  assert.equal(new Date(docs[0].manual.queuedAt).toISOString(), '2025-01-01T00:00:00.000Z');
  assert.equal((await ErrorReport.findById(newId).lean()).manual.handoffReason, 'service_disabled', 'דיווח חדש לא נגע');
  const sef = await ErrorReport.findOne({ reportId: 'l5' }).lean();
  assert.equal(sef.state, 'email_only', 'ישן שהמייל שלו לא הגיע לאוצריא — לא לתור הידני');
  assert.equal(sef.manual.status, 'none');
  assert.equal(await ErrorReport.countDocuments({}), 6);
});

test('[T3] אישור הצעה שמוחקת את כל תוכן השורה (new_line="") → חבילה נשמרת והשורה מתרוקנת ב-PR', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const id = await ingest('del-line', {}, { original_selection: null, selection_offset: null, proposed_text: '', context_before: '' });
  const res = await claimAndApprove(users.a, id);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal((await ChangePackage.findOne({}).lean()).newLine, '');
  await work(at(1));
  const r = await ErrorReport.findById(id).lean();
  assert.equal(r.publish.status, 'pr_opened');
  assert.equal(gh.readFile(r.publish.branch, PATH), FILE.replace(LINE, ''));
});

test('העברה למטפל אינה משייכת דיווח שאישורו ממתין לפרסום (לא מפרסמים דיווח ששויך למטפל)', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const id = await ingest('reassign-ready');
  assert.equal((await claimAndApprove(users.a, id)).status, 200);
  const res = await act(users.admin, id, { action: 'reassign', generation: await gen(id), targetUserId: String(users.b._id) });
  assert.equal(res.status, 409);
  const r = await ErrorReport.findById(id).lean();
  assert.equal(r.manual.status, 'none');
  assert.equal(r.publish.status, 'ready');
});

test('דיווח שאושר אינו נלקח (מונע PR כפול); דחייה לפני פרסום מבטלת את הפרסום', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const id = await ingest('locked-ready');
  assert.equal((await claimAndApprove(users.a, id)).status, 200);
  const claim = await act(users.b, id, { action: 'claim' });
  assert.equal(claim.status, 409);
  assert.equal(claim.body.error, 'approved_locked');
  let r = await ErrorReport.findById(id).lean();
  assert.equal(r.publish.status, 'ready', 'האישור לא נפסל');
  assert.equal(r.manual.status, 'none');

  assert.equal((await act(users.b, id, { action: 'reject_approved', generation: r.workflowGeneration, reason: '' })).body.error, 'reason_required');
  const rej = await act(users.b, id, { action: 'reject_approved', generation: r.workflowGeneration, reason: 'האישור שגוי' });
  assert.equal(rej.status, 200, JSON.stringify(rej.body));
  assert.equal(rej.body.prNumber, null);
  r = await ErrorReport.findById(id).lean();
  assert.equal(r.state, 'closed_rejected');
  assert.equal(r.dispatch.publish, false);
  await work(at(1));
  assert.equal(writes(), 0, 'הפרסום בוטל — אין כתיבה ל-GitHub');
});

test('דחיית דיווח עם PR פתוח סוגרת את ה-PR עם הסיבה; הלקיחה חסומה גם כאן', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const id = await ingest('locked-pr');
  assert.equal((await claimAndApprove(users.a, id)).status, 200);
  await work(at(1));
  let r = await ErrorReport.findById(id).lean();
  assert.equal(r.publish.status, 'pr_opened');
  assert.equal((await act(users.b, id, { action: 'claim' })).body.error, 'approved_locked');
  assert.equal((await act(users.b, id, { action: 'approve', generation: r.workflowGeneration, revision: 1 })).body.error, 'claim_required');

  const rej = await act(users.b, id, { action: 'reject_approved', generation: r.workflowGeneration, reason: 'נוסח שגוי' });
  assert.equal(rej.status, 200, JSON.stringify(rej.body));
  assert.equal(rej.body.prClosed, true);
  const pr = gh.pulls[r.publish.prNumber - 1];
  assert.equal(pr.state, 'closed');
  assert.ok(gh.issueComments.some((c) => c.number === r.publish.prNumber && c.body.includes('נוסח שגוי')), 'הערה עם הסיבה');
  r = await ErrorReport.findById(id).lean();
  assert.equal(r.state, 'closed_rejected');
  assert.equal(r.publish.lastError, 'pr_closed_by_rejection');
});

test('שיוך שפג חוזר לתצוגת התור הממתין (לא נעלם מהרשימה)', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const id = await ingest('expired-claim');
  assert.equal((await act(users.a, id, { action: 'claim' })).status, 200);
  const during = await listReports({ user: users.b, query: { view: 'queued' }, now: at(60) });
  assert.equal(during.body.total, 0);
  const later = at(CONFIG.manual.claimMinutes * 60 + 1);
  const expired = await listReports({ user: users.b, query: { view: 'queued' }, now: later });
  assert.deepEqual(expired.body.items.map((i) => i.id), [id]);
});

test('אישור מתנדב מריץ אצווה פעם אחת; לקיחה לא; כשל בהרצה אינו משנה את התשובה', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const scheduled = [];
  const withSchedule = (schedule) => (user, id, body) =>
    runReportAction({ user, id, body, config: CONFIG, deps: { githubFetch: gh.fetch, schedule }, now: T0 });
  const actS = withSchedule((work) => scheduled.push(work));
  const id = await ingest('trg-approve');
  const c = await actS(users.a, id, { action: 'claim' });
  assert.equal(c.status, 200);
  assert.equal(scheduled.length, 0, 'לקיחה אינה יוצרת עבודה');
  const d = await detail(users.a, id);
  const ap = await actS(users.a, id, { action: 'approve', generation: c.body.generation, revision: d.body.report.currentRevision, seenBlobSha: d.body.source?.blobSha });
  assert.equal(ap.status, 200, JSON.stringify(ap.body));
  assert.equal(scheduled.length, 1);
  assert.equal((await ErrorReport.findById(id).lean()).dispatch.publish, true);

  const id2 = await ingest('trg-approve-2');
  const boom = withSchedule(() => { throw new Error('boom'); });
  const c2 = await boom(users.a, id2, { action: 'claim' });
  const d2 = await detail(users.a, id2);
  const ap2 = await boom(users.a, id2, { action: 'approve', generation: c2.body.generation, revision: d2.body.report.currentRevision, seenBlobSha: d2.body.source?.blobSha });
  assert.equal(ap2.status, 200, JSON.stringify(ap2.body));
  assert.equal((await ErrorReport.findById(id2).lean()).publish.status, 'ready');
});

test('מיון לפי גרסת ספרייה (ברירת מחדל): גרסה חדשה קודם, מספרית, בלי גרסה בסוף; מיון לפי תאריך לפי בקשה', async (t) => {
  if (db.skip) return t.skip(db.skip);
  // שם ספר שונה לכל דיווח — שלא ייחשבו כפילות
  const v = (title, ver, build) => ({ book_title: title, library_version: ver, location: { line_index: 2, library_build_id: build } });
  await ingest('ver-27', v('ספר א', '27', '27'));
  await ingest('ver-100', v('ספר ב', '100', '100'));
  await ingest('ver-none', v('ספר ג', 'unknown', null));
  await ingest('ver-27b', v('ספר ד', '27', '27'));
  // גרסה ענקית מקלט ציבורי לא מפילה את המיון ($toDouble היה זורק Out of range)
  await ingest('ver-huge', v('ספר ה', '1'.repeat(400), null));
  const order = (sort) => listReports({ user: users.a, query: { view: 'queued', sort } }).then((r) => r.body.items.map((i) => `${i.bookTitle}|${i.libraryVersion}`));
  const byVersion = await order(undefined);
  assert.deepEqual(byVersion.map((x) => x.split('|')[1]), ['1'.repeat(400), '100', '27', '27', 'null'], '100 לפני 27 (מספרי, לא מילוני); בלי גרסה בסוף');
  assert.deepEqual(await order('version'), byVersion);
  const newest = await order('newest');
  assert.equal(newest.length, 5);
  assert.deepEqual(await order('oldest'), [...newest].reverse());
});

test('סינון לפי ספר (חלק מהשם, בלי פרשנות regex) ואפשרויות לתפריטים בלי מייל-בלבד', async (t) => {
  if (db.skip) return t.skip(db.skip);
  await ingest('b1');
  await ingest('b2', { book_title: 'כתר ראש (גר"א)' });
  await ingest('sef', { source_folder: 'sefariaToOtzaria', book_title: 'ספר מספריא', source_hint: { source_folder: 'sefariaToOtzaria', library_relative_path: 'אוצריא/x.txt' } });
  const byBook = (book) => listReports({ user: users.a, query: { view: 'queued', book } }).then((r) => r.body.items.map((i) => i.bookTitle));
  assert.deepEqual(await byBook('כתר'), ['כתר ראש (גר"א)']);
  assert.deepEqual(await byBook('(גר"א)'), ['כתר ראש (גר"א)'], 'סוגריים כטקסט ולא כ-regex');
  assert.deepEqual(await byBook('.*'), []);
  const hiding = (hideBooks, book) => listReports({ user: users.a, query: { view: 'queued', hideBooks, book } }).then((r) => r.body.items.map((i) => i.bookTitle).sort());
  assert.deepEqual(await hiding(JSON.stringify(['בראשית'])), ['כתר ראש (גר"א)'], 'ספר מוסתר אינו ברשימה');
  assert.deepEqual(await hiding(JSON.stringify(['כתר ראש (גר"א)']), 'כתר'), [], 'הסתרה משולבת עם סינון לפי שם');
  assert.deepEqual(await hiding('not-json'), ['בראשית', 'כתר ראש (גר"א)'], 'קלט פגום — בלי הסתרה');
  const opts = await listFilterOptions({ user: users.a });
  assert.deepEqual(opts.body.sourceFolders, ['ToratEmetToOtzaria']);
  assert.deepEqual(opts.body.books, ['בראשית', 'כתר ראש (גר"א)']);
  assert.equal((await listFilterOptions({ user: users.plain })).status, 403);
});

test('[D2] שורה שאותרה לפי התוכן בלי תגיות: אישור מתנדב כותב את השינוי על השורה שבקובץ ושומר את תגיות הקובץ', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const REPORTED = 'ויאמר אלהים <sup class="footnote-marker">1</sup> יהי אור ויהי אור בעולם הזה כולו';
  const PROPOSED = 'ויאמר אלקים <sup class="footnote-marker">1</sup> יהי אור ויהי אור בעולם הזה כולו';
  const IN_FILE = 'ויאמר אלהים <sup>1</sup> יהי אור ויהי אור בעולם הזה כולו';
  const WRITTEN = 'ויאמר אלקים <sup>1</sup> יהי אור ויהי אור בעולם הזה כולו';
  gh = new FakeGitHub({ repo: REPO, files: { [PATH]: `<h1>בראשית</h1>\nפסקה ראשונה בספר הבדיקה הזה\n${IN_FILE}\nפסקה אחרונה בספר הבדיקה הזה\n` } });
  const id = await ingest('d2-tags-approve', {}, { original_line: REPORTED, original_selection: null, selection_offset: null, proposed_text: PROPOSED, context_before: '', context_after: '' });
  const d = await detail(users.a, id);
  assert.equal(d.body.source.status, 'relocated');
  assert.equal(d.body.source.matchBasis, 'tags');
  assert.equal(d.body.source.rebasedNewLine, WRITTEN);
  const res = await claimAndApprove(users.a, id);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const pkg = await ChangePackage.findOne({ report: id }).lean();
  assert.equal(pkg.originalLine, IN_FILE);
  assert.equal(pkg.newLine, WRITTEN);
  await work(at(1));
  const r = await ErrorReport.findById(id).lean();
  assert.equal(gh.readFile(r.publish.branch, PATH).split('\n')[2], WRITTEN);
});
