import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { unauthorized, notFound } from '@/lib/apiResponse';
import {
  GITHUB_LINK_CALLBACK_PATH,
  GITHUB_LINK_COOKIE,
  GITHUB_LINK_STATE_TTL_MS,
  buildGithubAuthorizeUrl,
  createLinkState,
  isGithubLinkEnabled,
} from '@/lib/githubLink';

// התחלת קישור GitHub: רק מתוך session. POST (לא GET) — כך ש-SameSite=Lax של עוגיית ה-session
// חוסם התחלה יזומה מאתר אחר. מחזיר את כתובת ההרשאה ב-GitHub, ושומר את ה-state בעוגייה httpOnly.
export async function POST(request) {
  if (!isGithubLinkEnabled()) return notFound();

  const session = await getServerSession(authOptions);
  const userId = session?.user?._id || session?.user?.id;
  if (!userId) return unauthorized();

  const base = process.env.NEXTAUTH_URL || new URL(request.url).origin;
  const state = createLinkState({ userId, secret: process.env.NEXTAUTH_SECRET });
  const url = buildGithubAuthorizeUrl({
    clientId: process.env.GITHUB_LINK_CLIENT_ID,
    redirectUri: new URL(GITHUB_LINK_CALLBACK_PATH, base).toString(),
    state,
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
