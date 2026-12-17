import dbConnect from '@/lib/db';
import UpdateMailJob from '@/models/UpdateMailJob';
import UpdateSubscription from '@/models/UpdateSubscription';
import Plugin from '@/models/Plugin';
import { PUBLIC_PLUGIN_FILTER } from '@/lib/pluginStore';
import { buildUpdateNotificationMail } from '@/lib/emailService';
import { createMailingQueue } from '@/lib/mailing/queue';
import { updateNotificationsEnabled } from './topics';

export async function enqueuePublication(publication, { seed = false, now = new Date() } = {}) {
  await dbConnect();
  const existing = await UpdateMailJob.findOne({ eventKey: publication.eventKey }).select('status total').lean();
  if (existing) return { status: 'already_seen', total: existing.total };
  const subscriptions = seed ? [] : await UpdateSubscription.find({
    topic: publication.topic, state: 'active', confirmedAt: { $lte: publication.publishedAt },
  }).select('email').lean();
  const pending = subscriptions.map((subscription) => subscription.email);
  try {
    await UpdateMailJob.create({
      ...publication, kind: 'publication', pending, total: pending.length,
      status: pending.length ? 'queued' : 'done', nextAttemptAt: now,
      ...(pending.length ? {} : { completedAt: now }),
    });
  } catch (error) {
    if (error?.code === 11000) return { status: 'already_seen', total: pending.length };
    throw error;
  }
  return { status: seed ? 'seeded' : pending.length ? 'queued' : 'no_subscribers', total: pending.length };
}

async function subscriptionFor(job, email, now) {
  const query = { topic: job.topic, email };
  if (job.kind === 'publication') {
    Object.assign(query, { state: 'active', confirmedAt: { $lte: job.publishedAt } });
  } else {
    Object.assign(query, { _id: job.subscriptionId, nonce: job.nonce, state: job.kind === 'confirmation' ? 'pending' : 'active' });
    if (job.kind === 'confirmation') query.confirmationExpiresAt = { $gt: now };
  }
  return UpdateSubscription.findOne(query).lean();
}

const queue = createMailingQueue({
  Model: UpdateMailJob,
  enabled: updateNotificationsEnabled,
  // בדיקת ההסכמה נעשית שוב לכל נמען ממש לפני בניית המייל, גם באמצע מנה.
  subscribedEmails: (_job, emails) => emails,
  async buildMail(job, email, now) {
    if (job.kind === 'publication' && job.topic === 'plugins' &&
        !await Plugin.exists({ _id: job.sourceKey?.slice('plugin:'.length), version: job.version, ...PUBLIC_PLUGIN_FILTER })) return null;
    const subscription = await subscriptionFor(job, email, now);
    return subscription ? buildUpdateNotificationMail({ job, subscription }) : null;
  },
  log: '[update-notifications]',
});

export const processUpdateBatch = queue.processDueBatch;
export function runUpdateNotifications(options) {
  return updateNotificationsEnabled() ? queue.run(options) : Promise.resolve([]);
}
