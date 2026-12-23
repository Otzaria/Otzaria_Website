import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { unauthorized, notFound, forbidden } from '@/lib/apiResponse';
import {
  GITHUB_LINK_CALLBACK_PATH,
  GITHUB_LINK_COOKIE,
  GITHUB_LINK_STATE_TTL_MS,
  buildGithubAuthorizeUrl,
  createLinkState,
  isGithubLinkEnabled,
  linkPkce,
} from '@/lib/githubLink';

import { checkSameOrigin } from '@/lib/corrections/http';
import { checkRateLimit } from '@/lib/rate-limit';

// התחלת קישור GitHub: רק מתוך session. POST (לא GET) — כך ש-SameSite=Lax של עוגיית ה-session
// יחד עם בדיקת Origin חוסם גם התחלה יזומה מתת-דומיין אחר. מחזיר את כתובת ההרשאה ב-GitHub, ושומר את ה-state בעוגייה httpOnly.
export async function POST(request) {
  if (!isGithubLinkEnabled()) return notFound();
  if (!checkSameOrigin(request).ok) return forbidden();

  const session = await getServerSession(authOptions);
  const userId = session?.user?._id || session?.user?.id;
  if (!userId) return unauthorized();
  // כל התחלה מייצרת state אחד שמאפשר callback אחד מול GitHub (עם סוד האפליקציה): תקרה לכל משתמש.
  if (!checkRateLimit(`user:${userId}`, 'github-link-start', 10, 'minute')) {
    return NextResponse.json({ error: 'יותר מדי ניסיונות קישור. נסו שוב בעוד דקה.' }, { status: 429, headers: { 'Cache-Control': 'private, no-store' } });
  }

  const base = process.env.NEXTAUTH_URL || new URL(request.url).origin;
  const state = createLinkState({ userId, secret: process.env.NEXTAUTH_SECRET });
  const url = buildGithubAuthorizeUrl({
    clientId: process.env.GITHUB_LINK_CLIENT_ID,
    redirectUri: new URL(GITHUB_LINK_CALLBACK_PATH, base).toString(),
    state,
    codeChallenge: linkPkce(state, process.env.NEXTAUTH_SECRET).challenge,
  });

  const res = NextResponse.json({ url }, { headers: { 'Cache-Control': 'private, no-store' } });
  res.cookies.set(GITHUB_LINK_COOKIE, state, {
    httpOnly: true,
    // Lax: נשלחת בניווט החוזר מ-GitHub (GET ברמה העליונה), לא בבקשות משנה מאתרים אחרים
    sameSite: 'lax',
    secure: base.startsWith('https:'),
    path: '/api/user/github',
    maxAge: Math.floor(GITHUB_LINK_STATE_TTL_MS / 1000),
  });
  return res;
}
