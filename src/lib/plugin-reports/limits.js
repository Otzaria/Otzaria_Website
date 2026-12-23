/**
 * מגבלות תמונות בדיווח על תוסף. קובץ טהור (בלי zlib/Mongoose), כדי שגם הקומפוננטה בצד הלקוח
 * תייבא אותו. הערכים זהים לדיווחי התוכנה (src/lib/app-reports/validation.js);
 * limits.test.mjs נועל את השוויון בין השניים.
 */
export const MAX_REPORT_IMAGES = 5;
export const MAX_REPORT_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_REPORT_IMAGES_TOTAL_BYTES = 20 * 1024 * 1024;
export const REPORT_IMAGE_MIME_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/gif']);

// base64 מנפח ב-4/3: 20MiB של תמונות ≈ 26.7MiB, ועוד מעטפת ה-JSON. זו תקרת תעבורה.
// nginx חייב לאפשר לנתיב הזה לפחות כך (ראו docs/plugin-reports/CONTRACT.md).
export const MAX_PLUGIN_REPORT_BODY_BYTES = 28 * 1024 * 1024;
