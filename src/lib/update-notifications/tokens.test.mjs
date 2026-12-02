import test from 'node:test';
import assert from 'node:assert/strict';
import { subscriptionToken, tokenSubscriptionId, verifySubscriptionToken } from './tokens.js';
import { UPDATE_TOPICS, isUpdateTopic, updateReplyDomain } from './topics.js';

const subscription = { _id: '1234567890abcdef12345678', email: 'a@example.test', topic: 'software', nonce: 'nonce-one' };
const secret = 'test-signing-secret';

test('confirmation and removal are scoped to subscriber, topic, purpose and consent generation', () => {
  const token = subscriptionToken(subscription, 'confirm', secret);
  assert.equal(tokenSubscriptionId(token), subscription._id);
  assert.ok(verifySubscriptionToken(token, subscription, 'confirm', secret));
  assert.equal(verifySubscriptionToken(token, subscription, 'unsubscribe', secret), false);
  for (const change of [{ topic: 'library' }, { email: 'b@example.test' }, { nonce: 'nonce-two' }]) {
    assert.equal(verifySubscriptionToken(token, { ...subscription, ...change }, 'confirm', secret), false);
  }
  assert.equal(verifySubscriptionToken(token, subscription, 'confirm', 'other-secret'), false);
  assert.equal(verifySubscriptionToken('bad', subscription, 'confirm', secret), false);
  assert.equal(verifySubscriptionToken(token, null, 'confirm', secret), false);
  assert.ok(`c+${token}`.length <= 64);
  assert.throws(() => subscriptionToken(subscription, 'confirm', ''), /not configured/);
});

test('topics are explicit and independent of legacy subscriptions', () => {
  assert.deepEqual(Object.keys(UPDATE_TOPICS), ['software', 'library', 'plugins']);
  assert.equal(isUpdateTopic('new_books'), false);
  assert.equal(isUpdateTopic('__proto__'), false);
  assert.equal(updateReplyDomain({ APP_REPORTS_REPLY_DOMAIN: 'Reply.Example.org' }), 'reply.example.org');
  assert.equal(updateReplyDomain({ APP_REPORTS_REPLY_DOMAIN: 'https://example.org' }), null);
});
