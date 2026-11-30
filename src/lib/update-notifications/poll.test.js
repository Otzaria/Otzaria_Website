// @vitest-environment node
import { beforeAll, afterAll, beforeEach, describe, it, expect, vi } from 'vitest';
import mongoose from 'mongoose';

vi.mock('@/lib/db', () => ({ default: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/lib/shabbat-cache', () => ({ shabbatGate: { isAssurBemlacha: async () => false } }));
vi.mock('@/lib/smtp-transport', () => ({ createCustomSmtpTransport: () => { throw new Error('No live transport in tests'); } }));
vi.mock('@/lib/emailService', () => ({ buildUpdateNotificationMail: ({ subscription }) => ({ to: subscription.email }) }));

import UpdateSubscription from '@/models/UpdateSubscription';
import UpdateMailJob from '@/models/UpdateMailJob';
import UpdateSource from '@/models/UpdateSource';
import Plugin from '@/models/Plugin';
import { startMongo } from '@/lib/corrections/testing/mongo';
import { DEFAULT_CONFIG } from '@/lib/book-notifications/policy';
import { pollUpdateSources } from './poll';
import { processUpdateBatch } from './worker';

let db;
let clock;
let source;
const now = () => new Date(clock);
const env = { NEXTAUTH_URL: 'https://otzaria.test' };
const json = (value) => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });

function fakeSources() {
  const state = { software: '1.0.0', library: 'v41', missingLibraryAsset: false, failSoftware: false, calls: [] };
  state.fetchImpl = async (url) => {
    state.calls.push(url);
    const topic = url.includes('/Otzaria/otzaria/') ? 'software' : 'library';
    if (topic === 'software' && state.failSoftware) return new Response('', { status: 503 });
    if (url.endsWith('/releases/latest')) return json({
      id: 42, tag_name: state[topic], draft: false, prerelease: false, published_at: now().toISOString(),
      assets: state.missingLibraryAsset ? [] : [{ name: 'library-changes.md', state: 'uploaded' }],
    });
    if (url.startsWith('https://raw.githubusercontent.com/Otzaria/otzaria/')) return new Response(`* **${state.software}**\n- שינוי בתוכנה\n* **0.9.0**\n- היסטוריה`);
    if (url.startsWith('https://github.com/Otzaria/SeforimLibrary/releases/download/')) return new Response('# עדכון ספרייה\n* ספר ראשון\n* ספר שני');
    throw new Error(`Unexpected source ${url}`);
  };
  return state;
}

async function addPlugin(overrides = {}) {
  const plugin = {
    _id: new mongoose.Types.ObjectId(), name: 'תוסף בדיקה', version: '1.0.0', shortDescription: 'קצר', description: 'מלא',
    author: 'מחבר', compatibleWith: '0.9.98', status: 'stable', isApproved: true, isHidden: false, isSuspended: false,
    versions: [], ...overrides,
  };
  await Plugin.collection.insertOne(plugin);
  return plugin;
}
async function subscribers() {
  await UpdateSubscription.insertMany(['software', 'library', 'plugins'].map((topic) => ({
    email: `${topic}@example.test`, topic, state: 'active', nonce: `nonce-${topic}`,
    requestedAt: new Date(clock - 20_000), confirmedAt: new Date(clock - 10_000), confirmationExpiresAt: new Date(clock + 86400000),
  })));
}
const poll = () => pollUpdateSources({ now, env, fetchImpl: source.fetchImpl });

beforeAll(async () => {
  vi.stubEnv('UPDATE_NOTIFICATIONS_ENABLED', 'true');
  db = await startMongo();
}, 120_000);
afterAll(async () => { if (db && !db.skip) await db.stop(); vi.unstubAllEnvs(); });
beforeEach(async (context) => {
  if (db.skip) return context.skip();
  await db.reset();
  clock = Date.now() + 60_000;
  source = fakeSources();
});

describe('publication reconciliation', () => {
  it('first run records the existing publications without mailing history, even with subscribers', async () => {
    await subscribers();
    await addPlugin();
    expect((await poll()).map((item) => item.status)).toEqual(['initialized', 'initialized', 'initialized']);
    expect(await UpdateMailJob.countDocuments()).toBe(3);
    expect(await UpdateMailJob.countDocuments({ status: 'queued' })).toBe(0);
    expect(await UpdateMailJob.countDocuments({ total: 0 })).toBe(3);
    expect(source.calls).toHaveLength(2); // אין צורך להוריד תוכן היסטורי
    expect(await UpdateSource.countDocuments({ key: /^scan:/, initializedAt: { $ne: null } })).toBe(3);
  });

  it('queues one new publication per topic, and repeated or concurrent cron runs do not duplicate it', async () => {
    await subscribers();
    const plugin = await addPlugin();
    await poll();
    source.software = '1.1.0'; source.library = 'v42';
    await Plugin.updateOne({ _id: plugin._id }, { $set: { version: '2.0.0' } });
    await Promise.all([poll(), poll()]);
    const jobs = await UpdateMailJob.find({ status: 'queued' }).sort({ topic: 1 }).lean();
    expect(jobs).toHaveLength(3);
    expect(jobs.map((job) => job.pending)).toEqual([['library@example.test'], ['plugins@example.test'], ['software@example.test']]);
    expect(jobs.find((job) => job.topic === 'library').content).toContain('ספר שני');
    expect(jobs.find((job) => job.topic === 'software').content).toBe('- שינוי בתוכנה');
    expect(await UpdateMailJob.countDocuments()).toBe(6);
    source.calls = [];
    await poll();
    expect(await UpdateMailJob.countDocuments()).toBe(6);
    expect(source.calls).toHaveLength(2);
  });

  it('a source failure is retryable without blocking another topic or marking missing content delivered', async () => {
    await subscribers();
    await poll();
    source.software = '1.1.0'; source.library = 'v42'; source.missingLibraryAsset = true;
    const results = await poll();
    expect(results.find((item) => item.topic === 'software').status).toBe('checked');
    expect(results.find((item) => item.topic === 'library').status).toBe('error');
    expect(await UpdateMailJob.countDocuments({ eventKey: 'github:Otzaria/SeforimLibrary:v42' })).toBe(0);
    source.missingLibraryAsset = false;
    await poll();
    expect(await UpdateMailJob.countDocuments({ topic: 'software', status: 'queued' })).toBe(1);
    expect(await UpdateMailJob.countDocuments({ topic: 'library', status: 'queued' })).toBe(1);
  });

  it('a failed initial source is still seeded without history when it recovers', async () => {
    await subscribers();
    source.failSoftware = true;
    expect((await poll())[0].status).toBe('error');
    expect((await UpdateSource.findOne({ key: 'scan:software' }).lean()).initializedAt).toBeUndefined();
    source.failSoftware = false; source.software = '1.2.0';
    expect((await poll())[0].status).toBe('initialized');
    expect((await UpdateMailJob.findOne({ topic: 'software' }).lean()).total).toBe(0);
  });

  it('re-publishing a previously seen tag cannot replay it, including the initial seeded tag', async () => {
    await subscribers();
    await poll();
    source.software = '1.1.0';
    await poll();
    source.software = '1.0.0';
    await poll();
    expect(await UpdateMailJob.countDocuments({ topic: 'software' })).toBe(2);
    expect(await UpdateMailJob.countDocuments({ topic: 'software', status: 'queued' })).toBe(1);
  });

  it('announces only public plugin versions, never pending updates, hidden or suspended entries', async () => {
    await subscribers();
    const plugin = await addPlugin({ isApproved: false });
    await poll();
    expect(await UpdateMailJob.countDocuments({ topic: 'plugins' })).toBe(0);
    await Plugin.updateOne({ _id: plugin._id }, { $set: { isApproved: true } });
    await poll();
    expect((await UpdateMailJob.findOne({ topic: 'plugins' }).lean()).title).toMatch('תוסף חדש');
    await Plugin.updateOne({ _id: plugin._id }, { $set: { pendingUpdate: { version: '2.0.0' } } });
    await poll();
    expect(await UpdateMailJob.countDocuments({ topic: 'plugins' })).toBe(1);
    await Plugin.updateOne({ _id: plugin._id }, { $set: { version: '2.0.0', isSuspended: true } });
    await poll();
    expect(await UpdateMailJob.countDocuments({ topic: 'plugins' })).toBe(1);
    await Plugin.updateOne({ _id: plugin._id }, { $set: { isSuspended: false, isHidden: true } });
    await poll();
    expect(await UpdateMailJob.countDocuments({ topic: 'plugins' })).toBe(1);
  });

  it('does not mail a plugin withdrawn after enqueue', async () => {
    await subscribers();
    await poll();
    const plugin = await addPlugin();
    await poll();
    await Plugin.updateOne({ _id: plugin._id }, { $set: { isHidden: true } });
    const transport = { sendMail: vi.fn() };
    expect(await processUpdateBatch({ now, config: DEFAULT_CONFIG, transport })).toMatchObject({ sent: 0, skipped: 1 });
    expect(transport.sendMail).not.toHaveBeenCalled();
  });
});
