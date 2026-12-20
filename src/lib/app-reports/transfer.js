/**
 * issue של דיווח שהועבר לריפו אחר (Transfer issue ב-GitHub).
 * המזהה היציב של דיווח הוא reportId; המיקום ב-GitHub (מוצר/ריפו + מספר) הוא רק שדה שמתעדכן,
 * והמיקום הקודם נשמר ב-locationHistory. קבצים, פרטי המדווח והיסטוריית הפנייה לא נוגעים.
 * 404/410 או הפניה לעולם אינם נחשבים סגירה: מעבירים למיקום החדש, או מסמנים needs-reconcile.
 */
import AppReport from '../../models/AppReport.js';
import { createGithubClient, issueHtmlUrl } from './github.js';
import { DEFAULT_PRODUCT, PRODUCT_KEYS, getProduct, issueFilter, productByRepo, productOf } from './products.js';

export const RECONCILE_BATCH = 50;

/** הדיווחים שה-issue שלהם נמצא ב-repo#number (ריפו של מוצר או ריפו שאינו ממופה). */
export function locationFilter(repo, issueNumber) {
  const product = productByRepo(repo);
  return product ? issueFilter(product, issueNumber) : { issueRepo: repo, issueNumber };
}

/** הריפו שבו נמצא ה-issue של הדיווח עכשיו. */
export const repoOf = (doc) => doc.issueRepo || getProduct(productOf(doc)).repo;

/**
 * העברת כל הדיווחים מ-from ל-to. אידמפוטנטי: משלוח חוזר (אותו deliveryId, או מיקום שכבר אינו מכיל דיווחים)
 * אינו משנה דבר. היעד בריפו של מוצר → product מתעדכן; ריפו אחר → issueRepo בשמו המלא.
 * @param {{repo:string, number:number}} from
 * @param {{repo:string, number:number, url?:string|null, nodeId?:string|null}} to
 * @param {{Model?:object, now?:Date, source:string, deliveryId?:string|null}} opts
 * @returns {Promise<{moved:number, duplicate?:boolean}>}
 */
export async function relocateIssue(from, to, { Model = AppReport, now = new Date(), source, deliveryId = null }) {
  if (!Number.isInteger(to?.number) || typeof to?.repo !== 'string' || !to.repo.includes('/')) {
    throw new Error('relocateIssue: invalid target location');
  }
  if (deliveryId && await Model.exists({ 'locationHistory.deliveryId': deliveryId })) return { moved: 0, duplicate: true };
  const sameRepo = from.repo.toLowerCase() === to.repo.toLowerCase();
  if (sameRepo && from.number === to.number) return { moved: 0 };

  const toProduct = productByRepo(to.repo);
  const previous = {
    product: { $ifNull: ['$product', DEFAULT_PRODUCT] },
    repo: { $literal: from.repo },
    issueNumber: '$issueNumber',
    issueUrl: '$issueUrl',
    issueNodeId: { $ifNull: ['$issueNodeId', null] },
    movedAt: { $literal: now },
    source: { $literal: source },
    deliveryId: { $literal: deliveryId },
  };
  const set = {
    issueNumber: { $literal: to.number },
    issueUrl: { $literal: to.url || issueHtmlUrl(to.repo, to.number) },
    issueNodeId: { $literal: to.nodeId ?? null },
    issueRepo: { $literal: toProduct ? null : to.repo },
    issueLocationStatus: null,
    issueLocationError: null,
    // נבדק ראשון בסנכרון הבא, במיקום החדש
    issueCheckedAt: null,
    // ניקוי/הודעת סגירה שנבדקו במיקום הישן אינם הרשאה לפעול במיקום החדש,
    // גם כאשר ה-issue קיבל שם את אותו מספר ובדיקתו הקודמת כבר הייתה null.
    issueStateRevision: { $add: [{ $ifNull: ['$issueStateRevision', 0] }, 1] },
    'payloadCleanup.leaseToken': null,
    'payloadCleanup.leaseUntil': null,
    'payloadCleanup.nextAttemptAt': null,
    // מספרים בתוך הבדיקה האוטומטית הם מספרים במיקום שבו נקבעו, ולכן עוברים עם ה-issue:
    // הכפילות שאליה הדיווח (שלא נפתח) מקושר היא אותו issue, והכפילות שנסגרת בהמשך נשארת בריפו שבו נקבעה.
    triage: {
      $cond: [
        { $eq: [{ $type: '$triage' }, 'object'] },
        { $mergeObjects: [
          '$triage',
          { $cond: [{ $eq: ['$triage.linkedIssue', '$issueNumber'] }, { linkedIssue: { $literal: to.number }, linkedIssueRepo: { $literal: to.repo } }, {}] },
          { $cond: [
            { $and: [
              { $eq: [{ $type: '$triage.followUp' }, 'object'] },
              { $gt: ['$triage.followUp.duplicateOf', null] },
              { $eq: [{ $ifNull: ['$triage.followUp.duplicateOfRepo', null] }, null] },
            ] },
            { followUp: { $mergeObjects: ['$triage.followUp', { duplicateOfRepo: { $literal: from.repo } }] } },
            {},
          ] },
        ] },
        '$triage',
      ],
    },
    locationHistory: { $concatArrays: [{ $ifNull: ['$locationHistory', []] }, [previous]] },
    ...(toProduct ? { product: { $literal: toProduct } } : {}),
  };
  // הסינון לפי המיקום הישן הוא שמונע העברה כפולה גם בלי deliveryId
  // pipeline: המיקום הישן של כל מסמך (issueUrl/issueNodeId שלו) נכנס להיסטוריה באותה כתיבה אטומית
  const res = await Model.updateMany(locationFilter(from.repo, from.number), [{ $set: set }], { updatePipeline: true });
  return { moved: res.modifiedCount ?? 0 };
}

/**
 * כתיבה ל-issue החזירה 301: ה-issue הועבר ועוד לא נקלט (webhook שאבד או שהקדים). קוראים אותו (GET עוקב אחרי
 * ההפניה) ומעבירים את הדיווחים למיקום החדש. הכתיבה עצמה לא התבצעה, ולכן אפשר לנסות שוב במיקום החדש.
 * @returns {Promise<{repo:string, number:number}|null>} המיקום החדש, או null אם ה-issue לא הועבר
 */
export async function relocateIfMoved(github, from, { Model = AppReport, now = new Date(), source }) {
  try {
    await github.getIssue(from.number);
    return null;
  } catch (err) {
    if (err?.status !== 301 || !err.moved) return null;
    await relocateIssue(from, { repo: err.moved.repo, number: err.moved.number, url: err.moved.url, nodeId: err.moved.nodeId }, { Model, now, source });
    return { repo: err.moved.repo, number: err.moved.number };
  }
}

/**
 * טיפול בשגיאת קריאה של issue בסנכרון: הועבר → העברה; 404/410 → needs-reconcile. אחרת false (שגיאה רגילה).
 * @returns {Promise<'moved'|'needs-reconcile'|false>}
 */
export async function handleIssueFetchError(err, from, { Model = AppReport, now = new Date(), source }) {
  if (err?.status === 301 && err.moved) {
    await relocateIssue(from, { repo: err.moved.repo, number: err.moved.number, url: err.moved.url, nodeId: err.moved.nodeId }, { Model, now, source });
    return 'moved';
  }
  if (err?.status === 404 || err?.status === 410) {
    await markNeedsReconcile(from, err, { Model, now });
    return 'needs-reconcile';
  }
  return false;
}

async function markNeedsReconcile(from, err, { Model, now }) {
  await Model.updateMany(locationFilter(from.repo, from.number), {
    $set: { issueLocationStatus: 'needs-reconcile', issueLocationError: String(err?.message || err).slice(0, 500), issueCheckedAt: now,
      'payloadCleanup.leaseToken': null, 'payloadCleanup.leaseUntil': null,
    },
    $inc: { issueStateRevision: 1 },
  });
}

/**
 * תיקון מיקומים: לכל issue של דיווח פתוח (או מסומן needs-reconcile) — קריאה מ-GitHub ובדיקה שלא הועבר.
 * ברירת המחדל dry-run: מחזיר את התוכנית בלי לכתוב. apply:true — מעביר את שהועברו ומסמן את שלא נמצאו.
 * לעולם אינו סוגר דיווח ואינו שולח מייל.
 * @param {{apply?:boolean, limit?:number, config?:object, fetchImpl?:Function, githubForRepo?:(repo:string) => object|null, Model?:object, now?:Date}} deps
 */
export async function reconcileIssueLocations(deps = {}) {
  const { apply = false, limit = RECONCILE_BATCH, Model = AppReport, now = new Date() } = deps;
  const clientFor = deps.githubForRepo
    || ((repo) => (deps.config?.githubToken ? createGithubClient({ token: deps.config.githubToken, repo, fetchImpl: deps.fetchImpl }) : null));

  const groups = await Model.aggregate([
    { $match: { issueNumber: { $ne: null }, $or: [{ issueState: 'open' }, { issueLocationStatus: 'needs-reconcile' }] } },
    { $group: {
      _id: { product: { $ifNull: ['$product', DEFAULT_PRODUCT] }, issueRepo: { $ifNull: ['$issueRepo', null] }, issueNumber: '$issueNumber' },
      reportIds: { $push: '$reportId' }, checkedAt: { $min: '$issueCheckedAt' },
    } },
    { $sort: { checkedAt: 1, '_id.issueNumber': 1 } },
    { $limit: limit },
  ]);

  const result = { dryRun: !apply, checked: 0, ok: 0, moved: [], missing: [], errors: [] };
  for (const { _id, reportIds } of groups) {
    const product = PRODUCT_KEYS.includes(_id.product) ? _id.product : DEFAULT_PRODUCT;
    const from = { repo: _id.issueRepo || getProduct(product).repo, number: _id.issueNumber };
    const github = clientFor(from.repo);
    if (!github) {
      result.errors.push({ ...from, reportIds, error: 'GitHub not configured' });
      continue;
    }
    result.checked += 1;
    try {
      await github.getIssue(from.number);
      result.ok += 1;
      if (apply) {
        await Model.updateMany(locationFilter(from.repo, from.number), {
          // גם issues תקינים צריכים להתקדם לסוף התור, אחרת האצווה הראשונה
          // תחזור בכל ריצה ו-issues שהועברו מעבר לה לעולם לא ייבדקו.
          $set: { issueLocationStatus: null, issueLocationError: null, issueCheckedAt: now },
        });
      }
    } catch (err) {
      if (err?.status === 301 && err.moved) {
        result.moved.push({ from, to: { repo: err.moved.repo, number: err.moved.number, url: err.moved.url }, reportIds });
      } else if (err?.status === 404 || err?.status === 410) {
        result.missing.push({ ...from, status: err.status, reportIds });
      } else {
        result.errors.push({ ...from, reportIds, error: err?.message || String(err) });
        continue;
      }
      if (apply) await handleIssueFetchError(err, from, { Model, now, source: 'reconcile' });
    }
  }
  return result;
}
