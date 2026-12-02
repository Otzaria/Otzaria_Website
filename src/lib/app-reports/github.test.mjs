import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGithubClient, GithubError, IssueMovedError } from './github.js';

const client = (fetchImpl) => createGithubClient({ token: 'test-token', repo: 'Otzaria/otzaria', fetchImpl });
const response = (data, status = 200) => Response.json(data, { status });

test('תגובות GitHub: מרקר פענוח אחרי מאה תגובות נשמר, ו-since נשלח בכל עמוד', async () => {
  const since = '2026-11-14T12:00:00.000Z';
  const marker = '<!-- app-report-triage-report: report-1 -->';
  const comments = Array.from({ length: 201 }, (_, i) => ({
    body: i === 200 ? marker : `תגובה ${i}`, user: { login: 'maintainer' }, created_at: since,
  }));
  const pages = [];
  const github = client(async (url) => {
    const parsed = new URL(url);
    assert.equal(parsed.pathname, '/repos/Otzaria/otzaria/issues/100/comments');
    assert.equal(parsed.searchParams.get('since'), since);
    assert.equal(parsed.searchParams.get('per_page'), '100');
    const page = Number(parsed.searchParams.get('page') || 1);
    pages.push(page);
    return response(comments.slice((page - 1) * 100, page * 100));
  });
  const actual = await github.listComments(100, since);
  assert.deepEqual(pages, [1, 2, 3]);
  assert.equal(actual.length, 201);
  assert.deepEqual(actual.at(-1), { body: marker, author: 'maintainer', created_at: since });
});

test('תגובות GitHub: מאה תגובות בדיוק מסתיימות בעמוד המשך ריק', async () => {
  const pages = [];
  const github = client(async (url) => {
    const page = Number(new URL(url).searchParams.get('page') || 1);
    pages.push(page);
    return response(page === 1 ? Array.from({ length: 100 }, () => ({ body: 'תגובה' })) : []);
  });
  assert.equal((await github.listComments(100)).length, 100);
  assert.deepEqual(pages, [1, 2]);
});

test('תגובות GitHub: כשל או גוף שגוי בעמוד המשך אינם מחזירים רשימה חלקית', async () => {
  for (const failure of [() => response({ message: 'unavailable' }, 502), () => response({ unexpected: true })]) {
    const github = client(async (url) => {
      const page = Number(new URL(url).searchParams.get('page') || 1);
      return page === 1 ? response(Array.from({ length: 100 }, () => ({ body: 'תגובה' }))) : failure();
    });
    await assert.rejects(github.listComments(100), GithubError);
  }
});

test('getIssue: issue באותו מיקום מוחזר עם הריפו וה-node_id', async () => {
  const github = client(async () => response({
    number: 7, state: 'open', html_url: 'https://github.com/Otzaria/otzaria/issues/7', node_id: 'I_7',
    repository_url: 'https://api.github.com/repos/Otzaria/otzaria',
  }));
  const issue = await github.getIssue(7);
  assert.equal(issue.repo, 'Otzaria/otzaria');
  assert.equal(issue.nodeId, 'I_7');
  assert.equal(issue.state, 'open');
});

test('getIssue: issue שהועבר (fetch שעקב אחרי ה-301) → IssueMovedError עם המיקום החדש, לא issue אחר באותו מספר', async () => {
  const github = client(async () => response({
    number: 12, state: 'closed', state_reason: 'completed', html_url: 'https://github.com/Otzaria/other/issues/12', node_id: 'I_new',
    repository_url: 'https://api.github.com/repos/Otzaria/other',
  }));
  const err = await github.getIssue(7).then(() => null, (e) => e);
  assert.ok(err instanceof IssueMovedError);
  assert.ok(err instanceof GithubError);
  assert.equal(err.status, 301);
  assert.deepEqual([err.moved.repo, err.moved.number, err.moved.url, err.moved.nodeId], ['Otzaria/other', 12, 'https://github.com/Otzaria/other/issues/12', 'I_new']);
});

test('getIssue: 301 גלוי (fetch שלא עוקב) → עוקבים לכתובת החדשה ומחזירים IssueMovedError; 404 נשאר 404', async () => {
  const seen = [];
  const github = client(async (url) => {
    seen.push(new URL(url).pathname);
    if (url.endsWith('/repos/Otzaria/otzaria/issues/7')) return response({ message: 'Moved Permanently', url: 'https://api.github.com/repos/Otzaria/other/issues/12' }, 301);
    if (url.endsWith('/repos/Otzaria/other/issues/12')) return response({ number: 12, state: 'open', html_url: 'https://github.com/Otzaria/other/issues/12', repository_url: 'https://api.github.com/repos/Otzaria/other' });
    return response({ message: 'Not Found' }, 404);
  });
  const err = await github.getIssue(7).then(() => null, (e) => e);
  assert.ok(err instanceof IssueMovedError);
  assert.deepEqual([err.moved.repo, err.moved.number], ['Otzaria/other', 12]);
  assert.deepEqual(seen, ['/repos/Otzaria/otzaria/issues/7', '/repos/Otzaria/other/issues/12']);

  const missing = await github.getIssue(8).then(() => null, (e) => e);
  assert.equal(missing.status, 404);
  assert.ok(!(missing instanceof IssueMovedError));
});

test('getIssue: הפניה לשרת שאינו ה-API של GitHub אינה נעקבת, והטוקן לא נשלח אליו', async () => {
  const hosts = [];
  const github = client(async (url) => {
    hosts.push(new URL(url).host);
    return response({ message: 'Moved Permanently', url: 'https://attacker.example/repos/x/y/issues/1' }, 301);
  });
  const err = await github.getIssue(7).then(() => null, (e) => e);
  assert.ok(err instanceof GithubError);
  assert.equal(err.status, 301);
  assert.deepEqual(hosts, ['api.github.com']);
});

// fetch אמיתי שעוקב אחרי 301 הופך POST ל-GET בלי גוף: התגובה "מצליחה" בלי שנכתבה בכלל
function movedIssueFetch() {
  return async (url, init = {}) => {
    const method = (init.method || 'GET').toUpperCase();
    if (new URL(url).pathname.startsWith('/repos/Otzaria/otzaria/issues/7')) {
      if (init.redirect === 'manual') return response({ message: 'Moved Permanently', url: 'https://api.github.com/repositories/1/issues/12/comments' }, 301);
      if (method === 'POST') return response([]); // GET על רשימת התגובות במיקום החדש
    }
    return response({ message: 'Not Found' }, 404);
  };
}

test('כתיבה ל-issue שהועבר: 301 לא נעקב בשקט כ-GET — נזרקת שגיאה, לא "הצלחה" בלי תגובה', async () => {
  const github = client(movedIssueFetch());
  const err = await github.createComment(7, 'שלום').then(() => null, (e) => e);
  assert.ok(err instanceof GithubError, 'createComment must not silently succeed');
  assert.equal(err.status, 301);
});

test('סגירה ככפול אינה סוגרת issue שהועבר או מקשרת לכפילות ממאגר אחר', async () => {
  for (const movedNumber of [7, 8]) {
    const writes = [];
    const github = client(async (url, init) => {
      if (init.method === 'POST') { writes.push(url); return response({ data: {} }); }
      const number = Number(new URL(url).pathname.split('/').at(-1));
      return response({ number, state: 'open', node_id: `I_${number}`,
        repository_url: `https://api.github.com/repos/Otzaria/${number === movedNumber ? 'other' : 'otzaria'}` });
    });
    await assert.rejects(github.closeAsDuplicate(7, 8), IssueMovedError);
    assert.deepEqual(writes, []);
  }
});

test('IssueMovedError מציין את המיקום שנקרא: אפשר להבחין בין ה-issue הנסגר לבין הכפילות שהועברה', async () => {
  for (const [movedNumber, expectedFrom] of [[7, 7], [8, 8]]) {
    const github = client(async (url, init) => {
      if (init.method === 'POST') return response({ data: {} });
      const number = Number(new URL(url).pathname.split('/').at(-1));
      return response({ number, state: 'open', node_id: `I_${number}`,
        repository_url: `https://api.github.com/repos/Otzaria/${number === movedNumber ? 'other' : 'otzaria'}` });
    });
    await assert.rejects(github.closeAsDuplicate(7, 8), (err) => err instanceof IssueMovedError && err.from.number === expectedFrom && err.from.repo === 'Otzaria/otzaria');
  }
});

test('כתיבה: 307/308 נעקב פעם אחת באותה שיטה ובאותו גוף, רק בתוך api.github.com', async () => {
  for (const [location, ok] of [['https://api.github.com/repositories/9/issues', true], ['https://evil.example/x', false]]) {
    const seen = [];
    const github = client(async (url, init = {}) => {
      seen.push([url, init.method, init.body]);
      if (url.includes('/repos/Otzaria/otzaria/issues')) {
        return new Response(null, { status: 307, headers: { location } });
      }
      return response({ number: 5, html_url: 'u', state: 'open' }, 201);
    });
    const res = await github.createIssue({ title: 't', body: 'b', labels: [] }).then((r) => r, (e) => e);
    if (ok) {
      assert.equal(res.number, 5);
      assert.equal(seen.length, 2);
      assert.equal(seen[1][1], 'POST');
      assert.equal(seen[1][2], seen[0][2]);
    } else {
      assert.ok(res instanceof GithubError);
      assert.equal(seen.length, 1);
    }
  }
});
