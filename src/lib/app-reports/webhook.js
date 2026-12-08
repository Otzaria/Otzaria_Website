/**
 * POST /api/app-reports/github-webhook — אירועי issues מ-GitHub, כמסלול מהיר לצד ה-cron.
 * האירוע משמש טריגר בלבד: המצב נקרא מחדש מ-GitHub, כך שגם משלוח חתום שהוקלט ושודר שוב לא ישקר.
 */
import crypto from 'crypto';
import connectDBDefault from '../db.js';
import AppReport from '../../models/AppReport.js';
import { getAppReportsConfig } from './config.js';
import { handleIssueStateChange } from './state-change.js';
import { DEFAULT_PRODUCT, getProduct, productByRepo } from './products.js';
import { handleIssueFetchError, locationFilter, relocateIssue } from './transfer.js';
import { githubForRepo } from './issue-location.js';

// אירוע issues אמיתי קטן בהרבה; התקרה נאכפת לפני חישוב החתימה.
export const MAX_WEBHOOK_BODY_BYTES = 1024 * 1024;
const HANDLED_ACTIONS = new Set(['closed', 'reopened']);

const empty = (status) => new Response(null, { status });
const json = (body, status) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

/** השוואת חתימת `X-Hub-Signature-256` מול HMAC-SHA256 של הגוף הגולמי, בזמן קבוע. */
export function verifyGithubSignature(rawBody, header, secret) {
  if (!secret || typeof header !== 'string' || !header.startsWith('sha256=')) return false;
  const expected = Buffer.from(`sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`);
  const received = Buffer.from(header);
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

async function readRawBodyLimited(request, maxBytes) {
  const declared = Number(request.headers.get('content-length') || '');
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!request.body) return Buffer.alloc(0);
  const reader = request.body.getReader();
  const chunks = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > maxBytes) {
      try { await reader.cancel(); } catch { /* כבר נסגר */ }
      return null;
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

/**
 * @param {Request} request
 * @param {{config?:object, connectDB?:Function, fetchImpl?:Function, githubFor?:(product:string) => object|null, sendClosedMail:Function,
 *          schedule?:(work:() => Promise<void>) => void, Model?:object}} deps
 *   schedule — מריץ את העבודה אחרי התשובה (ב-route: `after`); GitHub מוותר על משלוח אחרי 10 שניות.
 */
export async function handleGithubWebhook(request, deps) {
  const config = deps.config || getAppReportsConfig();
  if (!config.webhookSecret) return json({ error: 'Webhook not configured' }, 503);

  const raw = await readRawBodyLimited(request, MAX_WEBHOOK_BODY_BYTES);
  if (raw === null) return json({ error: 'Body too large' }, 413);
  if (!verifyGithubSignature(raw, request.headers.get('x-hub-signature-256'), config.webhookSecret)) {
    return json({ error: 'Invalid signature' }, 401);
  }

  const event = request.headers.get('x-github-event');
  if (event !== 'issues') return empty(204);

  let payload;
  try {
    payload = JSON.parse(raw.toString('utf8'));
  } catch {
    return json({ error: 'Invalid JSON body' }, 400);
  }

  const number = payload?.issue?.number;
  const repo = payload?.repository?.full_name;
  if (payload?.action === 'transferred' && Number.isInteger(number) && typeof repo === 'string' && !payload.issue.pull_request) {
    return handleTransferEvent(payload, request.headers.get('x-github-delivery'), { ...deps, config });
  }
  if (!HANDLED_ACTIONS.has(payload?.action) || !Number.isInteger(number) || payload.issue.pull_request) return empty(204);
  // ריפו של מוצר: הדיווחים שלו. ריפו אחר: רק issue שדיווח הועבר אליו (issueRepo), ובלי דיווח כזה — מתעלמים.
  const product = productByRepo(repo);
  if (!product && !(await hasRelocatedReport(repo, number, deps))) return empty(204);
  if (!config.githubToken && !deps.githubFor && !deps.githubForRepo) return json({ error: 'GitHub token not configured' }, 503);

  const work = () => syncIssueFromGithub(number, { ...deps, config, product: product || undefined, repo });
  if (deps.schedule) {
    deps.schedule(work);
    return empty(202);
  }
  await work();
  return empty(202);
}

/** האם דיווח כלשהו נמצא עכשיו ב-issue הזה בריפו שאינו של מוצר. כשל במסד: מעבדים, וה-cron משלים. */
async function hasRelocatedReport(repo, number, deps) {
  try {
    await (deps.connectDB || connectDBDefault)();
    return Boolean(await (deps.Model || AppReport).exists(locationFilter(repo, number)));
  } catch {
    return true;
  }
}

/** המיקום החדש מתוך payload של `transferred` (changes.new_issue / new_repository), או null. */
export function transferTarget(payload) {
  const issue = payload?.changes?.new_issue;
  const repo = payload?.changes?.new_repository?.full_name;
  if (!Number.isInteger(issue?.number) || typeof repo !== 'string' || !/^[\w.-]+\/[\w.-]+$/.test(repo)) return null;
  const url = typeof issue.html_url === 'string' && issue.html_url.startsWith('https://github.com/') ? issue.html_url : null;
  return { repo, number: issue.number, url, nodeId: typeof issue.node_id === 'string' ? issue.node_id : null };
}

/**
 * Transfer issue: הנתונים מה-payload החתום (הכתובת הישנה רק מפנה, אין מה לקרוא בה). גם ריפו מקור/יעד
 * שאינו ממופה מטופל, כי דיווח שכבר הועבר לריפו כזה עשוי לעבור שוב. משלוח חוזר — no-op (relocateIssue).
 */
async function handleTransferEvent(payload, deliveryId, deps) {
  const to = transferTarget(payload);
  if (!to) return empty(204);
  const from = { repo: payload.repository.full_name, number: payload.issue.number };
  const work = async () => {
    try {
      await (deps.connectDB || connectDBDefault)();
      const { moved } = await relocateIssue(from, to, { Model: deps.Model, now: new Date(), source: 'webhook', deliveryId: deliveryId || null });
      // אירועי העברה מגיעים לפעמים בסדר הפוך (A→B→C: האירוע של B→C לפני זה של A→B), ואירוע closed של היעד
      // יכול להקדים את ה-transferred. כשהדיווח נקלט במיקום חדש קוראים אותו מיד מ-GitHub: זה מזהה העברה נוספת
      // ומטפל במצב הנוכחי (סגירה שהקדימה) בלי להמתין ל-cron.
      if (moved > 0 && (deps.githubFor || deps.githubForRepo || deps.config?.githubToken)) {
        await syncIssueFromGithub(to.number, { ...deps, config: deps.config, product: productByRepo(to.repo) || undefined, repo: to.repo, onlyIfChanged: true });
      }
    } catch (error) {
      // ה-cron יזהה את ההעברה בקריאת ה-issue (הפניה) בריצה הבאה.
      console.error(`App reports webhook: transfer of ${from.repo}#${from.number} failed:`, error?.message);
    }
  };
  if (deps.schedule) {
    deps.schedule(work);
    return empty(202);
  }
  await work();
  return empty(202);
}

/**
 * קורא את ה-issue מ-GitHub ומעדכן את הדיווחים המקושרים; issue שאינו שלנו מתעלם. לעולם אינו זורק.
 * @param {number} number
 * @param {{product?:string, repo?:string, config:object, githubFor?:Function, githubForRepo?:Function, fetchImpl?:Function, connectDB?:Function, Model?:object, sendClosedMail:Function}} deps
 *   repo — הריפו של ה-issue; ברירת מחדל ריפו המוצר. ריפו שאינו של מוצר: דיווחים שהועברו אליו.
 */
export async function syncIssueFromGithub(number, deps) {
  // ריפו של מוצר בשמו הקנוני (ה-payload של GitHub עשוי להגיע ברישיות אחרת)
  const mapped = productByRepo(deps.repo);
  const repo = mapped ? getProduct(mapped).repo : deps.repo || getProduct(deps.product || DEFAULT_PRODUCT).repo;
  const product = productByRepo(repo) || deps.product || DEFAULT_PRODUCT;
  try {
    await (deps.connectDB || connectDBDefault)();
    const Model = deps.Model || AppReport;
    if (!(await Model.exists(locationFilter(repo, number)))) return;
    const github = githubForRepo(deps, repo);
    if (!github) return;
    let issue;
    try {
      issue = await github.getIssue(number);
    } catch (err) {
      // issue שהועבר או שלא נמצא אינו "נסגר": מעבירים או מסמנים, בלי מייל סגירה
      if (await handleIssueFetchError(err, { repo, number }, { Model, now: new Date(), source: 'webhook' })) return;
      throw err;
    }
    // אימות אחרי העברה: מטפלים רק אם המצב ב-GitHub שונה ממה שבמסד (סגירה שהקדימה את ההעברה), בלי לכתוב סתם
    if (deps.onlyIfChanged && !(await Model.exists({ ...locationFilter(repo, number), $or: [{ issueState: { $ne: issue.state } }, { issueLocationStatus: { $ne: null } }] }))) return;
    await handleIssueStateChange(issue, { ...deps, product, repo, github, now: new Date() });
  } catch (error) {
    // ה-cron יסנכרן את ה-issue בריצה הבאה.
    console.error(`App reports webhook: ${repo} issue #${number} failed:`, error?.message);
  }
}
