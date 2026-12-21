/**
 * POST /api/plugin-reports — ציבורי (התוכנה והטופס באתר שולחים בלי חשבון):
 * rate limit, קבלה (admission) לפי תקציב זיכרון, תקרת גוף, קליטה.
 */
import connectDBDefault from '../db.js';
import { checkRateLimit } from '../rate-limit.js';
import { getClientIp } from '../client-ip.js';
import { readJsonBodyLimited } from '../corrections/report-email.js';
import { createAppReportAdmission } from '../app-reports/handler.js';
import { MAX_PLUGIN_REPORT_BODY_BYTES } from './limits.js';
import { ingestPluginReport } from './service.js';

const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

// גוף עם תמונות מחזיק לרגע את ה-chunks, המערך המאוחד, המחרוזת והאובייקט המפוענח.
// תקציב לפי Content-Length מגביל את סכום הגופים שנקלטים במקביל בתהליך.
export const PLUGIN_REPORT_MAX_INFLIGHT_BYTES = 2 * MAX_PLUGIN_REPORT_BODY_BYTES;
export const PLUGIN_REPORT_MAX_CONCURRENT = 4;

export const createPluginReportAdmission = (overrides = {}) => createAppReportAdmission({
  maxInflightBytes: PLUGIN_REPORT_MAX_INFLIGHT_BYTES,
  maxConcurrent: PLUGIN_REPORT_MAX_CONCURRENT,
  maxBodyBytes: MAX_PLUGIN_REPORT_BODY_BYTES,
  ...overrides,
});

const pluginReportAdmission = createPluginReportAdmission();

const busy = () => new Response(JSON.stringify({ error: 'Report intake is busy; retry later' }), {
  status: 503,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'retry-after': '5' },
});

/**
 * @param {Request} request
 * @param {{saveFile:Function, deleteFile:Function, notify?:Function, connectDB?:Function,
 * rateLimit?:Function, admission?:ReturnType<typeof createPluginReportAdmission>, ingest?:Function}} deps
 */
export async function handlePluginReportPost(request, deps) {
  try {
    const rateLimit = deps.rateLimit || ((req) => checkRateLimit(getClientIp(req), 'plugin-report', 8, 'minute'));
    if (!rateLimit(request)) return json({ error: 'Too many requests' }, 429);

    const permit = (deps.admission || pluginReportAdmission).acquire(request);
    if (permit?.tooLarge) return json({ error: 'Body too large' }, 413);
    if (!permit) return busy();
    try {
      let body;
      try {
        body = await readJsonBodyLimited(request, MAX_PLUGIN_REPORT_BODY_BYTES);
      } catch (err) {
        if (err?.code === 'BODY_TOO_LARGE') return json({ error: 'Body too large' }, 413);
        return json({ error: 'Invalid JSON body' }, 400);
      }
      if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        return json({ error: 'Invalid JSON body' }, 400);
      }

      await (deps.connectDB || connectDBDefault)();
      const result = await (deps.ingest || ingestPluginReport)(body, deps);
      return json(result.body, result.status);
    } finally {
      permit.release();
    }
  } catch (error) {
    console.error('Error saving plugin report:', error);
    return json({ error: 'Failed to save report' }, 500);
  }
}
