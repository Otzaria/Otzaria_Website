# שירות הקליטה המרכזי (issues ו-PRs ← שני הלוחות)

קוד בלבד. **לא פרוס, ולא נוצרה אפליקציה.** ה-routes (`/api/ingest/webhook`, `/api/ingest/control`, `/api/cron/ingest-sync`) קיימים אך **כבויים כברירת מחדל (404)** עד `OTZ_INGEST_ROUTE_ENABLED=true`. מקור התכנון: `50-PROJECT-CONFIGURATION.md` §15 במאגר הביקורת. GitHub נשאר מקור האמת; השירות כותב **רק ל-Projects** (לא לתוויות, הערות או issues).

## מבנה

| קובץ | תפקיד |
|---|---|
| `config.js` | תצורה מהסביבה. dry-run כברירת מחדל; תקרות קשיחות (500 כתיבות/שעה, 80/דקה, שנייה בין מוטציות) |
| `signature.js` | אימות `X-Hub-Signature-256` בזמן קבוע, נכשל סגור |
| `events.js` | webhook ← מעטפה מצומצמת ← החלה על המצב; `ingestItem` משותף ל-webhook/sweep/reconcile |
| `planner.js` | תכנון טהור: מדיניות קליטה, ניתוב לפי סוג, שדות, סטטוס, חסימת אירוע ישן |
| `repos.js` | רישום מאגרים לפי repo node id: חדש/שינוי שם/ארכוב/נמחק/לא נגיש/הועבר החוצה; מדיניות forks |
| `sync.js` | גילוי מאגרים, sweep עם סמנים, reconcile (מצטבר ושעתי), התראות |
| `executor.js`, `rateLimit.js`, `githubWriter.js` | הרצת התור: מכסה, מפסק מעגל, חזרה מכשל חלקי, dead letter, writer עם שתי מוטציות בלבד |
| `githubRead.js` | קריאה בלבד (`gh api -i -X GET`), דפדוף, בדיקת מכסה |
| `store.memory.js`, `store.mongo.js`, `fakeMongo.js` | ממשק אחסון + מימוש Mongo + test double (אותה סוויטת חוזה) |
| `permissions.js` | הרשאות מינימום לאפליקציה, פיצול לפי שלב (dry-run / live), מניפסט ליצירת ה-App, חיתוך משתמש∩אפליקציה |
| `prSignals.js` | שדות PR מ-GraphQL: CI, סקירה, מבקשי סקירה, mergeable, איסויים מקושרים, "ממתין", ו"מוכן למיזוג" (לא על CI בלבד) |
| `repoPolicy.js` | מדיניות מאגרים: החרגה רק עם נימוק מתועד, PRs אוטומטיים (קליטה / הסתרה בתצוגות), זיהוי מאגר לא פעיל. fork אינו סיבה להחרגה |
| `coverage.js` | דוח כיסוי לפי מאגר וסוג פריט (JSON + טבלה בעברית) |
| `appAuth.js` | JWT של ה-App, טוקן התקנה עם מטמון, ו-transports (REST, שאילתות, writer) בטוקן התקנה. מוזרק; לא מחובר |
| `testWorld.js` | GitHub מדומה (REST + GraphQL) לבדיקות בלבד |
| `service.js` | הרכבה: `receiveWebhook`, `processInbox`, `sweep`, `reconcile`, `drain`, `health` |
| `flags.js`, `serverDeps.js`, `runner.js`, `liveRegistry.js` | חיבור לאתר: מתג routes, הרכבה מהסביבה מול Mongo של האתר (`composeIngestService`), משימות הקרון, registry חי (שאילתה בלבד, מטמון 5 דקות) |
| `../../../scripts/ingest-dry-run.mjs` | CLI קריאה בלבד מול הארגון החי (REST ב-GET בלבד, GraphQL כשאילתה בלבד); מפיק גם דוח כיסוי |
| `../../../scripts/ingest-app-manifest.mjs` | מדפיס את מניפסט ה-App (לא יוצר דבר) |

## מתגים

- כתיבה ל-GitHub רק כש-`OTZ_INGEST_ENABLED=true` **וגם** `OTZ_INGEST_DRY_RUN=false`. כל ערך אחר = תכנון ולוג בלבד (`would_write` ביומן).
- כיבוי: `OTZ_INGEST_DISABLE=all` (הכל), או `issues,pull_request.closed` (סוגי אירוע); דגל `kill` באחסון (`service.setKill(true)`, בלי פריסה); השעיית ה-App ב-GitHub.
- `OTZ_INGEST_REPOS_ALLOW` / `_DENY` (deny גובר; חירום, בלי נימוק), `OTZ_INGEST_REPO_POLICY` (JSON, ראו repoPolicy.js: החרגה **רק** עם נימוק, קליטת/הסתרת PRs אוטומטיים, סף חוסר פעילות), `OTZ_INGEST_CLOSED_BACKFILL_DAYS` (ברירת מחדל 0: הקליטה הראשונית היא פתוחים בלבד), `OTZ_INGEST_WEBHOOK_SECRET` (סוד אחד, או שניים מופרדים בפסיק בזמן החלפה), `OTZ_INGEST_APP_ID` / `_INSTALLATION_ID` / `_APP_PRIVATE_KEY`, `OTZ_INGEST_EXCLUDE_LABELS` (ברירת מחדל: ריק, אין החרגה; `auto-report` נקלט כ-`מקור=אוטומציה` ומוסתר בתצוגות. להחרגה: רשימת תוויות מופרדת בפסיק, למשל `auto-report`), `OTZ_INGEST_WRITES_PER_HOUR` (ברירת מחדל 400, תקרה 500), `OTZ_INGEST_WRITES_PER_MINUTE` (60/80), `OTZ_INGEST_SPACING_MS` (1100, מינימום 1000), `OTZ_INGEST_CLOSED_WINDOW_DAYS` (30: פריט שנסגר בתוך החלון, אחרי תחילת הסנכרון, נשמר ומתעדכן).
- ערך פגום זורק שגיאה, לא ברירת מחדל שקטה.

## החלטות עיצוב

- **זהות:** nodeId של התוכן והמאגר. מפתח הרשומה `לוח:nodeId`; מספר הוא תצוגה בלבד. הכפילות נחסמת בשלוש שכבות: מזהה מסירה (7 ימים), רשומה לפי nodeId, ו-`opKey` בתור (+ `addProjectV2ItemById` אידמפוטנטי בעצמו).
- **ניתוב:** issue ← Issues, PR ← Pull Requests (`projectForKind`). ה-op נושא מפתח לוח ושם אפשרות; מזהי Project/שדה/אפשרות נפתרים רק מה-registry של אותו לוח ו-`assertOwnedBy` מוודא בעלות. סוג המזהה (I_/PR_) נבדק.
- **קליטה:** PR נקלט לפי מאגר היעד, בלי קשר לענף המקור. בוטים וסוכנים נקלטים עם `מקור` (אדם/אוטומציה/סוכן/לא ידוע). **הקליטה הראשונה: כל הפתוחים בלבד**; פריט שנסגר אחרי תחילת הסנכרון נשמר (חלון 30 יום) ומארכב לפי מדיניות 90 הימים (המדיניות מתועדת; השירות אינו מארכב ואינו מוחק). **Forks הם מאגרים רגילים** (אין החרגה בגלל fork). החרגה רק במדיניות מאגרים עם נימוק מתועד. PRs אוטומטיים נקלטים תמיד כברירת מחדל; "הסתרה בתצוגות" = פילטר `-מקור:אוטומציה` בתצוגות (נבדק חי: נתמך), בלי לחסום קליטה. דיווחי `auto-report` נקלטים באותו אופן: התווית קובעת `מקור=אוטומציה` לפני כל כלל אחר (`source.js`), גם כשהטוקן שפתח את ה-issue שייך לאדם. בגיבוי הלוחות מ-22.12.2026 אין אף תצוגה עם הפילטר הזה, ולכן יש להוסיף אותו לתצוגות העבודה לפני הקליטה (`docs/project-sync/INSTALL.he.md`). מאגר בארכיון: לא קולטים חדשים, הקיימים נשארים. מאגר חדש נכלל אוטומטית ומדווח (`newRepos`).
- **שדות PR:** נשלפים ב-GraphQL (שאילתה בלבד) בסריקה, ברענון השעתי ובאירועי `pull_request_review` / `check_suite` / `workflow_run` / `synchronize` / `review_requested`. "מוכן למיזוג" דורש: לא טיוטה, CI עבר, אישור, אין התנגשויות, GitHub מדווח CLEAN, וכלל הגנה גלוי. `mergeable: UNKNOWN` אינו נכתב כ"אין התנגשויות". `ממתין=מתחזק` רק כשמוכן; אושר וירוק אך לא CLEAN = `החלטה`. בלי transport של GraphQL הפריטים נקלטים בלי השדות האלה ומסומנים לרענון.
- **כשל סריקה:** נשמר באחסון עם backoff (15 דקות ← 6 שעות), ה-reconcile המצטבר מנסה שוב מאגר שלא נסרק, והתראה `repo_scan_failing` אחרי 3 כשלים. בקשת REST/GraphQL עם כשל זמני מנסה שוב פעמיים בתוך הבקשה.
- **אירוע ישן:** לא מחזיר מצב אחורה (`updated_at`). מסירה לא-בסדר או חוזרת נותנת אותה תוצאה.
- **העברת issue:** nodeId חדש נקלט, השדות (Status/תחום/ממתין) מועתקים מהישן, נרשם קשר ישן←חדש, והפריט הישן לא מוסר מהלוח (התנהגותו לא אומתה; ראו "לאימות").
- **העברה שה-webhook שלה אבד:** הרענון השעתי מזהה לפי `repository_url` ומפעיל את אותו טיפול.
- **הסרה ידנית מהלוח** (`projects_v2_item.deleted`): מצבה ל-30 יום, לא מוסיפים שוב. אדם שהחזיר את הפריט (`created`) מבטל אותה.
- **החלטה אנושית בלוח** (`projects_v2_item.edited`, לא מבוט): Status, תחום וממתין נשמרים ברשומה; Status מסומן `statusBy=human` ואינו נדרס, חוץ מ-PR שמוזג או נסגר. ב-PR השדה "ממתין" נגזר ולכן אינו נשמר.
- **פריט שכבר בלוח לפני הקליטה:** מוטציית ההוספה מחזירה את ערכיו; Status / תחום / ממתין קיימים נשמרים (`KEEP_EXISTING` ב-`executor.js`). ב-PR רק תחום, כי ה-Status נגזר.
- **אחסון:** המשימה הלילית מנקה מזהי מסירה שפגו, יומן כתיבות מעל יומיים ויומן ביקורת מעל 30 יום. פעולות שהושלמו בתור אינן נמחקות.
- **כתיבה בלי כניסה אחת:** op = הוספה + שדה לכל ערך; כל צעד נשמר (`stepsDone`), קריסה ממשיכה מהצעד הבא. שגיאה קבועה ← dead letter; זמנית ← backoff עם jitter עד 6 ניסיונות; 429/secondary ← מפסק 15 דקות; 10 כשלונות רצופים ← מפסק.
- **פרטיות:** הרשומות והיומן לא מכילים כותרות, גופים או טקסט תוויות. היומן עובר `redact` (טוקנים, חתימות, מפתחות).
- **מצב:** הכל באחסון (מסירות, תיבה, תור, סמנים, מכסה, מפסק). אין תלות בזיכרון תהליך.

## הרכבה בפריסה (אחרי אישור owner)

1. **routes (נכתבו, כבויים):** `POST /api/ingest/webhook` (חתימת HMAC, בלי סשן), `GET|POST /api/cron/ingest-sync?task=...` (`CRON_SECRET`), `GET|POST /api/ingest/control` (מנהל בלבד: מצב, ומתג kill/resume באחסון). כולם מחזירים 404 לפני סשן/סוד/גוף/מסד כל עוד `OTZ_INGEST_ROUTE_ENABLED` אינו `true`/`1`. כשל בהרכבה (סוד חסר, מסד) = 503/500 גנרי בלי פרטים.
2. **קרון חיצוני** (כמו שאר `/api/cron/*`, פטור משער השבת; שורות crontab מדויקות ב-`docs/project-sync/INSTALL.he.md`): `task=tick` כל דקה (processInbox + drain), `incremental` כל 15 דקות, `hourly` כל שעה, `nightly` פעם ביום. המשימות אידמפוטנטיות: הרצה חופפת לא כותבת פעמיים (תיבה/תור/מסירות נתבעים באחסון עם lease). webhook בשבת נחסם בשער השבת של `src/proxy.js` (הנתיב אינו פטור בכוונה); ה-reconcile (פטור) משלים.
3. **מה נדרש בסביבה:** webhook בלבד: `OTZ_INGEST_WEBHOOK_SECRET`. קריאה מ-GitHub: בנוסף `OTZ_INGEST_APP_ID` / `_INSTALLATION_ID` / `_APP_PRIVATE_KEY` (חלקי = שגיאה). כתיבה (`writer` + registry חי מ-GraphQL, מטמון 5 דקות; `registry.problems` לא ריק = אין כתיבה): רק עם `OTZ_INGEST_ENABLED=true` **וגם** `OTZ_INGEST_DRY_RUN=false`.
4. לפחות שבוע dry-run (`would_write` ביומן, השוואה מול `scripts/ingest-dry-run.mjs`) לפני `OTZ_INGEST_DRY_RUN=false`; אחר כך הפעלה מדורגת (6 מאגרים, 14, כולם) עם `OTZ_INGEST_REPOS_ALLOW`.

**אומת מול mongod אמיתי** (`store.contract.test.mjs`, `store.mongo.multiprocess.int.test.mjs`, `serverDeps.int.test.mjs`; בלי בינארי הם אינם מוגדרים, ו-`REQUIRE_MONGODB_TESTS=1` הופך זאת לשגיאה): חוזה האחסון, 6 תהליכים במקביל על מסירה/תיבה/תור/הכנסת פריט, והזרימה webhook חתום ← תיבה ← עיבוד ב-dry-run ← kill switch. הבדיקה מול Mongo אמיתי חשפה מרוץ ב-`enqueueOp` (אותה פעולה נתבעה פעם בכל תהליך); תוקן.

## לאימות לפני הפעלה (לא אומת בלי כתיבה)

- התנהגות הפריט הישן בלוח אחרי העברת issue (מאגר ניסוי).
- האפשרות "לא ידוע" בשדה `מקור` אינה קיימת (3 אפשרויות); בלעדיה הצעד מדולג ומתועד.
- אפשרויות Status ל-PR (בעבודה, בסקירה, מוזג, נסגר) קיימות רק בלוח ה-PRs. בלוח יחיד הצעד מדולג.
- `check_suite` / `workflow_run` של PR מ-fork מגיעים בלי מערך `pull_requests` (מגבלת GitHub): הם מתעלמים, והרענון השעתי משלים.
- `תחום` אינו נכתב בפריסה: המפה מאגר ← תחום (`withAreaMap`) מחוברת רק לסקריפט ה-dry-run.
- "מוכן למיזוג" דורש כלל הגנה גלוי (`branchProtectionRule`). ייתכן שטוקן של App בלי Administration: read אינו רואה אותו, ואז המצב לעולם לא יידלק. לבדוק בשבוע ה-dry-run.
- מבנה `projects_v2_item.edited` (`changes.field_value`) נכתב לפי הכרת ה-API ולא נבדק מול מסירה אמיתית. אם חסר בו הערך החדש, רק `statusBy` מתעדכן.
- פריט שאורכב בלוח: כתיבה אליו עלולה להיכשל ולעבור לתור המתים. לא נבדק.
- שדות `המתנה` (תאריך) ו`איסויים` נכתבים; `תלויות` בין PRs אינו נגזר אוטומטית (טקסט ידני).
- ארכוב פריטים סגורים אחרי 90 יום: מתועד בלבד; `archiveProjectV2Item` אינו ב-ALLOWED_MUTATIONS.
- ה-routes והקרון נכתבו אך לא נפרסו ולא הופעלו; webhook אמיתי, App אמיתי וכתיבה ל-GitHub לא נבדקו. התקנה: `docs/project-sync/INSTALL.he.md`.

### Concurrency and cancellation

Every mutation reserves shared capacity atomically in the store before contacting GitHub.
Reservations cover spacing and minute/hour/item limits across workers and survive restarts;
failed or uncertain requests retain their reservation conservatively. The reservation history
is bounded by a rolling day and the global hourly cap. The successful-write ledger remains
separate for reporting. The kill flag is checked between mutations (an already-sent request
cannot be cancelled), and queued work for removed/deleted/transferred items is discarded.
Merging a changed field into a partially completed operation resets that field's checkpoint.
Webhook bodies are bounded while streaming and authenticated before runtime/DB initialization.
