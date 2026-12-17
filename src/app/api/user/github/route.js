import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import connectDB from '@/lib/db';
import User from '@/models/User';
import { unauthorized, notFound, serverError, forbidden } from '@/lib/apiResponse';
import { isGithubLinkEnabled, getGithubIdentity } from '@/lib/githubLink';
import { checkSameOrigin } from '@/lib/corrections/http';
import { unlinkGithubAccount } from '@/lib/githubLinkService';

// קישור GitHub (src/lib/githubLink.js): GET — מצב הקישור של המשתמש המחובר; DELETE — ניתוק.
// דגל כבוי = 404 (וה-UI מסתיר את עצמו). נתון אישי — private/no-store.
const NO_STORE = { 'Cache-Control': 'private, no-store' };

function sessionUserId(session) {
  return session?.user?._id || session?.user?.id || null;
}

export async function GET() {
  if (!isGithubLinkEnabled()) return notFound();
  try {
    const session = await getServerSession(authOptions);
    const userId = sessionUserId(session);
    if (!userId) return unauthorized();

    await connectDB();
    const user = await User.findById(userId).select('githubId githubLogin githubLinkedAt').lean();
    if (!user) return unauthorized();

    const identity = getGithubIdentity(user);
    return NextResponse.json({
      linked: Boolean(identity),
      login: identity?.login ?? null,
      linkedAt: identity ? user.githubLinkedAt ?? null : null,
    }, { headers: NO_STORE });
  } catch {
    return serverError();
  }
}

// ניתוק דורש session פעיל של בעל החשבון. אין באתר מנגנון "התחברות מחדש/התחברות טרייה";
// הניתוק לא משנה סיסמה/מייל/תפקידים ולא מעניק דבר, ולכן session מספיק כאן.
export async function DELETE(request) {
  if (!isGithubLinkEnabled()) return notFound();
  if (!checkSameOrigin(request).ok) return forbidden();
  try {
    const session = await getServerSession(authOptions);
    const userId = sessionUserId(session);
    if (!userId) return unauthorized();

    await connectDB();
    const wasLinked = await unlinkGithubAccount(userId);
    return NextResponse.json({ success: true, wasLinked }, { headers: NO_STORE });
  } catch {
    return serverError();
  }
}
