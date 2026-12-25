/** מצב דיווחים לתוכנה (POST /api/app-reports/status). MongoDB אמיתי. */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import AppReport from '../../models/AppReport.js';
import { startMongo } from '../corrections/testing/mongo.js';
import { handleAppReportStatusPost, MAX_STATUS_REPORTS } from './status-handler.js';

let db;
before(async () => { db = await startMongo(); });
after(async () => { if (!db.skip) await db.stop(); });
beforeEach(async () => { if (!db.skip) await db.reset(); });

const deps = { rateLimit: () => true, connectDB: async () => {} };
const post = (body, over = {}) => handleAppReportStatusPost(new Request('http://localhost/api/app-reports/status', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body),
}), { ...deps, ...over });

const save = (reportId, over = {}) => AppReport.create({
  reportId, type: 'bug', trigger: 'manual', title: 'כותרת פרטית', description: 'תיאור פרטי',
  reporterEmail: 'reporter@example.com', contentHash: reportId, ...over,
});
const url = (n) => `https://github.com/Otzaria/otzaria/issues/${n}`;

test('מחזיר רק את מצב ה-issue של כל דיווח מוכר', async (t) => {
  if (db.skip) return t.skip(db.skip);
  await save('waiting');
  await save('opened', { issuePending: false, issueNumber: 7, issueUrl: url(7), triage: { state: 'opened' } });
  await save('linked', { issuePending: false, issueNumber: 8, issueUrl: url(8), mergedIntoExisting: true, triage: { state: 'held' } });
  await save('closed', { issuePending: false, triage: { state: 'held' } });
  await save('asked', { issuePending: false, triage: { state: 'held', awaitingReply: true } });

  const res = await post({ reportIds: ['waiting', 'opened', 'linked', 'closed', 'asked', 'unknown'] });
  assert.equal(res.status, 200);
  const none = { issueNumber: null, issueUrl: null, merged: false };
  const { reports } = await res.json();
  assert.deepEqual(reports.sort((a, b) => a.reportId.localeCompare(b.reportId)), [
    { reportId: 'asked', issuePending: true, ...none },
    { reportId: 'closed', issuePending: false, ...none },
    { reportId: 'linked', issuePending: false, issueNumber: 8, issueUrl: url(8), merged: true },
    { reportId: 'opened', issuePending: false, issueNumber: 7, issueUrl: url(7), merged: false },
    { reportId: 'waiting', issuePending: true, ...none },
  ]);
});

test('קלט לא תקין נדחה לפני הגישה למסד', async () => {
  const noDb = { connectDB: async () => { throw new Error('unexpected'); } };
  const many = Array.from({ length: MAX_STATUS_REPORTS + 1 }, (_, i) => `id-${i}`);
  for (const reportIds of [undefined, 'id', [], many, [{ $ne: null }], ['a b'], [1]]) {
    assert.equal((await post({ reportIds }, noDb)).status, 422, JSON.stringify(reportIds)?.slice(0, 40));
  }
  assert.equal((await post('null', noDb)).status, 422);
  assert.equal((await post('{', noDb)).status, 400);
  assert.equal((await post({ reportIds: ['x'.repeat(20000)] }, noDb)).status, 413);
  assert.equal((await post({ reportIds: ['a'] }, { ...noDb, rateLimit: () => false })).status, 429);
});

test('כשל במסד מוחזר כ-500 בלי פרטים', async () => {
  const res = await post({ reportIds: ['a'] }, { connectDB: async () => { throw new Error('secret'); } });
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: 'Failed to load status' });
});
