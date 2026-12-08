import { describe, it, expect, vi } from 'vitest';

vi.mock('@/models/User', () => ({ default: {} }));

const { exchangeCodeForGithubUser } = await import('./githubLinkService.js');

/** fetch שלא עונה לעולם, אלא אם הבקשה בוטלה דרך signal */
function hangingFetch() {
  const calls = [];
  const impl = (url, init = {}) => {
    calls.push({ url, init });
    return new Promise((_, reject) => {
      init.signal?.addEventListener('abort', () => reject(init.signal.reason ?? new Error('aborted')));
    });
  };
  return { impl, calls };
}

const args = { code: 'c', codeVerifier: 'v'.repeat(43), clientId: 'id', clientSecret: 's', redirectUri: 'http://localhost/cb' };

describe('exchangeCodeForGithubUser', () => {
  it('does not exchange an authorization code without a valid PKCE verifier', async () => {
    const fetchImpl = vi.fn();
    for (const codeVerifier of [undefined, '', 'short']) {
      expect(await exchangeCodeForGithubUser({ ...args, codeVerifier, fetchImpl })).toBeNull();
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('מחזיר null כש-GitHub לא עונה, ולא נתקע', async () => {
    const { impl, calls } = hangingFetch();
    const result = await Promise.race([
      exchangeCodeForGithubUser({ ...args, fetchImpl: impl, timeoutMs: 50 }),
      new Promise((r) => setTimeout(() => r('HUNG'), 2000)),
    ]);
    expect(result).toBeNull();
    expect(calls[0].init.signal).toBeDefined();
  });

  it('מעביר signal גם לבקשת המשתמש', async () => {
    const calls = [];
    const impl = async (url, init = {}) => {
      calls.push({ url, init });
      if (url.includes('access_token')) return { ok: true, json: async () => ({ access_token: 't' }) };
      return { ok: true, json: async () => ({ id: 7, login: 'octo' }) };
    };
    const user = await exchangeCodeForGithubUser({ ...args, fetchImpl: impl, timeoutMs: 1000 });
    expect(user).toEqual({ id: 7, login: 'octo' });
    expect(calls).toHaveLength(2);
    expect(JSON.parse(calls[0].init.body).code_verifier).toBe(args.codeVerifier);
    for (const c of calls) expect(c.init.signal).toBeDefined();
  });
});
