/**
 * אישור של השירות שנפסל בהתנגשות פרסום (בדרך כלל דיווח אחר על אותה שורה שפורסם קודם): השורה מאותרת מחדש והדיווח חוזר
 * לשירות, ולא לאדם; רק כשהאיתור לא ודאי, או בפעם השנייה, או באישור של מתנדב — ידני כמו קודם. הרצה: npm test
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import ErrorReport from '../../models/ErrorReport.js';
import ChangePackage from '../../models/ChangePackage.js';
import CorrectionEvent from '../../models/CorrectionEvent.js';
import { handleReportingErrorsPost } from './reporting-handler.js';
import { getCorrectionsConfig } from './config.js';
import { MAX_CONFLICT_RESUBMITS, runWorkerBatch } from './worker.js';
import { FakeGitHub } from './testing/fake-github.js';
import { createMockVerifyFetch, buildMockDecision } from './testing/mock-verify.js';
import { startMongo } from './testing/mongo.js';

let db;
before(async () => { db = await startMongo(); });
after(async () => { if (!db.skip) await db.stop(); });
beforeEach(async () => { if (!db.skip) await db.reset(); });

const REPO = 'Otzaria/otzaria-library';
const PATH = 'ToratEmetToOtzaria/ספרים/אוצריא/תנך/תורה/בראשית.txt';
const LINE = 'ויאמר רבי שמעון בן יוחאי כי השגיאה הראשונה כאן והטעות השנייה גם כן בתוך הפסקה הארוכה הזאת שיש בה מילים רבות מאד ועוד';
const FIX1 = ['השגיאה', 'השגחה'];
const FIX2 = ['והטעות', 'והטעם'];
const BOTH = LINE.replace(...FIX1).replace(...FIX2);
const FILE = `<h1>בראשית</h1>\n\n${LINE}\nסוף\n`;

const ENV = {
  CORRECTIONS_VERIFY_ENABLED: '1', CORRECTIONS_VERIFY_URL: 'http://verify.test', CORRECTIONS_VERIFY_SECRET: 'sec', DICTA_LIBRARY_GITHUB_TOKEN: 't',
  CORRECTIONS_VERIFY_AUTHORITY: 'technical_and_content', CORRECTIONS_VERIFY_REQUESTED_SCOPE: 'technical_and_content',
};
const DIRECT = getCorrectionsConfig(ENV, { publishMode: 'direct', autoPublish: true });
const T0 = new Date('2026-09-15T10:00:00Z');
const at = (sec) => new Date(T0.getTime() + sec * 1000);

async function ingest(id, [sel, proposed], line = LINE) {
  const start = line.indexOf(sel);
  const body = {
    schema_version: 2, report_id: id, report_kind: 'text_correction', book_title: 'בראשית', current_ref: 'בראשית א', line_number: 3,
    selected_text: sel, error_details: 'שם', context_text: '', file_path: 'אוצריא/תנך/תורה/בראשית.txt', source_folder: 'ToratEmetToOtzaria',
    library_version: '27', location: { line_index: 2, library_build_id: '27' },
    source_hint: { source_folder: 'ToratEmetToOtzaria', library_relative_path: 'אוצריא/תנך/תורה/בראשית.txt' },
    correction: {
      original_line: line, original_selection: sel, selection_offset: { unit: 'utf16_code_units', start, end: start + sel.length },
      proposed_text: proposed, context_before: line.slice(0, start), context_after: line.slice(start + sel.length),
    },
  };
  const res = await handleReportingErrorsPost(new Request('http://x/api/reportingerrors', { method: 'POST', body: JSON.stringify(body) }), {
    connectDB: async () => {}, config: DIRECT, rateLimit: () => true, notify: async () => ({ emailSent: false, duplicate: false }),
  });
  assert.equal(res.status, 200);
  return String((await ErrorReport.findOne({ reportId: id }).lean())._id);
}

// השירות המדומה מאשר, ומחיל את ההצעה על השורה הנוכחית שנשלחה אליו (כמו השירות האמיתי בשורה שנערכה: rebased).
// onEdited — שדות נוספים בתשובה רק כשהשורה הנוכחית שונה משורת הדיווח.
const approveOnCurrent = (onEdited = {}) => createMockVerifyFetch((call) => {
  const p = call.body.proposal;
  const cur = call.body.source.current_line;
  const newLine = cur.replace(p.original_selection, p.proposed_text);
  return { status: 200, body: { ...buildMockDecision(call.body, { scope: 'technical_and_content', newLine }), ...(cur === LINE ? {} : onEdited) } };
});
const run = (gh, verify, now, config = DIRECT) => runWorkerBatch({ config, workerId: 'w', deps: { random: () => 0, githubFetch: gh.fetch, verifyFetch: verify }, now });
const load = (id) => ErrorReport.findById(id).lean();
const events = async (id, type) => CorrectionEvent.find({ report: id, type }).lean();

/** שני דיווחים על אותה שורה מאושרים יחד; הראשון מתפרסם ישירות, והשני נתקל בשורה שהשתנתה. */
async function siblings(gh, verify) {
  const a = await ingest('sib-a', FIX1);
  const b = await ingest('sib-b', FIX2);
  await run(gh, verify, T0);
  assert.deepEqual([(await load(a)).publish.status, (await load(b)).publish.status], ['ready', 'ready']);
  await run(gh, verify, at(5));
  const [ra, rb] = [await load(a), await load(b)];
  const [first, second] = ra.publish.status === 'committed' ? [ra, rb] : [rb, ra];
  assert.equal(first.publish.status, 'committed', 'אחד מהשניים נכתב ישירות');
  return { first, second };
}

test('אחות באותה שורה פורסמה: האישור שנפסל חוזר לשירות (לא לאדם), ואחרי אישור חדש — PR בשורה הנוכחית', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const gh = new FakeGitHub({ repo: REPO, files: { [PATH]: FILE } });
  const verify = approveOnCurrent();
  const { first, second } = await siblings(gh, verify);
  let s = await load(second._id);
  assert.equal(s.manual.status, 'none', 'לא בתור הידני');
  assert.equal(s.manual.handoffReason ?? null, null);
  assert.equal(s.verification.status, 'queued');
  assert.equal(s.approval.authority, 'none');
  assert.equal(s.publish.conflictResubmits, 1);
  const [ev] = await events(second._id, 'resubmitted_to_service');
  assert.equal(s.workflowGeneration, ev.data.fromGeneration + 1);
  assert.equal(ev.data.reason, 'publish_conflict_relocated');
  assert.equal(ev.data.matchBasis, 'rebased');
  assert.equal((await events(second._id, 'publish_conflict'))[0].data.resubmitted, true);

  const callsBefore = verify.calls.length;
  await run(gh, verify, at(10));
  assert.equal(verify.calls.length, callsBefore + 1, 'בקשת בדיקה חדשה אחת');
  assert.equal(verify.calls.at(-1).body.source.current_line, gh.readFile('main', PATH).split('\n')[2], 'השירות קיבל את השורה הנוכחית');
  s = await load(second._id);
  assert.equal(s.approval.authority, 'service');
  assert.equal(s.resolvedSource.matchBasis, 'rebased');
  assert.equal((await ChangePackage.findOne({ changeId: s.publish.changeId }).lean()).publishMode, 'pr', 'שורה שנערכה → PR בלבד, גם במצב direct');
  await run(gh, verify, at(15));
  s = await load(second._id);
  assert.equal(s.publish.status, 'pr_opened');
  assert.equal(gh.readFile(s.publish.branch, PATH), FILE.replace(LINE, BOTH), 'שני התיקונים, בלי לדרוס את הראשון');
  assert.equal(gh.readFile('main', PATH).split('\n')[2], first.reportId === 'sib-a' ? LINE.replace(...FIX1) : LINE.replace(...FIX2), 'main לא השתנה מעבר לראשון');
});

test('כלל בניסיון בשורה שהשתנתה: גם אחרי החזרה לשירות — PR בלבד', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const gh = new FakeGitHub({ repo: REPO, files: { [PATH]: FILE } });
  const verify = approveOnCurrent({ trial_rule: 'approve_lexical_ocr' });
  const { second } = await siblings(gh, verify);
  await run(gh, verify, at(10));
  const s = await load(second._id);
  const pkg = await ChangePackage.findOne({ changeId: s.publish.changeId }).lean();
  assert.deepEqual([pkg.publishMode, pkg.trialRule], ['pr', 'approve_lexical_ocr']);
  await run(gh, verify, at(15));
  assert.equal((await load(second._id)).publish.status, 'pr_opened');
});

test('התנגשות נוספת אחרי החזרה לשירות → שוב לשירות, עד MAX_CONFLICT_RESUBMITS; אחרי זה — ידני', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const gh = new FakeGitHub({ repo: REPO, files: { [PATH]: FILE } });
  const verify = approveOnCurrent();
  const { second } = await siblings(gh, verify);
  await run(gh, verify, at(10));
  assert.equal((await load(second._id)).publish.status, 'ready');
  const edit = (from, to) => gh.pushExternal('main', { [PATH]: gh.readFile('main', PATH).replace(from, to) });
  edit('מילים רבות', 'תיבות רבות');
  await run(gh, verify, at(15));
  let s = await load(second._id);
  assert.deepEqual([s.manual.status, s.publish.conflictResubmits, s.publish.conflictReason], ['none', 2, null], 'חזר לשירות, בלי תווית התנגשות');
  await run(gh, verify, at(20));
  assert.equal((await load(second._id)).publish.status, 'ready');
  await ErrorReport.updateOne({ _id: second._id }, { $set: { 'publish.conflictResubmits': MAX_CONFLICT_RESUBMITS } });
  edit('תיבות רבות', 'מילין רבות');
  const callsBefore = verify.calls.length;
  await run(gh, verify, at(25));
  s = await load(second._id);
  assert.deepEqual([s.manual.status, s.manual.handoffReason, s.approval.authority], ['queued', 'source_changed_after_approval', 'none']);
  await run(gh, verify, at(30));
  assert.equal(verify.calls.length, callsBefore, 'לא נשלח שוב לשירות');
});

test('השורה לא אותרה ביחידות אחרי ההתנגשות → ידני כמו קודם, בלי בקשה לשירות', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const gh = new FakeGitHub({ repo: REPO, files: { [PATH]: FILE } });
  const verify = approveOnCurrent();
  const id = await ingest('amb', FIX1);
  await run(gh, verify, T0);
  assert.equal((await load(id)).publish.status, 'ready');
  // השורה נערכה ושוכפלה: הטעות בהקשרה בשתי שורות — אין איתור ודאי
  const edited = LINE.replace('מילים רבות', 'תיבות רבות');
  gh.pushExternal('main', { [PATH]: `<h1>בראשית</h1>\n\n${edited}\n${edited}\nסוף\n` });
  const callsBefore = verify.calls.length;
  await run(gh, verify, at(5));
  const s = await load(id);
  assert.equal(s.manual.handoffReason, 'source_changed_after_approval');
  assert.equal(s.publish.conflictResubmits ?? null, null);
  assert.equal(verify.calls.length, callsBefore);
  assert.equal((await events(id, 'resubmitted_to_service')).length, 0);
});
