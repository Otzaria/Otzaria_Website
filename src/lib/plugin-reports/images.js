/**
 * אימות תמונות בדיווח על תוסף (attachments.images). אותם כללים כמו דיווחי התוכנה:
 * PNG/JPEG/GIF לפי הבתים עצמם, עד MAX_IMAGES תמונות, תקרה לתמונה ולסך הכול.
 * הכול מתבצע לפני כל כתיבה למסד או ל-GridFS.
 *
 * סטטוסים (חוזה docs/plugin-reports/CONTRACT.md): 422 תמונה/מבנה לא תקינים, 413 גודל חורג.
 */
import crypto from 'node:crypto';
import {
  IMAGE_TYPES, MAX_IMAGES, MAX_IMAGE_BYTES, MAX_IMAGES_TOTAL_BYTES, cleanImageName, decodeImage,
} from '../app-reports/validation.js';

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fail = (status, field, error) => ({ ok: false, status, field, error: `${field}: ${error}` });

/**
 * @param {unknown} attachments הערך של body.attachments
 * @returns {{ok:true, images:Array<{buffer:Buffer, mimeType:string, fileName:string, sha256:string}>}
 *   | {ok:false, status:number, field:string, error:string}}
 */
export function validatePluginReportImages(attachments) {
  if (attachments === undefined || attachments === null) return { ok: true, images: [] };
  if (!isPlainObject(attachments)) return fail(422, 'attachments', 'must be an object');
  const raw = attachments.images;
  if (raw === undefined || raw === null) return { ok: true, images: [] };
  if (!Array.isArray(raw)) return fail(422, 'attachments.images', 'must be an array');
  if (raw.length > MAX_IMAGES) return fail(422, 'attachments.images', `max ${MAX_IMAGES} items`);

  const images = [];
  let total = 0;
  for (const [i, item] of raw.entries()) {
    const { buffer, mimeType, error } = decodeImage(item, MAX_IMAGE_BYTES);
    if (error) return fail(error === 'too large' ? 413 : 422, `attachments.images[${i}]`, error);
    total += buffer.length;
    if (total > MAX_IMAGES_TOTAL_BYTES) return fail(413, 'attachments.images', 'total too large');
    images.push({
      buffer,
      mimeType,
      fileName: cleanImageName(item.fileName, i, IMAGE_TYPES[mimeType].ext),
      sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
    });
  }
  return { ok: true, images };
}
