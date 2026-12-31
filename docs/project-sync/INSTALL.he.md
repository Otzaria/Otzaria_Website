# חבילת התקנה: GitHub App "Otzaria Project Sync"

מסמך לבעלים (owner) של הארגון. **המיזוג של #393 הוסיף את הקוד בלבד; יצירת ה-GitHub App, התקנתה והגדרת הסודות הן פעולות חיצוניות שיש לבצע רק אם טרם בוצעו.** לאחר #434 נתיבי הקליטה והניטור פעילים בייצור באופן אוטומטי *רק כאשר כל אישורי האפליקציה והסודות הנדרשים כבר מוגדרים* (ובכלל זה `CRON_SECRET`), או אם הופעל המתג במפורש. ללא ההגדרות הנתיבים נשארים כבויים. **כתיבה ללוחות נשארת כבויה (dry-run)** עד להפעלה מפורשת של `OTZ_INGEST_ENABLED=true` ו-`OTZ_INGEST_DRY_RUN=false`. הקוד נמצא ב-`src/lib/ingest`.

## מה האפליקציה עושה ומה לא

- קוראת איסויים ו-PRs של מאגרי הארגון, ומוסיפה אותם לשני ה-Projects הפרטיים (איסויים / PRs) עם ערכי השדות (סטטוס, מקור, CI, סקירה, התנגשויות, ממתין).
- **כותבת רק ל-Projects.** אין לה הרשאת כתיבה לאיסויים, ל-PRs, לתוכן, להגדרות או לחברי הארגון. היא לא מוסיפה תוויות, תגובות, ולא סוגרת דבר.
- GitHub נשאר מקור האמת. הפסקת האפליקציה לא מוחקת ולא משנה שום איסו או PR; הלוחות נשארים כפי שהם.
- לא משתמשים בטוקן Owner גורף כפתרון קבוע. ה-dry-run הידני (`scripts/ingest-dry-run.mjs`) קורא עם `gh` של המפעיל, בקריאה בלבד, ורק לבדיקה.

## הרשאות (מפוצלות לפי תפקיד)

| הרשאה | רמה בבדיקה (dry-run) | רמה בהפעלה (live) | למה |
|---|---|---|---|
| Repository: Metadata | read | read | רשימת מאגרים, שם, ארכוב, נראות (חובה בכל App) |
| Repository: Issues | read | read | קריאת איסויים |
| Repository: Pull requests | read | read | קריאת PRs, סקירות, מבקשי סקירה, mergeable |
| Repository: Checks | read | read | מצב CI |
| Repository: Actions | read | read | `workflow_run`, כולל PRs שממתינים לאישור הרצה |
| Repository: Commit statuses | read | read | סטטוסים בתוך `statusCheckRollup` |
| **Organization: Projects** | **read** | **write** | **ההרשאה היחידה לכתיבה**: הוספת פריטים וכתיבת שדות |

כל הרשאה אחרת (Issues write, Pull requests write, Contents, Administration, Members, Secrets, Workflows) **אסורה**; `validateAppPermissions` ב-`permissions.js` נכשל אם מוצהרת הרשאה נוספת או גבוהה יותר.
אם בעתיד תידרש כתיבה לאיסויים עבור אוטומציות אחרות (תוויות, תגובות): זו **אפליקציה נפרדת** עם אישור נפרד, לא הרחבה של זו.

אירועים (webhook): `issues`, `pull_request`, `pull_request_review`, `repository`, `check_suite`, `workflow_run`, `projects_v2_item`. `installation` ו-`installation_repositories` מגיעים לכל אפליקציה אוטומטית (אי אפשר, ואין צורך, להירשם אליהם).

## אילו אירועים מכוסים

| מה קרה ב-GitHub | אירוע | מה השירות עושה | אם האירוע אבד |
|---|---|---|---|
| נפתח issue | `issues.opened` | הוספה ללוח ה-Issues | עד 15 דקות |
| נערך issue | `issues.edited` | אין כתיבה (הלוח מציג כותרת בעצמו); פריט חסר נקלט | עד 15 דקות |
| נסגר / נפתח מחדש | `issues.closed`, `issues.reopened` | מצב הרשומה; בפתיחה מחדש Status חוזר ל"ממתין לסיווג", אלא אם אדם קבע אותו. בסגירה Status אינו משתנה | עד 15 דקות |
| תוויות | `issues` / `pull_request`: `labeled`, `unlabeled` | עדכון "מקור", והחרגה אם הוגדרה | עד 15 דקות |
| הקצאה | `issues` / `pull_request`: `assigned`, `unassigned` | אין כתיבה (הלוח מציג Assignees בעצמו); פריט חסר נקלט | לא נדרש |
| issue הועבר למאגר אחר | `issues.transferred` | ה-issue החדש נקלט עם Status, תחום וממתין של הישן | עד שעה |
| נפתח PR | `pull_request.opened` | הוספה ללוח ה-PRs | עד 15 דקות |
| טיוטה / מוכן לסקירה | `pull_request.converted_to_draft`, `ready_for_review` | Status | עד 15 דקות |
| בקשת סקירה, סקירה הושלמה | `pull_request.review_requested`, `pull_request_review.submitted` / `dismissed` | סקירה, ממתין | עד 15 דקות |
| קומיטים חדשים | `pull_request.synchronize` | CI, סקירה, התנגשויות, ממתין | עד 15 דקות |
| מצב CI | `check_suite.completed`, `workflow_run.completed` | CI, ממתין. PR מ-fork ו-commit statuses ישנים: רק ברענון השעתי | עד שעה |
| מוזג / נסגר | `pull_request.closed` | Status = מוזג / נסגר | עד 15 דקות |
| מאגר נוצר / הועבר לארגון | `repository.created`, `repository.transferred` | נרשם ונסרק | עד 15 דקות |
| מאגר הועבר החוצה | לא נשלח לארגון שממנו יצא | מזוהה בגילוי המאגרים | עד 15 דקות |
| שינוי שם / ארכוב / נראות / מחיקה | `repository.*` | עדכון הרישום, בלי פריטים חדשים | עד 15 דקות (מחיקה: יממה) |
| מאגרים נוספו / הוסרו מההתקנה | `installation_repositories.*` | נרשם לסריקה / מסומן לא נגיש | עד 15 דקות |
| App הושעה, הוסר, או קיבל הרשאות חדשות | `installation.*` | התראה ב-health; המאגרים והפריטים לא משתנים | הסנכרון נכשל ומתריע |
| אדם הסיר פריט מהלוח | `projects_v2_item.deleted` | לא מוסיפים שוב (ואם אדם החזיר: חוזרים לעקוב) | **לא משוחזר** |
| אדם שינה Status / תחום / ממתין בלוח | `projects_v2_item.edited` | נשמר, ולא נדרס בפתיחה מחדש או בהעברה | לא משוחזר |

## תצוגות: להוסיף פילטר לפני הקליטה הראשונה

דיווחים אוטומטיים (`auto-report`) ו-PRs של בוטים נקלטים עם `מקור = אוטומציה`. הם מוסתרים רק בתצוגה שיש בה הפילטר `-מקור:אוטומציה`.
בגיבוי הלוחות מ-22.12.2026 אין אף תצוגה כזו, ולכן בלי השינוי הם יופיעו בכל תצוגות העבודה. להוסיף את הפילטר לתצוגות העבודה (ממתינים לסיווג, משימות פנויות,
PRs שממתינים לסקירה וכדומה), ולהשאיר בלי הפילטר את התצוגות שנועדו להציג הכל ואת "אוטומציה וסוכנים" / "PRs אוטומטיים".

## שלבי ההתקנה (כל שלב באישור owner)

1. **יצירת האפליקציה בשלב בדיקה** (Projects: read, webhook כבוי):
   `node scripts/ingest-app-manifest.mjs --webhook-url=https://<האתר>/api/ingest/webhook --redirect-url=https://<האתר>/library --stage=dry-run`
   מדפיס את ה-JSON להגשה ל-GitHub (Settings ← Developer settings ← GitHub Apps ← New, או manifest flow). האפליקציה פרטית (`public: false`).
2. **סוד ה-webhook:** ליצור ערך אקראי (`openssl rand -hex 32`), להדביק בשדה Webhook secret של האפליקציה, ולשמור בשרת כ-`OTZ_INGEST_WEBHOOK_SECRET` (secret manager או קובץ env מחוץ לריפו). **לא בריפו, לא ביומן, לא בצילום מסך.** הקוד דוחה סוד קצר מ-16 תווים וסוד חסר (נכשל סגור).
3. **מפתח פרטי:** להפיק Private key (PEM) מעמוד האפליקציה, לשמור בשרת כ-`OTZ_INGEST_APP_PRIVATE_KEY` ובנוסף `OTZ_INGEST_APP_ID`, `OTZ_INGEST_INSTALLATION_ID`. הקוד (`appAuth.js`) יוצר JWT ל-9 דקות וטוקן התקנה לשעה, בזיכרון בלבד.
4. **התקנה על המאגרים המורשים:**
   - פיילוט: **Only select repositories**: `otzaria`, `otzaria-library`, `Otzaria_Website`, `OtzariaLinker`.
   - אחרי שבוע dry-run נקי: **All repositories**, כדי שמאגר חדש יתגלה (`repository.created` / `installation_repositories`). ההכללה בפועל נקבעת בנפרד במדיניות המאגרים (`OTZ_INGEST_REPO_POLICY`, `OTZ_INGEST_REPOS_ALLOW/DENY`), ולכן "All" אינו אומר "הכל נקלט".
5. **חיבור באתר:** הקוד של #393 כבר מוזג. אחרי #434, בסביבת ייצור עם כל הסודות ואישורי ה-App ועם `CRON_SECRET`, נתיבי `POST /api/ingest/webhook`, ‏`/api/cron/ingest-sync?task=tick|incremental|hourly|nightly` ו-`/api/ingest/control` (מנהל) נפתחים בלי להגדיר `OTZ_INGEST_ROUTE_ENABLED=true` ידנית. מתג `OTZ_INGEST_ROUTE_ENABLED=0` משבית אותם במפורש. **פתיחת הנתיבים אינה מפעילה כתיבה ללוחות ואינה יוצרת תזמון**; שורות הקרון המדויקות נמצאות ב"תזמון" למטה, ובלעדיהן הסנכרון התקופתי לא ירוץ. פירוט: README של `src/lib/ingest`.
6. **שבוע dry-run:** `OTZ_INGEST_ENABLED` לא מוגדר או `OTZ_INGEST_DRY_RUN` אינו `false`. ביומן ה-audit מופיע `would_write`. לבדוק יומית: `service.health()` (התראות, תור, כשלי סריקה) ו-`service.coverage()` (פער 0 בכל מאגר שנסרק).
7. **הפעלה מדורגת:** להעלות את Projects ל-write (Settings ← Permissions: האפליקציה מבקשת אישור מחדש), להפעיל את ה-webhook (Active), ולהגדיר `OTZ_INGEST_ENABLED=true` וגם `OTZ_INGEST_DRY_RUN=false`, קודם עם `OTZ_INGEST_REPOS_ALLOW` של 6 מאגרים, אחר כך 14, אחר כך כולם. לפני כן: גיבוי חי של הלוחות וה-M-steps של 50 §11.

## תזמון (חובה: route לבדו אינו משימה מתוזמנת)

ב-crontab של השרת, כמו שאר `/api/cron/*`. הכותרת היא `Authorization: Bearer` עם הערך של `CRON_SECRET` (אותו סוד שכבר מוגדר לאתר, 401 אם אינו תואם). הסוד
נלקח מסביבת הקרון; לא לכתוב אותו בקובץ שבריפו.

```cron
# m    h  dom mon dow
*      *  *   *   *   flock -n /tmp/otz-ingest-tick.lock        curl -fsS -m 900  -o /dev/null -X POST -H "Authorization: Bearer $CRON_SECRET" "http://127.0.0.1:3000/api/cron/ingest-sync?task=tick"
4,19,34,49 * * *  *   flock -n /tmp/otz-ingest-incremental.lock curl -fsS -m 840  -o /dev/null -X POST -H "Authorization: Bearer $CRON_SECRET" "http://127.0.0.1:3000/api/cron/ingest-sync?task=incremental"
27     *  *   *   *   flock -n /tmp/otz-ingest-hourly.lock      curl -fsS -m 1800 -o /dev/null -X POST -H "Authorization: Bearer $CRON_SECRET" "http://127.0.0.1:3000/api/cron/ingest-sync?task=hourly"
40     1  *   *   *   flock -n /tmp/otz-ingest-nightly.lock     curl -fsS -m 3600 -o /dev/null -X POST -H "Authorization: Bearer $CRON_SECRET" "http://127.0.0.1:3000/api/cron/ingest-sync?task=nightly"
```

| משימה | מה היא עושה | התראת `sync_stale` אחרי |
|---|---|---|
| `tick` | מעבדת את תיבת ה-webhooks ומריצה את תור הכתיבה. בזמן קליטה ראשונה ריצה אחת נמשכת כמה דקות (עד המכסה השעתית); `flock` מונע הצטברות | 15 דקות |
| `incremental` | מה שהשתנה מאז הריצה הקודמת, בכל מאגר; גם מאגרים חדשים | שעה |
| `hourly` | השוואת כל הפתוחים מול הרשומות, ורענון CI / סקירה / התנגשויות | 3 שעות |
| `nightly` | סריקה מלאה, השוואה, וניקוי האחסון | 36 שעות |

- לפנות ל-`127.0.0.1:3000` ולא דרך nginx, שקוטע בקשות ארוכות. `flock` הוא נוחות בלבד: הרצה חופפת אינה כותבת פעמיים.
- `/api/cron/*` פטור משער השבת. ה-webhook אינו פטור: בשבת GitHub מקבל 503, והמשימות האלה משלימות.
- אימות אחרי ההתקנה: `GET /api/ingest/control` (מנהל). `runs` מראה מתי כל משימה רצה, ו-`alerts` כולל `sync_stale` לכל שורה שחסרה.

## הקליטה הראשונה: אצוות, עצירה והמשך

1. **לפני:** גיבוי חי של שני הלוחות, dry-run מאותו יום (המספרים משתנים בעשרות אחוזים ביום), והוספת הפילטר לתצוגות.
2. **אצווה** = רשימת מאגרים ב-`OTZ_INGEST_REPOS_ALLOW` (ואתחול). מוסיפים מאגרים לרשימה ולא מחליפים אותה; מאגר חדש ברשימה נסרק ב-`incremental` הבא.
   הסדר: קודם מאגר קטן שכבר מקושר ללוחות, אחריו מאגרים קטנים, ובסוף הגדולים. לעבור לאצווה הבאה כש-`queue.pending`, `queue.dead` ו-`items.*.missing` הם 0 (מלבד פריטים שאדם הסיר).
3. **קצב:** עד 400 כתיבות בשעה. issue הוא 3 כתיבות (הוספה, מקור, Status) ו-PR כ-9.
4. **עצירה:** `POST /api/ingest/control` עם `{"action":"kill","reason":"..."}`. או הכפתור "עצור את הסנכרון" במסך הניהול "סנכרון הלוחות" (`/library/admin/board-sync`). נעצר לפני הכתיבה הבאה; מה שכבר נכתב נשאר.
5. **המשך:** `{"action":"resume"}`. כל צעד שבוצע נשמר, ולכן ממשיכים מהצעד הבא בלי כפילויות.
6. **פריט שכבר בלוח** שומר על Status, תחום וממתין שלו; נכתבים רק שדות חסרים.

## מצב יומי (`GET /api/ingest/control`, מנהל בלבד)

אותם נתונים מוצגים במסך הניהול "סנכרון הלוחות", שמופיע בסרגל רק כש-`OTZ_INGEST_ROUTE_ENABLED` דלוק. המסך אינו מציג שמות מאגרים.

| מה לבדוק | שדה |
|---|---|
| סנכרון אחרון | `runs.<משימה>.lastOkAt` |
| מאגרים נגישים / לא נסרקו / נכשלו | `repos.accessible`, `repos.notScanned`, `repos.failed` |
| issues / PRs חסרים בלוח | `items.issues.missing`, `items.pullRequests.missing` (נכון ל-`items.measuredAt`) |
| תור הכתיבה / פעולות שנכשלו | `queue.pending`, `queue.dead` |
| אירועים שלא עובדו | `inbox.pending`, `inbox.dead` |
| מתג כיבוי / מגבלת כתיבה / מפסק | `killed`, `writes`, `breaker` |
| דורש טיפול אנושי | `alerts` (ריק = אין) |

## החלפת סוד (rotation)

1. ליצור סוד חדש. 2. בשרת: `OTZ_INGEST_WEBHOOK_SECRET` מקבל את שני הסודות (החדש ראשון, הישן שני; המקלט מקבל חתימה מכל אחד). 3. לעדכן ב-GitHub. 4. אחרי שעה (כל המסירות החדשות חתומות בסוד החדש): להסיר את הישן. בחשש לחשיפה: להחליף מיד, ולעבור על `audit` (`rejected_signature` חריג).

## הגנות המקלט

חתימה `X-Hub-Signature-256` (HMAC-SHA256, השוואה בזמן קבוע, נכשל סגור) ← גודל מרבי (2MB) ← מזהה מסירה `X-GitHub-Delivery` (כפילות = 200 בלי עיבוד) ← אותו מזהה עם גוף אחר = 409 (replay/חבלה) ← תיבת נכנסים באחסון, ועיבוד אסינכרוני. GitHub אינו שולח חותמת זמן, ולכן הגנת ה-replay היא מזהה המסירה (נשמר 7 ימים) והחלת אירוע ישן שלא מחזירה מצב אחורה (`updated_at`). ה-payload לא נרשם, רק מזהים.

## מתג כיבוי (ארבע שכבות, מהמהירה לגמורה)

| שכבה | איך | השפעה | חזרה |
|---|---|---|---|
| 1. דגל kill באחסון | `service.setKill(true)` | המקלט עונה 202 `disabled`, העיבוד והכתיבה נעצרים, בלי פריסה | `setKill(false)` |
| 2. משתנה סביבה | `OTZ_INGEST_DISABLE=all` (או `issues,pull_request.closed`) | כנ"ל, אחרי אתחול התהליך | להסיר ולאתחל |
| 3. השעיית האפליקציה | GitHub: Organization settings ← Installed GitHub Apps ← Suspend | GitHub מפסיק לשלוח אירועים והטוקנים נפסלים | Unsuspend |
| 4. ביטול | Uninstall, מחיקת ה-Private key, ביטול הסוד | האפליקציה ללא גישה לחלוטין | התקנה מחדש (פריטי הלוח נשארים) |

בנוסף: מפסק מעגל אוטומטי (10 כשלונות רצופים, או 429/secondary limit = 15 דקות), ותקרות קשיחות של 500 כתיבות בשעה ו-80 בדקה.

## ביטול הרשאה (revoke) ושחזור

- להסיר מאגר מההתקנה: האירוע `installation_repositories.removed` מסמן את המאגר `inaccessible`; פריטיו נשארים בלוח, ללא קליטה חדשה.
- להחזיר את Projects ל-read: הכתיבה נכשלת כ-`FORBIDDEN` (שגיאה קבועה), הפעולות עוברות לתור המתים, ואין לולאת ניסיונות.
- שחזור לוחות: `implementation/project/project-restore.mjs` והגיבוי החי של M0.

## תקלות נפוצות

| סימן | סיבה | טיפול |
|---|---|---|
| `repo_scan_failing` ב-health | סריקת מאגר נכשלת 3 פעמים | הסיבה ב-`scanFailures[].error`; הניסיון הבא אוטומטי (backoff עד 6 שעות). `FORBIDDEN` = המאגר לא מותקן |
| `registry_problems` ב-health | שדה או אפשרות חסרים בלוח | להשלים לפי `project-config.*.json` (למשל האפשרות "לא ידוע" בשדה מקור); אין כתיבה עד שהבעיה נפתרת |
| `sync_stale` ב-health | שורת קרון חסרה או משימה נכשלת | `runs.<משימה>`: אם אין רשומה, השורה לא הוגדרה; אם `ok:false`, הסיבה ב-`stoppedBy` / `error` |
| `installation_inactive` / `installation_permissions` | ה-App הושעה או הוסר / הרשאה חסרה או עודפת | הגדרות ההתקנה בארגון |
| `items_vanished` | מאגר נמחק או הועבר החוצה | בדיקה ידנית לפני כל פעולה |
| `mergeabilityPending` | GitHub עוד מחשב mergeable | נפתר ברענון השעתי |
