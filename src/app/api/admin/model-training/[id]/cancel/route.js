// POST /api/admin/model-training/{id}/cancel — ביטול אימון שעוד לא התחיל בפועל: בהכנת החומר, בתור,
// או בהמתנה לכרטיס (TRAINING_CANCELLABLE_QUERY). העבודה נסגרת מיד כ-cancelled; התחנה רואה את הביטול
// כמו בביטול OCR מקומי, ותוצאה מאוחרת מקבלת ack=cancelled בלי שדבר נכתב. אימון שכבר התקדם (שמירת
// המודל הקודם ואילך) — 409, והעצירה נעשית בתחנת האימון. אותה הרשאה כמו לשונית האימון (hasOcrAccess).
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import connectDB from '@/lib/db';
import OcrJob from '@/models/OcrJob';
import { hasOcrAccess } from '@/lib/roles';
import { requireAccess } from '@/lib/apiResponse';
import { workerJson } from '@/lib/ocr/workerHttp';
import { cancelQueuedTraining } from '@/lib/ocr/localCancel';
import { trainingView } from '@/lib/ocr/modelTraining';

export const dynamic = 'force-dynamic';

const ALREADY_STARTED_HE = 'האימון כבר התחיל בתחנה, ולכן אי אפשר לבטל אותו מהאתר. אפשר לעצור אותו רק בתחנת האימון.';
const NOT_ACTIVE_HE = 'לא נמצא אימון פעיל לביטול';

export async function POST(_request, { params }) {
  const session = await getServerSession(authOptions);
  const denied = requireAccess(session, hasOcrAccess);
  if (denied) return denied;
  const { id } = await params;
  if (!/^[a-f0-9]{24}$/.test(String(id))) return workerJson(400, { error: 'מזהה עבודה לא תקין' });
  try {
    await connectDB();
    const result = await cancelQueuedTraining(id, { reason: 'admin', byName: session.user?.name || '' });
    if (!result.ok) {
      return result.code === 'already_started'
        ? workerJson(409, { error: ALREADY_STARTED_HE, code: 'already_started' })
        : workerJson(404, { error: NOT_ACTIVE_HE });
    }
    return workerJson(200, { job: trainingView(await OcrJob.findById(id).lean()) });
  } catch (error) {
    console.error('[model-training] cancel failed:', String(error?.name || 'unknown'));
    return workerJson(500, { error: 'ביטול האימון נכשל. נסו שוב.' });
  }
}
