import { handlePluginReportPost } from '@/lib/plugin-reports/handler'
import { saveFileToGridFS, deleteFileFromGridFS } from '@/lib/gridfs-service'
import { sendPluginReportNotification } from '@/lib/emailService'

export const dynamic = 'force-dynamic'

// POST /api/plugin-reports - דיווח משתמש על תוסף, נשלח מתוכנת אוצריא או מטופס
// הדיווח בדף התוסף באתר (platform: 'web'). אופציונלי: attachments.images (תמונות/GIF).
// ציבורי ולא מאומת; כשל בשליחת המייל אינו מפיל את הבקשה — הדיווח נשמר.
// הלוגיקה ב-src/lib/plugin-reports; החוזה ב-docs/plugin-reports/CONTRACT.md.
export async function POST(request) {
  return handlePluginReportPost(request, {
    saveFile: saveFileToGridFS,
    deleteFile: deleteFileFromGridFS,
    notify: sendPluginReportNotification
  })
}
