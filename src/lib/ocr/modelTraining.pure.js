export const TRAINING_LIMITS = Object.freeze({ pages: 100, lines: 5000, bytes: 256 * 1024 * 1024 });

// ביטול אימון מהאתר — רק כל עוד שום דבר לא נעשה בתחנה: בהכנת החומר, בתור, או בהמתנה לכרטיס.
// מהשלב שבו התחנה שומרת את המודל הקודם ואילך עוצרים רק בתחנה עצמה (עצירה מבוקרת).
// התנאי משמש גם לתצוגה (cancellable) וגם כעדכון מותנה ב-DB, כך שמרוץ מול דיווח התחנה נדחה.
export const TRAINING_WAITING_PHASE = 'waiting_gpu';
export const TRAINING_CANCELLABLE_QUERY = Object.freeze({
  taskType: 'training', method: 'local', active: true, decision: null,
  $or: [
    { status: 'preparing' },
    { status: 'queued', trainingWorkStarted: false, progressPhase: { $in: [null, '', TRAINING_WAITING_PHASE] } },
    { status: { $in: ['running', 'paused_runner'] }, trainingWorkStarted: false, progressPhase: TRAINING_WAITING_PHASE },
  ],
});

export function trainingCancellable(job) {
  if (!job || job.taskType !== 'training' || job.method !== 'local' || job.active !== true || job.decision != null) return false;
  const phase = job.progressPhase ?? '';
  if (job.status === 'preparing') return true;
  // Missing history on legacy jobs cannot establish that the model is unchanged.
  if (job.trainingWorkStarted !== false) return false;
  if (job.status === 'queued') return phase === '' || phase === TRAINING_WAITING_PHASE;
  return ['running', 'paused_runner'].includes(job.status) && phase === TRAINING_WAITING_PHASE;
}

export function trainingRequest(body) {
  if (!body || !/^[a-f0-9]{24}$/.test(body.bookId) || !/^[a-zA-Z0-9_-]{16,64}$/.test(body.requestId)
    || !['square', 'rashi'].includes(body.script) || !Number.isInteger(body.epochs) || body.epochs < 1 || body.epochs > 20
    || !Array.isArray(body.pageNumbers) || body.pageNumbers.length !== 5
    || body.pageNumbers.some(n => !Number.isSafeInteger(n) || n < 1) || new Set(body.pageNumbers).size !== 5
    || body.approved !== true) return null;
  return { bookId: body.bookId, requestId: body.requestId, script: body.script, epochs: body.epochs,
    pageNumbers: [...body.pageNumbers].sort((a, b) => a - b), approved: true };
}

export function trainingResultProblem(doc, job) {
  if (doc.pages?.some(p => p.text !== '' || p.layout != null)) return 'training must not contain OCR output';
  if (doc.outcome !== 'success') return null;
  const t = doc.metadata?.training;
  if (job?.trainingOptions?.bookId && t?.bookId !== job.trainingOptions.bookId) return 'training book scope mismatch';
  if (t?.stage !== 'completed' || t.activated !== true || !t.metrics
    || !Number.isFinite(t.metrics.baselineAccuracy) || !Number.isFinite(t.metrics.candidateAccuracy)
    || t.metrics.baselineAccuracy < 0 || t.metrics.baselineAccuracy > 100
    || t.metrics.candidateAccuracy < 0 || t.metrics.candidateAccuracy > 100
    || t.metrics.candidateAccuracy < t.metrics.baselineAccuracy) return 'training was not activated';
  for (const key of ['before', 'after']) {
    const r = t[key];
    if (!r || !/^[a-f0-9]{64}$/.test(r.sha256) || !/^[a-f0-9]{64}$/.test(r.archiveSha256)
      || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(r.repo)
      || !/^[A-Za-z0-9_.-]+$/.test(r.tag)
      || r.url !== `https://github.com/${r.repo}/releases/tag/${r.tag}`) return 'training release missing';
  }
  return null;
}

export function trainingReleaseLink(release) {
  if (!release || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(release.repo)
    || !/^[A-Za-z0-9_.-]+$/.test(release.tag)
    || release.url !== `https://github.com/${release.repo}/releases/tag/${release.tag}`) return null;
  return { url: release.url, tag: release.tag };
}

const ALIGNMENT_REASONS = new Set(['low_coverage', 'no_source_lines', 'invalid_size', 'insufficient_script_lines']);

export function trainingAlignmentFailures(alignment, pageNumbers) {
  if (!Array.isArray(alignment) || !Array.isArray(pageNumbers)) return [];
  const failures = [];
  for (const pageNumber of pageNumbers) {
    const item = alignment.find(row => row?.pageNumber === pageNumber && ALIGNMENT_REASONS.has(row.reason));
    if (!item) continue;
    const { reason, coveredWords, totalWords, trainingLines } = item;
    const count = n => Number.isSafeInteger(n) && n >= 0;
    if (!count(coveredWords) || !count(totalWords) || coveredWords > totalWords || !count(trainingLines)) continue;
    failures.push({ pageNumber, reason, coveredWords, totalWords, trainingLines });
  }
  return failures;
}
