// @vitest-environment node
import { beforeEach, describe, it, expect, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ request: vi.fn(), confirm: vi.fn(), remove: vi.fn(), poll: vi.fn(), run: vi.fn() }));
vi.mock('./subscriptions', () => ({ requestSubscription: mocks.request, confirmSubscription: mocks.confirm, unsubscribe: mocks.remove }));
vi.mock('./poll', () => ({ pollUpdateSources: mocks.poll }));
vi.mock('./worker', () => ({ runUpdateNotifications: mocks.run }));

import { handleUpdateInbound, handleUpdateCron } from './handlers';

const env = {
  APP_REPORTS_INBOUND_SECRET: 'inbound-test-secret', NEXTAUTH_SECRET: 'signing-test-secret',
  APP_REPORTS_REPLY_DOMAIN: 'reply.otzaria.test', UPDATE_NOTIFICATIONS_ENABLED: 'true',
  NEXTAUTH_URL: 'https://otzaria.test', CRON_SECRET: 'cron-test-secret',
};
const now = new Date('2026-11-30T12:00:00Z');
const payload = (extra = {}) => ({
  to: 'updates-software@reply.otzaria.test', from: 'reader@example.test', messageId: 'test-message',
  receivedAt: now.toISOString(), headers: {}, ...extra,
});
const inbound = (body = payload(), secret = env.APP_REPORTS_INBOUND_SECRET) => new Request('https://otzaria.test/api/update-notifications/inbound-email', {
  method: 'POST', headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
});
beforeEach(() => {
  vi.clearAllMocks();
  mocks.request.mockResolvedValue({ status: 'confirmation_queued' });
  mocks.confirm.mockResolvedValue({ status: 'confirmed', topic: 'software' });
  mocks.remove.mockResolvedValue({ status: 'unsubscribed', topic: 'software' });
  mocks.poll.mockResolvedValue([{ topic: 'software', status: 'checked' }]);
  mocks.run.mockResolvedValue([]);
});

describe('inbound command boundary', () => {
  it('authenticates the Worker before parsing or applying any subscription action', async () => {
    expect((await handleUpdateInbound(inbound(payload(), 'wrong'), { env, now })).status).toBe(401);
    expect((await handleUpdateInbound(inbound(), { env: { ...env, APP_REPORTS_INBOUND_SECRET: '' }, now })).status).toBe(503);
    expect(mocks.request).not.toHaveBeenCalled();
    expect(mocks.confirm).not.toHaveBeenCalled();
  });

  it('accepts an explicit topic request but only schedules a confirmation, never enrollment from From', async () => {
    const scheduled = [];
    const response = await handleUpdateInbound(inbound(), { env, now, schedule: (callback) => scheduled.push(callback) });
    expect(response.status).toBe(200);
    expect(mocks.request).toHaveBeenCalledWith({ email: 'reader@example.test', topic: 'software', messageId: 'test-message', receivedAt: now }, { now });
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(scheduled).toHaveLength(1);
    expect(mocks.run).not.toHaveBeenCalled();
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it('rate-limits repeated subscription requests per address without calling the store or retrying', async () => {
    const from = 'flood@example.test';
    for (let i = 0; i < 5; i += 1) {
      expect((await handleUpdateInbound(inbound(payload({ from, messageId: `m${i}` })), { env, now })).status).toBe(200);
    }
    expect(mocks.request).toHaveBeenCalledTimes(5);
    const limited = await handleUpdateInbound(inbound(payload({ from, messageId: 'm6' })), { env, now });
    expect(limited.status).toBe(200);
    expect(await limited.json()).toEqual({ status: 'ignored' });
    expect(mocks.request).toHaveBeenCalledTimes(5);
  });

  it('rejects a wrong recipient domain, unknown topic, oversized payload and invalid clock', async () => {
    for (const extra of [{ to: 'updates-software@attacker.test' }, { to: 'updates-all@reply.otzaria.test' }, { receivedAt: 'invalid' }]) {
      expect((await handleUpdateInbound(inbound(payload(extra)), { env, now })).status).toBe(422);
    }
    expect((await handleUpdateInbound(inbound(payload({ text: 'x'.repeat(17000) })), { env, now })).status).toBe(413);
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it('ignores automated replies and propagates invalid token results without confirming', async () => {
    const response = await handleUpdateInbound(inbound(payload({ headers: { 'auto-submitted': 'auto-replied' } })), { env, now });
    expect(await response.json()).toEqual({ status: 'ignored' });
    expect(mocks.request).not.toHaveBeenCalled();
    mocks.confirm.mockResolvedValueOnce({ status: 'invalid' });
    const result = await handleUpdateInbound(inbound(payload({ to: 'c+bad@reply.otzaria.test' })), { env, now });
    expect(result.status).toBe(422);
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it('keeps token-authorized removal available during a pause without depending on a From assertion', async () => {
    const paused = { ...env, UPDATE_NOTIFICATIONS_ENABLED: 'false' };
    expect((await handleUpdateInbound(inbound(), { env: paused, now })).status).toBe(503);
    expect((await handleUpdateInbound(inbound(payload({ to: 'u+proof-token@reply.otzaria.test', from: 'untrusted@example.test' })), { env: paused, now })).status).toBe(200);
    expect(mocks.remove).toHaveBeenCalledWith('proof-token', { now, secret: env.NEXTAUTH_SECRET });
    expect(mocks.request).not.toHaveBeenCalled();
  });
});

describe('cron boundary', () => {
  const cron = (secret = env.CRON_SECRET) => new Request('https://otzaria.test/api/cron/update-notifications?repo=attacker/other&url=http://127.0.0.1', {
    method: 'POST', headers: { authorization: `Bearer ${secret}` }, body: JSON.stringify({ email: 'attacker@example.test', content: 'untrusted' }),
  });

  it('uses only configured source discovery, with authentication and an explicit enable switch', async () => {
    expect((await handleUpdateCron(cron('wrong'), { env })).status).toBe(401);
    expect((await handleUpdateCron(cron(), { env: { ...env, UPDATE_NOTIFICATIONS_ENABLED: 'false' } })).status).toBe(200);
    expect(mocks.poll).not.toHaveBeenCalled();
    expect((await handleUpdateCron(cron(), { env })).status).toBe(200);
    expect(mocks.poll).toHaveBeenCalledExactlyOnceWith({ env });
    expect(mocks.run).toHaveBeenCalledTimes(1);
  });

  it('reports source failure for retry while allowing previously queued jobs to continue', async () => {
    mocks.poll.mockResolvedValue([{ topic: 'software', status: 'error', error: 'source unavailable' }]);
    expect((await handleUpdateCron(cron(), { env })).status).toBe(503);
    expect(mocks.run).toHaveBeenCalledTimes(1);
  });
});
