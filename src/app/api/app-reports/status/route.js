import { handleAppReportStatusPost } from '@/lib/app-reports/status-handler';

export const dynamic = 'force-dynamic';

// מצב ה-issue של דיווחים שהתוכנה כבר שלחה. הלוגיקה ב-src/lib/app-reports.
export async function POST(request) {
  return handleAppReportStatusPost(request);
}
