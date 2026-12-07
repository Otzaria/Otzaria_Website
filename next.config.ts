import { readFileSync } from 'node:fs'
import path from 'node:path'

// חותם הגרסה של הדפלוי, כפי ש-generate-version כתב אותו ל-public/version.json
// ממש לפני next build. מוטמע ב-HTML (layout.tsx → VersionNotice) כדי שהלקוח לא
// יצטרך לשאול את השרת בכל טעינת דף מהי הגרסה ההתחלתית. כשהקובץ חסר (dev לפני
// build ראשון) — מחרוזת ריקה, ו-VersionNotice חוזר להתנהגות הקודמת.
function readDeployVersion(): string {
  try {
    const raw = readFileSync(path.join(process.cwd(), 'public', 'version.json'), 'utf8')
    const version = JSON.parse(raw)?.version
    return version == null ? '' : String(version)
  } catch {
    return ''
  }
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  // הסרת חשיפת טכנולוגיית השרת (ZAP: Server Leaks Information via X-Powered-By)
  poweredByHeader: false,
  // הדחיסה (gzip) עברה ל-nginx שלפני האתר (gzip_types כולל application/json),
  // ולכן לא צריך גם את ה-compression המובנה של Next — זה היה עובד כפול בחינם
  // (nginx ממילא לא דוחס מחדש תוכן גזוף) ועדיין צורך CPU על תהליך ה-Node.
  compress: false,
  env: {
    DEPLOY_VERSION: readDeployVersion(),
    // הקישור ל"אזור המפתחים" בתפריט החשבון (רכיב לקוח). הדפים עצמם בודקים את DEVELOPER_HUB_ENABLED בזמן ריצה.
    DEVELOPER_HUB_NAV: ['1', 'true'].includes(String(process.env.DEVELOPER_HUB_ENABLED).toLowerCase()) ? '1' : '',
  },
  serverExternalPackages: ['pdf-to-img', 'pdfjs-dist', '@napi-rs/canvas'],
  // Workers execute these source files directly, outside the route bundles.
  // Keep them explicitly after excluding mutable uploads/storage from tracing.
  outputFileTracingIncludes: {
    '/api/**': [
      './scripts/plugin-validation-worker.mjs',
      './src/lib/pluginValidationCore.js',
      './src/lib/pluginArchive.js',
      './src/lib/pluginLimits.js',
      './node_modules/otzaria-plugin-validator/**/*',
    ],
  },
  outputFileTracingExcludes: {
    '/*': ['./public/uploads/**/*', './storage/**/*'],
  },
  experimental: {
    serverActions: {
      bodySizeLimit: '500mb',
    },
    proxyClientMaxBodySize: '500mb',
  },
  images: {
    // unoptimized: true היה מוגדר כאן גלובלית, ולכן גם <Image width={32}> שלח את
    // קובץ המקור בגודלו המלא. עכשיו Next מקטין וממיר ל-WebP כל תמונה מקומית —
    // כולל תמונות ממוזערות של ספרים מ-/uploads, שהן סריקות עמוד שלמות.
    //
    // remotePatterns הכיל hostname: '**'. בשילוב עם אופטימיזציה פעילה זה הופך את
    // /_next/image ל-proxy תמונות פתוח לכל דומיין, ולכן צומצם לדומיין של האתר.
    // תמונות חיצוניות (למשל צילומי מסך של תוספים) מוצגות ב-<img> רגיל ואינן
    // עוברות דרך המאופטמייזר.
    remotePatterns: [
      { protocol: 'https', hostname: 'otzaria.org' },
      { protocol: 'https', hostname: 'www.otzaria.org' },
    ],
  },
  
  async rewrites() {
    if (process.env.NODE_ENV === 'development') {
      return [
        {
          source: '/uploads/:path*',
          destination: 'https://otzaria.org/uploads/:path*',
        },
      ];
    }
    return [];
  },

  async redirects() {
    return [
      {
        source: '/library/dicta-books/editingtools',
        destination: '/library/editingtools',
        permanent: true,
      },
      {
        source: '/library/dicta-books/edit/offline',
        destination: '/library/editingtools',
        permanent: true,
      },
      // עותקי עריכה של העלאות נפתחו בעורך של ספרי דיקטה (סימניות של מנהלים)
      {
        source: '/library/dicta-books/edit/:id',
        destination: '/library/admin/uploads/edit/:id',
        permanent: true,
      },
      // ספרי דיקטה הוסרו; קישורים ממיילים שכבר נשלחו ומגוגל
      {
        source: '/library/dicta-books/:path*',
        destination: '/library/dicta-edit',
        permanent: true,
      },
      {
        source: '/library/admin/dicta-books',
        destination: '/library/admin',
        permanent: true,
      },
      {
        source: '/docs/dicta',
        destination: '/docs',
        permanent: true,
      },
      // דף ההתחברות עבר מהספרייה לנתיב כללי (פרמטרי ה-query, כולל callbackUrl, נשמרים אוטומטית)
      {
        source: '/library/auth/login',
        destination: '/auth/login',
        permanent: true,
      },
    ];
  },

  // כותרות אבטחה (מטפל בממצאי ZAP: clickjacking, content-type sniffing, referrer, HSTS)
  async headers() {
    const isDev = process.env.NODE_ENV === 'development';
    // ב-dev בלבד נדרש 'unsafe-eval' עבור ה-HMR של Next. בפרודקשן מספיק 'wasm-unsafe-eval'
    // (עיבוד ה-PDF רץ בצד שרת ולכן הדפדפן אינו זקוק ל-eval מלא).
    const scriptSrc = isDev
      ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
      : "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'";
    // connectExtra — מקורות נוספים ל-connect-src (רק בנתיבים שצריכים אותם)
    const contentSecurityPolicy = (connectExtra: string[] = []) => [
      "default-src 'self'",
      scriptSrc,
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      "img-src 'self' data: blob: https:",
      "media-src 'self' blob: https:",
      // connect-src מצומצם למקורות בשימוש מוכח בצד הלקוח: GitHub API
      // (github-releases/editingtools/Link-Notes). הוסר התו הכללי https:
      // שאפשר ל-XSS להדליף נתוני משתמשים לכל שרת שהוא.
      ["connect-src 'self' blob: https://api.github.com https://raw.githubusercontent.com ws: wss:", ...connectExtra].join(' '),
      // דף התרומות מטמיע את הווידג'ט של נדרים פלוס ב-iframe
      "frame-src 'self' https://www.matara.pro",
      "worker-src 'self' blob:",
      "frame-ancestors 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; ');
    return [
      {
        source: '/:path*',
        headers: [
          // מניעת הטמעה ב-iframe (anti-clickjacking)
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          // מניעת ניחוש סוג תוכן
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          // לא לדלוף נתיב מלא ב-Referer לאתרים חיצוניים
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // צמצום הרשאות דפדפן שאינן בשימוש
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          // אכיפת HTTPS. ללא includeSubDomains/preload בכוונה — אלו התחייבויות דפלוימנט
          // כבדות (preload = רשימת ה-preload, ביטול לוקח חודשים; includeSubDomains שובר
          // תת-דומיין שאינו HTTPS). הוסף אותם ידנית רק כשכל תתי-הדומיינים מוכנים ל-HTTPS קבוע.
          { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
          // Content-Security-Policy — מותאם למקורות שהאתר משתמש בהם בפועל:
          //  • script: עצמי + inline/wasm (Next.js, PDF.js). 'unsafe-inline' נשאר
          //    זמנית — הסרתו דורש מעבר ל-nonce בכל העמודים (TODO ארכיטקטוני)
          //  • style/font: עצמי + inline (Tailwind/framer-motion) + Google Fonts
          //  • img/media: עצמי + data/blob. התו הכללי https: הוסר מ-connect-src,
          //    נותר זמנית ב-img/media (תמונות/שמע של ספרים מגיעות ממארחים
          //    משתנים) — יש לצמצם כאשר רשימת המארחים תתייצב
          //  • connect: מצומצם ל-self + GitHub API (releases/תוספים) + ws:/wss: ל-HMR
          //  • frame: ווידג'ט התרומות של נדרים פלוס (מוטמע ישירות מ-matara.pro)
          //  • frame-ancestors 'self': anti-clickjacking
          { key: 'Content-Security-Policy', value: contentSecurityPolicy() },
        ],
      },
      {
        // גופנים ב-public/fonts ממוספרים ב-hash תוכן (scripts/build-icon-font.mjs),
        // ולכן אפשר לשמור אותם לשנה כ-immutable. שינוי גופן משנה את שם הקובץ.
        source: '/fonts/:path*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
        ],
      },
      {
        // חותם הגרסה של הדפלוי — VersionNotice מסתמך עליו לזיהוי עדכון, ולכן
        // אסור שייענה מתוך מטמון (של הדפדפן או של ה-CDN).
        source: '/version.json',
        headers: [
          { key: 'Cache-Control', value: 'no-store, must-revalidate' },
        ],
      },
      {
        source: '/library/books/offline-worker.js',
        headers: [{ key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' }],
      },
      // אייקוני האתר. Next מגיש אותם כברירת מחדל עם max-age=0, must-revalidate,
      // כלומר סבב אימות בכל טעינת דף — למרות שה-URL כולל hash של התוכן.
      ...['/icon.png', '/apple-icon.png'].map((source) => ({
        source,
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=2592000, stale-while-revalidate=604800' },
        ],
      })),
      // נכסי תמונה קבועים ב-public (נוצרים ב-scripts/optimize-assets.mjs). שמם אינו
      // ממוספר ב-hash — הם מוטמעים גם במיילים וב-HTML של דף השבת — ולכן חודש
      // במקום שנה, עם stale-while-revalidate כדי שהחלפה תתפוס בלי המתנה.
      // (בלי זה Next מגיש אותם עם max-age=0 ומאמת בכל טעינה.)
      ...['/logo.webp', '/logo.png', '/background.png', '/shabbat/sabbath.png', '/spellcheck/:path*', '/תמונה-נטפרי.svg'].map((source) => ({
        source,
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=2592000, stale-while-revalidate=604800' },
        ],
      })),
      // /home (תמונות הספר בדף הבית, כולל תמונת ה-LCP והרצועה) ו-/icons (מסכות אייקונים):
      // כל הקבצים כאן נושאים גרסה בשם (golden-book.v2-560.webp, donate-mask.v2.png), ולכן
      // אפשר immutable לשנה. שינוי תוכן = שם חדש (scripts/optimize-assets.mjs, HOME_ASSET_VERSION);
      // check-perf-budget.mjs נכשל אם קובץ בתיקיות האלה נטול גרסה בשם.
      // tesseract.js המאוחסן אצלנו (scripts/copy-tesseract-assets.mjs): worker, core (~4MB לקובץ)
      // ומודל העברית. כל נתיב כולל גרסה (v<tesseract.js>/, lang/heb-<מודל>/) — immutable לשנה.
      // ה-CSP הקיים מספיק: worker-src 'self', script-src 'self' 'wasm-unsafe-eval', connect-src 'self'.
      {
        source: '/vendor/tesseract/:path*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
        ],
      },
      ...['/home/:path*', '/icons/:path*'].map((source) => ({
        source,
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
        ],
      })),
      // עמודי שיווק סטטיים-בפועל, ללא תלות ב-session/DB. TTL קצר-בינוני עם
      // stale-while-revalidate כדי לצמצם את חלון "הדליפה" מול שער השבת ב-src/proxy.js
      // (המידלוור עדיין רץ בכל בקשה; זו רק פשרת caching בצד דפדפן/CDN).
      // /docs/:slug — דפי המדריך (docs/[slug], docs/development): ציבוריים
      // וללא session, כמו /docs עצמו. בלי זה קיבלו רק s-maxage של ISR, והדפדפן
      // אימת מחדש כל טעינה.
      ...['/', '/about', '/faq', '/donate', '/privacy', '/security', '/license', '/offline', '/chachmei-lev', '/docs', '/docs/:slug'].map((source) => ({
        source,
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=300, stale-while-revalidate=3600' },
        ],
      })),
      {
        // דף הבית של /library עצמו (לא /library/*) — Server Component ציבורי-לגמרי
        // ללא session, אך "רגיש-שבת" יותר כי הוא בתוך אזור שבדרך כלל דורש הרשאה — TTL קצר יותר.
        source: '/library',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=60, stale-while-revalidate=300' },
        ],
      },
      // עמודי חנות התוספים הציבוריים — מיושר ל-revalidate=60 הקיים בקוד הדפים עצמם.
      ...['/plugins', '/plugins/all', '/plugins/category/:slug*'].map((source) => ({
        source,
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=60, stale-while-revalidate=300' },
        ],
      })),
      {
        // חנות התוספים: חלון "אפשרויות הורדה" של תוסף שירות בודק אם השירות מותקן מקומית
        // (http://127.0.0.1:<port>/.well-known/otzaria-service). רק כאן — שאר האתר בלי גישה ל-loopback.
        // נמצא אחרי הכלל הכללי '/:path*' בכוונה: לפי Next, כותרת באותו שם מכלל מאוחר דורסת את המוקדם,
        // כך שנשלחת כותרת CSP אחת בלבד.
        source: '/plugins/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: contentSecurityPolicy(['http://127.0.0.1:*', 'http://localhost:*']) },
        ],
      },
    ];
  },
};

export default nextConfig;
