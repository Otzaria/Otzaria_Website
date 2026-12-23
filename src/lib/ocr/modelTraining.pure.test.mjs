import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trainingAlignmentFailures, trainingCancellable, trainingRequest, trainingResultProblem, trainingStoppedBeforeRun } from './modelTraining.pure.js';
import { validateResult } from './localResultValidate.js';
import { toEnvelope } from './localEnvelope.js';
import { parseJobFileName, fileDecision } from './localCleanup.pure.js';

const id = 'a'.repeat(24), hash = 'b'.repeat(64);
const req = { bookId: id, requestId: 'request-training-1', script: 'square', epochs: 4, pageNumbers: [1,2,3,4,5], approved: true };
const release = { repo: 'owner/models', tag: 'trained-a', sha256: hash, archiveSha256: hash,
  url: 'https://github.com/owner/models/releases/tag/trained-a' };
const receipt = { bookId: id, stage: 'completed', activated: true, before: release, after: release,
  metrics: { baselineAccuracy: 98, candidateAccuracy: 99 } };
const job = { _id: id, taskType: 'training', inputSha256: hash, workerId: 'worker-1',
  createdAt: new Date(0), trainingOptions: { script: 'rashi', epochs: 3, bookId: id },
  pageMap: [{ pdfPageIndex: 1, page: id, pageNumber: 1, expectedUpdatedAt: new Date(0), imageSha256: hash }] };
const doc = { schemaVersion: 1, jobId: id, inputSha256: hash, outcome: 'success',
  pipelineVersion: 'ocr-torani training-v1', pages: [{ pdfPageIndex: 1, text: '' }], metadata: { training: receipt } };

test('bounded training selection, no command or private-user input can change the envelope', () => {
  assert.deepEqual(trainingRequest(req).pageNumbers, [1,2,3,4,5]);
  for (const over of [{ epochs: 21 }, { epochs: '4' }, { script: 'latin' }, { approved: false },
    { pageNumbers: [1,2,3,4] }, { pageNumbers: [1,1,2,3,4] }, { bookId: '../x' }]) {
    assert.equal(trainingRequest({ ...req, ...over }), null);
  }
  assert.deepEqual(toEnvelope(job).options, { script: 'rashi', epochs: 3, bookId: id });
  assert.equal(toEnvelope(job).taskType, 'training');
});

test('training acceptance requires archived models, activation and a non-regression', () => {
  assert.equal(trainingResultProblem(doc), null);
  assert.equal(validateResult(doc, job, 1000).ok, true);
  for (const changed of [
    { ...doc, pages: [{ pdfPageIndex: 1, text: 'MUST NEVER OVERWRITE BOOK' }] },
    { ...doc, pages: [{ pdfPageIndex: 1, text: '', layout: {} }] },
    { ...doc, metadata: {} },
    { ...doc, metadata: { training: { ...receipt, activated: false } } },
    { ...doc, metadata: { training: { ...receipt, metrics: { baselineAccuracy: 99, candidateAccuracy: 90 } } } },
    { ...doc, metadata: { training: { ...receipt, after: { ...release, url: 'javascript:alert(1)' } } } },
  ]) assert.equal(validateResult(changed, job, 1000).ok, false);
});

test('training bundles use existing post-ack retention and are never deleted during training', () => {
  const filename = `training-${hash}.zip`;
  assert.deepEqual(parseJobFileName(filename), { kind: 'input', sha: hash });
  assert.equal(fileDecision({ name: filename }, { ack: { ack: 'accepted' } }, new Date()).action, 'delete');
  assert.equal(fileDecision({ name: `training-${hash}.pdf` }, {}, new Date()).action, 'keep');
});

test('failed training metadata cannot supply an arbitrary link to the admin screen', async () => {
  const { trainingReleaseLink } = await import('./modelTraining.pure.js');
  assert.equal(trainingReleaseLink({ repo: 'owner/models', tag: 'x', url: 'javascript:bad' }), null);
  assert.deepEqual(trainingReleaseLink(release), { url: release.url, tag: release.tag });
});


test('only selected pages and bounded numeric alignment diagnostics are exposed', () => {
  const rejected = { pageNumber: 3, reason: 'low_coverage', coveredWords: 5, totalWords: 12, trainingLines: 2 };
  const diagnostics = [
    { ...rejected, pageNumber: 2, coveredWords: 15 },
    { ...rejected, unrelated: 'transcript' },
    { ...rejected, pageNumber: 4, reason: 'unexpected' },
    { ...rejected, pageNumber: 6 },
  ];
  assert.deepEqual(trainingAlignmentFailures(diagnostics, req.pageNumbers), [rejected]);
  assert.deepEqual(trainingAlignmentFailures(null, req.pageNumbers), []);
});

test('ביטול אימון מהאתר: רק בהכנה, בתור או בהמתנה לכרטיס — לא אחרי שהתחנה התחילה לעבוד', () => {
  const job = (status, progressPhase, extra = {}) => ({ taskType: 'training', method: 'local', trainingWorkStarted: false, active: true, decision: null, status, progressPhase, ...extra });
  for (const ok of [job('preparing'), job('queued'), job('queued', ''), job('queued', 'waiting_gpu'),
    job('running', 'waiting_gpu'), job('paused_runner', 'waiting_gpu')]) assert.equal(trainingCancellable(ok), true, JSON.stringify(ok));
  for (const no of [job('running', 'snapshot_before'), job('running', 'training'), job('running', 'activate'), job('running', ''),
    job('running'), job('paused_runner', 'training'), job('queued', 'training'), job('pausing', 'waiting_gpu'),
    job('delivery_pending', 'waiting_gpu'), job('needs_attention'), job('applying'),
    job('cancelled', null, { active: false }), job('completed', null, { active: false }),
    job('queued', null, { decision: 'apply' }), job('queued', null, { taskType: 'ocr' }), job('queued', null, { method: 'gemini' }), null])
    assert.equal(trainingCancellable(no), false, JSON.stringify(no));
});

test('ביטול אימון שהתחנה עצרה: רק מסיבה שמשמעותה שהאימון לא רץ, ולא בשלב שמירת/הפעלת המודל החדש', () => {
  const job = (workerMessage, progressPhase = '') => ({ taskType: 'training', method: 'local', trainingWorkStarted: false, active: true, decision: null,
    status: 'needs_attention', workerMessage, progressPhase });
  for (const ok of [
    job('pipeline_misconfigured: the OCR pipeline on the worker is not installed or configured correctly'),
    job('pipeline_misconfigured'), job('device_missing: the required AMD GPU is not available to the worker', 'waiting_gpu'),
    job('input_unavailable: x', 'snapshot_before'), job('input_hash_mismatch: x', 'training'),
  ]) {
    assert.equal(trainingCancellable(ok), true, JSON.stringify(ok));
    assert.equal(trainingStoppedBeforeRun(ok), true);
  }
  for (const no of [
    job('pipeline_misconfigured: x', 'activate'), job('pipeline_misconfigured: x', 'publish_after'),
    job('delivery_rejected: x'), job('result_conflict: x'), job('output_missing: x'), job('manifest_conflict: x'),
    job('crash_loop: x'), job('unknown'), job(''), job(undefined),
    job('pipeline_misconfigured_extra: x'), job('xpipeline_misconfigured: x'),
    { ...job('pipeline_misconfigured: x'), decision: 'apply' }, { ...job('pipeline_misconfigured: x'), status: 'running' },
  ]) assert.equal(trainingCancellable(no), false, JSON.stringify(no));
});

test('training cancellation fails closed after recorded work or for legacy jobs without history', () => {
  for (const status of ['queued', 'running', 'paused_runner', 'needs_attention']) {
    const job = { taskType: 'training', method: 'local', active: true, status,
      progressPhase: 'waiting_gpu', workerMessage: 'pipeline_misconfigured: x' };
    assert.equal(trainingCancellable(job), false);
    assert.equal(trainingCancellable({ ...job, trainingWorkStarted: true }), false);
  }
});
