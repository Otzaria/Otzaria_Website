import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import connectDB from '@/lib/db';
import { unauthorized, notFound } from '@/lib/apiResponse';
import {
  GITHUB_LINK_CALLBACK_PATH,
  GITHUB_LINK_COOKIE,
  GITHUB_LINK_ERRORS,
  GITHUB_LINK_RETURN_PATH,
  isGithubLinkEnabled,
  verifyLinkState,
  linkPkce,
} from '@/lib/githubLink';
import { consumeLinkState, exchangeCodeForGithubUser, linkGithubAccount } from '@/lib/githubLinkService';

// חזרה מ-GitHub אחרי אישור הקישור. דורש session (אין קישור/יצירת חשבון/התחברות מכאן),
// state תואם לעוגייה, חתום, לא פג ושייך למשתמש המחובר. ה-state מאומת לפני כל פנייה ל-GitHub.
// התוצאה — הפניה ללוח הבקרה עם github=linked|error ו-reason כללי (בלי פרטי משתמשים אחרים).

function readCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return '';
      }
    }
  }
  return '';
}

function finish(base, params) {
  const url = new URL(GITHUB_LINK_RETURN_PATH, base);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = NextResponse.redirect(url, 303);
  res.headers.set('Cache-Control', 'private, no-store');
  // ה-state חד-פעמי
  res.cookies.set(GITHUB_LINK_COOKIE, '', { httpOnly: true, sameSite: 'lax', path: '/api/user/github', maxAge: 0 });
  return res;
}

const fail = (base, reason) => finish(base, { github: 'error', reason });

export async function GET(request) {
  if (!isGithubLinkEnabled()) return notFound();

  const session = await getServerSession(authOptions);
  const userId = session?.user?._id || session?.user?.id;
  if (!userId) return unauthorized();

  const reqUrl = new URL(request.url);
  const base = process.env.NEXTAUTH_URL || reqUrl.origin;
  const state = reqUrl.searchParams.get('state') || '';

  const check = verifyLinkState({
    state,
    cookieState: readCookie(request, GITHUB_LINK_COOKIE),
    userId: String(userId),
    secret: process.env.NEXTAUTH_SECRET,
  });
  if (!check.ok) return fail(base, GITHUB_LINK_ERRORS.STATE);

  if (reqUrl.searchParams.get('error')) return fail(base, GITHUB_LINK_ERRORS.CANCELLED);
  const code = reqUrl.searchParams.get('code');
  if (!code) return fail(base, GITHUB_LINK_ERRORS.GITHUB);

  // חד-פעמי בשרת: ה-state נצרך לפני כל פנייה ל-GitHub, כך שאי אפשר להפעיל את ה-callback שוב (או במקביל) איתו.
  try {
    await connectDB();
    if (!(await consumeLinkState(state))) return fail(base, GITHUB_LINK_ERRORS.STATE);
  } catch {
    return fail(base, GITHUB_LINK_ERRORS.GITHUB);
  }

  const ghUser = await exchangeCodeForGithubUser({
    code,
    codeVerifier: linkPkce(state, process.env.NEXTAUTH_SECRET).verifier,
    clientId: process.env.GITHUB_LINK_CLIENT_ID,
    clientSecret: process.env.GITHUB_LINK_CLIENT_SECRET,
    redirectUri: new URL(GITHUB_LINK_CALLBACK_PATH, base).toString(),
  });
  if (!ghUser) return fail(base, GITHUB_LINK_ERRORS.GITHUB);

  try {
    const result = await linkGithubAccount(userId, ghUser);
    if (!result.ok) return fail(base, result.reason);
    return finish(base, { github: 'linked' });
  } catch {
    return fail(base, GITHUB_LINK_ERRORS.GITHUB);
  }
}
