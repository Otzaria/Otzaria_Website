/** העברת בעלות על קובץ משותף כששני ניקויים חופפים (issue 256), מול MongoDB ו־GridFS אמיתיים.
 * התיאום דטרמיניסטי: הריצה השנייה מורצת עד סופה בתוך כתיבת הבעלות של הראשונה. */
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { GridFSBucket } from 'mongodb';
import AppReport from '../../models/AppReport.js';
import { startMongo } from '../corrections/testing/mongo.js';
import { saveFileToGridFS, getFileFromGridFS } from '../gridfs-service.js';
import { cleanupClosedReportPayloads, deleteReportPayloadFile, PAYLOAD_RETENTION_MS, CLEANUP_RETRY_MS } from './retention.js';
import { handleIssueStateChange } from './state-change.js';

const BYTES = Buffer.from('נתוני אבחון משותפים לכמה דיווחים');
let db, now, issues, deletes;
before(async () => { db = await startMongo(); });
after(async () => { if (!db.skip) await db.stop(); });
beforeEach(async () => {
  if (db.skip) return;
  await db.reset();
  await files().deleteMany({});
  await mongoose.connection.db.collection('uploads.chunks').deleteMany({});
  now = new Date('2026-11-07T12:00:00.000Z');
  issues = new Map();
  deletes = 0;
});

const files = () => mongoose.connection.db.collection('uploads.files');
const get = (reportId) => AppReport.findOne({ reportId }).lean();
const owner = async (id) => (await files().findOne({ _id: id })).metadata.appReportId;
const cleanup = () => cleanupClosedReportPayloads({
  clock: () => now,
  githubFor: () => ({ getIssue: async (number) => ({ ...issues.get(number) }) }),
  deletePayloadFile: async (...args) => { deletes += 1; return deleteReportPayloadFile(...args); },
});

/** דיווחים שמפנים לאותו קובץ, לפי סדר היצירה; התג הראשוני הוא של הראשון אלא אם צוין אחרת. */
async function sharedFile(reports, tag = reports[0].reportId) {
  const { gridfsId, size } = await saveFileToGridFS(BYTES, 'diagnostics.json', 'application/json', { appReportId: tag });
  for (const { reportId, open = false, ...over } of reports) {
    const issueNumber = issues.size + 1;
    const closedAt = open ? null : new Date(now.getTime() - PAYLOAD_RETENTION_MS);
    issues.set(issueNumber, { number: issueNumber, state: open ? 'open' : 'closed', closed_at: closedAt?.toISOString() ?? null });
    await AppReport.create({
      reportId, type: 'bug', trigger: 'manual', title: reportId, description: 'בדיקת בעלות', contentHash: reportId,
      issueNumber, issueState: open ? 'open' : 'closed', issueClosedAt: closedAt, issuePending: false,
      fileIds: { diagnostics: { gridfsId, size } }, ...over,
    });
  }
  return gridfsId;
}

/** עוצר את כתיבת הבעלות הראשונה אל toReportId ומעביר אותה ל־run יחד עם פעולת הכתיבה עצמה. */
function interceptTransfer(t, toReportId, run) {
  const prototype = Object.getPrototypeOf(files());
  const original = prototype.updateOne;
  const state = { hits: 0 };
  t.mock.method(prototype, 'updateOne', function (filter, update, ...args) {
    const write = () => original.call(this, filter, update, ...args);
    if (this.collectionName !== 'uploads.files' || update?.$set?.['metadata.appReportId'] !== toReportId || state.hits) return write();
    state.hits += 1;
    return run(write);
  });
  return state;
}

async function closeAndExpire(reportId, gridfsId) {
  const { issueNumber } = await get(reportId);
  const closedAt = new Date(now);
  const closed = { number: issueNumber, state: 'closed', closed_at: closedAt.toISOString() };
  issues.set(issueNumber, closed);
  await handleIssueStateChange(closed, { now });
  now = new Date(closedAt.getTime() + PAYLOAD_RETENTION_MS - 1);
  assert.equal((await cleanup()).files, 0);
  assert.deepEqual(await getFileFromGridFS(gridfsId), BYTES);
  now = new Date(closedAt.getTime() + PAYLOAD_RETENTION_MS);
}

async function assertDeletedOnce(reportId) {
  const summary = await cleanup();
  assert.equal(summary.errors, 0);
  assert.equal(summary.files, 1);
  assert.equal(summary.bytes, BYTES.length);
  assert.equal(await files().countDocuments(), 0);
  assert.equal(await mongoose.connection.db.collection('uploads.chunks').countDocuments(), 0);
  const saved = await get(reportId);
  assert.equal(saved.payloadCleanup.removedFiles, 1);
  assert.equal(saved.payloadCleanup.removedBytes, BYTES.length);
  assert.ok(saved.payloadCleanup.purgedAt);
  assert.equal((await cleanup()).files, 0);
  assert.equal(deletes, 1);
}

// late = הכתיבה A→B יוצאת רק אחרי ש־B סיים; before = נכשלת בלי להיכתב;
// lost-ack = נכתבה לפני ש־B התחיל, והאישור אבד אחרי שסיים.
for (const mode of ['late', 'before', 'lost-ack']) {
  test(`שלושה דיווחים בניקויים חופפים: הבעלות מגיעה לדיווח החי והקובץ נמחק פעם אחת (${mode})`, async (t) => {
    if (db.skip) return t.skip(db.skip);
    const id = await sharedFile([{ reportId: 'race-a' }, { reportId: 'race-b' }, { reportId: 'race-c', open: true }]);
    let second;
    const state = interceptTransfer(t, 'race-b', async (write) => {
      if (mode === 'lost-ack') await write();
      second = await cleanup();
      if (mode !== 'late') throw new Error('כשל זמני בהעברת בעלות');
      return write();
    });
    const first = await cleanup();
    assert.equal(state.hits, 1);
    assert.equal(second.errors, 0);
    assert.equal(second.shared, 1);
    assert.equal(first.errors, mode === 'late' ? 0 : 1);
    if (mode !== 'late') {
      assert.equal((await get('race-a')).payloadCleanup.pendingDeletes.length, 1);
      now = new Date(now.getTime() + CLEANUP_RETRY_MS);
      const retry = await cleanup();
      assert.equal(retry.errors, 0);
      assert.equal(retry.shared, 1);
    }
    assert.equal(await owner(id), 'race-c');
    assert.equal(deletes, 0);
    for (const reportId of ['race-a', 'race-b']) {
      const { payloadCleanup, fileIds } = await get(reportId);
      assert.equal(fileIds.diagnostics, null);
      assert.equal(payloadCleanup.pendingDeletes.length, 0);
      assert.equal(payloadCleanup.removedFiles, 1);
      assert.equal(payloadCleanup.sharedFiles, 1);
      assert.equal(payloadCleanup.removedBytes, 0);
    }
    await closeAndExpire('race-c', id);
    await assertDeletedOnce('race-c');
  });
}

for (const failure of ['before', 'lost-ack']) {
  test(`כשל בהעברה המתקנת של הניקוי השני נשאר בתור ומושלם בלי ספירה כפולה (${failure})`, async (t) => {
    if (db.skip) return t.skip(db.skip);
    const id = await sharedFile([{ reportId: 'race-a' }, { reportId: 'race-b' }, { reportId: 'race-c', open: true }]);
    let second;
    interceptTransfer(t, 'race-b', async (write) => {
      t.mock.restoreAll();
      interceptTransfer(t, 'race-c', async (writeC) => {
        if (failure === 'lost-ack') await writeC();
        throw new Error('כשל זמני בהעברת בעלות');
      });
      second = await cleanup();
      return write();
    });
    assert.equal((await cleanup()).errors, 0);
    assert.equal(second.errors, 1);
    now = new Date(now.getTime() + CLEANUP_RETRY_MS);
    assert.equal((await cleanup()).errors, 0);
    assert.equal(await owner(id), 'race-c');
    for (const reportId of ['race-a', 'race-b']) {
      const { payloadCleanup } = await get(reportId);
      assert.equal(payloadCleanup.pendingDeletes.length, 0);
      assert.equal(payloadCleanup.removedFiles, 1);
      assert.equal(payloadCleanup.sharedFiles, 1);
    }
    await closeAndExpire('race-c', id);
    await assertDeletedOnce('race-c');
  });
}

test('שני המחזיקים האחרונים מתנתקים יחד: מי שרואה שאין הפניה חיה מוחק, והשני אינו סופר שוב', async (t) => {
  if (db.skip) return t.skip(db.skip);
  await sharedFile([{ reportId: 'last-a' }, { reportId: 'last-b' }]);
  let second;
  interceptTransfer(t, 'last-b', async (write) => { second = await cleanup(); return write(); });
  const first = await cleanup();
  assert.equal(second.errors, 0);
  assert.equal(first.errors, 0);
  assert.equal(second.bytes, BYTES.length);
  assert.equal(first.bytes, 0);
  assert.equal(first.missing, 1);
  assert.equal(await files().countDocuments(), 0);
  for (const reportId of ['last-a', 'last-b']) {
    const { payloadCleanup } = await get(reportId);
    assert.ok(payloadCleanup.purgedAt);
    assert.equal(payloadCleanup.removedFiles, 1);
  }
});

test('מחיקה שריצה אחרת הקדימה אחרי קריאת המטא־דטה אינה סופרת את הבתים שוב', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const id = await sharedFile([{ reportId: 'twice-a' }]);
  const original = GridFSBucket.prototype.delete;
  t.mock.method(GridFSBucket.prototype, 'delete', async function (...args) {
    await original.apply(this, args);
    return original.apply(this, args);
  });
  assert.deepEqual(await deleteReportPayloadFile(id, 'twice-a'), { missing: true, bytes: 0 });
});

test('רשומה ישנה שכבר נתקעה על תג של דיווח שנוקה מתנקה ללא מיגרציה', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const purged = { fileIds: {}, payloadCleanup: { purgedAt: now, removedFiles: 1, sharedFiles: 1 } };
  await sharedFile([{ reportId: 'stuck-b', ...purged }, { reportId: 'stuck-c', payloadCleanup: {
    lastError: 'הקובץ אינו שייך לדיווח', nextAttemptAt: now,
  } }], 'stuck-b');
  await assertDeletedOnce('stuck-c');
  assert.equal((await get('stuck-b')).payloadCleanup.removedFiles, 1);
});

test('תג של דיווח קיים שמעולם לא ויתר על קובץ משותף נשאר זר ואינו נמחק', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const id = await sharedFile([{ reportId: 'foreign-x', open: true, fileIds: {} }, { reportId: 'foreign-c' }], 'foreign-x');
  assert.equal((await cleanup()).errors, 1);
  assert.equal(deletes, 0);
  assert.equal(await owner(id), 'foreign-x');
  const saved = await get('foreign-c');
  assert.ok(saved.fileIds.diagnostics);
  assert.equal(saved.payloadCleanup.lastError, 'הקובץ אינו שייך לדיווח');
});
