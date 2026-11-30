import { randomUUID } from 'node:crypto';
import dbConnect from '@/lib/db';
import MailingBatchLease from '@/models/MailingBatchLease';
import { createCustomSmtpTransport } from '@/lib/smtp-transport';
import { shabbatGate } from '@/lib/shabbat-cache';
import { classifySendError, errorSummary, planAfterBatch, readConfig } from '@/lib/book-notifications/policy';

async function acquireBatch(start, config) {
  try {
    await MailingBatchLease.updateOne({ _id: 'mailing_list' }, { $setOnInsert: { nextAttemptAt: new Date(0) } }, { upsert: true });
  } catch (error) {
    if (error?.code !== 11000) throw error;
  }
  return MailingBatchLease.findOneAndUpdate(
    { _id: 'mailing_list', nextAttemptAt: { $lte: start }, $or: [{ leaseUntil: null }, { leaseUntil: { $lte: start } }] },
    { $set: { leaseUntil: new Date(start.getTime() + config.leaseMs), leaseToken: randomUUID() } },
    { returnDocument: 'after' },
  ).lean();
}

/** מנגנון המנות של תור הספרים, משותף גם לעדכוני אוצריא. */
export function createMailingQueue({ Model, subscribedEmails, buildMail, log, enabled = () => true }) {
  async function processDueBatch({ now = () => new Date(), config = readConfig(), transport } = {}) {
    if (!enabled()) return { idle: true };
    await dbConnect();
    const start = now();
    const batchLease = await acquireBatch(start, config);
    if (!batchLease) return { idle: true };
    let nextBatchAt = start;
    try {
      const leaseUntil = new Date(start.getTime() + config.leaseMs);
      const job = await Model.findOneAndUpdate(
        { status: 'queued', nextAttemptAt: { $lte: start }, $or: [{ leaseUntil: null }, { leaseUntil: { $lte: start } }] },
        { $set: { leaseUntil } },
        { sort: { nextAttemptAt: 1, _id: 1 }, returnDocument: 'after' },
      ).lean();
      if (!job) return { idle: true };
      // תקלה לפני סיום המנה לא מאפשרת לתור השני לשלוח מיד באותו חשבון.
      nextBatchAt = new Date(start.getTime() + config.batchIntervalMs);
      const ownedJob = { _id: job._id, leaseUntil };
      if (await shabbatGate.isAssurBemlacha()) {
        nextBatchAt = new Date(now().getTime() + config.holyDayRetryMs);
        await Model.updateOne(ownedJob, { $set: { leaseUntil: null, nextAttemptAt: nextBatchAt } });
        return { jobId: String(job._id), sent: 0, failed: 0, skipped: 0, remaining: job.pending.length, status: 'queued', stop: 'holy_day' };
      }

      const batch = job.pending.slice(0, config.batchSize);
      const stillSubscribed = new Set(await subscribedEmails(job, batch));
      const mailer = transport || createCustomSmtpTransport('mailing_list');
      const sent = [];
      const failed = [];
      const skipped = [];
      let stop = null;
      let lastError = null;
      for (const email of batch) {
        if (now().getTime() - start.getTime() > config.leaseMs / 2) break;
        if (!stillSubscribed.has(email)) {
          skipped.push(email);
          continue;
        }
        try {
          // גם הכנת המייל קוראת את ההסכמה העדכנית מה-DB. אם היא נכשלת אחרי
          // מסירה קודמת, שומרים את ההתקדמות שכבר הושלמה לפני backoff.
          const mail = await buildMail(job, email, now());
          if (!mail) {
            skipped.push(email);
            continue;
          }
          await mailer.sendMail(mail);
          sent.push(email);
        } catch (error) {
          const kind = classifySendError(error);
          lastError = errorSummary(error);
          if (kind === 'recipient') {
            failed.push(email);
            continue;
          }
          stop = kind;
          break;
        }
      }

      const handled = [...sent, ...failed, ...skipped];
      const remaining = job.pending.length - handled.length;
      const plan = planAfterBatch({ remaining, deferrals: job.deferrals || 0, stop }, config);
      const finished = now();
      const $set = { leaseUntil: null, status: plan.status, deferrals: plan.deferrals };
      if (plan.delayMs !== null) $set.nextAttemptAt = new Date(finished.getTime() + plan.delayMs);
      if (plan.status === 'done') $set.completedAt = finished;
      if (lastError) $set.lastError = lastError;
      // גם מנה אחרונה מחכה לפני משלוח מהתור האחר; backoff חל על החשבון כולו.
      nextBatchAt = new Date(finished.getTime() + Math.max(config.batchIntervalMs, plan.delayMs || 0));
      if (stop && plan.status === 'failed') nextBatchAt = new Date(finished.getTime() + config.maxBackoffMs);
      await Model.updateOne(ownedJob, {
        $set,
        $pull: { pending: { $in: handled } },
        $inc: { sentCount: sent.length, failedCount: failed.length, skippedCount: skipped.length },
      });
      console.log(`${log} job=${job._id} sent=${sent.length} failed=${failed.length} skipped=${skipped.length} remaining=${remaining} status=${plan.status}`);
      if (stop) console.error(`${log} paused (${stop}): ${lastError}`);
      return { jobId: String(job._id), sent: sent.length, failed: failed.length, skipped: skipped.length, remaining, status: plan.status, ...(stop ? { stop } : {}) };
    } finally {
      await MailingBatchLease.updateOne(
        { _id: 'mailing_list', leaseToken: batchLease.leaseToken },
        { $set: { leaseUntil: null, nextAttemptAt: nextBatchAt }, $unset: { leaseToken: '' } },
      );
    }
  }

  let timer = null;
  let timerAt = 0;
  let running = null;

  async function scheduleNext() {
    if (!enabled()) return;
    // עבודה ותיקה שנעולה בידי תהליך שנפל אינה דוחה עבודות אחרות שכבר זמינות.
    // מצמצמים ב-DB למועד הזמינות המוקדם ביותר, בלי להביא את רשימות הנמענים.
    const [next] = await Model.aggregate([
      { $match: { status: 'queued' } },
      { $project: { readyAt: { $max: ['$nextAttemptAt', '$leaseUntil'] } } },
      { $group: { _id: null, readyAt: { $min: '$readyAt' } } },
    ]);
    if (!next) return;
    const shared = await MailingBatchLease.findById('mailing_list').lean();
    const due = Math.max(...[next.readyAt, shared?.nextAttemptAt, shared?.leaseUntil].map((date) => date ? new Date(date).getTime() : 0));
    const delay = Math.min(Math.max(due - Date.now(), 1_000), 60 * 60_000);
    const target = Date.now() + delay;
    if (timer && timerAt <= target) return;
    if (timer) clearTimeout(timer);
    timerAt = target;
    timer = setTimeout(() => {
      timer = null;
      timerAt = 0;
      run().catch((error) => console.error(`${log} run failed:`, error?.message));
    }, delay);
    timer.unref?.();
  }

  function run({ maxBatches = 5 } = {}) {
    if (running) return running;
    running = (async () => {
      const results = [];
      try {
        for (let i = 0; i < maxBatches; i += 1) {
          const result = await processDueBatch();
          if (result.idle) break;
          results.push(result);
        }
        await scheduleNext();
        return results;
      } finally {
        running = null;
      }
    })();
    return running;
  }

  return { processDueBatch, run };
}
