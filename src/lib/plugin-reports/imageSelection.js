/**
 * בחירת תמונות בטופס הדיווח (צד לקוח): סינון לפי סוג ומגבלות, עם הודעות בעברית.
 * טהור — בלי DOM. השרת מאמת שוב לפי הבתים עצמם; כאן רק משוב מהיר למשתמש.
 */
import {
  MAX_REPORT_IMAGES, MAX_REPORT_IMAGE_BYTES, MAX_REPORT_IMAGES_TOTAL_BYTES, REPORT_IMAGE_MIME_TYPES,
} from './limits.js';

const MB = 1024 * 1024;

/**
 * @param {Array<{name:string,size:number,type:string}>} current קבצים שכבר נבחרו
 * @param {Array<{name:string,size:number,type:string}>} incoming קבצים חדשים (בחירה/גרירה/הדבקה)
 * @returns {{files:Array, errors:string[]}} הקבצים המתקבלים (לפי הסדר) וההודעות על מה שנדחה
 */
export function addImageFiles(current, incoming) {
  const files = [...current];
  const errors = [];
  let total = files.reduce((n, f) => n + f.size, 0);
  let skippedByCount = 0;
  for (const file of incoming) {
    if (!REPORT_IMAGE_MIME_TYPES.includes(file.type)) {
      errors.push(`"${file.name}" אינו תמונה נתמכת (PNG, JPEG או GIF בלבד)`);
    } else if (file.size > MAX_REPORT_IMAGE_BYTES) {
      errors.push(`"${file.name}" גדול מדי (עד ${MAX_REPORT_IMAGE_BYTES / MB}MB לתמונה)`);
    } else if (files.length >= MAX_REPORT_IMAGES) {
      skippedByCount += 1;
    } else if (total + file.size > MAX_REPORT_IMAGES_TOTAL_BYTES) {
      errors.push(`"${file.name}" לא נוסף: סך כל התמונות לא יעלה על ${MAX_REPORT_IMAGES_TOTAL_BYTES / MB}MB`);
    } else {
      files.push(file);
      total += file.size;
    }
  }
  if (skippedByCount) errors.push(`ניתן לצרף עד ${MAX_REPORT_IMAGES} תמונות`);
  return { files, errors };
}
