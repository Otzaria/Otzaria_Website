/**
 * ניקוי צרופות לפי שעון מבוקר: ההחלטה על מחיקה תלויה רק בשעון שמוזרק לקוד (`now` / `clock`) ובמועד הסגירה,
 * לא בתאריך של המחשב ולא בתאריך קבוע שנבחר בעת כתיבת הבדיקה. הבדיקה מזיזה גם את השעון האמיתי של התהליך
 * (node:test mock של Date) לשנים רחוקות, ומוודאת שהתוצאה זהה. מדיניות השמירה (PAYLOAD_RETENTION_MS) נקראת מהקוד האמיתי.
 */
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import AppReport from '../../models/AppReport.js';
import { startMongo } from '../corrections/testing/mongo.js';
import { saveFileToGridFS } from '../gridfs-service.js';
import { cleanupClosedReportPayloads, PAYLOAD_RETENTION_MS } from './retention.js';
import { createTestClock } from './testing/test-clock.js';

let db;
before(async () => { db = await startMongo(); });
after(async () => { if (!db.skip) await db.stop(); });
beforeEach(async () => {
  if (db.skip) return;
  await db.reset();
  await mongoose.connection.db.collection('uploads.files').deleteMany({});
  await mongoose.connection.db.collection('uploads.chunks').deleteMany({});
});

test('createTestClock: עותק חדש בכל קריאה, והזזה ידנית בלבד', () => {
  const clock = createTestClock('2030-01-01T00:00:00.000Z');
  const first = clock.now();
  first.setTime(0);
  assert.equal(clock.now().toISOString(), '2030-01-01T00:00:00.000Z');
  clock.advance(PAYLOAD_RETENTION_MS);
  assert.equal(clock.now().toISOString(), '2030-01-08T00:00:00.000Z');
  clock.set('2031-02-03T04:05:06.000Z');
  assert.equal(clock.now().toISOString(), '2031-02-03T04:05:06.000Z');
});

// [שעון בדיקה מבוקר, השעון האמיתי של התהליך בזמן הריצה]
const SCENARIOS = [
  ['2026-11-05T12:00:00.000Z', '2020-01-01T00:00:00.000Z'],
  ['2026-11-05T12:00:00.000Z', '2040-06-15T00:00:00.000Z'],
  ['2031-03-01T08:30:00.000Z', '2026-12-17T00:00:00.000Z'],
];

for (const [controlled, machine] of SCENARIOS) {
  test(`168 שעות מסגירה לפי השעון המבוקר (${controlled}) גם כשהשעון האמיתי הוא ${machine}`, async (t) => {
    if (db.skip) return t.skip(db.skip);
    t.mock.timers.enable({ apis: ['Date'], now: new Date(machine) });
    const clock = createTestClock(controlled);
    const now = clock.now();
    const issues = new Map();
    const create = async (id, closedAt) => {
      const reportId = `clock-${id}`;
      const file = await saveFileToGridFS(Buffer.from(`diagnostics-${id}`), 'diagnostics.json', 'application/json', { appReportId: reportId });
      await AppReport.create({
        reportId, type: 'bug', trigger: 'manual', title: `דיווח ${id}`, description: 'טקסט שנותר במעקב', contentHash: reportId,
        issueNumber: id, issueUrl: `https://github.com/Otzaria/otzaria/issues/${id}`, issueState: 'closed', issueClosedAt: closedAt, issuePending: false,
        fileIds: { diagnostics: { gridfsId: file.gridfsId, size: file.size } },
      });
      issues.set(id, { number: id, state: 'closed', closed_at: closedAt.toISOString() });
      return reportId;
    };
    const boundary = new Date(now.getTime() - PAYLOAD_RETENTION_MS);
    const justBefore = await create(1, new Date(boundary.getTime() + 1));
    const exactly = await create(2, boundary);
    const justAfter = await create(3, new Date(boundary.getTime() - 1));

    const summary = await cleanupClosedReportPayloads({ now, clock: () => now, githubFor: () => ({ getIssue: async (number) => ({ ...issues.get(number) }) }) });

    assert.equal(summary.purged, 2);
    const purged = async (reportId) => Boolean((await AppReport.findOne({ reportId }).lean()).payloadCleanup?.purgedAt);
    assert.equal(await purged(justBefore), false);
    assert.equal(await purged(exactly), true);
    assert.equal(await purged(justAfter), true);
  });
}
