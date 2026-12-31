# צ'אט ה-AI — חוזה ה-API הפנימי (דפדפן ↔ שרת)

המסמך הזה הוא החוזה בין הראוטים תחת `src/app/api/ai/**` לבין הממשק (`src/app/library/ai/**`,
`src/components/ai/**`). שינוי בצורה של בקשה/תשובה/אירוע — מעדכנים כאן קודם.

כל הראוטים: `export const dynamic = 'force-dynamic'`, תשובות `cache-control: private, no-store`
(`aiJson`/`aiError` מ-`src/lib/ai/access.js`), שער הרשאה `requireAiAccess()` (מנהל כללי או מפתח;
401 בלי session, 403 בלי הרשאה). הודעות שגיאה בעברית בשדה `error`; כשצריך — `code` באנגלית למכונה.
**אין שום ראוט מחיקה** — לא של שיחה, לא של הודעה ולא של קובץ (עקרון המערכת).

## צורות נתונים

`Conversation` — הפלט של `serializeConversation` (`src/lib/ai/conversationService.js`):
`{ id, title, titleSource: 'pending'|'auto'|'manual', createdByName, createdAt, lastMessageAt, messageCount,
forkCount, lastModel, forkedFrom: { conversationId, messageId, title } | null,
activeRun: { userName, startedAt, stopRequested } | null, updatedAt }`

`Message` — הפלט של `serializeMessage`. שדות משותפים: `{ id, seq, kind: 'user'|'assistant'|'tool_results',
userName, status, model, error, stopReason, createdAt, updatedAt, copiedFrom }`.
- `user`: `text`, `attachments: [{ id, filename, kind: 'pdf'|'docx'|'text'|'image', size, contentType }]`
- `assistant`: `text` (Markdown), `thinking` (סיכום החשיבה, יכול להיות ריק), `tools: [{ id, name, icon, label, server }]`,
  `actions: [{ toolUseId, name, status: 'pending'|'approved'|'rejected'|'done'|'failed', preview, result, decidedByName, decidedAt }]`,
  `fallback: boolean` (התשובה עברה למודל חלופי אחרי סירוב), `compacted: boolean` (ההקשר הקודם סוכם).
  `status`: `streaming` | `complete` | `error` | `stopped` | `awaiting_approval`.
- `tool_results`: `results: [{ toolUseId, isError, preview }]` — הממשק לא מציג אותה כבועה; משתמשים בה
  כדי לסמן ליד הכלי המתאים (לפי `toolUseId`) אם הצליח, ולהציג את הקטע בפירוט מתקפל.

`preview` של פעולה (`actions[].preview`), לפי `name`:
- `github_commit_changes`: `{ repo, repoPrivate, branch, newBranch, baseBranch, headSha, message,
  files: [{ path, action: 'create'|'update'|'delete', added, removed, diff, truncated }] }` — `diff` הוא unified diff;
  `headSha` — הקומיט שעליו חושבה התצוגה (ראש `branch`, או ראש `baseBranch` כש-`newBranch`).
  קומיט ישיר לענף ברירת המחדל נדחה בשרת (403, גם בתצוגה וגם בביצוע; בלי תלות באותיות / `refs/heads/`) — לכן אין כרטיס כזה.
  כל שינוי עובר דרך ענף עבודה + `github_create_pull_request`.
- `github_create_pull_request`: `{ repo, repoPrivate, head, base, headSha, baseSha, title, body, draft, ahead, files: [{ path, status, added, removed }] }`

הביצוע אחרי אישור (`executeWriteAction(name, input, settings, { expected: preview })`) מחשב שוב מול המצב הנוכחי
ונכשל בלי לכתוב כלום אם הענף השתנה מאז התצוגה: בקומיט — `headSha` או `newBranch` שונים; ב-PR — `headSha` של `head`
(התקדמות של `base` לא מוסיפה תוכן ולא נבדקת). תצוגה ישנה בלי `headSha` — בלי הבדיקה הזו.
`result` של פעולה שבוצעה: קומיט `{ commitSha, branch, newBranch, url, summary }`; PR `{ number, url, summary }`
(`summary` — הטקסט באנגלית שחזר למודל); שגיאה `{ error }` (ביצוע שנקטע בקריסת השרת: `{ error, interrupted: true }`,
סטטוס `failed` — לא ידוע אם הושלם). פעולה שנדחתה אוטומטית כי נשלחה הודעה חדשה: `{ autoRejected: true, note }`;
דחייה ידנית: `result` ריק.

`Quota` (לממשק המשתמש): `{ session: { percent, resetsAt, resetText }, week: { percent, resetsAt, resetText },
blocked, exceeded: 'blocked'|'week'|'session'|null, message: string|null }` — אחוזים בלבד; למנהל כללי
נוספים `usedUsd`/`limitUsd` בכל חלון. `resetText` — `formatResetsIn` מ-`quota.js` ("בעוד שעתיים ו-15 דקות").

## אירועי SSE (זרם הריצה)

פורמט: `event: <name>\ndata: <json>\n\n` (`encodeSse`, `SSE_HEADERS` ב-`src/lib/ai/sse.js`; פענוח בדפדפן:
`createSseParser`). שורות `: ping` כל 15 שניות.

| אירוע | data | משמעות |
|---|---|---|
| `accepted` | `{ conversation, userMessage? }` | הבקשה התקבלה (רק בראוט messages / actions) |
| `decided` | `{ message }` | הכרעה באישור נשמרה (רק בראוט actions) |
| `run` | `{ runId, conversationId }` | הריצה התחילה |
| `message` | `{ message }` | הודעה חדשה או מצב סופי/מעודכן שלה — upsert לפי `id` |
| `text` | `{ messageId, delta }` | קטע טקסט חדש בתשובה שבכתיבה (מצטרף ל-`text`) |
| `thinking` | `{ messageId, delta }` | קטע מסיכום החשיבה |
| `tool` | `{ messageId, tool: { id, name, icon, label, server } }` | המודל הפעיל כלי |
| `notice` | `{ messageId, kind: 'fallback'|'compaction' }` | מעבר למודל חלופי / סיכום הקשר |
| `approval` | `{ messageId }` | התשובה ממתינה לאישור פעולה |
| `title` | `{ title }` | נוצרה כותרת אוטומטית |
| `error` | `{ message }` | שגיאה (כבר נשמרה גם על ההודעה) |
| `done` | `{ status: 'complete'|'stopped'|'error'|'awaiting_approval' }` | סוף הריצה — הזרם נסגר |

הריצה ממשיכה בשרת גם אם הדפדפן נסגר. `message` הסופי של כל הודעה הוא מקור האמת; `text`/`thinking` הם רק לתצוגה חיה.

## ראוטים

### `GET /api/ai/conversations?q=&cursor=`
רשימה ממוינת לפי `lastMessageAt` יורד, 40 בעמוד, רק שיחות עם `messageCount > 0`.
`q` (אופציונלי, עד 200 תווים) — חיפוש בכותרת, בשם הפותח ובטקסט ההודעות (`searchRegexSource`, לא רגיש לרישיות).
תשובה: `{ conversations: Conversation[] (עם snippet?: string כשנמצא בתוכן), nextCursor: string|null }`.
הקיבוץ לתקופות (היום/אתמול/…) נעשה בדפדפן עם `groupByPeriod` מ-`conversationList.js`.

### `POST /api/ai/conversations`
גוף: `{}` (אופציונלי `title`). יוצר שיחה ריקה (`titleSource: 'pending'`, כותרת 'שיחה חדשה'), מתעד
`conversation.create`. תשובה 201: `{ conversation }`. הממשק קורא לזה רק ברגע שליחת ההודעה הראשונה, ומיד שולח אותה.

### `GET /api/ai/conversations/[id]`
`{ conversation, messages: Message[], forks: [{ id, title, createdByName, createdAt, forkedFromMessageId }] }`.
404 `{ error: 'השיחה לא נמצאה' }`.
קריאת השיחה וזרם הצופים משחררים אטומית ריצה ללא heartbeat במשך 90 שניות, ומסמנים את תשובותיה החלקיות
כשגיאה עם אפשרות לניסיון חוזר. ריצה שהתחדשה מאז הצילום אינה משתחררת.

### `PATCH /api/ai/conversations/[id]`
גוף `{ title }` (1–120 תווים אחרי trim). `titleSource: 'manual'`, מתעד `conversation.rename` עם השם הקודם והחדש.
תשובה `{ conversation }`.

### `POST /api/ai/conversations/[id]/messages` → SSE
גוף: `{ text, attachments?: string[], model?: string, clientRequestId: string, retry?: boolean }`.
- `retry: true` — בלי `text`/`attachments`: מריץ שוב את הסוכן על ההיסטוריה הקיימת (אחרי שגיאה/עצירה).
- אחרת: `text` לא ריק (עד 100,000 תווים) או לפחות קובץ אחד; עד 5 קבצים, כולם הועלו ע"י אותו משתמש ועוד לא שויכו
  להודעה; משקל הקבצים בשיחה עד `ATTACHMENT_LIMITS.maxConversationBytes`.
שגיאות JSON (לפני פתיחת הזרם): 400 קלט; 404; 409 `{ code: 'busy', holder: { userName, startedAt } }` (תשובה אחרת
בכתיבה); 409 `{ code: 'duplicate' }` (`clientRequestId` כבר נשלח); 429 `{ code: 'quota', quota }`;
429 `{ code: 'budget' }` (תקרה חודשית); 503 `{ code: 'not_configured' }` (אין מפתח API).
סדר: הרשאה → קלט → מכסה ותקרה → `touchUserWindows` → נעילת ריצה → אם בהודעה האחרונה יש פעולות ממתינות —
נדחות אוטומטית (`decidedByName` = השולח) ונוספת הודעת `tool_results` עם `toolResultsDraft` + תוצאות הדחייה →
שמירת הודעת המשתמש ושיוך הקבצים → `message.send` ביומן → `runAgentTurn` ברקע → זרם האירועים.
בזרם: `accepted` (`userMessage` חסר ב-`retry`), ואם היו פעולות שנדחו אוטומטית — `message` להודעת ה-assistant
המעודכנת ולהודעת ה-`tool_results`, ואז אירועי הריצה.

### `POST /api/ai/conversations/[id]/actions` → SSE
גוף: `{ messageId, toolUseId, decision: 'approve'|'reject' }`. הכרעה אטומית (רק פעולה ב-`pending`; הכרעה כפולה →
409 `{ code: 'already_decided' }`). שגיאות JSON (לפני פתיחת הזרם): 400; 404 (שיחה/הודעה/פעולה);
409 `{ code: 'busy', holder }` (ריצה או ביצוע אחר בשיחה). נעילת הריצה נלקחת **לפני** ההכרעה ומוחזקת גם בזמן
הביצוע בגיטהאב — כך שהודעה חדשה (שדוחה פעולות ממתינות) לא נשלחת באמצע ביצוע. הזרם נפתח מיד אחרי ההכרעה:
`accepted` (`{ conversation }`) → ביצוע (יכול לקחת כמה שניות) → `decided`.
אישור: `executeWriteAction` → `done` + `result`, או `failed` + `{ error }`. מתעד `github.approve`/`github.reject`.
כשכל הפעולות בהודעה הוכרעו: נעילת ריצה, הודעת `tool_results` (טיוטה + תוצאות הפעולות), סטטוס ההודעה `complete`,
והסוכן ממשיך — באותו זרם. אם נשארו פעולות ממתינות: `decided` ואז `done` עם `awaiting_approval`.
לפני המשך הריצה — בדיקת מכסה/תקרה (חריגה: הפעולה עצמה כבר בוצעה, הזרם נסגר עם `error`).

### `POST /api/ai/conversations/[id]/stop`
מבקש עצירה מהריצה הפעילה (כל משתמש מורשה). `{ ok: boolean }`.

### `GET /api/ai/conversations/[id]/events?since=<ISO>` → SSE
לצופים (וגם לשולח, כגיבוי): קורא מה-DB כל שנייה. שולח `conversation` `{ conversation }` כשהשיחה השתנתה, ו-`message`
`{ message }` לכל הודעה ש-`updatedAt` שלה אחרי הסמן (כולל טקסט חלקי של תשובה בכתיבה — נשמר כל ~0.7 שניות).
נסגר אחרי 10 דקות (הדפדפן מתחבר מחדש עם `since`). הדפדפן מאחד לפי `id` + `updatedAt` (לא דורס מצב חדש בישן).

### `POST /api/ai/conversations/[id]/fork`
גוף `{ messageId, inclusive?: boolean = true }`. יוצר שיחה חדשה עם עותק ההודעות עד ההודעה (כולל/לא כולל, נצמד לסוף
תור ה-AI — `messagesToCopy`), `forkedFrom`, `forkCount++` במקור, `conversation.fork` ביומן. תשובה 201 `{ conversation }`.
עריכת הודעה שנשלחה = הסתעפות `inclusive: false` מההודעה + שליחת הנוסח החדש בשיחה החדשה.
בהעתקה בזמן אישורים נשמרות תוצאות הפעולות שכבר בוצעו; פעולות ממתינות נדחות בעותק, ולפעולה שעוד מתבצעת
במקור נשמר מצב סיום לא ידוע. ההסתעפות אינה מבצעת מחדש כתיבות שכבר הושלמו.

### `GET /api/ai/conversations/[id]/export`
קובץ Markdown להורדה (`conversationToMarkdown`), `conversation.export` ביומן.

### `POST /api/ai/attachments` (multipart: `file`)
סיווג לפי תוכן (`classifyAttachment`), מגבלות גודל, שמירה ב-GridFS, חילוץ טקסט ל-DOCX/טקסט.
תשובה 201 `{ attachment: { id, filename, kind, size, contentType } }`; 400/413 בעברית.
### `GET /api/ai/attachments/[id]`
הורדת הקובץ (כל משתמש מורשה — כל השיחות משותפות). `content-disposition: attachment` (תמונות — inline).

### `GET /api/ai/usage` → `{ quota: Quota }`
### `GET /api/ai/models` → `{ models: [{ id, label, description }], defaultModel }` — רק מודלים פעילים.
