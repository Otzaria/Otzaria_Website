/**
 * GitHub מדומה ברמת fetch ל-issues בלבד (יצירה, תגובה, קריאה) — לבדיקות.
 */
export class FakeIssuesGitHub {
  constructor({ repo = 'Otzaria/otzaria' } = {}) {
    this.repo = repo;
    this.issues = new Map();
    this.comments = [];
    this.calls = [];
    this.failNext = 0;
    this.nextNumber = 100;
  }

  setState(number, state, stateReason = null, { closedBy = 'maintainer', closedAt = new Date() } = {}) {
    const issue = this.issues.get(number);
    issue.state = state;
    issue.state_reason = stateReason;
    issue.closed_at = state === 'closed' ? closedAt.toISOString() : null;
    issue.closed_by = state === 'closed' ? { login: closedBy } : null;
  }

  /** תגובה של משתמש אנושי (מתחזק) — כמו "סגירה עם תגובה" באתר GitHub. */
  addComment(number, body, { author = 'maintainer', createdAt = new Date() } = {}) {
    this.comments.push({ id: this.comments.length + 1, issue: number, body, user: { login: author }, created_at: createdAt.toISOString() });
  }

  fetch = async (url, init = {}) => {
    const method = (init.method || 'GET').toUpperCase();
    const u = new URL(url);
    const body = init.body ? JSON.parse(init.body) : null;
    this.calls.push({ method, path: u.pathname, body, headers: init.headers });
    if (this.failNext > 0) {
      this.failNext -= 1;
      return json(502, { message: 'Bad Gateway' });
    }
    if (method === 'POST' && u.pathname === '/graphql') {
      const { id, dup } = body.variables;
      const issue = [...this.issues.values()].find((i) => i.node_id === id);
      const original = [...this.issues.values()].find((i) => i.node_id === dup);
      if (!issue || !original) return json(200, { errors: [{ message: 'Could not resolve to a node' }] });
      Object.assign(issue, { state: 'closed', state_reason: 'duplicate', duplicate_of: original.number, closed_at: new Date().toISOString() });
      return json(200, { data: { closeIssue: { issue: { number: issue.number } } } });
    }
    const prefix = `/repos/${this.repo}`;
    if (!u.pathname.startsWith(prefix)) return json(404, { message: 'Not Found' });
    const rest = u.pathname.slice(prefix.length);
    let m;
    if (method === 'POST' && rest === '/issues') {
      const number = this.nextNumber++;
      // טוקן בלי triage: GitHub מתעלם מהתוויות בשקט
      const issue = {
        // ה-node_id כולל את הריפו: בכמה ריפו מדומים אותו מספר issue אינו אותו node
        number, node_id: `I_${this.repo}_${number}`, title: body.title, body: body.body, labels: [], assignees: [], state: 'open', state_reason: null,
        html_url: `https://github.com/${this.repo}/issues/${number}`, repository_url: `https://api.github.com/repos/${this.repo}`,
      };
      this.issues.set(number, issue);
      return json(201, issue);
    }
    if (method === 'POST' && (m = rest.match(/^\/issues\/(\d+)\/comments$/))) {
      const number = Number(m[1]);
      if (!this.issues.has(number)) return json(404, { message: 'Not Found' });
      const comment = { id: this.comments.length + 1, issue: number, body: body.body, user: { login: 'otzaria-bot' }, created_at: new Date().toISOString(), html_url: `https://github.com/${this.repo}/issues/${number}#issuecomment-${this.comments.length + 1}` };
      this.comments.push(comment);
      return json(201, comment);
    }
    if (method === 'GET' && (m = rest.match(/^\/issues\/(\d+)\/comments$/))) {
      const number = Number(m[1]);
      if (!this.issues.has(number)) return json(404, { message: 'Not Found' });
      const since = u.searchParams.get('since');
      const page = Math.max(1, Number(u.searchParams.get('page')) || 1);
      const size = Math.max(1, Number(u.searchParams.get('per_page')) || 30);
      return json(200, this.comments.filter((c) => c.issue === number && (!since || c.created_at >= since)).slice((page - 1) * size, page * size));
    }
    if (method === 'POST' && (m = rest.match(/^\/issues\/(\d+)\/assignees$/))) {
      const issue = this.issues.get(Number(m[1]));
      if (!issue) return json(404, { message: 'Not Found' });
      issue.assignees = [...new Set([...(issue.assignees || []), ...body.assignees])];
      return json(201, issue);
    }
    if (method === 'POST' && (m = rest.match(/^\/issues\/(\d+)\/labels$/))) {
      const issue = this.issues.get(Number(m[1]));
      if (!issue) return json(404, { message: 'Not Found' });
      issue.labels = [...new Set([...(issue.labels || []), ...body.labels])];
      return json(200, issue.labels.map((name) => ({ name })));
    }
    if (method === 'PATCH' && (m = rest.match(/^\/issues\/(\d+)$/))) {
      const issue = this.issues.get(Number(m[1]));
      if (!issue) return json(404, { message: 'Not Found' });
      Object.assign(issue, { state: body.state, state_reason: body.state_reason, closed_at: new Date().toISOString() });
      return json(200, issue);
    }
    if (method === 'GET' && (m = rest.match(/^\/issues\/(\d+)$/))) {
      const issue = this.issues.get(Number(m[1]));
      return issue ? json(200, issue) : json(404, { message: 'Not Found' });
    }
    return json(404, { message: 'Not Found' });
  };
}

/**
 * כמה ריפו מדומים מאחורי fetch אחד (מוצר לכל ריפו). המספור בכל ריפו מתחיל ב-100,
 * כך שאותו מספר issue קיים בשניהם — בדיוק ההתנגשות שהבדיקות צריכות.
 */
export class FakeGitHubRepos {
  constructor(repos) {
    this.repos = new Map(repos.map((repo) => [repo.toLowerCase(), new FakeIssuesGitHub({ repo })]));
    // "owner/name#n" (lowercase) → המיקום החדש אחרי העברה
    this.moved = new Map();
    this.graphqlCalls = [];
    // כמו fetch אמיתי: 301 של issue שהועבר נעקב אוטומטית. false → מחזיר את ה-301 עצמו.
    this.followRedirects = true;
  }

  /** העברת issue כמו "Transfer issue" ב-GitHub: מספר ו-node_id חדשים בריפו היעד; הכתובת הישנה מפנה (301). */
  transfer(fromRepo, number, toRepo) {
    const source = this.repo(fromRepo);
    const target = this.repo(toRepo);
    const issue = source.issues.get(number);
    source.issues.delete(number);
    const newNumber = target.nextNumber++;
    Object.assign(issue, {
      number: newNumber, node_id: `I_${target.repo}_${newNumber}`,
      html_url: `https://github.com/${target.repo}/issues/${newNumber}`, repository_url: `https://api.github.com/repos/${target.repo}`,
    });
    target.issues.set(newNumber, issue);
    this.moved.set(`${source.repo}#${number}`.toLowerCase(), { repo: target.repo, number: newNumber });
    // עותק: העברה נוספת של אותו issue משנה את האובייקט השמור, לא את מה שהוחזר להעברה הקודמת
    return { ...issue };
  }

  /** @returns {FakeIssuesGitHub} */
  repo(name) {
    return this.repos.get(name.toLowerCase());
  }

  get calls() {
    return [...this.repos.values()].flatMap((r) => r.calls);
  }

  /** mutation של "Close as duplicate": ה-node מזוהה בכל הריפו, כמו ב-GraphQL האמיתי. */
  graphql(init) {
    const { id, dup } = JSON.parse(init.body).variables;
    const find = (nodeId) => [...this.repos.values()].flatMap((r) => [...r.issues.values()].map((i) => ({ r, i }))).find((x) => x.i.node_id === nodeId);
    const issue = find(id);
    const original = find(dup);
    this.graphqlCalls.push({ id, dup });
    if (!issue || !original) return json(200, { errors: [{ message: 'Could not resolve to a node' }] });
    Object.assign(issue.i, { state: 'closed', state_reason: 'duplicate', duplicate_of: original.i.number, duplicate_of_repo: original.r.repo, closed_at: new Date().toISOString() });
    return json(200, { data: { closeIssue: { issue: { number: issue.i.number } } } });
  }

  fetch = async (url, init = {}) => {
    const u = new URL(url);
    if (u.pathname === '/graphql' && (init.method || 'GET').toUpperCase() === 'POST') return this.graphql(init);
    const m = u.pathname.match(/^\/repos\/([^/]+\/[^/]+)\/issues\/(\d+)(.*)$/);
    const to = m && this.moved.get(`${m[1]}#${m[2]}`.toLowerCase());
    if (to) {
      const location = `https://api.github.com/repos/${to.repo}/issues/${to.number}${m[3]}`;
      if (!this.followRedirects || init.redirect === 'manual') return json(301, { message: 'Moved Permanently', url: location });
      // כמו fetch אמיתי: 301 על POST נעקב כ-GET בלי גוף
      const post = (init.method || 'GET').toUpperCase() === 'POST';
      return this.fetch(location, post ? { ...init, method: 'GET', body: undefined } : init);
    }
    const r = u.pathname.match(/^\/repos\/([^/]+\/[^/]+)\//);
    const target = r && this.repos.get(r[1].toLowerCase());
    if (!target) return json(404, { message: 'Not Found' });
    return target.fetch(url, init);
  };
}

function json(status, data) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
}
