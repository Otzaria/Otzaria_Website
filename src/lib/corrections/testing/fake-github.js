/**
 * GitHub מדומה ברמת fetch — לבדיקות בלבד. מממש את תת-הקבוצה של REST שבה
 * משתמש createRepoClient, כולל דחיית עדכון ענף שאינו fast-forward (422).
 */
import { createHash } from 'crypto';

const sha1 = (s) => createHash('sha1').update(s).digest('hex');
const blobSha = (buf) => sha1(Buffer.concat([Buffer.from(`blob ${buf.length}\0`), buf]));

export class FakeGitHub {
  constructor({ repo = 'Otzaria/otzaria-library', branch = 'main', files = {} } = {}) {
    this.repo = repo;
    this.blobs = new Map();
    this.trees = new Map();
    this.commits = new Map();
    this.refs = new Map();
    this.subtrees = new Map();
    this.pulls = [];
    this.issueComments = [];
    // mergeable שמוחזר ל-PR (מספר → true/false); בלי ערך — null, כמו ב-GitHub כשהחישוב עוד לא הסתיים
    this.mergeable = new Map();
    this.calls = [];
    this.hooks = {};
    const tree = this._putTree(this._filesToEntries(files));
    const c = this._putCommit({ message: 'initial', tree, parents: [] });
    this.refs.set(branch, c);
  }

  _putBlob(buf) {
    const sha = blobSha(buf);
    this.blobs.set(sha, buf);
    return sha;
  }

  _filesToEntries(files) {
    const m = new Map();
    for (const [p, content] of Object.entries(files)) m.set(p, this._putBlob(Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')));
    return m;
  }

  _putTree(entries) {
    const sorted = [...entries.entries()].sort(([a], [b]) => (a < b ? -1 : 1));
    const sha = sha1(`tree:${JSON.stringify(sorted)}`);
    this.trees.set(sha, new Map(sorted));
    return sha;
  }

  _putCommit({ message, tree, parents }) {
    const sha = sha1(`commit:${tree}:${parents.join(',')}:${message}:${this.commits.size}`);
    this.commits.set(sha, { sha, message, tree, parents, date: new Date(Date.now() + this.commits.size).toISOString() });
    return sha;
  }

  /** דחיפה חיצונית (סימולציית עריכה מקבילה; תוכן null מוחק את הקובץ) — מחזיר sha של הקומיט. */
  pushExternal(branch, files, message = 'external edit') {
    const head = this.refs.get(branch);
    const entries = new Map(this.trees.get(this.commits.get(head).tree));
    for (const [p, content] of Object.entries(files)) {
      if (content === null) entries.delete(p); // null: הקובץ נמחק (ספר שהועבר או ששמו שונה)
      else entries.set(p, this._putBlob(Buffer.from(content, 'utf8')));
    }
    const c = this._putCommit({ message, tree: this._putTree(entries), parents: [head] });
    this.refs.set(branch, c);
    return c;
  }

  readFile(branch, path) {
    const tree = this.trees.get(this.commits.get(this.refs.get(branch)).tree);
    const sha = tree.get(path);
    return sha ? this.blobs.get(sha).toString('utf8') : null;
  }

  fileSha(branch, path) {
    return this.trees.get(this.commits.get(this.refs.get(branch)).tree).get(path) || null;
  }

  headSha(branch) {
    return this.refs.get(branch);
  }

  _isAncestor(ancestor, sha) {
    const stack = [sha];
    const seen = new Set();
    while (stack.length) {
      const s = stack.pop();
      if (s === ancestor) return true;
      if (seen.has(s)) continue;
      seen.add(s);
      stack.push(...(this.commits.get(s)?.parents || []));
    }
    return false;
  }

  fetch = async (url, init = {}) => {
    const method = (init.method || 'GET').toUpperCase();
    const u = new URL(url);
    const prefix = `/repos/${this.repo}`;
    const body = init.body ? JSON.parse(init.body) : null;
    this.calls.push({ method, path: decodeURIComponent(u.pathname), body });
    if (this.hooks.beforeRequest) {
      const r = await this.hooks.beforeRequest({ method, path: decodeURIComponent(u.pathname), body });
      if (r) return r;
    }
    if (!u.pathname.startsWith(prefix)) return json(404, { message: 'Not Found' });
    const rest = decodeURIComponent(u.pathname.slice(prefix.length));
    const res = this._route(method, rest, u.searchParams, body);
    if (this.hooks.afterRequest) await this.hooks.afterRequest({ method, path: rest, body, res });
    return res;
  };

  _route(method, rest, q, body) {
    let m;
    if (method === 'GET' && (m = rest.match(/^\/branches\/(.+)$/))) {
      const sha = this.refs.get(m[1]);
      if (!sha) return json(404, { message: 'Branch not found' });
      return json(200, { name: m[1], commit: { sha, commit: { tree: { sha: this.commits.get(sha).tree } } } });
    }
    if (method === 'GET' && (m = rest.match(/^\/git\/ref\/heads\/(.+)$/))) {
      const sha = this.refs.get(m[1]);
      return sha ? json(200, { object: { sha } }) : json(404, { message: 'Not Found' });
    }
    if (method === 'GET' && (m = rest.match(/^\/git\/commits\/([0-9a-f]{40})$/))) {
      const c = this.commits.get(m[1]);
      return c ? json(200, { sha: c.sha, message: c.message, tree: { sha: c.tree }, parents: c.parents.map((sha) => ({ sha })) }) : json(404, {});
    }
    if (method === 'GET' && (m = rest.match(/^\/contents\/(.*)$/))) {
      const ref = q.get('ref');
      const commitSha = this.commits.has(ref) ? ref : this.refs.get(ref);
      if (!commitSha) return json(404, {});
      const tree = this.trees.get(this.commits.get(commitSha).tree);
      const p = m[1];
      if (tree.has(p)) return json(200, { type: 'file', sha: tree.get(p), size: this.blobs.get(tree.get(p)).length, path: p });
      const children = new Map();
      const base = p ? `${p}/` : ''; // נתיב ריק = שורש המאגר
      for (const [fp, sha] of tree) {
        if (!fp.startsWith(base)) continue;
        const tail = fp.slice(base.length);
        const slash = tail.indexOf('/');
        if (slash === -1) children.set(tail, { name: tail, path: fp, sha, type: 'file', size: this.blobs.get(sha).length });
        else {
          const dir = `${base}${tail.slice(0, slash)}`;
          const sha = sha1(`subtree:${commitSha}:${dir}`);
          this.subtrees.set(sha, { commitSha, dir });
          children.set(tail.slice(0, slash), { name: tail.slice(0, slash), path: dir, sha, type: 'dir' });
        }
      }
      return children.size ? json(200, [...children.values()]) : json(404, { message: 'Not Found' });
    }
    // עץ-משנה רקורסיבי לפי ה-sha שהוחזר ברשימת תיקייה (רק קבצים — די לבדיקות).
    if (method === 'GET' && (m = rest.match(/^\/git\/trees\/([0-9a-f]{40})$/))) {
      const sub = this.subtrees.get(m[1]);
      if (!sub) return json(404, {});
      const tree = this.trees.get(this.commits.get(sub.commitSha).tree);
      const entries = [...tree].filter(([fp]) => fp.startsWith(`${sub.dir}/`)).map(([fp, sha]) => ({ path: fp.slice(sub.dir.length + 1), type: 'blob', sha }));
      return json(200, { sha: m[1], tree: entries, truncated: this.truncateTrees === true });
    }
    if (method === 'GET' && (m = rest.match(/^\/git\/blobs\/([0-9a-f]{40})$/))) {
      const b = this.blobs.get(m[1]);
      return b ? json(200, { sha: m[1], encoding: 'base64', content: b.toString('base64').replace(/(.{60})/g, '$1\n') }) : json(404, {});
    }
    if (method === 'POST' && rest === '/git/blobs') return json(201, { sha: this._putBlob(Buffer.from(body.content, body.encoding === 'base64' ? 'base64' : 'utf8')) });
    if (method === 'POST' && rest === '/git/trees') {
      const baseTree = this.trees.get(body.base_tree);
      if (!baseTree) return json(422, { message: 'bad base_tree' });
      const entries = new Map(baseTree);
      for (const e of body.tree) entries.set(e.path, e.sha || this._putBlob(Buffer.from(e.content, 'utf8')));
      return json(201, { sha: this._putTree(entries) });
    }
    if (method === 'POST' && rest === '/git/commits') {
      if (!this.trees.has(body.tree)) return json(422, { message: 'bad tree' });
      return json(201, { sha: this._putCommit({ message: body.message, tree: body.tree, parents: body.parents }) });
    }
    if (method === 'PATCH' && (m = rest.match(/^\/git\/refs\/heads\/(.+)$/))) {
      const cur = this.refs.get(m[1]);
      if (!cur) return json(422, { message: 'Reference does not exist' });
      if (body.force === true) {
        this.refs.set(m[1], body.sha);
        return json(200, { object: { sha: body.sha } });
      }
      if (body.force !== false) return json(400, { message: 'test fake requires an explicit force flag' });
      if (!this._isAncestor(cur, body.sha)) return json(422, { message: 'Update is not a fast forward' });
      this.refs.set(m[1], body.sha);
      return json(200, { object: { sha: body.sha } });
    }
    if (method === 'POST' && rest === '/git/refs') {
      const name = body.ref.replace(/^refs\/heads\//, '');
      if (this.refs.has(name)) return json(422, { message: 'Reference already exists' });
      this.refs.set(name, body.sha);
      return json(201, { ref: body.ref, object: { sha: body.sha } });
    }
    if (method === 'GET' && rest === '/commits') {
      let sha = this.refs.get(q.get('sha')) || q.get('sha');
      const path = q.get('path');
      const since = q.get('since') ? new Date(q.get('since')).getTime() : null;
      const perPage = Number(q.get('per_page') || 30);
      let skip = (Number(q.get('page') || 1) - 1) * perPage;
      const out = [];
      while (sha && out.length < perPage) {
        const c = this.commits.get(sha);
        if (!c) break;
        const parent = c.parents[0] ? this.commits.get(c.parents[0]) : null;
        if (since !== null && new Date(c.date).getTime() < since) break;
        const touched = !path || !parent || this.trees.get(c.tree).get(path) !== this.trees.get(parent.tree).get(path);
        if (touched && skip > 0) skip -= 1;
        else if (touched) out.push({ sha: c.sha, commit: { message: c.message } });
        sha = c.parents[0];
      }
      return json(200, out);
    }
    if (method === 'POST' && rest === '/pulls') {
      const pr = { number: this.pulls.length + 1, html_url: `https://github.com/${this.repo}/pull/${this.pulls.length + 1}`, state: 'open', head: body.head, base: body.base, title: body.title, body: body.body, merged_at: null, merged: false, closed_at: null, labels: [], created_at: new Date().toISOString() };
      this.pulls.push(pr);
      return json(201, this._pullView(pr));
    }
    if (method === 'GET' && rest === '/pulls') {
      const head = q.get('head');
      // בלי head: ה-PR שעודכנו לאחרונה (listRecentPulls) — כאן פשוט מהחדש לישן
      if (!head) return json(200, [...this.pulls].reverse().map((p) => this._pullView(p)));
      const branch = head.includes(':') ? head.split(':')[1] : head;
      return json(200, this.pulls.filter((p) => p.head === branch).map((p) => this._pullView(p)));
    }
    if (method === 'GET' && (m = rest.match(/^\/pulls\/(\d+)$/))) {
      const pr = this.pulls[Number(m[1]) - 1];
      return pr ? json(200, this._pullView(pr)) : json(404, {});
    }
    if (method === 'PATCH' && (m = rest.match(/^\/pulls\/(\d+)$/))) {
      const pr = this.pulls[Number(m[1]) - 1];
      if (!pr) return json(404, {});
      for (const k of ['state', 'title', 'body']) if (body[k] !== undefined) pr[k] = body[k];
      return json(200, pr);
    }
    if (method === 'POST' && (m = rest.match(/^\/issues\/(\d+)\/comments$/))) {
      this.issueComments.push({ number: Number(m[1]), body: body.body, created_at: new Date().toISOString() });
      return json(201, { id: this.issueComments.length });
    }
    if (method === 'GET' && (m = rest.match(/^\/issues\/(\d+)\/comments$/))) {
      const page = Number(q.get('page') || 1);
      const all = this.issueComments.filter((c) => c.number === Number(m[1]));
      return json(200, page === 1 ? all.map((c) => ({ body: c.body, created_at: c.created_at, user: { login: 'someone', type: 'User' } })) : []);
    }
    if (method === 'GET' && rest === '/issues') {
      const label = q.get('labels');
      const hit = this.pulls.filter((p) => (q.get('state') !== 'closed' || p.state === 'closed') && p.labels.some((l) => l.name === label));
      return json(200, Number(q.get('page') || 1) === 1 ? hit.map((p) => ({ number: p.number, pull_request: { url: p.html_url } })) : []);
    }
    return json(404, { message: `fake: no route ${method} ${rest}` });
  }

  /** ה-PR כפי ש-GitHub מחזיר אותו: head כאובייקט (ענף + ה-sha שבראשו) ו-mergeable (null כשלא נקבע). */
  _pullView(pr) {
    const known = this.mergeable.has(pr.number);
    return {
      ...pr, head: { ref: pr.head, sha: this.refs.get(pr.head) ?? pr.headShaAtClose ?? null },
      mergeable: known ? this.mergeable.get(pr.number) : null, rebaseable: known ? this.mergeable.get(pr.number) : null,
      mergeable_state: known ? (this.mergeable.get(pr.number) ? 'clean' : 'dirty') : 'unknown',
    };
  }

  /**
   * סגירה בלי מיזוג — כמו מנהל הספרייה אחרי שהחיל את ה-PR בקומיט מקומי משלו (אפשר עם הערה ותוויות).
   * @param {number} number
   * @param {{comment?:string, labels?:string[], at?:Date}} [opts]
   */
  closePull(number, { comment = null, labels = [], at = new Date() } = {}) {
    const pr = this.pulls[number - 1];
    if (comment) this.issueComments.push({ number, body: comment, created_at: new Date(at.getTime() - 1000).toISOString() });
    pr.state = 'closed';
    pr.closed_at = at.toISOString();
    pr.labels = labels.map((name) => ({ name }));
  }

  mergePull(number) {
    const pr = this.pulls[number - 1];
    const headSha = this.refs.get(pr.head);
    this.refs.set(pr.base, headSha);
    pr.state = 'closed';
    pr.merged = true;
    pr.merged_at = new Date().toISOString();
    pr.merge_commit_sha = headSha;
  }
}

export function json(status, obj, headers = {}) {
  return new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', ...headers } });
}
