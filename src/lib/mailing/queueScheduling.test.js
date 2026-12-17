// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

vi.mock('@/lib/db', () => ({ default: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/lib/shabbat-cache', () => ({ shabbatGate: { isAssurBemlacha: async () => false } }));
vi.mock('@/lib/smtp-transport', () => ({ createCustomSmtpTransport: () => { throw new Error('No messages should be sent while the shared cooldown is active'); } }));

import UpdateMailJob from '@/models/UpdateMailJob';
import MailingBatchLease from '@/models/MailingBatchLease';
import { startMongo } from '@/lib/corrections/testing/mongo';
import { createMailingQueue } from './queue';

let db;
let timeoutSpy;

beforeAll(async () => { db = await startMongo(); }, 120_000);
afterAll(async () => { if (db && !db.skip) await db.stop(); });
beforeEach(async (context) => {
  if (db.skip) return context.skip();
  await db.reset();
});
afterEach(() => {
  // The queue deliberately unrefs its timer; remove it before stopping MongoDB.
  for (const result of timeoutSpy?.mock.results || []) {
    if (result.type === 'return') clearTimeout(result.value);
  }
  vi.restoreAllMocks();
  vi.useRealTimers();
  timeoutSpy = null;
});

it.each([
  { name: 'an unlocked future job', secondDueMs: 30_000, secondLeaseMs: null, expectedMs: 30_000 },
  { name: 'another abandoned job whose lease expires first', secondDueMs: -30_000, secondLeaseMs: 20_000, expectedMs: 20_000 },
])('resumes at $name instead of waiting for the oldest job lease', async ({ secondDueMs, secondLeaseMs, expectedMs }) => {
  const start = Date.now();
  await UpdateMailJob.create([
    { eventKey: 'abandoned-oldest', kind: 'publication', topic: 'software', pending: ['old@example.test'], total: 1, nextAttemptAt: new Date(start - 60_000), leaseUntil: new Date(start + 600_000) },
    { eventKey: 'available-sooner', kind: 'publication', topic: 'software', pending: ['next@example.test'], total: 1, nextAttemptAt: new Date(start + secondDueMs), leaseUntil: secondLeaseMs === null ? null : new Date(start + secondLeaseMs) },
  ]);
  await MailingBatchLease.create({ _id: 'mailing_list', nextAttemptAt: new Date(start + 5_000) });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(start);
  timeoutSpy = vi.spyOn(globalThis, 'setTimeout');
  const queue = createMailingQueue({ Model: UpdateMailJob, subscribedEmails: (_job, emails) => emails, buildMail: (_job, email) => ({ to: email }), log: '[scheduling-test]' });

  expect(await queue.run()).toEqual([]);
  expect(timeoutSpy.mock.calls.at(-1)?.[1]).toBe(expectedMs);
  expect(await UpdateMailJob.countDocuments({ status: 'queued', sentCount: 0 })).toBe(2);
});
