/**
 * פעולות מתנדבים על דיווחים. כל פעולה: בדיקת הרשאה בשרת, תנאי גרסה (generation)
 * שהלקוח ראה, ועדכון אטומי יחיד. כישלון תנאי = 409 "התצוגה לא עדכנית".
 */
import mongoose from 'mongoose';
import ErrorReport from '../../models/ErrorReport.js';
import User from '../../models/User.js';
import ChangePackage from '../../models/ChangePackage.js';
import PublishAttempt from '../../models/PublishAttempt.js';
import CorrectionEvent from '../../models/CorrectionEvent.js';
import { createRepoClient } from '../dicta/github-api.js';
import { canHandleCorrections, canManageCorrections } from '../roles.js';
import { resolveSource, USABLE_STATUSES, isAllowedRepoPath } from './resolver.js';
import { createGitSource, getSharedSourceCache } from './git-source.js';
import { listBookPaths, searchBooks } from './book-search.js';
import { splitSourceLines } from './source-text.js';
import { computeNewLine } from './payload.js';
import { isExactlyApplied } from './already-applied.js';
import { computeChangeDigest } from './ocj1.js';
import { extractLineContext, proposedLineFor, clampContextLines } from './unified-diff.js';
import { deriveLabels } from './labels.js';
import { HANDOFF_REASON_LABELS } from './states.js';
import { escapeRegExp } from '../hebrewWordUtils.js';
import { newId, logEvent, userActor, currentRevisionOf, manualQueueSet, resubmitToServiceUpdate } from './store.js';
import { cancelActiveJobs } from './worker.js';
import { LIST_FILTERS, PUBLISHING_STATUSES } from './listFilters.js';
import { parseListSort, sortSpec, libraryVersionKeyExpr, reportLibraryVersion, LIBRARY_VERSION_SORT_SCHEMA } from './listSort.js';
import { afterReportCursor, parseReportCursor, reportCursor } from './listCursor.js';

const MAX_LINE = 20_000;
const ok = (body) => ({ status: 200, body });
const err = (status, error, extra = {}) => ({ status, body: { error, ...extra } });

function gitSourceFor(config, deps, headTtlMs = 0) {
  const client = createRepoClient({ repo: config.source.repo, token: config.source.token || null, fetchImpl: deps?.githubFetch || fetch });
  return createGitSource({ client, ref: config.source.ref, cache: getSharedSourceCache(config.cacheBytes), headTtlMs });
}

const isId = (id) => typeof id === 'string' && mongoose.isValidObjectId(id);
const holdsClaim = (r, user, now) => r.manual?.status === 'claimed' && String(r.manual.assignee) === String(user._id)
  && r.manual.leaseExpiresAt && new Date(r.manual.leaseExpiresAt) > now;

function overrideFor(rev) {
  return rev?.targetPath ? { path: rev.targetPath, lineIndex: rev.targetLineIndex, expectedLine: rev.originalLine } : null;
}

// ---------------------------------------------------------------- list / detail

// תנאי הלשוניות — ב-listFilters.js (משותפים לדשבורד הניהול).

const MAX_HIDDEN_BOOKS = 50;

/** ספרים שהמתנדב בחר להסתיר מהרשימה (למשל ספר משובש עם הרבה דיווחים): מערך JSON של שמות מדויקים. */
export function parseHiddenBooks(raw) {
  if (typeof raw !== 'string' || !raw) return [];
  let arr;
  try { arr = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(arr)) return [];
  return [...new Set(arr.filter((b) => typeof b === 'string' && b.trim() && b.length <= 200))].slice(0, MAX_HIDDEN_BOOKS);
}

export async function listReports({ user, query = {}, now = new Date() }) {
  if (!canHandleCorrections(user)) return err(403, 'Forbidden');
  const view = LIST_FILTERS[query.view] ? query.view : 'queued';
  const filter = { ...LIST_FILTERS[view](user, now) };
  if (query.kind === 'free_text' || query.kind === 'text_correction') filter.reportKind = query.kind;
  if (typeof query.source === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(query.source)) filter.sourceFolder = query.source;
  if (typeof query.reason === 'string' && /^[a-z_:]{1,60}$/.test(query.reason)) filter['manual.handoffReason'] = query.reason;
  if (isId(query.assignee)) filter['manual.assignee'] = new mongoose.Types.ObjectId(query.assignee);
  const book = typeof query.book === 'string' ? query.book.trim().slice(0, 200) : '';
  if (book) filter.bookTitle = { $regex: escapeRegExp(book) };
  const hidden = parseHiddenBooks(query.hideBooks);
  if (hidden.length) filter.bookTitle = { ...filter.bookTitle, $nin: hidden };
  const limit = Math.min(100, Math.max(1, Number.parseInt(query.limit, 10) || 50));
  const skip = Math.max(0, Number.parseInt(query.skip, 10) || 0);
  const sort = parseListSort(query.sort);
  const cursor = query.cursor === undefined ? null : parseReportCursor(query.cursor, sort);
  if (query.cursor !== undefined && !cursor) return err(400, 'invalid_cursor');
  const boundary = cursor ? afterReportCursor(cursor, sort) : null;
  const pageFilter = boundary ? { $and: [filter, boundary] } : filter;
  const pageSkip = cursor ? 0 : skip;
  const fields = 'reportId bookTitle currentRef sourceFolder reportKind state status manual verification approval publish workflowGeneration createdAt resolvedSource.status inclusion libraryVersion location.libraryBuildId libraryVersionSortKey';
  // Before the explicit migration, preserve correct ordering across mixed old/new reports.
  // The schema marker is the leading index key: once backfilled this check reads no reports.
  const needsBackfill = sort === 'version' && await ErrorReport.exists({ libraryVersionSortSchema: { $ne: LIBRARY_VERSION_SORT_SCHEMA } });
  // aggregate does not cast, but filter values are already ObjectIds / strings / regexes.
  const rows = needsBackfill
    ? await ErrorReport.aggregate([
      { $match: filter },
      { $project: Object.fromEntries(fields.split(' ').map((f) => [f, 1])) },
      { $addFields: { libraryVersionSortKey: libraryVersionKeyExpr() } },
      ...(boundary ? [{ $match: boundary }] : []),
      { $sort: sortSpec(sort) },
      { $skip: pageSkip },
      { $limit: limit + 1 },
    ]).allowDiskUse(true)
    : await ErrorReport.find(sort === 'version' ? { ...pageFilter, libraryVersionSortSchema: LIBRARY_VERSION_SORT_SCHEMA } : pageFilter)
      .select(fields).sort(sortSpec(sort)).skip(pageSkip).limit(limit + 1).lean();
  const pageRows = rows.slice(0, limit);
  // mineCount — כל מה שמשויך למשתמש, בכל לשונית ובלי הסינון הפעיל: המונה שליד "בטיפולי".
  const [total, mineCount] = await Promise.all([
    ErrorReport.countDocuments(filter),
    ErrorReport.countDocuments(LIST_FILTERS.mine(user)),
  ]);
  return ok({
    view,
    sort,
    total,
    mineCount,
    hasMore: rows.length > limit,
    nextCursor: pageRows.length ? reportCursor(pageRows.at(-1), sort) : null,
    items: pageRows.map((r) => ({
      id: String(r._id),
      bookTitle: r.bookTitle,
      currentRef: r.currentRef,
      sourceFolder: r.sourceFolder,
      kind: r.reportKind || 'free_text',
      ...(r.reportKind === 'link_target' ? { linkProblem: r.linkProblem ?? 'target' } : {}),
      state: r.state,
      manual: { status: r.manual?.status || 'none', handoffReason: r.manual?.handoffReason || null, assigneeName: r.manual?.assigneeName || null, leaseExpiresAt: r.manual?.leaseExpiresAt || null },
      labels: deriveLabels(r),
      generation: r.workflowGeneration ?? 0,
      libraryVersion: reportLibraryVersion(r),
      createdAt: r.createdAt,
    })),
  });
}

/** אפשרויות לתפריטי הסינון: תיקיות מקור וספרים שיש להם דיווחים במערכת (בלי מייל-בלבד). */
export async function listFilterOptions({ user }) {
  if (!canHandleCorrections(user)) return err(403, 'Forbidden');
  const inSystem = { state: { $exists: true, $ne: 'email_only' } };
  const [sourceFolders, books] = await Promise.all([
    ErrorReport.distinct('sourceFolder', inSystem),
    ErrorReport.distinct('bookTitle', inSystem),
  ]);
  const clean = (arr) => arr.filter((v) => typeof v === 'string' && v.trim()).sort((a, b) => a.localeCompare(b, 'he'));
  return ok({ sourceFolders: clean(sourceFolders), books: clean(books) });
}

function publicReport(r, liveSource = null) {
  return {
    id: String(r._id),
    clientReportId: r.reportId,
    kind: r.reportKind || 'free_text',
    schemaVersion: r.schemaVersion || 1,
    bookTitle: r.bookTitle,
    currentRef: r.currentRef,
    lineNumber: r.lineNumber,
    selectedText: r.selectedText,
    errorDetails: r.errorDetails,
    contextText: r.contextText,
    filePath: r.filePath,
    sourceFolder: r.sourceFolder,
    libraryVersion: r.libraryVersion,
    location: r.location || null,
    client: r.client || null,
    ...(r.reportKind === 'link_target' ? { linkContext: r.linkContext, proposedTarget: r.proposedTarget, linkProblem: r.linkProblem ?? 'target' } : {}),
    state: r.state,
    generation: r.workflowGeneration ?? 0,
    currentRevision: r.currentRevision || 0,
    proposals: (r.proposals || []).map((p) => ({ ...p, newLine: computeNewLine(p) })),
    verification: r.verification || null,
    approval: r.approval || null,
    manual: r.manual ? { ...r.manual, handoffLabel: HANDOFF_REASON_LABELS[r.manual.handoffReason] || r.manual.handoffReason || null } : null,
    publish: r.publish || null,
    inclusion: r.inclusion || null,
    decisions: r.decisions || [],
    labels: deriveLabels(liveSource ? { ...r, resolvedSource: liveSource } : r),
    closeReason: r.closeReason || null,
    createdAt: r.createdAt,
  };
}

/** פרטי דיווח + מקור עדכני מה-resolver (לא מתוך הדיווח) + היסטוריה. */
export async function getReportDetail({ user, id, config, deps, contextLines }) {
  if (!canHandleCorrections(user)) return err(403, 'Forbidden');
  if (!isId(id)) return err(404, 'not_found');
  const r = await ErrorReport.findById(id).lean();
  if (!r) return err(404, 'not_found');
  const rev = currentRevisionOf(r);
  let source = null;
  let sourceError = null;
  if (rev && r.state === 'open' && r.reportKind !== 'link_target') {
    try {
      source = await resolveSource({
        report: r, revision: rev, gitSource: gitSourceFor(config, deps, config.sourceHeadTtlMs), source: config.source, override: overrideFor(rev),
        contextLines: contextLines == null ? config.diffContextLines : clampContextLines(contextLines, config.diffContextLines),
      });
    } catch (e) {
      sourceError = e.status ? `github_${e.status}` : 'source_unavailable';
    }
  }
  const [events, attempts, changes] = await Promise.all([
    CorrectionEvent.find({ report: r._id }).sort({ createdAt: 1 }).limit(500).lean(),
    PublishAttempt.find({ report: r._id }).sort({ createdAt: 1 }).lean(),
    ChangePackage.find({ report: r._id }).sort({ createdAt: 1 }).lean(),
  ]);
  return ok({
    report: publicReport(r, source),
    source,
    sourceError,
    history: events.map((e) => ({ type: e.type, actorKind: e.actorKind, actorName: e.actorName, generation: e.generation, data: e.data, at: e.createdAt })),
    publishAttempts: attempts.map((a) => ({ attemptId: a.attemptId, status: a.status, mode: a.mode, commitSha: a.commitSha, prNumber: a.prNumber, prUrl: a.prUrl, error: a.error, at: a.createdAt })),
    changes: changes.map((c) => ({ changeId: c.changeId, revision: c.revision, path: c.path, lineIndex: c.lineIndex, baseBlobSha: c.baseBlobSha, createdBy: c.createdBy, originalLine: c.originalLine, newLine: c.newLine, at: c.createdAt })),
    permissions: { canManage: canManageCorrections(user), canVerify: config.verify.enabled },
  });
}

// ---------------------------------------------------------------- claim / release / reassign

export async function claimReport({ user, id, config, now = new Date() }) {
  if (!canHandleCorrections(user)) return err(403, 'Forbidden');
  if (!isId(id)) return err(404, 'not_found');
  const lease = new Date(now.getTime() + config.manual.claimMinutes * 60_000);
  const base = {
    _id: id, state: 'open', reportKind: { $ne: 'link_target' },
    $or: [{ 'manual.status': { $ne: 'claimed' } }, { 'manual.leaseExpiresAt': { $lte: now } }, { 'manual.assignee': user._id }],
  };
  const claimSet = {
    'manual.status': 'claimed', 'manual.assignee': user._id, 'manual.assigneeName': user.name, 'manual.claimedAt': now,
    'manual.leaseExpiresAt': lease, 'dispatch.verify': false, 'verification.activeJob': null, status: 'in_progress', assignedTo: user._id,
  };
  // דיווח שאושר (ממתין לפרסום / בפרסום / PR פתוח) אינו נלקח: לקיחה ואישור חוזר יצרו PR כפול.
  // הפעולה היחידה עליו היא דחייה (rejectApprovedReport).
  const updated = await ErrorReport.findOneAndUpdate(
    { ...base, 'publish.status': { $nin: PUBLISHING_STATUSES } },
    { $set: claimSet, $inc: { workflowGeneration: 1 } },
    { returnDocument: 'after' },
  ).lean();
  if (!updated) {
    const cur = await ErrorReport.findById(id).select('publish.status').lean();
    return err(409, PUBLISHING_STATUSES.includes(cur?.publish?.status) ? 'approved_locked' : 'claim_conflict');
  }
  // בדיקה אוטומטית ממתינה נפסלת; תשובה מאוחרת תישמר להיסטוריה בלבד.
  if (['queued', 'in_progress'].includes(updated.verification?.status)) {
    await ErrorReport.updateOne({ _id: id, workflowGeneration: updated.workflowGeneration }, { $set: { 'verification.status': 'superseded' } });
  }
  await cancelActiveJobs(updated._id, 'verify', 'manual_claim', updated.workflowGeneration);
  await logEvent(updated._id, 'claimed', userActor(user), updated.workflowGeneration, { leaseExpiresAt: lease });
  return ok({ generation: updated.workflowGeneration, leaseExpiresAt: lease });
}

export async function releaseReport({ user, id, generation, now = new Date() }) {
  if (!canHandleCorrections(user)) return err(403, 'Forbidden');
  if (!isId(id)) return err(404, 'not_found');
  const filter = { _id: id, workflowGeneration: generation, state: 'open', reportKind: { $ne: 'link_target' }, 'manual.status': 'claimed' };
  if (!canManageCorrections(user)) filter['manual.assignee'] = user._id;
  const updated = await ErrorReport.findOneAndUpdate(filter, { $set: { ...manualQueueSet('volunteer_released', now), 'manual.status': 'released' }, $inc: { workflowGeneration: 1 } }, { returnDocument: 'after' }).lean();
  if (!updated) return err(409, 'stale_view');
  await logEvent(updated._id, 'released', userActor(user), updated.workflowGeneration);
  return ok({ generation: updated.workflowGeneration });
}

export async function reassignReport({ user, id, generation, targetUserId, config, now = new Date() }) {
  if (!canHandleCorrections(user)) return err(403, 'Forbidden');
  if (!isId(id) || !isId(targetUserId)) return err(400, 'invalid_request');
  const target = await User.findById(targetUserId).select('name role roles isCorrectionsVolunteer').lean();
  if (!target || !canHandleCorrections(target)) return err(400, 'target_not_authorized');
  // אישור שממתין לפרסום/בפרסום לא משויך מחדש — אחרת הוא מתפרסם בזמן שמטפל עובד עליו.
  const filter = { _id: id, workflowGeneration: generation, state: 'open', reportKind: { $ne: 'link_target' }, 'publish.status': { $nin: ['ready', 'in_progress', 'unknown_needs_reconcile', 'pr_opened'] } };
  if (!canManageCorrections(user)) Object.assign(filter, { 'manual.status': 'claimed', 'manual.assignee': user._id });
  const lease = new Date(now.getTime() + config.manual.claimMinutes * 60_000);
  const updated = await ErrorReport.findOneAndUpdate(filter, {
    $set: { 'manual.status': 'claimed', 'manual.assignee': target._id, 'manual.assigneeName': target.name, 'manual.claimedAt': now, 'manual.leaseExpiresAt': lease, 'dispatch.verify': false, 'verification.activeJob': null, status: 'in_progress', assignedTo: target._id },
    $inc: { workflowGeneration: 1 },
  }, { returnDocument: 'after' }).lean();
  if (!updated) return err(409, 'stale_view');
  await cancelActiveJobs(updated._id, 'verify', 'manual_reassign', updated.workflowGeneration);
  await logEvent(updated._id, 'reassigned', userActor(user), updated.workflowGeneration, { to: String(target._id), toName: target.name });
  return ok({ generation: updated.workflowGeneration });
}

// ---------------------------------------------------------------- approve / edit / reject / close

async function buildChangeFromSource({ r, rev, config, deps, seenBlobSha }) {
  const newLine = computeNewLine(rev);
  if (newLine === null) return { error: err(400, 'no_proposal') };
  if (/[\r\n]/.test(newLine)) return { error: err(400, 'structural_change') };
  if (newLine.length > MAX_LINE) return { error: err(413, 'proposed_text_too_long') };
  let source;
  try {
    source = await resolveSource({ report: r, revision: rev, gitSource: gitSourceFor(config, deps), source: config.source, override: overrideFor(rev), contextLines: config.diffContextLines });
  } catch (e) {
    return { error: err(503, 'source_unavailable', { detail: e.status ? `github_${e.status}` : 'network' }) };
  }
  // "כבר תוקן" נסגר רק לפי הכלל המחמיר של already-applied.js (המקורית נעלמה מהקובץ, המוצעת פעם אחת, ≥15 תווים
  // נראים, לא כותרת). אחרת — אינה נחשבת תיקון שהוחל, והאישור ממשיך במסלול הרגיל של שורה שאינה ניתנת לאישור
  // (409 source_not_resolved עם המקור): המתנדב בוחר מקור או עורך, ולעולם לא נסגר בשקט.
  if (source.status === 'already_applied' && isExactlyApplied(source, rev)) return { alreadyApplied: true, source };
  if (!USABLE_STATUSES.has(source.status)) return { error: err(409, 'source_not_resolved', { source }) };
  if (seenBlobSha && seenBlobSha !== source.blobSha) return { error: err(409, 'stale_view', { reason: 'source_changed', source }) };
  const originalLine = source.currentLine;
  const target = proposedLineFor(source, newLine);
  const change = {
    changeId: newId('chg'), repo: config.source.repo, path: source.path, baseCommitSha: source.commitSha, baseBlobSha: source.blobSha,
    lineIndex: source.lineIndex, originalLine, newLine: target,
  };
  change.changeDigest = computeChangeDigest({ path: change.path, base_blob_sha: change.baseBlobSha, line_index: change.lineIndex, original_line: originalLine, new_line: target });
  return { change, source };
}

async function approveRevision({ user, r, rev, pushRevision, config, deps, generation, seenBlobSha, now }) {
  const built = await buildChangeFromSource({ r, rev, config, deps, seenBlobSha });
  if (built.error) return built.error;
  const filterBase = { _id: r._id, workflowGeneration: generation, state: 'open', 'manual.status': 'claimed', 'manual.assignee': user._id, 'manual.leaseExpiresAt': { $gt: now } };
  const decision = { decisionId: newId('dec'), source: 'volunteer', actorId: user._id, actorName: user.name, revision: rev.revision, generation, at: now };

  if (built.alreadyApplied) {
    const set = { state: 'closed_already_fixed', status: 'resolved', 'publish.status': 'skipped_already_fixed', closedAt: now, resolvedAt: now, closeReason: 'volunteer_verified_already_fixed', 'manual.status': 'none', resolvedSource: { ...built.source, generation } };
    const update = { $set: set, $inc: { workflowGeneration: 1 }, $push: { decisions: { ...decision, decision: 'already_fixed', reasonCode: 'ok' } } };
    if (pushRevision) { update.$push.proposals = pushRevision; update.$set.currentRevision = pushRevision.revision; }
    // 200 (ואיתו מייל התודה ב-actions.js) רק כשהכתיבה המותנית אכן שינתה את הדיווח.
    const res = await ErrorReport.updateOne(filterBase, update);
    if (res.modifiedCount !== 1) return err(409, 'stale_view');
    await logEvent(r._id, 'closed_already_fixed', userActor(user), generation + 1);
    return ok({ generation: generation + 1, result: 'already_fixed' });
  }

  const c = built.change;
  await ChangePackage.create({ ...c, report: r._id, revision: rev.revision, generation: generation + 1, createdBy: 'volunteer', createdById: user._id });
  const update = {
    $set: {
      'approval.authority': 'volunteer', 'approval.scope': 'technical_and_content', 'approval.by': user._id, 'approval.byName': user.name,
      'approval.at': now, 'approval.revision': rev.revision, 'approval.changeId': c.changeId,
      'publish.status': 'ready', 'publish.changeId': c.changeId, 'publish.conflictReason': null, 'publish.lastError': null,
      'dispatch.publish': true, 'manual.status': 'none', status: 'pending', assignedTo: null, resolvedSource: { ...built.source, generation: generation + 1 },
    },
    $inc: { workflowGeneration: 1 },
    $push: { decisions: { ...decision, decision: 'approved', scope: 'technical_and_content', reasonCode: 'ok', changeId: c.changeId } },
  };
  if (pushRevision) { update.$push.proposals = pushRevision; update.$set.currentRevision = pushRevision.revision; }
  const updated = await ErrorReport.findOneAndUpdate(filterBase, update, { returnDocument: 'after' }).lean();
  if (!updated) {
    await ChangePackage.deleteOne({ changeId: c.changeId });
    return err(409, 'stale_view');
  }
  await logEvent(r._id, 'approved', userActor(user), updated.workflowGeneration, { revision: rev.revision, changeId: c.changeId, path: c.path, lineIndex: c.lineIndex });
  return ok({ generation: updated.workflowGeneration, changeId: c.changeId, publishMode: config.publish.mode });
}

async function loadForAction({ user, id, generation, revision, now }) {
  if (!canHandleCorrections(user)) return { error: err(403, 'Forbidden') };
  if (!isId(id) || !Number.isSafeInteger(generation)) return { error: err(400, 'invalid_request') };
  const r = await ErrorReport.findById(id).lean();
  if (!r) return { error: err(404, 'not_found') };
  if (r.reportKind === 'link_target') return { error: err(409, 'link_target_requires_registry_review') };
  if (r.state !== 'open') return { error: err(409, 'final_state') };
  if (r.workflowGeneration !== generation) return { error: err(409, 'stale_view') };
  if (!holdsClaim(r, user, now)) return { error: err(409, 'claim_required') };
  if (revision !== undefined && r.currentRevision !== revision) return { error: err(409, 'stale_view', { reason: 'revision_changed' }) };
  return { r };
}

export async function approveReport({ user, id, generation, revision, seenBlobSha, config, deps, now = new Date() }) {
  const { r, error } = await loadForAction({ user, id, generation, revision, now });
  if (error) return error;
  const rev = currentRevisionOf(r);
  if (!rev) return err(400, 'no_proposal');
  return approveRevision({ user, r, rev, pushRevision: null, config, deps, generation, seenBlobSha, now });
}

/** עריכה ואז אישור: יוצר revision חדשה (שורה שלמה) ומאשר אותה באותו עדכון אטומי. */
export async function editAndApproveReport({ user, id, generation, revision, baseLine, newLine, targetPath, targetLineIndex, seenBlobSha, note, config, deps, now = new Date() }) {
  const { r, error } = await loadForAction({ user, id, generation, revision, now });
  if (error) return error;
  if (typeof baseLine !== 'string' || typeof newLine !== 'string' || !baseLine) return err(400, 'invalid_request');
  if (baseLine.length > MAX_LINE || newLine.length > MAX_LINE) return err(413, 'proposed_text_too_long');
  if (baseLine === newLine) return err(400, 'proposal_identical');
  if (targetPath != null && (!isAllowedRepoPath(targetPath) || !Number.isSafeInteger(targetLineIndex) || targetLineIndex < 0)) return err(400, 'path_not_allowed');
  const cur = currentRevisionOf(r);
  const pushRevision = {
    revision: (r.proposals?.length || 0) + 1, author: 'volunteer', authorId: user._id, authorName: user.name,
    originalLine: baseLine, originalSelection: null, selectionOffset: null, proposedText: newLine, contextBefore: '', contextAfter: '',
    targetPath: targetPath ?? cur?.targetPath ?? null, targetLineIndex: targetPath != null ? targetLineIndex : cur?.targetLineIndex ?? null,
    note: typeof note === 'string' ? note.slice(0, 1000) : null, createdAt: now,
  };
  return approveRevision({ user, r, rev: pushRevision, pushRevision, config, deps, generation, seenBlobSha, now });
}

export async function rejectReport({ user, id, generation, reason, now = new Date() }) {
  const { r, error } = await loadForAction({ user, id, generation, now });
  if (error) return error;
  if (typeof reason !== 'string' || reason.trim().length < 3) return err(400, 'reason_required');
  const updated = await ErrorReport.findOneAndUpdate(
    { _id: r._id, workflowGeneration: generation, state: 'open', 'manual.assignee': user._id, 'publish.status': { $nin: ['in_progress', 'unknown_needs_reconcile', 'pr_opened'] } },
    {
      $set: { state: 'closed_rejected', status: 'rejected', closedAt: now, resolvedAt: now, closeReason: 'volunteer_rejected', 'manual.status': 'none', 'dispatch.publish': false },
      $inc: { workflowGeneration: 1 },
      $push: { decisions: { decisionId: newId('dec'), source: 'volunteer', decision: 'rejected', reasonCode: 'volunteer', message: reason.slice(0, 2000), actorId: user._id, actorName: user.name, revision: r.currentRevision, generation, at: now } },
    },
    { returnDocument: 'after' },
  ).lean();
  if (!updated) return err(409, 'stale_view');
  await logEvent(r._id, 'rejected', userActor(user), updated.workflowGeneration, { reason: reason.slice(0, 500) });
  return ok({ generation: updated.workflowGeneration });
}

/**
 * דחיית דיווח שכבר אושר — הפעולה היחידה עליו (בלי לקיחה). ממתין לפרסום: הפרסום מבוטל.
 * PR פתוח: הדיווח נסגר וה-PR נסגר ב-GitHub עם הסיבה. בזמן כתיבה ל-GitHub — חסום עד שתסתיים.
 */
export async function rejectApprovedReport({ user, id, generation, reason, config, deps, now = new Date() }) {
  if (!canHandleCorrections(user)) return err(403, 'Forbidden');
  if (!isId(id) || !Number.isSafeInteger(generation)) return err(400, 'invalid_request');
  if (typeof reason !== 'string' || reason.trim().length < 3) return err(400, 'reason_required');
  const r = await ErrorReport.findById(id).lean();
  if (!r) return err(404, 'not_found');
  if (r.reportKind === 'link_target') return err(409, 'link_target_requires_registry_review');
  if (r.state !== 'open') return err(409, 'final_state');
  if (r.workflowGeneration !== generation) return err(409, 'stale_view');
  const pub = r.publish?.status;
  if (pub === 'in_progress' || pub === 'unknown_needs_reconcile') return err(409, 'publish_in_progress');
  if (pub !== 'ready' && pub !== 'pr_opened') return err(409, 'not_approved');
  const prNumber = pub === 'pr_opened' ? r.publish.prNumber : null;
  const message = reason.slice(0, 2000);
  const updated = await ErrorReport.findOneAndUpdate(
    // התנאי על publish.status מונע מרוץ מול ה-worker (שמעביר ready → in_progress מותנה-גרסה).
    { _id: r._id, workflowGeneration: generation, state: 'open', 'publish.status': pub },
    {
      $set: {
        state: 'closed_rejected', status: 'rejected', closedAt: now, resolvedAt: now, closeReason: 'volunteer_rejected_after_approval',
        'manual.status': 'none', 'dispatch.publish': false, 'publish.status': 'failed',
        'publish.lastError': prNumber ? 'pr_closed_by_rejection' : 'rejected_before_publish', 'publish.updatedAt': now,
      },
      $inc: { workflowGeneration: 1 },
      $push: { decisions: { decisionId: newId('dec'), source: 'volunteer', decision: 'rejected', reasonCode: 'rejected_after_approval', message, actorId: user._id, actorName: user.name, revision: r.currentRevision, generation, at: now } },
    },
    { returnDocument: 'after' },
  ).lean();
  if (!updated) return err(409, 'stale_view');
  await cancelActiveJobs(r._id, 'publish', 'rejected_after_approval', updated.workflowGeneration);
  let prClosed = null;
  if (prNumber) {
    try {
      const client = createRepoClient({ repo: config.publish.repo, token: config.publish.token || null, fetchImpl: deps?.githubFetch || fetch });
      await client.commentOnIssue(prNumber, `הדיווח נדחה במערכת תיקוני הטקסט ע"י ${user.name || 'מתנדב'}: ${message}`);
      await client.updatePull(prNumber, { state: 'closed' });
      prClosed = true;
    } catch (e) {
      // הדיווח כבר סגור; ה-PR נשאר פתוח לסגירה ידנית — מתועד ומוחזר למסך.
      prClosed = false;
      await logEvent(r._id, 'pr_close_failed', userActor(user), updated.workflowGeneration, { prNumber, error: e.status ? `github_${e.status}` : 'network' });
    }
  }
  await logEvent(r._id, 'rejected_after_approval', userActor(user), updated.workflowGeneration, { reason: message.slice(0, 500), prNumber, prClosed });
  return ok({ generation: updated.workflowGeneration, prNumber, prClosed });
}

/** סגירה ידנית (למשל דיווח חופשי שטופל מחוץ למערכת). */
export async function closeManualReport({ user, id, generation, note, now = new Date() }) {
  const { r, error } = await loadForAction({ user, id, generation, now });
  if (error) return error;
  const updated = await ErrorReport.findOneAndUpdate(
    { _id: r._id, workflowGeneration: generation, state: 'open', 'manual.assignee': user._id, 'publish.status': { $nin: ['in_progress', 'unknown_needs_reconcile', 'pr_opened'] } },
    {
      $set: { state: 'closed_manual', status: 'resolved', closedAt: now, resolvedAt: now, closeReason: 'volunteer_closed', 'manual.status': 'none', 'dispatch.publish': false },
      $inc: { workflowGeneration: 1 },
      $push: { decisions: { decisionId: newId('dec'), source: 'volunteer', decision: 'closed_manual', message: typeof note === 'string' ? note.slice(0, 2000) : '', actorId: user._id, actorName: user.name, generation, at: now } },
    },
    { returnDocument: 'after' },
  ).lean();
  if (!updated) return err(409, 'stale_view');
  await logEvent(r._id, 'closed_manual', userActor(user), updated.workflowGeneration);
  return ok({ generation: updated.workflowGeneration });
}

// דיווח שפורסם אינו נפתח מחדש: התיקון כבר במקור, ואישור חוזר היה יוצר שינוי כפול.
const REOPENABLE_STATES = ['closed_rejected', 'closed_manual', 'closed_already_fixed'];

/** פתיחה מחדש של דיווח סגור: חוזר לתור הידני (לא משויך), בלי אישור ובלי פרסום ממתין. */
export async function reopenReport({ user, id, generation, now = new Date() }) {
  if (!canHandleCorrections(user)) return err(403, 'Forbidden');
  if (!isId(id) || !Number.isSafeInteger(generation)) return err(400, 'invalid_request');
  const r = await ErrorReport.findById(id).select('state workflowGeneration reportKind').lean();
  if (!r) return err(404, 'not_found');
  if (r.reportKind === 'link_target') return err(409, 'link_target_requires_registry_review');
  if (!REOPENABLE_STATES.includes(r.state)) return err(409, 'not_reopenable');
  const updated = await ErrorReport.findOneAndUpdate(
    { _id: id, workflowGeneration: generation, state: { $in: REOPENABLE_STATES } },
    {
      $set: {
        ...manualQueueSet('reopened', now), state: 'open', closedAt: null, resolvedAt: null, closeReason: null,
        'approval.authority': 'none', 'approval.scope': 'none', 'approval.changeId': null,
        'publish.status': 'not_ready', 'publish.changeId': null, 'dispatch.publish': false,
      },
      $inc: { workflowGeneration: 1 },
    },
    { returnDocument: 'after' },
  ).lean();
  if (!updated) return err(409, 'stale_view');
  await logEvent(updated._id, 'reopened', userActor(user), updated.workflowGeneration, { from: r.state });
  return ok({ generation: updated.workflowGeneration });
}

/** שליחה מחודשת לשירות — רק כפעולה מפורשת. */
export async function resubmitToService({ user, id, generation, config, now = new Date() }) {
  const { r, error } = await loadForAction({ user, id, generation, now });
  if (error) return error;
  if (!config.verify.enabled) return err(409, 'service_disabled', { reason: config.verify.disabledReason });
  const rev = currentRevisionOf(r);
  if (!rev || computeNewLine(rev) === null) return err(400, 'no_proposal');
  const updated = await ErrorReport.findOneAndUpdate(
    { _id: r._id, workflowGeneration: generation, state: 'open', 'manual.assignee': user._id, 'publish.status': { $nin: ['in_progress', 'unknown_needs_reconcile', 'pr_opened'] } },
    resubmitToServiceUpdate(config),
    { returnDocument: 'after' },
  ).lean();
  if (!updated) return err(409, 'stale_view');
  await logEvent(r._id, 'resubmitted_to_service', userActor(user), updated.workflowGeneration, { requestId: updated.verification.requestId });
  return ok({ generation: updated.workflowGeneration });
}

/** בחירת מקור ידנית: ספרים במאגר לפי שם, למי שאינו יודע את הנתיב. */
export async function searchSourceBooks({ user, id, query, config, deps }) {
  if (!canHandleCorrections(user)) return err(403, 'Forbidden');
  if (!isId(id)) return err(404, 'not_found');
  if (typeof query !== 'string') return err(400, 'invalid_request');
  const r = await ErrorReport.findById(id).select('reportKind').lean();
  if (!r) return err(404, 'not_found');
  if (r.reportKind === 'link_target') return err(409, 'link_target_requires_registry_review');
  try {
    const git = gitSourceFor(config, deps, config.sourceHeadTtlMs);
    const { paths, incomplete } = await listBookPaths(git, (await git.getHead()).commitSha);
    return ok({ ...searchBooks(paths, query), incomplete });
  } catch (e) {
    return err(503, 'source_unavailable', { detail: e.status ? `github_${e.status}` : 'network' });
  }
}

/** בחירת מקור ידנית, לפני הקלדת מספר שורה: האם הקובץ קיים וקריא, וכמה שורות יש בו. */
export async function checkSourcePath({ user, id, path, config, deps }) {
  if (!canHandleCorrections(user)) return err(403, 'Forbidden');
  if (!isId(id)) return err(404, 'not_found');
  if (!isAllowedRepoPath(path)) return err(400, 'path_not_allowed');
  const r = await ErrorReport.findById(id).select('reportKind').lean();
  if (!r) return err(404, 'not_found');
  if (r.reportKind === 'link_target') return err(409, 'link_target_requires_registry_review');
  try {
    const git = gitSourceFor(config, deps);
    const head = await git.getHead();
    const f = await git.getFile(path, head.commitSha);
    if (!f) return err(404, 'file_not_found');
    if (f.lossy) return err(409, 'non_utf8_source');
    return ok({ path, lineCount: splitSourceLines(f.content).lines.length });
  } catch (e) {
    return err(503, 'source_unavailable', { detail: e.status ? `github_${e.status}` : 'network' });
  }
}

/** בחירת מקור ידנית: מחזיר את השורה העדכנית ביעד שנבחר (לתצוגת diff לפני אישור). */
export async function previewSourceChoice({ user, id, path, lineIndex, config, deps }) {
  if (!canHandleCorrections(user)) return err(403, 'Forbidden');
  if (!isId(id)) return err(404, 'not_found');
  if (!isAllowedRepoPath(path) || !Number.isSafeInteger(lineIndex) || lineIndex < 0) return err(400, 'path_not_allowed');
  const r = await ErrorReport.findById(id).select('_id workflowGeneration state reportKind').lean();
  if (!r) return err(404, 'not_found');
  if (r.reportKind === 'link_target') return err(409, 'link_target_requires_registry_review');
  if (r.state !== 'open') return err(409, 'final_state');
  try {
    const git = gitSourceFor(config, deps);
    const head = await git.getHead();
    const f = await git.getFile(path, head.commitSha);
    if (!f) return err(404, 'file_not_found');
    if (f.lossy) return err(409, 'non_utf8_source');
    const parsed = splitSourceLines(f.content);
    const { lines } = parsed;
    if (lineIndex >= lines.length) return err(400, 'line_out_of_range', { lineCount: lines.length });
    const from = Math.max(0, lineIndex - 2);
    await logEvent(r._id, 'source_chosen_preview', userActor(user), r.workflowGeneration, { path, lineIndex, blobSha: f.blobSha });
    return ok({
      path, lineIndex, commitSha: head.commitSha, blobSha: f.blobSha, line: lines[lineIndex].text,
      neighbors: lines.slice(from, lineIndex + 3).map((l, i) => ({ lineIndex: from + i, text: l.text })),
      context: extractLineContext(parsed, lineIndex, config.diffContextLines),
    });
  } catch (e) {
    return err(503, 'source_unavailable', { detail: e.status ? `github_${e.status}` : 'network' });
  }
}
