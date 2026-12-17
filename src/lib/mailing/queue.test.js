// @vitest-environment node
import { beforeAll, afterAll, beforeEach, describe, it, expect, vi } from 'vitest';
import mongoose from 'mongoose';

vi.mock('@/lib/db', () => ({ default: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/lib/shabbat-cache', () => ({ shabbatGate: { isAssurBemlacha: async () => false } }));
vi.mock('@/lib/smtp-transport', () => ({ createCustomSmtpTransport: () => { throw new Error('Tests must supply a fake transport'); } }));

import BookNotification from '@/models/BookNotification';
import UpdateMailJob from '@/models/UpdateMailJob';
import { startMongo } from '@/lib/corrections/testing/mongo';
import { DEFAULT_CONFIG } from '@/lib/book-notifications/policy';
import { createMailingQueue } from './queue';

let db;
let clock;
const now = () => new Date(clock);
const config = { ...DEFAULT_CONFIG, batchSize: 2 };
const emails = ['first@example.test', 'second@example.test'];
const makeQueue = (Model = UpdateMailJob, buildMail = (_job, email) => ({ to: email })) => createMailingQueue({
  Model, subscribedEmails: (_job, batch) => batch, buildMail, log: '[test-mailing]',
});
const transport = () => ({ sendMail: vi.fn().mockResolvedValue(undefined) });
const updateJob = () => UpdateMailJob.create({ eventKey: 'test:one', kind: 'publication', topic: 'software', pending: emails, total: 2, nextAttemptAt: now() });

beforeAll(async () => { db = await startMongo(); }, 120_000);
afterAll(async () => { if (db && !db.skip) await db.stop(); });
beforeEach(async (context) => {
  if (db.skip) return context.skip();
  await db.reset();
  clock = Date.now() + 60_000;
});

describe('shared mailing queue', () => {
  it('persists an accepted first message when preparing the next message fails, then retries only the remainder', async () => {
    await updateJob();
    let fail = true;
    const queue = makeQueue(UpdateMailJob, (_job, email) => {
      if (email === emails[1] && fail) throw new Error('Temporary subscription database failure');
      return { to: email };
    });
    const smtp = transport();
    expect(await queue.processDueBatch({ now, config, transport: smtp })).toMatchObject({ sent: 1, remaining: 1, stop: 'temporary' });
    expect((await UpdateMailJob.findOne().lean()).pending).toEqual([emails[1]]);
    fail = false;
    clock += config.backoffMs;
    expect(await queue.processDueBatch({ now, config, transport: smtp })).toMatchObject({ sent: 1, remaining: 0, status: 'done' });
    expect(smtp.sendMail.mock.calls.map(([mail]) => mail.to)).toEqual(emails);
  });

  it('serializes different collections and keeps a cooldown even after the first job finishes', async () => {
    await updateJob();
    await BookNotification.create({ book: new mongoose.Types.ObjectId(), bookName: 'ספר', pending: ['book@example.test'], total: 1, nextAttemptAt: now() });
    const updates = makeQueue();
    const books = makeQueue(BookNotification);
    const smtp = transport();
    const results = await Promise.all([
      updates.processDueBatch({ now, config, transport: smtp }),
      books.processDueBatch({ now, config, transport: smtp }),
    ]);
    expect(results.filter((result) => result.idle)).toHaveLength(1);
    const firstCount = smtp.sendMail.mock.calls.length;
    expect(firstCount).toBeGreaterThan(0);
    expect(firstCount).toBeLessThan(3);
    expect(await updates.processDueBatch({ now, config, transport: smtp })).toEqual({ idle: true });
    expect(await books.processDueBatch({ now, config, transport: smtp })).toEqual({ idle: true });
    clock += config.batchIntervalMs;
    await updates.processDueBatch({ now, config, transport: smtp });
    await books.processDueBatch({ now, config, transport: smtp });
    expect(smtp.sendMail.mock.calls.map(([mail]) => mail.to).sort()).toEqual([...emails, 'book@example.test'].sort());
  });

  it('applies a provider backoff to the other queue too', async () => {
    await updateJob();
    await BookNotification.create({ book: new mongoose.Types.ObjectId(), bookName: 'ספר', pending: ['book@example.test'], total: 1, nextAttemptAt: now() });
    const smtp = transport();
    smtp.sendMail.mockRejectedValueOnce(Object.assign(new Error('recipient limit'), { responseCode: 554 }));
    expect(await makeQueue().processDueBatch({ now, config, transport: smtp })).toMatchObject({ stop: 'rate_limit', remaining: 2 });
    clock += config.batchIntervalMs;
    expect(await makeQueue(BookNotification).processDueBatch({ now, config, transport: smtp })).toEqual({ idle: true });
    clock += config.backoffMs;
    expect(await makeQueue(BookNotification).processDueBatch({ now, config, transport: smtp })).toMatchObject({ sent: 1 });
  });
});
