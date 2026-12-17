// בדיקת נרמול כתובת האתר דרך שני מסלולי ה־Worker, עם fetch ו־KV מדומים בלבד.
import assert from 'node:assert/strict';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import worker from './src/index.js';

if (isMainThread) {
  // watchdog רחב, בלי סף ביצועים באלפיות שנייה. thread נפרד מאפשר לעצור גם regex סינכרוני תקוע.
  const runner = new Worker(new URL(import.meta.url));
  let timer;
  try {
    const count = await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('נרמול כתובת האתר לא הסתיים בתוך 3 שניות')), 3000);
      runner.once('message', resolve);
      runner.once('error', reject);
      runner.once('exit', (code) => reject(new Error(`בדיקת הכתובת הסתיימה ללא תוצאה: ${code}`)));
    });
    assert.equal(count, 40);
    console.log(`endpoint smoke ok: ${count} deliveries`);
  } finally {
    clearTimeout(timer);
    await runner.terminate();
  }
} else {
  const root = 'https://site.example';
  const slashes = '/'.repeat(500_000);
  const cases = [
    [root, root],
    [`${root}/`, root],
    [`${root}///`, root],
    [`${root}/section//path///`, `${root}/section//path`],
    [`${root}/%2F/`, `${root}/%2F`],
    ['', ''],
    ['////', ''],
    [`${root}${slashes}`, root],
    // רצף פנימי ואחריו תו אחר הוא המקרה הריבועי; רצף מסיים לבדו אינו משחזר אותו.
    [`${root}${slashes}x`, `${root}${slashes}x`],
    [`${root}${slashes}x${slashes}`, `${root}${slashes}x`],
  ];
  const routes = [
    [`reply+${'ab'.repeat(20)}@reply.example`, '/api/app-reports/inbound-email'],
    ['updates-library@reply.example', '/api/update-notifications/inbound-email'],
  ];
  let count = 0;
  for (const [siteUrl, normalized] of cases) {
    for (const [to, endpoint] of routes) {
      let sent;
      globalThis.fetch = async (url, init) => {
        assert.equal(url, normalized + endpoint);
        assert.equal(init.method, 'POST');
        assert.equal(init.headers.authorization, 'Bearer test-secret');
        sent = JSON.parse(init.body);
        assert.equal(sent.to, to);
        count += 1;
        return new Response('{}', { status: 200 });
      };
      const pending = new Map();
      const env = {
        SITE_URL: siteUrl, INBOUND_SECRET: 'test-secret',
        PENDING: {
          list: async () => ({ keys: [...pending.keys()].map((name) => ({ name })) }),
          get: async (name) => pending.get(name),
          delete: async (name) => pending.delete(name),
          put: async () => assert.fail('שליחה מוצלחת לא אמורה להיכנס לתור'),
        },
      };
      await worker.email({
        to, from: 'sender@example.com', rawSize: 0,
        headers: new Headers({ 'message-id': '<endpoint@example.com>' }),
        raw: new Blob(['From: sender@example.com\r\n\r\nTest']).stream(),
        forward: async () => assert.fail('ה־Worker לא אמור להעביר את המייל'),
      }, env);
      assert.equal(pending.size, 0);
      assert.ok(sent);
      const originalPayload = sent;
      pending.set('pending:test', originalPayload);
      await worker.scheduled({}, env);
      assert.deepEqual(sent, originalPayload);
      assert.equal(pending.size, 0);
    }
  }
  parentPort.postMessage(count);
}
