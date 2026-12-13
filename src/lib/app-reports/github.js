/**
 * לקוח GitHub מינימלי ל-issues של דיווחי התוכנה (טוקן בוט בלי הרשאות triage).
 */
import { resolveGithubToken } from '../github/botToken.js';

const API = 'https://api.github.com';
const TIMEOUT_MS = 15000;

export class GithubError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'GithubError';
    this.status = status;
  }
}

/** ה-issue הועבר (Transfer issue): `issue` הוא המצב במיקום החדש. סטטוס 301 — לעולם לא "נמחק"/"נסגר". */
export class IssueMovedError extends GithubError {
  constructor(repo, number, issue) {
    super(`GitHub issue ${repo}#${number} moved to ${issue.repo}#${issue.number}`, 301);
    this.name = 'IssueMovedError';
    this.moved = issue;
    // המיקום שביקשנו: ב-closeAsDuplicate אפשר להבחין בין ה-issue הנסגר לבין הכפילות שאליה הוא מקושר
    this.from = { repo, number };
  }
}

function isGithubApiUrl(url) {
  try {
    return new URL(url).origin === API;
  } catch {
    return false;
  }
}

/** "https://api.github.com/repos/owner/name" → "owner/name" */
function repoFromApiUrl(url) {
  const m = typeof url === 'string' ? url.match(/\/repos\/([^/]+\/[^/]+?)\/?$/) : null;
  return m ? m[1] : null;
}

/**
 * @param {{token:string, repo:string, fetchImpl?:typeof fetch}} opts
 */
export function createGithubClient({ token, repo, fetchImpl = fetch }) {
  if (!token) throw new Error('GitHub token missing');

  async function call(method, path, body, url = `${API}/repos/${repo}${path}`, redirected = false) {
    let res;
    try {
      const auth = await resolveGithubToken(token, repo);
      res = await fetchImpl(url, {
        method,
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${auth}`,
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'otzaria-app-reports',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        // fetch שעוקב אחרי 301 הופך POST ל-GET בלי גוף: כתיבה ל-issue שהועבר "מצליחה" בלי שנכתבה.
        // בכתיבה ה-301 חוזר כשגיאה, והסנכרון מעביר את הדיווחים למיקום החדש.
        redirect: method === 'GET' ? 'follow' : 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw new GithubError(`GitHub request failed: ${err?.message}`, 0);
    }
    // 307/308 (למשל ריפו ששונה שמו) שומרים על השיטה והגוף: עוקבים פעם אחת, רק בתוך api.github.com.
    // 301/302 נשארים שגיאה גלויה (ראו הערה למעלה).
    if (method !== 'GET' && !redirected && (res.status === 307 || res.status === 308)) {
      const next = res.headers?.get?.('location');
      if (next && isGithubApiUrl(next)) return call(method, path, body, next, true);
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* גוף שאינו JSON */ }
    if (!res.ok) {
      const err = new GithubError(`GitHub ${method} ${path} → ${res.status}: ${data?.message || ''}`, res.status);
      // 301 של issue שהועבר: הכתובת החדשה ב-API
      if (res.status === 301) err.location = data?.url || res.headers?.get?.('location') || null;
      throw err;
    }
    if (data?.errors?.length) throw new GithubError(`GitHub ${path}: ${data.errors[0]?.message || ''}`, 422);
    return data;
  }

  function issueAtLocation(d, issueNumber) {
    const issue = {
      number: d.number, state: d.state, state_reason: d.state_reason ?? null, url: d.html_url,
      closed_at: d.closed_at ?? null, closed_by: d.closed_by?.login ?? null,
      repo: repoFromApiUrl(d.repository_url) || repo, nodeId: d.node_id ?? null,
    };
    if (issue.number !== issueNumber || issue.repo.toLowerCase() !== repo.toLowerCase()) {
      throw new IssueMovedError(repo, issueNumber, issue);
    }
    return issue;
  }

  return {
    repo,
    async createIssue({ title, body, labels }) {
      const d = await call('POST', '/issues', { title, body, labels });
      return { number: d.number, url: d.html_url, state: d.state, nodeId: d.node_id ?? null };
    },
    async createComment(issueNumber, body) {
      const d = await call('POST', `/issues/${issueNumber}/comments`, { body });
      return { url: d.html_url };
    },
    /**
     * issue שהועבר לריפו אחר אינו מוחזר כאילו הוא ה-issue המבוקש: זורק IssueMovedError עם המיקום החדש.
     * fetch רגיל עוקב אחרי ה-301 בעצמו (ואז המספר/הריפו בתשובה שונים); fetch שלא עוקב — עוקבים כאן.
     */
    async getIssue(issueNumber) {
      let d;
      try {
        d = await call('GET', `/issues/${issueNumber}`);
      } catch (err) {
        // הטוקן נשלח רק ל-API של GitHub, לא לכל כתובת שמופיעה בתשובה
        if (err?.status !== 301 || !isGithubApiUrl(err.location)) throw err;
        d = await call('GET', `/issues/${issueNumber}`, undefined, err.location);
      }
      return issueAtLocation(d, issueNumber);
    },
    /** דורש הרשאת triage לחשבון הבוט במאגר. */
    async addAssignees(issueNumber, assignees) {
      await call('POST', `/issues/${issueNumber}/assignees`, { assignees });
    },
    /** תגיות שאינן קיימות במאגר נוצרות בידי GitHub. */
    async addLabels(issueNumber, labels) {
      await call('POST', `/issues/${issueNumber}/labels`, { labels });
    },
    /** reason: completed | not_planned */
    async closeIssue(issueNumber, reason) {
      await call('PATCH', `/issues/${issueNumber}`, { state: 'closed', state_reason: reason });
    },
    /** סגירה ככפול, עם הקישור ל-issue המקורי (כמו "Close as duplicate" באתר GitHub). */
    async closeAsDuplicate(issueNumber, duplicateOf) {
      const [issue, original] = await Promise.all([call('GET', `/issues/${issueNumber}`), call('GET', `/issues/${duplicateOf}`)]);
      // גם המסלול הגרפי כותב רק למיקום שלפיו תוכננה פעולת ההמשך.
      // GET שעוקב אחרי העברה אינו הרשאה לסגור את ה-node במאגר החדש.
      const current = issueAtLocation(issue, issueNumber);
      const duplicate = issueAtLocation(original, duplicateOf);
      await call('POST', '/graphql', {
        query: 'mutation($id:ID!,$dup:ID!){closeIssue(input:{issueId:$id,stateReason:DUPLICATE,duplicateIssueId:$dup}){issue{number}}}',
        variables: { id: current.nodeId, dup: duplicate.nodeId },
      }, `${API}/graphql`);
    },
    /** כל התגובות שעודכנו מאז `since` (ISO), בסדר כרונולוגי, כולל עמודי ההמשך. */
    async listComments(issueNumber, since) {
      const qs = new URLSearchParams({ per_page: '100', ...(since ? { since } : {}) });
      const comments = [];
      for (let page = 1; ; page += 1) {
        if (page > 1) qs.set('page', String(page));
        const batch = await call('GET', `/issues/${issueNumber}/comments?${qs}`);
        // כשל בעמוד המשך חייב להיכשל כולו: רשימה חלקית עלולה להסתיר תגובה שכבר פורסמה.
        if (!Array.isArray(batch)) throw new GithubError('GitHub comments response is not an array', 0);
        comments.push(...batch.map((c) => ({ body: c.body || '', author: c.user?.login ?? null, created_at: c.created_at })));
        if (batch.length < 100) return comments;
      }
    },
  };
}

export const issueHtmlUrl = (repo, issueNumber) => `https://github.com/${repo}/issues/${issueNumber}`;
