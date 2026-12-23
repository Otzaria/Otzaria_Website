# חוזה: דיווח על תוסף (`POST /api/plugin-reports`)

נקודת הקצה נצרכת על ידי תוכנת אוצריא (Flutter), על ידי מעדכן ה-offline ועל ידי הטופס בדף התוסף באתר
(`PluginReportModal`, `platform: "web"`). ציבורית ולא מאומתת. קוד: `src/lib/plugin-reports/`.

> שינוי בחוזה הזה משפיע על שלושה לקוחות במאגרים נפרדים. אל תשנו סטטוס, שם שדה או מבנה JSON בלי לתאם.

## בקשה

`Content-Type: application/json`

| שדה | חובה | הערות |
|---|---|---|
| `reportId` | כן | מזהה ייחודי מהלקוח (idempotency), עד 100 תווים |
| `pluginUid` | כן | מזהה ה-manifest של התוסף, או ObjectId |
| `details` | כן | עד 5000 תווים |
| `reportType` | לא | `bug` / `crash` / `content` / `other` (ברירת מחדל `other`) |
| `pluginName`, `pluginVersion`, `appVersion`, `platform` | לא | מקוצצים לאורך מרבי |
| `reporterEmail` | לא | כתובת פגומה לא פוסלת את הדיווח, היא רק לא נשמרת |
| `attachments.images` | לא | מערך של `{ fileName, mimeType, data }`; `data` הוא base64 (ראו להלן) |

### תמונות ו-GIF (`attachments.images`)

אותם כללים כמו דיווחי התוכנה (`docs/app-reports/CONTRACT.md`):

- עד **5** תמונות, עד **10MiB** לתמונה, עד **20MiB** בסך הכול (גודל הבתים אחרי פענוח, לא ה-base64).
- הסוג נקבע לפי הבתים עצמם (magic bytes): PNG, JPEG, GIF87a/GIF89a. `mimeType` שהלקוח הצהיר אינו קובע; השרת מתעלם ממנו.
- `fileName` אופציונלי; מנוקה מנתיב, תווי בקרה ומרכאות ונחתך ל-200 תווים. ברירת מחדל `image-N.<ext>`.
- `data` חייב להיות base64 תקין (קלט עם תווים לא חוקיים נדחה, לא מתוקן בשקט).
- בלי `attachments`, או בלי `attachments.images`, ההתנהגות זהה לגמרי למה שהייתה לפני התמיכה בתמונות.
- אין דגל ואין תלות בבעל התוסף: כל דיווח רשאי לצרף תמונות.

כל האימות מתבצע **לפני** כתיבה למסד או לאחסון.

## תשובה

| סטטוס | מתי | גוף |
|---|---|---|
| 200 | נקלט | `{ "success": true, "reportId": "…", "images": N }` |
| 200 | כפילות (אותו `reportId`, או אותו תוכן ב-6 החודשים האחרונים) | `{ "success": true, "duplicate": true, "images": N }` |
| 400 | JSON פגום או שדה חובה חסר | `{ "error": "…" }` |
| 413 | גוף מעל 28MiB, תמונה מעל 10MiB, או סך תמונות מעל 20MiB | `{ "error": "…" }` |
| 422 | תמונה לא תקינה (לא base64, לא PNG/JPEG/GIF, יותר מ-5, מבנה שגוי) | `{ "error": "attachments.images[0]: …", "field": "attachments.images[0]" }` |
| 429 | rate limit (8 בדקה ל-IP) | `{ "error": "Too many requests" }` |
| 503 | כשל באחסון התמונות, או תקציב הקבלה מלא (עם `Retry-After: 5`) | `{ "error": "…" }` |
| 500 | כשל אחר | `{ "error": "Failed to save report" }` |

### `images: N` — זיהוי שרת ישן

התשובה מחזירה תמיד `images` (מספר התמונות שנשמרו; בכפילות לפי `reportId` — מספר התמונות ברשומה הקיימת).
שרת ישן מתעלם משדה `attachments` ולכן **אינו מחזיר `images`**. לקוח ששלח תמונות וקיבל תשובה בלי
`images` (או עם מספר קטן מזה ששלח) יודע שהתמונות נשמטו.

### הבחנה בין סטטוסים ללקוח

- **413 ו-422**: סופיים. אין טעם לנסות שוב אותו מטען.
- **503, 429, 5xx**: זמניים. מותר לנסות שוב עם אותו `reportId`.

## כפילויות ו-`contentHash`

`contentHash` = SHA-256 של `pluginUid`, `reportType`, `details` (מופרדים ב-NUL). כשיש תמונות מתווסף
אליו תקציר SHA-256 של כל תמונה לפי הסדר, ולכן אותו טקסט עם צילום אחר **אינו** כפילות. לדיווח ללא
תמונות ה-hash זהה לנוסחה הישנה, כך שדיווחים קיימים נשארים תקפים לזיהוי כפילות.

## אחסון ופרטיות

- הבתים נשמרים ב-GridFS; ברשומה (`PluginReport.images`) נשמרים `gridfsId`, `size`, `mimeType`, `fileName`.
- אין token ציבורי ואין קישור ציבורי לתמונה.
- בכשל בכתיבת הרשומה, או בכפילות שהתגלתה אחרי השמירה, הקבצים שנשמרו נמחקים.
- **מדיניות שמירה לאורך זמן לא הוכרעה.** כרגע התמונות נשמרות ללא מחיקה אוטומטית (בניגוד ל-`app-reports`,
  שיש לו `RETENTION.md`). אין להניח מדיניות עד שתוחלט.

## קריאת תמונה

`GET /api/plugin-reports/{reportId}/images/{index}` (`index` מתחיל ב-0; `reportId` מקודד ב-URL).

- משתמש לא מחובר: `302` לדף ההתחברות עם `callbackUrl` חזרה לאותה תמונה (כך הקישור במייל עובד).
- מורשים: מנהל תוספים (`admin` / `admin_plugins`, התפקיד נטען מה-DB), או בעל התוסף (`isPluginOwner`).
- כל מי שאינו מורשה, וגם תמונה או דיווח שאינם קיימים: `404` (לא חושפים קיום). משתמש שנמחק: `401`.
- כותרות: `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`,
  `Cache-Control: private, no-store`, `Content-Disposition: inline`.

## מייל למפתח

ההתראה (`sendPluginReportNotification`) כוללת **קישורים** לתמונות בלבד, לא קבצים מצורפים. הקישורים
דורשים התחברות כבעל התוסף או כמנהל. הודעת המערכת החד-פעמית על `feedback.report` מסבירה זאת.

## תצורת nginx — חובה לפני הפעלה בפרודקשן

תקרת הגוף של הנתיב היא **28MiB** (20MiB תמונות ב-base64 ≈ 26.7MiB, ועוד מעטפת JSON).
`client_max_body_size` של nginx אינו שמור במאגר הזה, ובדרך כלל ברירת המחדל שלו היא **1MB**. בלי הגדלה
כל דיווח עם תמונה אמיתית יקבל **413 מ-nginx** עוד לפני שיגיע לאפליקציה (ללא `error` JSON של השרת).
יש להגדיל את התקרה לנתיב הזה בלבד, בשרת ה-VPS:

```nginx
location = /api/plugin-reports {
    client_max_body_size 28m;
    # …אותו proxy_pass וכותרות כמו ב-location הכללי
}
```

(אם `app-reports` כבר מוגדר עם תקרה גבוהה יותר, אפשר להשתמש באותה הגדרה; השורה הרלוונטית היא
`client_max_body_size`.) יש לוודא שגם שכבות נוספות לפני nginx (CDN, WAF) לא חותכות גוף כזה.
הנתיב אינו מכוון בבדיקה אוטומטית: מומלץ לאמת אחרי ההגדלה ב-`curl` עם גוף של כ-27MB ולקבל 200 או 422, לא 413.

## בדיקות

- `src/app/api/plugin-reports/route.test.js` (Vitest + MongoDB אמיתי): קליטה, תמונות, כפילויות, סטטוסים, ניקוי קבצים.
- `src/app/api/plugin-reports/[reportId]/images/[index]/route.test.js`: הרשאות והפניה להתחברות.
- `src/lib/plugin-reports/*.test.mjs`: ולידציה, מגבלות (שוויון לדיווחי התוכנה), בחירת קבצים בטופס.
- `src/components/plugins/PluginReportModal.test.tsx`: הטופס (בחירה, גרירה, הדבקה, שגיאות).
