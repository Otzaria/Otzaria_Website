import { createHash, randomBytes } from 'node:crypto';
import dbConnect from '@/lib/db';
import UpdateSubscription from '@/models/UpdateSubscription';
import UpdateMailJob from '@/models/UpdateMailJob';
import { normalizeEmailInput, validateEmail } from '@/lib/validation-utils';
import { isUpdateTopic } from './topics';
import { tokenSubscriptionId, verifySubscriptionToken } from './tokens';

const DAY = 24 * 60 * 60_000;

export function updateEmail(value) {
  const email = normalizeEmailInput(value).toLowerCase();
  return validateEmail(email).isValid && !/[<>\x00-\x1f\x7f]/.test(email) ? email : null;
}

async function queueSubscriptionMail(subscription, kind, now) {
  const eventKey = `${kind}:${subscription._id}:${subscription.nonce}`;
  await UpdateMailJob.updateOne({ eventKey }, { $setOnInsert: {
    eventKey, kind, topic: subscription.topic, subscriptionId: subscription._id,
    nonce: subscription.nonce, pending: [subscription.email], total: 1, nextAttemptAt: now,
  } }, { upsert: true });
}

/** בקשה בלבד: אין הרשמה פעילה עד שמתקבלת תשובה עם טוקן האישור. */
export async function requestSubscription({ email: rawEmail, topic, messageId, receivedAt }, { now = new Date() } = {}) {
  const email = updateEmail(rawEmail);
  if (!email || !isUpdateTopic(topic) || typeof messageId !== 'string' || !messageId || messageId.length > 1000) {
    throw new Error('Invalid subscription request');
  }
  await dbConnect();
  const requestKey = createHash('sha256').update(JSON.stringify([email, topic, messageId])).digest('hex');
  const pending = () => ({
    state: 'pending', nonce: randomBytes(20).toString('hex'), requestKey,
    requestedAt: now, confirmationExpiresAt: new Date(now.getTime() + 2 * DAY), confirmedAt: null,
  });
  let subscription;
  try {
    subscription = await UpdateSubscription.findOneAndUpdate(
      { email, topic }, { $setOnInsert: { email, topic, ...pending() } }, { upsert: true, returnDocument: 'after' },
    ).lean();
  } catch (error) {
    if (error?.code !== 11000) throw error;
    subscription = await UpdateSubscription.findOne({ email, topic }).lean();
  }
  if (subscription.state === 'active') return { status: 'already_subscribed' };
  if (subscription.state === 'unsubscribed' && (!receivedAt || new Date(receivedAt) <= subscription.unsubscribedAt)) {
    return { status: 'ignored' };
  }
  if (subscription.state === 'unsubscribed' || subscription.confirmationExpiresAt <= now) {
    if (subscription.requestKey === requestKey || now - subscription.requestedAt < DAY) return { status: 'ignored' };
    const renewed = await UpdateSubscription.findOneAndUpdate(
      { _id: subscription._id, nonce: subscription.nonce, state: subscription.state },
      { $set: pending() }, { returnDocument: 'after' },
    ).lean();
    if (!renewed) return { status: 'ignored' };
    subscription = renewed;
  }
  // ניסיון חוזר אחרי כשל בין יצירת המנוי ליצירת העבודה משלים את אותה עבודה בלבד.
  await queueSubscriptionMail(subscription, 'confirmation', now);
  return { status: 'confirmation_queued' };
}

export async function confirmSubscription(token, { email: rawEmail, now = new Date(), secret = process.env.NEXTAUTH_SECRET } = {}) {
  const id = tokenSubscriptionId(token);
  if (!id) return { status: 'invalid' };
  await dbConnect();
  let subscription = await UpdateSubscription.findById(id).lean();
  if (!verifySubscriptionToken(token, subscription, 'confirm', secret) || updateEmail(rawEmail) !== subscription.email ||
      subscription.state === 'unsubscribed' || (subscription.state === 'pending' && subscription.confirmationExpiresAt <= now)) return { status: 'invalid' };
  if (subscription.state === 'pending') {
    subscription = await UpdateSubscription.findOneAndUpdate(
      { _id: id, state: 'pending', nonce: subscription.nonce, confirmationExpiresAt: { $gt: now } },
      { $set: { state: 'active', confirmedAt: now } }, { returnDocument: 'after' },
    ).lean();
    if (!subscription) return { status: 'invalid' };
  }
  await queueSubscriptionMail(subscription, 'welcome', now);
  return { status: 'confirmed', topic: subscription.topic };
}

export async function unsubscribe(token, { now = new Date(), secret = process.env.NEXTAUTH_SECRET } = {}) {
  const id = tokenSubscriptionId(token);
  if (!id) return { status: 'invalid' };
  await dbConnect();
  const subscription = await UpdateSubscription.findById(id).lean();
  if (!verifySubscriptionToken(token, subscription, 'unsubscribe', secret)) return { status: 'invalid' };
  await UpdateSubscription.updateOne(
    { _id: id, nonce: subscription.nonce },
    { $set: { state: 'unsubscribed', unsubscribedAt: now } },
  );
  return { status: 'unsubscribed', topic: subscription.topic };
}
