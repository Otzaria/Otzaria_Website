import { withAuth } from 'next-auth/middleware';
import { getToken } from 'next-auth/jwt';
import { NextResponse } from 'next/server';
import { adminRouteDecision } from '@/lib/adminRouteAccess';
import { shabbatGate } from '@/lib/shabbat-cache';
// מתי לחזור אחרי החסימה: סוף חלון המנוחה לפי הזמנים (kosher-zmanim; ה-proxy רץ ב-Node.js)
import { shabbatRetry } from '@/lib/shabbat-retry';
// השבתה מתוזמנת חד-פעמית (סוף: scheduledOutage.js) — קודמת לכל בדיקה אחרת
import { scheduledOutage, outageJsonResponse } from '@/lib/scheduledOutage';
import { outageHtml } from '@/lib/scheduledOutagePage';
// רשימת הנתיבים המוגנים במקום אחד: src/lib/protected-routes.js
import { isProtectedPath } from '@/lib/protected-routes';
// אזור המפתחים כבוי (DEVELOPER_HUB_ENABLED) — 404 אמיתי (ראו למטה)
import { isDevhubEnabled, isDevhubPath } from '@/lib/devhub/flags';
// מפתח-גישה של תוכנת-הספר לנתיבי הניהול של הגהת-העמודים (טהור, בלי מסד)
import { proxyLetsBearerThrough } from '@/lib/pageProof/tokenRules';
import { proxyLetsBearerThrough as tzuratLetsBearerThrough } from '@/lib/tzuratHadaf/tokenRules';
// צורת הדף מוסתרת ממי שאינו מנהל המודול — 404 (ראו למטה)
import { isTzuratHiddenPath } from '@/lib/tzuratHadaf/visibility';
import { hasTzuratAdminAccess } from '@/lib/roles';

// ===== חסימת שבת/יום טוב בצד שרת =====
// הלוגיקה הועברה מסקריפט צד-לקוח (Shabbat-blocker.js):
// - הבדיקה רצה בשרת לפני הצביעה, כך שאי אפשר לעקוף אותה בכיבוי JS.
// - בוטים (גוגל, בינג וכו') אינם נחסמים, כדי לא לפגוע בסריקה ובאינדוקס (SEO).
// - תוצאת ה-API נשמרת במטמון בזיכרון לזמן קצר כדי לא להעמיס על Hebcal.

// זיהוי בוטים נפוצים — מנועי חיפוש ורשתות חברתיות. אלו לא נחסמים.
const BOT_REGEX =
  /bot|crawl|spider|slurp|googlebot|bingbot|duckduckbot|baiduspider|yandex|applebot|petalbot|ahrefs|semrush|facebookexternalhit|twitterbot|whatsapp|telegram|linkedinbot|embedly|preview|lighthouse|google-inspectiontool/i;

const BLOCK_MESSAGE = 'הדף אינו פעיל בשבת ובימים טובים לפי שעון ירושלים';

// נתיבי API תשתיתיים שאינם "שימוש אנושי באתר" ולכן אינם נחסמים בשבת:
// job-ים מתוזמנים (cron) ואימות (NextAuth) חייבים להמשיך לעבוד.
const SHABBAT_API_EXEMPT = ['/api/cron', '/api/auth'];

// ⚠️ זמני לבדיקה בלבד — מכריח חסימה גם כשזו לא שבת. החזר ל-false לפני העלאה!
const FORCE_BLOCK_FOR_TESTING = false;

/**
 * בודק מול Hebcal האם כעת אסור במלאכה (שבת או יום טוב).
 * מדיניות המטמון והבדיקות שלה: src/lib/shabbat-cache.js
 */
async function isAssurBemlacha(event) {
  if (FORCE_BLOCK_FOR_TESTING) return true; // ⚠️ זמני — הסר לפני העלאה
  return shabbatGate.isAssurBemlacha(event);
}

// retry — shabbatRetry(): Retry-After בשניות שלמות עד סוף חלון המנוחה (לפחות 60, בלי תקרה), ו-retryAt (סוף החלון).
function blockResponse(retry) {
  const html = `<!doctype html>
<html lang="he" dir="rtl">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>אוצריא — שומר שבת</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Heebo:wght@400;700&family=Secular+One&display=swap" rel="stylesheet" />
<style>
  html,body{margin:0;height:100%}
  body{height:100dvh;overflow:hidden;display:flex;justify-content:center;
       background-color:#fdfdfd;direction:rtl;text-align:center;
       font-family:'Heebo',Arial,sans-serif}
  .shabbat-content{max-width:1000px;width:100%;height:100%;background:#ffffff;
       padding:40px;box-sizing:border-box;
       display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;
       box-shadow:0 10px 40px rgba(0,0,0,0.08)}
  .shabbat-logo{flex:none;height:clamp(80px,15vh,150px);object-fit:contain}
  .shabbat-title{flex:none;margin:0;font-size:clamp(3rem,10vw,8rem);font-weight:700;color:#333;
       font-family:'Secular One','Heebo',sans-serif}
  .shabbat-image{flex:1 1 auto;min-height:0;max-width:80%;object-fit:contain;border-radius:10px}
</style>
</head>
<body>
  <div class="shabbat-content">
    <img src="/logo.webp" alt="לוגו אוצריא" class="shabbat-logo" />
    <h1 class="shabbat-title">שבת היום לה'</h1>
    <img src="/shabbat/sabbath.png" alt="שבת שלום" class="shabbat-image" />
  </div>
</body>
</html>`;

  return new NextResponse(html, {
    status: 503,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      // לא לשמור במטמון — כדי שהחסימה תוסר מיד בצאת השבת.
      'cache-control': 'no-store, must-revalidate',
      'retry-after': String(retry.retryAfter),
    },
  });
}

// דחיית בקשות API בשבת — JSON במקום HTML, ובו גם retryAt (ISO UTC): מתי לחזור.
function blockResponseJson(retry) {
  return NextResponse.json(
    { error: 'shabbat', message: BLOCK_MESSAGE, retryAt: retry.retryAt.toISOString() },
    {
      status: 503,
      headers: {
        'cache-control': 'no-store, must-revalidate',
        'retry-after': String(retry.retryAfter),
      },
    }
  );
}

const authProxy = withAuth(
  function middleware(req) {
    const token = req.nextauth.token;
    const path = req.nextUrl.pathname;

    // Redirects מהנתיבים הישנים לחדשים
    // /library/book/* -> /library/books/*
    if (path.startsWith('/library/book/')) {
      const newPath = path.replace('/library/book/', '/library/books/');
      return NextResponse.redirect(new URL(newPath, req.url));
    }

    // /library/edit/* -> /library/books/*
    if (path.startsWith('/library/edit/')) {
      const newPath = path.replace('/library/edit/', '/library/books/');
      return NextResponse.redirect(new URL(newPath, req.url));
    }

    // הגנה על דפי ו-API של ניהול
    if (path.startsWith('/library/admin') || path.startsWith('/api/admin')) {
      if (!token) return NextResponse.next();

      const isApiRoute = path.startsWith('/api/');

      // הגישה לפי כל התפקידים של הצופה (token.roles, ובטוקן ישן — token.role): מותר אם אחד מהם מתיר.
      // הרשימות וההחלטה עצמה — src/lib/adminRouteAccess.js
      const decision = adminRouteDecision(token, path);
      if (decision.action === 'redirect') return NextResponse.redirect(new URL(decision.to, req.url));
      if (decision.action === 'deny') {
        return isApiRoute
          ? NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
          : NextResponse.redirect(new URL('/library/unauthorized', req.url));
      }
    }

    return NextResponse.next();
  },
  {
    callbacks: {
      authorized: ({ token, req }) => {
        // רק הנתיבים המוגנים דורשים אימות; שאר הדפים ציבוריים.
        const path = req.nextUrl.pathname;
        if (!isProtectedPath(path) || token) return true;
        // בלי session: בקשה עם מפתח-גישה של תוכנת-הספר (Bearer ppt_…) עוברת לראוט — רק
        // בנתיבי הניהול של הגהת-העמודים, ולא בניהול המפתחות. הראוט עצמו מאמת את המפתח
        // (lib/pageProof/tokenAuth.js); ראוט שאינו מקבל מפתח עונה 401. שאר הבקשות — להתחברות.
        // כך גם מפתח של צורת הדף (Bearer tht_…) — רק תחת /api/admin/tzurat-hadaf, חוץ מ-tokens
        // (lib/tzuratHadaf/tokenAuth.js)
        const auth = req.headers.get('authorization');
        return proxyLetsBearerThrough(path, auth) || tzuratLetsBearerThrough(path, auth);
      }
    },
    pages: {
      signIn: '/auth/login',
    }
  }
);

export default async function proxy(req, event) {
  const path = req.nextUrl.pathname;
  const isApi = path.startsWith('/api');

  // נתיבי API תשתיתיים (cron/auth) אינם נחסמים בשבת.
  const apiExempt =
    isApi && SHABBAT_API_EXEMPT.some((p) => path === p || path.startsWith(p + '/'));

  // השבתה מתוזמנת: לכולם, גם לבוטים (503 + Retry-After — מנועי חיפוש מבינים שזה זמני); מוחרגים cron ו-auth,
  // וכן בדיקת הבריאות של הפריסה (scripts/deploy-web.sh קורא ל-/api/dicta/health; 503 שם מבטל את הפריסה ומחזיר גרסה ישנה).
  const outage = !apiExempt && path !== '/api/dicta/health' && scheduledOutage();
  if (outage) {
    return isApi
      ? outageJsonResponse(outage)
      : new NextResponse(outageHtml(outage), {
          status: 503,
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store, must-revalidate',
            'retry-after': String(outage.retryAfter),
          },
        });
  }

  // חסימת שבת/יום טוב — לכל הדפים וה-API, פרט לבוטים ולנתיבי תשתית מוחרגים.
  // דפים מקבלים HTML, ו-API מקבל JSON של דחייה.
  const ua = req.headers.get('user-agent') ?? '';
  if (!apiExempt && !BOT_REGEX.test(ua) && await isAssurBemlacha(event)) {
    const retry = shabbatRetry(new Date());
    return isApi ? blockResponseJson(retry) : blockResponse(retry);
  }

  // Check before withAuth: it otherwise redirects guests before invoking its handler.
  // Rewriting to an absent route returns a real 404 before the library's Suspense boundary starts streaming.
  if (isDevhubPath(path) && !isDevhubEnabled()) return NextResponse.rewrite(new URL('/developers-hub-disabled', req.url));

  // צורת הדף: גם אורח מקבל 404 ולא הפניה להתחברות, כדי שלא יידע שהאזור קיים.
  if (isTzuratHiddenPath(path)) {
    const token = await getToken({ req });
    if (!hasTzuratAdminAccess(token)) {
      return isApi
        ? NextResponse.json({ error: 'Not found' }, { status: 404 })
        : NextResponse.rewrite(new URL('/tzurat-hadaf-hidden', req.url));
    }
  }

  // העברה ללוגיקת ההרשאות הקיימת.
  return authProxy(req, event);
}

export const config = {
  matcher: [
    // כל הדפים (חסימת שבת בתור HTML) — פרט ל-API, נכסי Next סטטיים, favicon וקבצים עם סיומת.
    '/((?!api|_next/static|_next/image|favicon.ico|.*\\..*).*)',
    // כל ה-API — חסימת שבת מחזירה JSON; הרשאות חלות על הנתיבים המוגנים בלבד.
    // פרט להעלאת קובצי תוספי שירות: ה-proxy מעתיק את כל גוף הבקשה לזיכרון (עד 350MiB);
    // הראוט בודק את שער השבת בעצמו.
    '/api/((?!service-plugins/[^/]+/drafts/[^/]+/assets/).*)',
  ]
};
