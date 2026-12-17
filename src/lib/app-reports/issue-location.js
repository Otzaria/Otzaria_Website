/**
 * הגישה ל-issue של דיווח לפי מיקומו (ריפו + מספר). מספר issue לבדו אינו מזהה: אחרי Transfer issue אותו מספר
 * הוא issue אחר בריפו אחר, וה-issue של הדיווח יכול להיות בריפו שאינו של אף מוצר (issueRepo).
 * כל מי שקורא או כותב ל-issue של דיווח עובר כאן, כדי שמסלול שעבד לפני ההעברה ימשיך לעבוד אחריה.
 */
import { createGithubClient } from './github.js';
import { productByRepo } from './products.js';
import { relocateIfMoved, repoOf } from './transfer.js';

/** המיקום הנוכחי של ה-issue של הדיווח. */
export const locationOf = (doc) => ({ repo: repoOf(doc), number: doc.issueNumber });

/**
 * לקוח GitHub לריפו כלשהו: ריפו של מוצר דרך `deps.githubFor(product)` (כמו בכל מקום), ריפו אחר דרך
 * `deps.githubForRepo(repo)`, ובלי אלה — לפי הטוקן של האתר. null כשאין טוקן.
 */
export function githubForRepo(deps, repo) {
  const product = productByRepo(repo);
  if (product && deps.githubFor) return deps.githubFor(product);
  if (!product && deps.githubForRepo) return deps.githubForRepo(repo);
  if (!deps.config?.githubToken) return null;
  return createGithubClient({ token: deps.config.githubToken, repo, fetchImpl: deps.fetchImpl });
}

/**
 * כותב ל-issue במיקום `loc`. 301 (ה-issue הועבר ועוד לא נקלט) מעביר את הדיווחים למיקום החדש ומנסה שוב שם פעם אחת:
 * 301 אומר שדבר לא נכתב, ולכן הניסיון החוזר אינו יוצר כפילות.
 * @template T
 * @param {object} deps
 * @param {{repo:string, number:number}} loc
 * @param {(github:object, number:number) => Promise<T>} write
 * @param {{source:string}} opts
 * @returns {Promise<T>}
 */
export async function writeToIssue(deps, loc, write, { source }) {
  let at = loc;
  for (let attempt = 0; ; attempt += 1) {
    const github = githubForRepo(deps, at.repo);
    if (!github) throw new Error('GitHub client unavailable');
    try {
      return await write(github, at.number);
    } catch (err) {
      if (attempt > 0 || err?.status !== 301) throw err;
      const moved = await relocateIfMoved(github, at, { now: deps.now, source });
      if (!moved) throw err;
      at = moved;
    }
  }
}
