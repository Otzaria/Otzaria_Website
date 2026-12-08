import { createHmac, timingSafeEqual } from 'node:crypto';

// הטוקן מתאים גם ל-local part של כתובת מייל (59 תווים עם c+/u+).
// nonce מתחלף בהרשמה מחדש: אישור ישן אינו יכול לבטל הסרה מאוחרת יותר.
export function subscriptionToken(subscription, purpose, secret = process.env.NEXTAUTH_SECRET) {
  if (!secret || !['confirm', 'unsubscribe'].includes(purpose)) throw new Error('Update mail signing is not configured');
  const id = String(subscription._id);
  const payload = JSON.stringify(['update-notifications', purpose, id, subscription.email, subscription.topic, subscription.nonce]);
  const mac = createHmac('sha256', secret).update(payload).digest('hex').slice(0, 32);
  return `${id}.${mac}`;
}

export function tokenSubscriptionId(token) {
  return typeof token === 'string' && /^[0-9a-f]{24}\.[0-9a-f]{32}$/.test(token) ? token.slice(0, 24) : null;
}

export function verifySubscriptionToken(token, subscription, purpose, secret = process.env.NEXTAUTH_SECRET) {
  if (!tokenSubscriptionId(token) || !subscription || !secret) return false;
  const expected = subscriptionToken(subscription, purpose, secret);
  return timingSafeEqual(Buffer.from(token), Buffer.from(expected));
}
