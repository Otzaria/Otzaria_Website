/**
 * GET /api/plugin-reports/[reportId]/images/[index] — תמונה מדיווח על תוסף.
 * גישה: מנהל תוספים (admin / admin_plugins), או בעל התוסף (isPluginOwner). אחרת 404 (לא חושפים קיום).
 * משתמש לא מחובר מופנה לדף ההתחברות וחוזר אחריו לאותה תמונה (הקישור במייל למפתח).
 */
import connectDBDefault from '../db.js';
import User from '../../models/User.js';
import Plugin from '../../models/Plugin.js';
import PluginReport from '../../models/PluginReport.js';
import { hasPluginsAccess } from '../roles.js';
import { isPluginOwner } from '../pluginVisibility.js';
import { loadPluginReportImage } from './service.js';

const NO_STORE = { 'cache-control': 'private, no-store' };
const jsonNoStore = (body, status) => Response.json(body, { status, headers: NO_STORE });

export const pluginReportImagePath = (reportId, index) =>
  `/api/plugin-reports/${encodeURIComponent(reportId)}/images/${index}`;

/**
 * @param {Request} request
 * @param {{reportId:string, index:string}} params
 * @param {{getSession:Function, readFile:Function, baseUrl?:string, connectDB?:Function}} deps
 */
export async function handlePluginReportImageGet(request, { reportId, index }, deps) {
  try {
    const session = await deps.getSession();
    if (!session?.user?.id) {
      const callbackUrl = pluginReportImagePath(reportId, index);
      const base = deps.baseUrl || request.url;
      return new Response(null, {
        status: 302,
        headers: { ...NO_STORE, location: new URL(`/auth/login?callbackUrl=${encodeURIComponent(callbackUrl)}`, base).toString() },
      });
    }

    await (deps.connectDB || connectDBDefault)();
    const user = await User.findById(session.user.id).select('role roles').lean();
    if (!user) return jsonNoStore({ error: 'Unauthorized' }, 401);

    const report = await PluginReport.findOne({ reportId }).select('pluginId').lean();
    let allowed = false;
    if (report) {
      if (hasPluginsAccess(user)) allowed = true;
      else if (report.pluginId) {
        const plugin = await Plugin.findById(report.pluginId).select('authorId').lean();
        allowed = isPluginOwner(plugin, session.user.id);
      }
    }
    if (!allowed) return jsonNoStore({ error: 'Image not found' }, 404);

    const image = await loadPluginReportImage(reportId, index, deps.readFile);
    if (!image) return jsonNoStore({ error: 'Image not found' }, 404);
    return new Response(image.buffer, {
      status: 200,
      headers: {
        'content-type': image.contentType,
        'content-disposition': `inline; filename="${image.filename}"`,
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; sandbox",
        ...NO_STORE,
      },
    });
  } catch (error) {
    console.error('Plugin report image download failed:', error?.message);
    return jsonNoStore({ error: 'Failed to load image' }, 500);
  }
}
