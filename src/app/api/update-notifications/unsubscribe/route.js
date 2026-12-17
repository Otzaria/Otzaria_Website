import { unsubscribe } from '@/lib/update-notifications/subscriptions';
import { tokenSubscriptionId } from '@/lib/update-notifications/tokens';
import { UPDATE_TOPICS } from '@/lib/update-notifications/topics';

export const dynamic = 'force-dynamic';
const html = (body, status = 200) => new Response(`<!doctype html><html lang="he" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>הסרה מעדכוני אוצריא</title><body><main><h1>עדכוני אוצריא</h1>${body}</main></body></html>`, {
  status,
  headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' },
});

// סריקת קישור אוטומטית אינה מסירה מנוי. POST תומך גם ב-List-Unsubscribe-Post.
export function GET(request) {
  const token = new URL(request.url).searchParams.get('token');
  if (!tokenSubscriptionId(token)) return html('<p>קישור ההסרה אינו תקין.</p>', 400);
  return html('<p>ההסרה תשפיע רק על נושא העדכונים שממנו התקבלה ההודעה.</p><form method="post"><button type="submit">אישור הסרה מהעדכונים האלה</button></form>');
}

export async function POST(request) {
  try {
    const token = new URL(request.url).searchParams.get('token');
    const result = await unsubscribe(token);
    if (result.status === 'invalid') return html('<p>קישור ההסרה אינו תקין.</p>', 400);
    return html(`<p>הרשמתך לקבלת ${UPDATE_TOPICS[result.topic].label} הוסרה. ההעדפות בנושאים האחרים לא השתנו.</p>`);
  } catch (error) {
    console.error('[update-notifications] unsubscribe failed:', error?.message);
    return html('<p>ההסרה לא הושלמה. יש לנסות שוב.</p>', 500);
  }
}
