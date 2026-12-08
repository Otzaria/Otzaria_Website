// @vitest-environment node
import { beforeAll, afterAll, beforeEach, describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/db', () => ({ default: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/lib/shabbat-cache', () => ({ shabbatGate: { isAssurBemlacha: async () => false } }));
vi.mock('@/lib/smtp-transport', () => ({ createCustomSmtpTransport: () => { throw new Error('Tests must supply a fake transport'); } }));
vi.mock('@/lib/emailService', async () => ({ buildUpdateNotificationMail: (await import('./mail')).buildUpdateNotificationMail }));

import UpdateSubscription from '@/models/UpdateSubscription';
import UpdateMailJob from '@/models/UpdateMailJob';
import MailingList from '@/models/MailingList';
import { startMongo } from '@/lib/corrections/testing/mongo';
import { DEFAULT_CONFIG } from '@/lib/book-notifications/policy';
import { requestSubscription, confirmSubscription, unsubscribe } from './subscriptions';
import { subscriptionToken } from './tokens';
import { enqueuePublication, processUpdateBatch } from './worker';
import { GET as unsubscribeGet, POST as unsubscribePost } from '@/app/api/update-notifications/unsubscribe/route';

const secret = 'test-only-update-secret';
const email = 'reader@example.test';
const config = { ...DEFAULT_CONFIG, batchSize: 2 };
let db;
let clock;
const now = () => new Date(clock);

async function request(topic = 'software', id = 'request-1', address = email) {
  return requestSubscription({ email: address, topic, messageId: id, receivedAt: now() }, { now: now() });
}
async function read(topic = 'software', address = email) {
  return UpdateSubscription.findOne({ topic, email: address }).lean();
}
async function activate(topic = 'software', address = email) {
  await request(topic, `${topic}:${address}`, address);
  const subscription = await read(topic, address);
  await confirmSubscription(subscriptionToken(subscription, 'confirm', secret), { email: address, now: now(), secret });
  return read(topic, address);
}
const publication = (topic = 'software', version = '1.0.0') => ({
  eventKey: `${topic}:${version}`, topic, version, title: 'עדכון בדיקה', content: 'שינוי חשוב',
  publishedAt: now(), sourceUrl: 'https://github.com/Otzaria/otzaria/releases/tag/1.0.0',
});
const smtp = () => ({ sendMail: vi.fn().mockResolvedValue(undefined) });

beforeAll(async () => {
  for (const [key, value] of Object.entries({
    UPDATE_NOTIFICATIONS_ENABLED: 'true', NEXTAUTH_SECRET: secret, NEXTAUTH_URL: 'https://otzaria.test',
    APP_REPORTS_REPLY_DOMAIN: 'reply.otzaria.test', SMTP_FROM: 'updates@otzaria.test',
  })) vi.stubEnv(key, value);
  db = await startMongo();
}, 120_000);
afterAll(async () => { if (db && !db.skip) await db.stop(); vi.unstubAllEnvs(); });
beforeEach(async (context) => {
  if (db.skip) return context.skip();
  await db.reset();
  clock = Date.now() + 60_000;
});

describe('explicit topic subscriptions', () => {
  it('keeps each request pending and leaves the existing website book list untouched', async () => {
    await MailingList.create({ listName: 'new_books_subscribers', emails: [email] });
    for (const topic of ['software', 'library', 'plugins']) await request(topic);
    expect(await UpdateSubscription.countDocuments({ state: 'pending' })).toBe(3);
    expect(await UpdateSubscription.countDocuments({ state: 'active' })).toBe(0);
    expect(await UpdateMailJob.countDocuments({ kind: 'confirmation' })).toBe(3);
    expect((await MailingList.findOne().lean()).emails).toEqual([email]);
  });

  it('concurrent duplicate requests enqueue one confirmation and no account is created', async () => {
    await Promise.all([request(), request()]);
    expect(await UpdateSubscription.countDocuments()).toBe(1);
    expect(await UpdateMailJob.countDocuments()).toBe(1);
  });

  it('requires the right token, topic and sender, with an unexpired pending confirmation', async () => {
    await request();
    const subscription = await read();
    const token = subscriptionToken(subscription, 'confirm', secret);
    expect(await confirmSubscription(token, { email: 'spoof@example.test', now: now(), secret })).toEqual({ status: 'invalid' });
    expect(await confirmSubscription(subscriptionToken(subscription, 'unsubscribe', secret), { email, now: now(), secret })).toEqual({ status: 'invalid' });
    expect(await confirmSubscription(token, { email, now: new Date(clock + 3 * 86400000), secret })).toEqual({ status: 'invalid' });
    expect((await read()).state).toBe('pending');
    expect(await confirmSubscription(token, { email, now: now(), secret })).toEqual({ status: 'confirmed', topic: 'software' });
    expect(await confirmSubscription(token, { email, now: now(), secret })).toEqual({ status: 'confirmed', topic: 'software' });
    expect(await UpdateMailJob.countDocuments({ kind: 'welcome' })).toBe(1);
  });

  it('removes only the selected topic and a replayed confirmation cannot restore it', async () => {
    const software = await activate();
    await activate('library');
    await MailingList.create({ listName: 'new_books_subscribers', emails: [email] });
    const oldConfirm = subscriptionToken(software, 'confirm', secret);
    const removal = subscriptionToken(software, 'unsubscribe', secret);
    expect(await unsubscribe(removal, { now: now(), secret })).toMatchObject({ status: 'unsubscribed' });
    expect(await confirmSubscription(oldConfirm, { email, now: now(), secret })).toEqual({ status: 'invalid' });
    expect((await read()).state).toBe('unsubscribed');
    expect((await read('library')).state).toBe('active');
    expect((await MailingList.findOne().lean()).emails).toEqual([email]);
  });

  it('a fresh request after removal rotates consent tokens; old messages cannot affect the new subscription', async () => {
    const old = await activate();
    const oldConfirm = subscriptionToken(old, 'confirm', secret);
    const oldRemoval = subscriptionToken(old, 'unsubscribe', secret);
    await unsubscribe(oldRemoval, { now: now(), secret });
    clock += 3 * 86400000;
    expect(await requestSubscription({ email, topic: 'software', messageId: `software:${email}`, receivedAt: old.requestedAt }, { now: now() })).toEqual({ status: 'ignored' });
    expect(await request('software', 'fresh-request')).toEqual({ status: 'confirmation_queued' });
    const fresh = await read();
    expect(fresh.nonce).not.toBe(old.nonce);
    expect(await confirmSubscription(oldConfirm, { email, now: now(), secret })).toEqual({ status: 'invalid' });
    await confirmSubscription(subscriptionToken(fresh, 'confirm', secret), { email, now: now(), secret });
    expect(await unsubscribe(oldRemoval, { now: now(), secret })).toEqual({ status: 'invalid' });
    expect((await read()).state).toBe('active');
  });

  it('a GET link preview does not remove a subscriber; One-Click POST does', async () => {
    const subscription = await activate();
    const token = subscriptionToken(subscription, 'unsubscribe', secret);
    const url = `https://otzaria.test/api/update-notifications/unsubscribe?token=${token}`;
    expect(unsubscribeGet(new Request(url)).status).toBe(200);
    expect((await read()).state).toBe('active');
    const response = await unsubscribePost(new Request(url, { method: 'POST', body: 'List-Unsubscribe=One-Click' }));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect((await read()).state).toBe('unsubscribed');
  });
});

describe('update delivery', () => {
  it('queues a publication once, only for verified subscribers of that topic at publication time', async () => {
    await activate('software', 'software@example.test');
    await activate('library', 'library@example.test');
    await request('software', 'pending', 'pending@example.test');
    await UpdateMailJob.deleteMany({});
    const item = publication();
    await Promise.all([enqueuePublication(item, { now: now() }), enqueuePublication(item, { now: now() })]);
    clock += 1000;
    await activate('software', 'late@example.test');
    await UpdateMailJob.deleteMany({ kind: { $ne: 'publication' } });
    const transport = smtp();
    expect(await processUpdateBatch({ now, config, transport })).toMatchObject({ sent: 1, status: 'done' });
    expect(transport.sendMail.mock.calls.map(([mail]) => mail.to)).toEqual(['software@example.test']);
    expect(await UpdateMailJob.countDocuments()).toBe(1);
    expect(await enqueuePublication(item, { now: now() })).toMatchObject({ status: 'already_seen' });
  });

  it('removal is checked again between recipients, and queued confirmation/welcome mail respects consent', async () => {
    await activate('software', 'first@example.test');
    const second = await activate('software', 'second@example.test');
    await UpdateMailJob.deleteMany({});
    await enqueuePublication(publication(), { now: now() });
    const transport = smtp();
    transport.sendMail.mockImplementationOnce(async () => {
      await unsubscribe(subscriptionToken(second, 'unsubscribe', secret), { now: now(), secret });
    });
    expect(await processUpdateBatch({ now, config, transport })).toMatchObject({ sent: 1, skipped: 1, status: 'done' });
    expect(transport.sendMail).toHaveBeenCalledTimes(1);
  });

  it('does not send expired confirmations or reintroduce historical publications for new subscribers', async () => {
    await enqueuePublication(publication(), { seed: true, now: now() });
    await request();
    clock += 3 * 86400000;
    const transport = smtp();
    expect(await processUpdateBatch({ now, config, transport })).toMatchObject({ skipped: 1, sent: 0, status: 'done' });
    expect(transport.sendMail).not.toHaveBeenCalled();
    await activate('software', 'new@example.test');
    expect(await enqueuePublication(publication(), { now: now() })).toMatchObject({ status: 'already_seen', total: 0 });
  });
});
