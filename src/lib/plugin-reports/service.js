/**
 * קליטת דיווח על תוסף (POST /api/plugin-reports), בלי תלות ב-Next: הבדיקות רצות מול Mongo אמיתי,
 * ושמירת הקבצים והמייל מוזרקים. תמונות מאומתות לפני כל כתיבה; נשמרות ב-GridFS לפני הרשומה,
 * ונמחקות אם הרשומה לא נכתבה.
 */
import crypto from 'node:crypto';
import PluginReport from '../../models/PluginReport.js';
import Plugin from '../../models/Plugin.js';
import User from '../../models/User.js';
import { normalizeEmailInput, validateEmail } from '../validation-utils.js';
import { parsePluginRef } from '../pluginRef.js';
import { IMAGE_TYPES } from '../app-reports/validation.js';
import { validatePluginReportImages } from './images.js';

export const REPORT_TYPES = ['bug', 'crash', 'content', 'other'];
export const MAX_DETAILS_LENGTH = 5000;

// חלון מניעת כפילות: דיווח זהה על אותו תוסף לא נרשם שוב בתוך פרק זמן זה
const DEDUP_WINDOW_MONTHS = 6;

/**
 * בלי תמונות הנוסחה זהה לחלוטין לזו שלפני התמיכה בצרופות, כדי שדיווחים שכבר נשמרו
 * ימשיכו להיחשב כפילות. עם תמונות נוסף תקציר שלהן: דיווח חוזר עם צילום חדש אינו כפילות.
 */
export function computeContentHash(pluginUid, reportType, details, images = []) {
  const parts = [pluginUid, reportType, details];
  if (images.length) parts.push(`images:${images.map((image) => image.sha256).join(',')}`);
  return crypto.createHash('sha256').update(parts.join('\0')).digest('hex');
}

function getDedupCutoff() {
  const cutoff = new Date();
  cutoff.setMonth(cutoff.getMonth() - DEDUP_WINDOW_MONTHS);
  return cutoff;
}

// איתור התוסף לפי מזהה ה-manifest; תוספים ותיקים ללא pluginUid מזוהים
// לפי ObjectId אם האפליקציה שלחה כזה.
async function resolvePlugin(pluginUid) {
  const byUid = await Plugin.findOne({ pluginUid }).select('_id name slug version author authorId').lean();
  if (byUid) return byUid;

  const { id } = parsePluginRef(pluginUid);
  if (!id) return null;
  return Plugin.findById(id).select('_id name slug version author authorId').lean();
}

async function deleteFiles(gridfsIds, deleteFile) {
  for (const gridfsId of gridfsIds) {
    try {
      await deleteFile(String(gridfsId));
    } catch (err) {
      console.error('Plugin report: attachment cleanup failed:', gridfsId, err?.message);
    }
  }
}

/** מוחק קבצים זמניים; כשתוצאת הכתיבה אינה ודאית בודק קודם שהרשומה אינה מפנה אליהם. */
async function discardStaged(gridfsIds, reportId, deleteFile) {
  if (!gridfsIds.length) return;
  try {
    const referenced = await PluginReport.exists({ reportId, 'images.gridfsId': { $in: gridfsIds } }).read('primary');
    if (referenced) return;
  } catch (err) {
    // אם גם הבדיקה נכשלה, עדיף להשאיר קובץ יתום מאשר למחוק קובץ שרשומה מפנה אליו
    console.error('Plugin report: staged attachments retained, reference check failed:', err?.message);
    return;
  }
  await deleteFiles(gridfsIds, deleteFile);
}

const reply = (body, status = 200) => ({ status, body });

/**
 * @param {unknown} body גוף הבקשה אחרי JSON.parse
 * @param {{saveFile:Function, deleteFile:Function, notify?:Function}} deps
 * @returns {Promise<{status:number, body:object}>}
 */
export async function ingestPluginReport(body, deps) {
  const reportId = typeof body?.reportId === 'string' ? body.reportId.trim().slice(0, 100) : '';
  if (!reportId) return reply({ error: 'Invalid reportId' }, 400);

  const pluginUid = typeof body.pluginUid === 'string' ? body.pluginUid.trim().slice(0, 200) : '';
  if (!pluginUid) return reply({ error: 'Invalid pluginUid' }, 400);

  const details = typeof body.details === 'string' ? body.details.slice(0, MAX_DETAILS_LENGTH).trim() : '';
  if (!details) return reply({ error: 'Invalid details' }, 400);

  const reportType = REPORT_TYPES.includes(body.reportType) ? body.reportType : 'other';
  const pluginName = typeof body.pluginName === 'string' ? body.pluginName.slice(0, 200).trim() : '';
  const pluginVersion = typeof body.pluginVersion === 'string' ? body.pluginVersion.slice(0, 30).trim() : '';
  const appVersion = typeof body.appVersion === 'string' ? body.appVersion.slice(0, 30).trim() : '';
  const platform = typeof body.platform === 'string' ? body.platform.slice(0, 30).trim() : '';

  // כתובת מענה פגומה אינה פוסלת את הדיווח — היא פשוט אינה נשמרת
  const rawReporterEmail = normalizeEmailInput(body.reporterEmail).slice(0, 254);
  const reporterEmail = rawReporterEmail && validateEmail(rawReporterEmail).isValid ? rawReporterEmail : null;

  // תמונות: אימות מלא לפני כל כתיבה (מסד או GridFS)
  const validated = validatePluginReportImages(body.attachments);
  if (!validated.ok) return reply({ error: validated.error, field: validated.field }, validated.status);
  const { images } = validated;

  const contentHash = computeContentHash(pluginUid, reportType, details, images);

  const existingSameContent = await PluginReport.findOne({
    contentHash,
    createdAt: { $gte: getDedupCutoff() },
  }).select('_id').lean();
  if (existingSameContent) return reply({ success: true, duplicate: true, images: images.length });

  const plugin = await resolvePlugin(pluginUid);
  const developerId = plugin?.authorId || null;

  // הקבצים נשמרים לפני הרשומה: רשומה שמפנה לקובץ שלא נשמר גרועה מקובץ יתום שנמחק
  const saved = [];
  const imageRefs = [];
  try {
    for (const [i, image] of images.entries()) {
      const ext = IMAGE_TYPES[image.mimeType].ext;
      const file = await deps.saveFile(
        image.buffer, `plugin-report-${reportId}-image-${i + 1}.${ext}`, image.mimeType, { pluginReportId: reportId },
      );
      saved.push(file.gridfsId);
      imageRefs.push({ gridfsId: file.gridfsId, size: image.buffer.length, mimeType: image.mimeType, fileName: image.fileName });
    }
  } catch (err) {
    console.error('Plugin report: image storage failed:', err?.message);
    await deleteFiles(saved, deps.deleteFile);
    return reply({ error: 'Failed to store images' }, 503);
  }

  // upsert אטומי לפי reportId — שליחה חוזרת של אותו דיווח לא יוצרת רשומה שנייה
  let before;
  try {
    before = await PluginReport.findOneAndUpdate(
      { reportId },
      {
        $setOnInsert: {
          reportId,
          pluginUid,
          pluginId: plugin?._id || null,
          pluginName: pluginName || plugin?.name || '',
          pluginVersion,
          developerId,
          reporterEmail,
          reportType,
          details,
          appVersion,
          platform,
          contentHash,
          status: 'pending',
          ...(imageRefs.length ? { images: imageRefs } : {}),
        },
      },
      { upsert: true },
    ).lean();
  } catch (err) {
    await discardStaged(saved, reportId, deps.deleteFile);
    throw err;
  }

  if (before) {
    await deleteFiles(saved, deps.deleteFile);
    return reply({ success: true, duplicate: true, images: before.images?.length || 0 });
  }

  if (developerId && deps.notify) {
    await notifyDeveloper({
      reportId, developerId, plugin, pluginName: pluginName || plugin?.name || '', pluginVersion, reportType,
      details, reporterEmail, appVersion, platform, images: imageRefs, notify: deps.notify,
    });
  }

  return reply({ success: true, reportId, images: imageRefs.length });
}

// התראה למפתח: מייל בלבד, לכתובת הרשומה שלו באתר. כישלון כאן נרשם ללוג
// בלבד, כדי שדיווח שכבר נשמר לא יוחזר למשתמש ככישלון.
async function notifyDeveloper(params) {
  const { reportId, developerId, plugin } = params;
  try {
    const developer = await User.findById(developerId).select('name email').lean();
    if (!developer) return;

    const update = {};
    const mailResult = await params.notify({
      recipientEmail: developer.email,
      recipientName: developer.name,
      pluginName: params.pluginName,
      pluginVersion: params.pluginVersion,
      // דף התוסף מקבל ObjectId בלבד (ראו parsePluginRef), לא slug
      pluginSlugOrId: plugin?._id?.toString() || null,
      reportType: params.reportType,
      details: params.details,
      reporterEmail: params.reporterEmail,
      appVersion: params.appVersion,
      platform: params.platform,
      // קישורים בלבד (דורשים התחברות); קבצי התמונות עצמם אינם מצורפים למייל
      reportId,
      images: params.images.map(({ size, mimeType, fileName }) => ({ size, mimeType, fileName })),
    });
    if (mailResult?.sent) update.emailSent = true;

    if (Object.keys(update).length > 0) {
      update.notifiedAt = new Date();
      await PluginReport.updateOne({ reportId }, { $set: update });
    }
  } catch (error) {
    console.error('Plugin report developer notification failed:', error);
  }
}

/** תמונה לפי מיקומה בדיווח (מ-0). לא בודק הרשאה — הקורא אחראי. */
export async function loadPluginReportImage(reportId, index, readFile) {
  const i = Number(index);
  if (!Number.isInteger(i) || i < 0) return null;
  const doc = await PluginReport.findOne({ reportId }).select('images').lean();
  const ref = doc?.images?.[i];
  if (!ref?.gridfsId || !IMAGE_TYPES[ref.mimeType]) return null;
  return {
    buffer: await readFile(String(ref.gridfsId)),
    filename: `image-${i + 1}.${IMAGE_TYPES[ref.mimeType].ext}`,
    contentType: ref.mimeType,
  };
}
