/**
 * תרחיש בדיקה משותף לדיווחים שמתנדב אישר וה-PR שלהם נסגר בלי מיזוג (migration וסקריפט failed-publish):
 * קליטה דרך ה-API, אישור מתנדב, PR מה-worker, סגירה בידי מנהל הספרייה (עם הערה) והעברה לתור הידני — כמו בייצור.
 * לבדיקות בלבד.
 */
import assert from 'node:assert/strict';
import ErrorReport from '../../../models/ErrorReport.js';
import User from '../../../models/User.js';
import { handleReportingErrorsPost } from '../reporting-handler.js';
import { getCorrectionsConfig } from '../config.js';
import { runWorkerBatch } from '../worker.js';
import { claimReport, approveReport, getReportDetail } from '../volunteer.js';
import { applyClosedPrAction } from '../closed-pr.js';
import { CLOSED_PR_ACTION } from '../absorption.js';
import { WORKER_ACTOR } from '../store.js';
import { FakeGitHub } from './fake-github.js';

export const REPO = 'Otzaria/otzaria-library';
export const PATH = 'ToratEmetToOtzaria/ספרים/אוצריא/תנך/תורה/בראשית.txt';
export const H1 = '<h1>בראשית</h1>';
// שורות ארוכות ושונות זו מזו: העיגון לשכנים (שתי שורות מכל צד) והאיתור של האתר עובדים עליהן כמו בספר אמיתי.
export const LINES = [
  '(א) בתחלה נברא העולם בחסד ובאמת לשמש מקום מנוחה לכל',
  '(ב) הארץ היתה שוממה וריקה וחשכה כיסתה תהומות עמוקים',
  '(ג) ציוה הבורא שיופיע אור גדול ויאיר לכל היצורים בעולמו',
  '(ד) ראה המלך כי הדבר נאה ויפריד בין יום ללילה כראוי',
  '(ה) קרא שם לזמן החם קיץ ולזמן הקר חורף תמיד לדורות',
  '(ו) נעשה רקיע מבדיל בין מים עליונים לתחתונים באמצע',
  '(ז) צמחו עשבים ופירות מכל המינים על פני השדה הפורה',
  '(ח) נתלו מאורות בשמים לסימני מועדים ושנים וחדשים רבים',
];
export const fixed = (line) => `${line} [תוקן]`;
export const fileOf = (lines, title = H1) => [title, '', ...lines, 'סוף', ''].join('\r\n');
/** השורות אחרי התיקונים בשורות indexes. */
export const withFixes = (indexes, lines = LINES) => lines.map((l, i) => (indexes.includes(i) ? fixed(l) : l));

export const CONFIG = getCorrectionsConfig({ DICTA_LIBRARY_GITHUB_TOKEN: 't' }, { publishMode: 'pr' });
export const T0 = new Date('2026-09-15T10:00:00Z');
export const DAY = 86_400;
export const at = (sec) => new Date(T0.getTime() + sec * 1000);

/**
 * @param {{config?:object, files?:object}} [opts]
 * @returns {Promise<object>} gh, users, ingest, approve, closeByMaintainer, toManual, failedReport, load
 */
export async function createClosedPrScenario({ config = CONFIG, files = { [PATH]: fileOf(LINES) } } = {}) {
  const gh = new FakeGitHub({ repo: REPO, files });
  const users = {
    a: await User.create({ name: 'מתנדב א', email: 'a@example.org', password: 'x', isCorrectionsVolunteer: true }),
    b: await User.create({ name: 'מתנדב ב', email: 'b@example.org', password: 'x', isCorrectionsVolunteer: true }),
  };
  const load = (id) => ErrorReport.findById(id).lean();

  /** דיווח הצעת-תיקון על שורה שלמה i (מדווח עם כתובת אמיתית — מייל תודה היה נשלח אילו מישהו קרא לו). */
  async function ingest(reportId, i, { proposed = fixed(LINES[i]), path = PATH, email = 'reporter@example.org' } = {}) {
    const rel = `אוצריא/${path.split('/ספרים/אוצריא/')[1]}`;
    const body = {
      schema_version: 2, report_id: reportId, report_kind: 'text_correction', book_title: 'בראשית', current_ref: `בראשית ${i}`, line_number: i + 3,
      selected_text: 'בראשית', error_details: 'שם', context_text: '', file_path: rel, source_folder: 'ToratEmetToOtzaria',
      library_version: '27', location: { line_index: i + 2, library_build_id: '27' }, sender_email: email,
      source_hint: { source_folder: 'ToratEmetToOtzaria', library_relative_path: rel },
      correction: { original_line: LINES[i], original_selection: null, selection_offset: null, proposed_text: proposed, context_before: '', context_after: '' },
    };
    const res = await handleReportingErrorsPost(new Request('http://x/api/reportingerrors', { method: 'POST', body: JSON.stringify(body) }), {
      connectDB: async () => {}, config, rateLimit: () => true, notify: async () => ({ emailSent: false, duplicate: false }),
    });
    assert.equal(res.status, 200);
    const r = await ErrorReport.findOne({ reportId }).lean();
    // כתובת אמיתית של מדווח: מייל תודה היה יוצא אליו, אילו משהו בדרך היה קורא ל-reporter-thanks
    assert.equal(r.senderEmail, email);
    return String(r._id);
  }

  /** ה-worker של האתר (פרסום, מעקב PR). */
  const work = (now) => runWorkerBatch({ config, workerId: 'w', deps: { githubFetch: gh.fetch, random: () => 0 }, now });

  /**
   * מתנדב לוקח ומאשר בפונקציות של האתר (לא דרך actions.js — בלי מייל תודה), וה-worker מפרסם (PR, או כשל כש-GitHub נכשל).
   * publish=false — בלי ה-worker (האישור ממתין לפרסום).
   */
  async function approve(id, { user = users.a, now = T0, publish = true, expect = 'pr_opened' } = {}) {
    const c = await claimReport({ user, id, config, now });
    assert.equal(c.status, 200, JSON.stringify(c.body));
    const d = await getReportDetail({ user, id, config, deps: { githubFetch: gh.fetch } });
    const ap = await approveReport({ user, id, generation: c.body.generation, revision: d.body.report.currentRevision, seenBlobSha: d.body.source?.blobSha, config, deps: { githubFetch: gh.fetch }, now });
    assert.equal(ap.status, 200, JSON.stringify(ap.body));
    if (publish) await work(new Date(now.getTime() + 1000));
    const r = await load(id);
    if (publish && expect) assert.equal(r.publish.status, expect);
    return r;
  }

  /**
   * מנהל הספרייה סוגר את ה-PR עם הערה, ומעקב ה-PR מעביר לתור הידני (המקור השתנה / לא נקלט) — עם הערת הסגירה
   * ותוצאת הבדיקה מול main, כמו שה-migration של 27.11 השאיר אותם.
   */
  async function closeByMaintainer(id, { note = null, action = CLOSED_PR_ACTION.HANDOFF_CHANGED, now = at(DAY) } = {}) {
    const r = await load(id);
    gh.closePull(r.publish.prNumber, { comment: note, at: now });
    const comment = note ? { body: note, at: now } : null;
    const verdict = { outcome: 'changed', detail: 'unlocated_crowded_work', lineIndex: null, anchored: true, path: PATH, mainSha: gh.headSha('main'), blobSha: gh.fileSha('main', PATH) };
    const res = await applyClosedPrAction(r, action, verdict, { now, closedAt: now, graceSeconds: 0, actor: WORKER_ACTOR, comment });
    assert.equal(res, 'handoff');
    return load(id);
  }

  return { gh, users, load, ingest, approve, closeByMaintainer, work, config };
}
