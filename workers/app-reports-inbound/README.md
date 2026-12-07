# תשובות המדווחים במייל → האתר → ה-issue

כשמנהל שולח מייל למדווח מדף הדיווח (`/library/admin/app-reports/<id>`), כתובת המענה (Reply-To)
היא כתובת ייחודית לדיווח, בנוסח `reply+<40 תווי hex>@reply.otzaria.org` (כמו בנטפרי). אותה כתובת
משמשת גם במייל שהמדווח מקבל כשה-issue נסגר (`src/lib/app-reports/state-change.js`), כי מדווחים
עונים גם עליו: לתגובת הסגירה, או באיחור לשאלה שנשלחה לפניו. יוצא מן הכלל: דיווח שהבדיקה האוטומטית
לא פתחה (`triage.state` ‏`held`/`pending`). תשובה לדיווח כזה מפעילה בדיקה חוזרת ואינה מתפרסמת,
ולכן מייל הסגירה שלו נשאר עם המענה הכללי. התשובה של
המדווח מגיעה ל-Email Routing של Cloudflare, וה-Worker שבתיקייה הזו מפענח אותה ושולח אותה לאתר.
האתר עושה כך:

1. **מחפש את הדיווח לפי הטוקן.** הטוקן אקראי ונשמר ב-`AppReport.replyToken`, כך שאי אפשר לנחש אותו.
2. **שומר רק את הטקסט החדש** בהיסטוריית ההתכתבות (`contactLog`, `direction: 'in'`), בלי הציטוט של
   המייל המקורי. בראש המייל היוצא יש שורת חיתוך קטנה ועדינה: "↑ אפשר להשיב מעל שורה זו".
3. **מפרסם תגובה ב-issue.** כתובות מייל ותיוגי `@` מוסרים לפני הפרסום. אם GitHub נכשל, ה-cron
   `app-reports-sync` ינסה שוב.

מקרים מיוחדים:

- **תשובה מכתובת אחרת מזו שבדיווח:** נשמרת בדף בלבד (`held`) ולא מתפרסמת ב-issue הציבורי.
- **מענה אוטומטי (`Auto-Submitted` וכד'):** לא נשמר.
- **כפילות:** האתר מסנן לפי `Message-ID`.
- **תמונות:** PNG/JPEG/GIF, גם מוטמעות (צילום שהודבק בגוף המייל) וגם מצורפות, נשלחות לאתר ב-`images`
  כ-base64, בתקרות של צילומי המסך בדיווח (עד 5, עד 10 MiB כל אחת, עד 20 MiB יחד; MiB = 1,048,576 בתים). האתר שומר אותן ב-GridFS.
  ל-[Cloudflare Email Routing](https://developers.cloudflare.com/email-service/platform/limits/) יש תקרת MIME של 25 MiB, כולל קידוד הצרופות והכותרות.
  לכן מייל עם 20 MiB של תמונות אינו מובטח להיקלט; הגבול המלא זמין בשליחה ישירה מהתוכנה.
  תמונה מוטמעת נשמרת רק אם היא מוצגת בחלק החדש של התשובה, מעל הציטוט ומחוץ לחתימה של Gmail או Outlook Web.
  לכן ה-Worker שולח לכל תמונה `inline` ו-`contentId`, ושולח את ה-HTML גם כשיש חלק טקסט.
  תמונות מהציטוט, לוגו בחתימה ותמונה מוטמעת שאינה מוצגת לא נשמרות ולא נספרות.
  בתשובה מכתובת המדווח התמונות מוטמעות בתגובה ב-issue. בתשובה מכתובת אחרת הן מוצגות רק בדף הדיווח.
  מצורפים אחרים אינם נשמרים, ונספרים בשדה `attachments`.

הלוגיקה עצמה נמצאת באתר: `src/lib/app-reports/inbound.js` ו-`inbound-handler.js`. ה-Worker רק מפענח
את המייל ומעביר אותו הלאה.

## פקודות הרשמה לעדכוני אוצריא

אותו Worker מטפל גם ב־`updates-software`, `updates-library`, `updates-plugins` ובכתובות `c+<id>.<mac>` / `u+<id>.<mac>` בדומיין המענה. אלה מנותבות ל־`/api/update-notifications/inbound-email`, עם אותו Bearer ואותו חוזה retry שלמטה. גוף המייל והקבצים אינם נקראים או נשלחים בפקודות האלה. האתר מאמת טוקן ייעודי לאישור או להסרה; כותרת `From` לבדה אינה מאשרת הרשמה. פרטי ההפעלה, סדר הפריסה והאימות נמצאים ב־[UPDATE_EMAILS.md](../../docs/UPDATE_EMAILS.md). התכונה כבויה כברירת מחדל, ו־Preview נשאר health-only.

## חוזה מול האתר

הבקשה: `POST {SITE_URL}/api/app-reports/inbound-email`, עם `Authorization: Bearer <INBOUND_SECRET>`.

| תשובת האתר | ה-Worker |
|---|---|
| 2xx | סיום (נקלט / כפול / מענה אוטומטי) |
| 404 / 413 / 422 | מעביר את המייל ל-`FALLBACK_TO`, תיבה רגילה שאדם קורא |
| כל השאר, כולל 503 בשבת | שומר ב-KV ומנסה שוב כל 15 דקות (עד 14 יום) |

כשה-Worker מעביר מייל ל-`FALLBACK_TO`, הוא מוסיף את סיבת ההעברה בכותרת `X-Otzaria-Forward-Reason`, למשל
`rejected by site (HTTP 404)`, ‏`not a reply address`, ‏`too large`, ‏`parse failed`, ‏`retry payload exceeds KV limit`
או `retry storage failed`. הסיבה מופיעה גם בלוג (`npm run tail`). ב-Gmail רואים את הכותרת ב"הצגת המקור".
אם ההעברה עם הכותרת נכשלת, ה-Worker מנסה להעביר את המייל שוב בלעדיה ורושם בלוג `Forward with reason header failed`.
מייל ללא הכותרת עשוי גם להגיע ישירות לתיבה הכללית או דרך גרסה ישנה של ה-Worker. לבירור בודקים את כתובת
היעד, את גרסת ה-Worker שנפרסה ואת הלוג בזמן המסירה. את ה-Worker פורסים בנפרד מהאתר באמצעות `npm run deploy` בתיקייה הזו.

ל־[Workers KV](https://developers.cloudflare.com/kv/platform/limits/) יש תקרת ערך של 25 MiB. הודעת MIME בינארית יכולה להכיל 20 MiB של תמונות ובכל זאת לייצר JSON/base64 גדול מן התקרה. כאשר האתר אינו זמין והמטען גדול מדי ל־KV, או כששמירתו ב־KV נכשלת, ה־Worker מעביר את **המייל המקורי במלואו** ל־`FALLBACK_TO` ומתעד זאת. זו העברה לטיפול אדם, לא קליטה מוצלחת ב־API ולא רישום בתור. כשל גם בהעברה, או יעד גיבוי חסר, מכשילים את הטיפול באופן גלוי; אין דיווח הצלחה או חיתוך צרופות.

**סדר פריסה כשמשנים את החוזה:** קודם האתר, אחר כך ה-Worker (`npm run deploy` בתיקייה הזו).
עם Worker חדש ואתר ישן, תמונות אובדות. אתר ישן מתעלם מ-`images`, וה-`attachments` כבר לא סופר אותן, כך שתמונה
קטנה נעלמת בלי שום סימן. מייל מעל 2MB (תקרת הגוף הישנה) מקבל 413 ומועבר ל-`FALLBACK_TO`.
אתר חדש מקבל גם בקשות בלי `images` מ-Worker ישן.

**בשבת** ה-proxy של האתר מחזיר 503, והתשובות ממתינות ב-KV עד מוצאי שבת. אין חריגה מחסימת השבת.

## הקמה (פעם אחת)

1. **דומיין:** ב-Cloudflare → otzaria.org → **Email** → **Email Routing**, מוסיפים את התת-דומיין
   `reply.otzaria.org`. Cloudflare מוסיף לו רשומות MX ו-SPF משלו, והמייל של הדומיין הראשי לא מושפע.
2. **כתובת יעד לגיבוי:** תחת Destination addresses מוסיפים ומאמתים את התיבה שאליה יגיעו מיילים
   שנדחו. זה הערך של `FALLBACK_TO` ב-`wrangler.toml`.
3. **KV:** מריצים `npx wrangler kv namespace create PENDING`, ומעתיקים את המזהה ל-`wrangler.toml`.
4. **סוד:** יוצרים ערך אקראי ארוך, למשל `openssl rand -hex 32`.
   - ב-Worker: `npx wrangler secret put INBOUND_SECRET`
   - באתר: `.env` בשרת, `APP_REPORTS_INBOUND_SECRET=<אותו ערך>` ו-`APP_REPORTS_REPLY_DOMAIN=reply.otzaria.org`.
     אחר כך `pm2 reload`.
5. **פריסה:** בתיקייה הזו מריצים `npm install`, ואז `npm test` (בדיקת עשן מקומית), ואז `npm run deploy`.
6. **ניתוב:** ב-Email Routing של `reply.otzaria.org` → **Routing rules** → **Catch-all** → *Send to a Worker*
   → `otzaria-app-reports-inbound`.

**סדר חשוב:** להגדיר את משתני האתר רק אחרי שה-Worker והניתוב עובדים. מיילי הדיווחים משתמשים בכתובת המענה
הייעודית כאשר הוגדרו דומיין מענה תקין ב־`APP_REPORTS_REPLY_DOMAIN` וסוד קליטה ב־`APP_REPORTS_INBOUND_SECRET`.
בשאר המקרים מיילי הסגירה נשלחים עם המענה הרגיל (`SMTP_REPLY_TO`).

## בדיקה ומעקב

### Cloudflare Preview

ב־6.11.2026 נבדק יומן הבנייה שנכשל ב־#247: הפקודה הייתה `npx wrangler preview`, והכשל היה `Your Wrangler configuration is missing a previews block`. בלוק ה־Preview המפורש שלהלן מתקן את שגיאת התצורה הזאת. אזהרת Cron שבאותו יומן מתייחסת למגבלת הפלטפורמה המתועדת, ואינה סיבת הכשל.

`npx wrangler preview` משתמש בבלוק `previews` המפורש שב־`wrangler.toml`. ה־Preview כאן הוא **בדיקת bundle ובריאות בלבד**, ולא סביבת קליטת מייל: `GET /health` מחזיר `{"mode":"preview","emailDelivery":"disabled"}`, כל נתיב אחר מחזיר 404, ואירוע מייל נדחה במפורש לפני קריאת התוכן או ביצוע I/O. גם הפעלה ידנית של `scheduled` אינה פונה ל־KV ב־Preview. בייצור `/health` מחזיר 404 ומסלולי המייל והניסיון החוזר נשארים פעילים.

לא מוגדרים ב־Preview כתובת אתר, תיבת גיבוי, סוד או KV. אין להעתיק לשם את משאבי הייצור או לכוון אליו ניתוב מייל אמיתי. אזהרות Wrangler על היעדר bindings של הייצור צפויות בהגדרה זו. [Cloudflare דורשת בלוק `previews` ואינה מורישה אליו משתני ייצור](https://developers.cloudflare.com/workers/previews/configuration/); [Cron Triggers וניתובי ייצור אינם מופעלים ב־Preview](https://developers.cloudflare.com/workers/previews/resources/#cron-triggers). בדיקת קליטה וניסיון חוזר מקומית נעשית ב־`npm test`. בדיקת מייל מקצה לקצה בסביבה מרוחקת דורשת סביבת בדיקה נפרדת, עם אתר, KV, סוד ותיבת יעד ייעודיים; ה־Preview הזה אינו מבצע אותה.

ל־Wrangler 4.148.0 אין `preview --dry-run`. אפשר לבדוק את bundle הייצור ללא פריסה באמצעות `npx wrangler deploy --dry-run`; `npm test` מאמת גם את חסימת ה־I/O והדחייה המפורשת במצב Preview. פרסום Preview מרוחק נעשה דרך Workers Builds או `npx wrangler preview`, לאחר בדיקות אלה.

התיקון אומת מקומית באמצעות smoke, בדיקת התצורה בקורא של Wrangler 4.148.0, ובניית bundle גם בהגדרות ייצור וגם בהגדרות Preview מבודדות. ה־bundle של ה־Preview הורץ ב־workerd ללא KV או משתני קליטה, והחזיר את תשובת הבריאות ואת 404 לנתיב אחר. בדיקות אלה אינן אישור לפרסום מרוחק או לבדיקת מייל אמיתי.

- `npm run tail` מציג את הלוג החי של ה-Worker.
- בדיקה מקצה לקצה: שולחים מייל מדף דיווח לכתובת שלכם, עונים עליו, ומרעננים את הדף.
  התשובה מופיעה בצבע אחר, עם קישור לתגובה ב-issue.
- מפתחות `failed:` ב-KV הם תשובות שנדחו בניסיון חוזר. כבר אי אפשר להעביר אותן כמייל, ולכן הן
  נשארות שם לבדיקה ידנית עד התפוגה.
