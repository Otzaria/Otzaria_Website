import { checkRateLimit } from '@/lib/rate-limit';
import { authorizeCron } from '@/lib/corrections/runtime';
import { readJsonBodyLimited } from '@/lib/corrections/report-email';
import { isAutoReply } from '@/lib/app-reports/inbound';
import { requestSubscription, confirmSubscription, unsubscribe } from './subscriptions';
import { updateNotificationsEnabled, updateReplyDomain } from './topics';
import { runUpdateNotifications } from './worker';
import { pollUpdateSources } from './poll';

const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'private, no-store' } });

export async function handleUpdateInbound(request, { env = process.env, now = new Date(), schedule = () => {}, run = runUpdateNotifications } = {}) {
  if (!env.APP_REPORTS_INBOUND_SECRET || !env.NEXTAUTH_SECRET || !updateReplyDomain(env)) return json({ error: 'Update email is not configured' }, 503);
  const auth = authorizeCron(request, env.APP_REPORTS_INBOUND_SECRET);
  if (!auth.ok) return json({ error: 'Unauthorized' }, 401);
  let raw;
  try {
    raw = await readJsonBodyLimited(request, 16 * 1024);
  } catch (error) {
    return json({ error: 'Invalid email payload' }, error?.code === 'BODY_TOO_LARGE' ? 413 : 422);
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return json({ error: 'Invalid email payload' }, 422);
  if (isAutoReply(raw.headers || {})) return json({ status: 'ignored' });
  const address = typeof raw.to === 'string' ? raw.to.toLowerCase() : '';
  const separator = address.lastIndexOf('@');
  if (separator < 0 || address.slice(separator + 1) !== updateReplyDomain(env)) return json({ error: 'Unknown address' }, 422);
  const local = address.slice(0, separator);
  try {
    let result;
    if (local.startsWith('u+')) {
      // הסרה זמינה גם כשהדיוור מושהה. הטוקן מאמת את המנוי, לא כותרת From.
      result = await unsubscribe(local.slice(2), { now, secret: env.NEXTAUTH_SECRET });
    } else {
      if (!updateNotificationsEnabled(env)) return json({ error: 'Update subscriptions are paused' }, 503);
      if (local.startsWith('c+')) {
        result = await confirmSubscription(local.slice(2), { email: raw.from, now, secret: env.NEXTAUTH_SECRET });
      } else {
        const match = /^updates-(software|library|plugins)$/.exec(local);
        const receivedAt = new Date(raw.receivedAt);
        if (!match || !Number.isFinite(receivedAt.getTime()) || receivedAt > new Date(now.getTime() + 5 * 60_000)) {
          return json({ error: 'Invalid subscription request' }, 422);
        }
        // מניעת הצפת התור המשותף: תקרה לכתובת ותקרה גלובלית. החזרת 200 (ולא שגיאה)
        // כדי שה-Worker לא ינסה שוב. מונה בזיכרון התהליך (best-effort).
        const requester = typeof raw.from === 'string' ? raw.from.trim().toLowerCase().slice(0, 320) : '';
        if (!checkRateLimit('global', 'update-subscribe', 300, 'hour') || !checkRateLimit(requester, 'update-subscribe-address', 5, 'hour')) {
          return json({ status: 'ignored' });
        }
        result = await requestSubscription({ email: raw.from, topic: match[1], messageId: raw.messageId, receivedAt }, { now });
      }
    }
    if (result.status === 'invalid') return json({ error: 'Invalid or expired subscription token' }, 422);
    if (['confirmation_queued', 'confirmed'].includes(result.status)) {
      schedule(() => run().catch((error) => console.error('[update-notifications] delivery failed:', error?.message)));
    }
    return json(result);
  } catch (error) {
    if (error?.message === 'Invalid subscription request') return json({ error: error.message }, 422);
    console.error('[update-notifications] inbound failed:', error?.message);
    return json({ error: 'Failed to store subscription action' }, 500);
  }
}

export async function handleUpdateCron(request, { env = process.env, poll = pollUpdateSources, run = runUpdateNotifications } = {}) {
  const auth = authorizeCron(request, env.CRON_SECRET);
  if (!auth.ok) return json({ error: auth.error }, auth.status);
  if (!updateNotificationsEnabled(env)) return json({ enabled: false });
  if (!env.NEXTAUTH_SECRET || !env.NEXTAUTH_URL || !updateReplyDomain(env)) return json({ error: 'Update email is not configured' }, 503);
  try {
    const sources = await poll({ env });
    const batches = await run();
    return json({ enabled: true, sources, batches }, sources.some((source) => source.status === 'error') ? 503 : 200);
  } catch (error) {
    console.error('[update-notifications] cron failed:', error?.message);
    return json({ error: 'Failed to process update notifications' }, 500);
  }
}
