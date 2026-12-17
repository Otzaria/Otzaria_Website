import test from 'node:test';
import assert from 'node:assert/strict';
import { appChangelogSection, latestRelease, releaseContent, pluginPublication, CONTENT_LIMIT } from './sources.js';

const release = (overrides = {}) => ({
  id: 42, tag_name: '1.2.3.4+9', published_at: '2026-11-30T10:00:00Z',
  draft: false, prerelease: false, assets: [{ name: 'library-changes.md', state: 'uploaded' }],
  html_url: 'https://untrusted.invalid/', body: 'download instructions, not a changelog', ...overrides,
});
const json = (body) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

test('software selects the exact release section, including four-part versions', () => {
  const body = '* **1.2.4**\n- future\n* **1.2.3.4**\n  - תיקון חשוב\n  - ספר חדש\n* **1.2.3**\n- old';
  assert.equal(appChangelogSection(body, '1.2.3.4+9'), '- תיקון חשוב\n- ספר חדש');
  assert.throws(() => appChangelogSection(body, '2.0.0'), /matching changelog/);
  assert.throws(() => appChangelogSection('* **1.2.3**\n\n* **1.2.2**\nold', '1.2.3'), /empty/);
});

test('Latest uses the fixed official repository, ignores payload URLs, skips drafts and prereleases', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => { calls.push({ url, options }); return json(release()); };
  const result = await latestRelease('software', { fetchImpl, env: { UPDATE_NOTIFICATIONS_GITHUB_TOKEN: 'read-only-test-token' } });
  assert.equal(calls[0].url, 'https://api.github.com/repos/Otzaria/otzaria/releases/latest');
  assert.equal(calls[0].options.redirect, 'manual');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer read-only-test-token');
  assert.equal(result.sourceUrl, 'https://github.com/Otzaria/otzaria/releases/tag/1.2.3.4%2B9');
  for (const flag of ['draft', 'prerelease']) {
    assert.equal(await latestRelease('software', { fetchImpl: async () => json(release({ [flag]: true })) }), null);
  }
  await assert.rejects(latestRelease('unknown', { fetchImpl }), /Unknown release/);
});

test('malformed releases cannot enter the queue', async () => {
  for (const change of [{ id: null }, { published_at: 'invalid' }, { tag_name: 'bad\nversion' }]) {
    await assert.rejects(latestRelease('software', { fetchImpl: async () => json(release(change)) }), /Invalid published/);
  }
});

test('software loads content from the released tag, never a moving branch or release body', async () => {
  const calls = [];
  const result = await releaseContent({ topic: 'software', version: '1.2.3.4+9' }, {
    fetchImpl: async (url) => { calls.push(url); return new Response('* **1.2.3.4**\n- release-only change\n* **1.2.3**\n- old'); },
  });
  assert.equal(calls.length, 1);
  assert.match(calls[0], /raw\.githubusercontent\.com\/Otzaria\/otzaria\/1\.2\.3\.4%2B9\/assets\//);
  assert.equal(result.content, '- release-only change');
});

test('library follows only official asset hosts and includes the complete published book list', async () => {
  const calls = [];
  const content = '# ספרייה 42\n## התווספו\n* ספר א\n* ספר ב\n## השתנו\n* ספר ג';
  const result = await releaseContent({ topic: 'library', version: 'v42-20261130', hasLibraryChanges: true }, {
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return calls.length === 1 ? new Response(null, { status: 302, headers: { location: 'https://release-assets.githubusercontent.com/asset/signed' } }) : new Response(content);
    },
  });
  assert.equal(calls[0].url, 'https://github.com/Otzaria/SeforimLibrary/releases/download/v42-20261130/library-changes.md');
  assert.equal(calls[1].options.headers.Authorization, undefined);
  assert.equal(result.content, content);
});

test('missing, empty, oversized and redirected external content fails without a partial summary', async () => {
  const item = { topic: 'library', version: 'v42', hasLibraryChanges: true };
  await assert.rejects(releaseContent({ ...item, hasLibraryChanges: false }), /no library-changes/);
  await assert.rejects(releaseContent(item, { fetchImpl: async () => new Response('  ') }), /empty/);
  await assert.rejects(releaseContent(item, { fetchImpl: async () => new Response('a'.repeat(CONTENT_LIMIT + 1)) }), /too large/);
  await assert.rejects(releaseContent(item, { fetchImpl: async () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/private' } }) }), /Unexpected update asset/);
  await assert.rejects(releaseContent(item, { fetchImpl: async () => new Response('unavailable', { status: 503 }) }), /503/);
});

test('plugin notices state the public version and requirements without inventing release notes', () => {
  const plugin = { _id: '123', name: 'תוסף', version: '2.0', shortDescription: 'תיאור קצר', description: 'תיאור מלא', author: 'מפתח', compatibleWith: '1.0', requiresNetwork: true, status: 'beta', versions: [{ version: '1.0', description: 'תיאור מלא' }] };
  const item = pluginPublication(plugin, { now: new Date('2026-11-30'), known: true, siteUrl: 'https://otzaria.org' });
  assert.equal(item.eventKey, 'plugin:123:2.0');
  assert.match(item.content, /גרסה קודמת: 1\.0/);
  assert.match(item.content, /חיבור לאינטרנט: נדרש/);
  assert.match(item.content, /לא פורסם תיאור שינויים נפרד/);
  assert.equal(item.sourceUrl, 'https://otzaria.org/plugins/123');
});
