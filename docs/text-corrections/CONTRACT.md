# חוזה מערכת תיקוני הטקסט — מקור אמת יחיד

גרסת חוזה: **corrections-contract v1** (תאריך: 2026-09-15)

הרחבה תואמת לאחור (2026-12-02): דיווחי יעד קישור `link_target`, כמפורט ב־§2.6.

מסמך זה מגדיר את שלושת החוזים של מערכת הדיווח/בדיקה/אישור של תיקוני טקסט:

| # | חוזה | צד שולח | צד מקבל | סעיף |
|---|------|---------|---------|------|
| A | קליטת דיווח | תוכנת אוצריא (Flutter) | האתר (`POST /api/reportingerrors`) | §2 |
| B | בקשת בדיקה | האתר (worker; במשיכה — השירות מושך אותה מהאתר) | שירות הבדיקה החיצוני (קוד סגור, עתידי) | §3 (משיכה: §3.7) |
| C | digest קנוני | שני הצדדים | — | §4 |

עותק של ה-fixtures לחישוב ה-digest נמצא גם בריפו התוכנה
(`test/fixtures/text_corrections/digest_fixtures.json`) — **חובה שיהיה זהה בייט-לבייט**
לקובץ `docs/text-corrections/fixtures/digest_fixtures.json` כאן. שינוי בחוזה = שינוי בשני
העותקים באותו commit-pair.

עקרונות שאינם ניתנים לשינוי:

1. **null ≠ מחרוזת ריקה.** `proposed_text: null` = לא הוצע תיקון. `proposed_text: ""` = הצעת מחיקה.
2. **שדות מדויקים לא עוברים נרמול** (לא trim, לא הסרת HTML, לא NFC, לא חיתוך). אלה השדות
   `original_line`, `original_selection`, `proposed_text`, `context_before`, `context_after`,
   `new_line`. חיתוך מותר רק ב-**דחייה** של הבקשה (413/400), לעולם לא בשקט.
3. **offsets** נספרים ביחידות **UTF-16 code units** (`unit: "utf16_code_units"`) בתוך
   `original_line`. offset לבדו לעולם אינו מספיק לאיתור — הטקסט המדויק + ההקשר הם המקור.
4. **`approved` אינו בוליאני.** ניתוב פרסום דורש `decision=approved` **וגם**
   `approval_scope=technical_and_content` **וגם** מדיניות אתר שמתירה זאת (§3.5).
5. `reason_code` הוא קוד יציב למכונה; `message` הוא לבני אדם. **אסור לנתב לפי `message`.**
6. 202/pending אינו אישור. תקלה/timeout/תשובה פגומה אינם `rejected` ואינם אישור.

---

## 1. מודל הנתונים המשותף

### 1.1 מיקום המקור (מה התוכנה יודעת)

ב-DB של התוכנה (`seforim.db`):

- `line.content` = **השורה הגולמית בקובץ המקור, בייט-לבייט** (כולל HTML), למעט:
  ‎`\r\n` → נחתך ל-`\n` בזמן הבנייה (`String.lines()`), וספרים עם קובץ הערות נלווה
  ("הערות על <שם הספר>") שבהם הערות שולבו לשורה. `line.lineIndex` = אינדקס השורה
  בקובץ, **0-based**, כולל שורות ריקות/כותרות ריקות שדולגו (האינדקס ממשיך להיספר).
- `book.sourceId → source.name` = תיקיית המקור במאגר `otzaria-library`
  (`ToratEmetToOtzaria`, `DictaToOtzaria`, `sefariaToOtzaria`, `MoreBooks`, ...).
  דיווחים על ספרים שהמייל שלהם אינו מגיע לתיבת אוצריא (למשל ספריא) אינם נכנסים למערכת
  התיקונים כלל (§1.4).
- נתיב הספר שהתוכנה מציגה: `אוצריא/<קטגוריה>/.../<שם>.txt` (`BookDetailsService`). זהו
  **נתיב יחסי לשורש הספרים**, לא נתיב Git.
- `schema_meta.db_version` = **מזהה בניית הספרייה** (`library_build_id`).

מיפוי לנתיב Git במאגר `Otzaria/otzaria-library` (ראו `CLAUDE.md` שם — `BOOK_ROOTS`):

```
<source_folder>/ספרים/אוצריא/<rest>                      (רוב המקורות)
DictaToOtzaria/ערוך/ספרים/אוצריא/<rest>                  (DictaToOtzaria)
```
דיווח שאינו זכאי למערכת (§1.4) לא מגיע לשלב המיפוי כלל.
כאשר `<rest>` = `file_path` בלי הקידומת `אוצריא/`. שורש מאוחר יותר ברשימה דורס
מוקדם יותר באריזה — לכן **קיום הקובץ בנתיב המשוער חייב להיבדק מול הריפו**, ואם
הקובץ קיים ביותר משורש אחד → `source_ambiguous` → ידני. המיפוי הזה הוא **רמז** בלבד
(§1.2 של ה-resolver באתר), לעולם לא אמת.

### 1.2 מילון ההחלטות (משותף לשירות, לאתר ולממשק)

| `decision` | משמעות |
|---|---|
| `approved` | השינוי אושר ברמה שב-`approval_scope` |
| `rejected` | דחייה **מהותית** של התוכן (לא כשל טכני) |
| `needs_review` | נדרשת הכרעה אנושית |
| `conflict` | המקור השתנה / התנגשות עם שינוי אחר |
| `already_fixed` | השינוי כבר קיים במקור (**האתר מאמת מקומית לפני סגירה**) |

| `approval_scope` | משמעות |
|---|---|
| `technical_only` | המקור אותר והשינוי ישים טכנית. **אינו** אישור נכונות. → מתנדב |
| `technical_and_content` | גם נכונות התוכן אושרה. → פרסום אוטומטי **רק** אם המדיניות מתירה |

`processing_status`: `completed` \| `pending` \| `failed`.

`reason_code` — קודים מוסכמים (השירות רשאי להוסיף קודים בקידומת `svc_`; קוד לא מוכר
מנותב כ-`needs_review`):

```
ok                       source_not_found         source_ambiguous
selection_not_found      selection_ambiguous      source_changed
proposal_identical       proposal_invalid         content_doubtful
content_wrong            structural_change        out_of_scope
service_capacity         unsupported_capability   manual_required
```

### 1.3 סוגי דיווח

| `report_kind` | תיאור |
|---|---|
| `free_text` | דיווח חופשי (גם בלי טקסט מסומן, בלי מקור מדויק). זהו גם הסוג המשתמע של לקוחות ישנים. |
| `text_correction` | הצעת תיקון מובנית: שורה מקורית + בחירה + הצעה. |
| `link_target` | דיווח מובנה על קישור: נתוני הקישור שנלכדו, סוג הבעיה (`link_problem`, §2.6.1) ויעד מוצע. נשמר ונשלח לצוות אוצריא לבדיקת מאגר תיקוני הקישורים; אינו תיקון טקסט. |

---

### 1.4 זכאות למערכת התיקונים — המייל מגיע לאוצריא

הכללים להלן מתארים `free_text` ו־`text_correction`. עבור `link_target` הנמען הוא
**אוצריא בלבד**, גם כשהטקסט הגיע מספריא או ממקור אחר. `source_folder` נשאר מקור
הספר האמיתי. הדיווח נשמר ב־`email_only` לצורך בדיקה במאגר תיקוני הקישורים (§2.6),
ואינו נשלח לשירות בדיקת הטקסט או למפרסם תיקוני הטקסט.

- **כלל אחד:** דיווח נכנס למערכת התיקונים רק אם מייל ההתראה שלו מגיע לתיבת אוצריא (כנמען
  ראשי או בעותק), לפי ניתוב המייל הקיים (`getEmailRecipients` → `reachesOtzariaInbox`),
  ולפי אותו ערך `source_folder` שהמייל מנותב לפיו.
- היום: `source_folder` שמכיל `sefaria` (תת-מחרוזת, בלי תלות ברישיות) → המייל לספריא
  (+ עותק לתא שמע) ולא לאוצריא → **לא זכאי**. כל השאר → **זכאי**: מקור עם מייל משלו — המייל
  לאוצריא + עותק למקור; בלי תיקייה / ברירת מחדל — לאוצריא בלבד.
- דיווח לא זכאי נשמר (כולל כללי idempotency/409) ונשלח במייל בדיוק כמו קודם, במצב
  `email_only`: לא תור ידני, לא שירות הבדיקה, ולעולם לא מתפרסם. דיווח v2 עם `correction`
  ממקור כזה **אינו נדחה** — נשמר כ-`email_only`.
- דיווח זכאי נשלח במייל כרגיל (גם למקור, אם יש לו מייל) ובמקביל נכנס למערכת.
- **התוכנה** אינה מציעה את מסלול "הצעת תיקון" לספרים שאינם זכאים (אותו כלל: `source_folder`
  מכיל `sefaria`, בלי תלות ברישיות) — שם יש רק דיווח חופשי. ההכרעה המחייבת היא תמיד של השרת.

## 2. חוזה A — תוכנה → אתר: `POST https://otzaria.org/api/reportingerrors`

### 2.1 תאימות לאחור (חובה)

- הנתיב, `Content-Type: application/json`, ו-**HTTP 200 להצלחה** נשארים כפי שהם.
- לקוח ישן שולח בדיוק את השדות של `DirectErrorReport.toApiPayload()` הקיים
  (`report_id, sender_email, subject, book_title, current_ref, line_number, selected_text,
  error_details, context_text, file_path, source_folder, library_version, created_at`).
  לקוח כזה = `schema_version` חסר = **1** = `report_kind: free_text`. **שום שדה חסר לא
  מומצא.**
- `line_number` הישן הוא `lineIndex + 1`? **לא מובטח.** בלקוח ישן הוא נשמר כפי שהוא
  ומשמש רק לתצוגה. לקוח חדש שולח גם `location.line_index` (0-based מ-DB) — זה השדה
  המחייב לאיתור.
- ה-**מייל הוא התראה בלבד**: השרת מחזיר 200 עם `success:true` גם כש-SMTP חסר/נכשל,
  ומציין `email_sent:false`. (שינוי מההתנהגות הישנה שהחזירה 500 — לקוח ישן שרואה 200
  מסיר מהתור, וזה נכון: הדיווח נשמר.)
- לקוח ישן ממשיך לקבל `duplicate:true` כאשר תוכן זהה כבר נשלח לנמעני המייל.

### 2.2 גוף הבקשה — `schema_version: 2`

```jsonc
{
  "schema_version": 2,
  "report_id": "1757890000000000-abc123",        // client_report_id יציב (UUID/timestamp+hash), נוצר בתוכנה
  "report_kind": "text_correction",              // או "free_text"; "link_target" לפי §2.6
  "content_digest": "<sha256 hex>",              // §4.2 — השרת מחשב מחדש ומשווה

  // ---- השדות הישנים (נשארים, לתאימות ולמייל) ----
  "sender_email": "user@example.com",            // כפי שהיום (לא חובה; ריק → unknown)
  "subject": "דיווח על טעות: בראשית",
  "book_title": "בראשית",
  "current_ref": "בראשית א",
  "line_number": 3,
  "selected_text": "בראשית ברא",                 // צילום תצוגה: מה שהמשתמש ראה (מנוקה מ-HTML) — לא מקור
  "error_details": "חסר ניקוד",                  // הסבר המשתמש (חופשי)
  "context_text": "(א) בראשית ברא אלהים את",     // הקשר לתצוגה (מנוקה)
  "file_path": "אוצריא/תנך/תורה/בראשית.txt",
  "source_folder": "ToratEmetToOtzaria",
  "library_version": "27",
  "created_at": "2026-09-15T10:00:00.000Z",

  // ---- חדש ----
  "location": {
    "line_index": 2,                             // 0-based, מ-line.lineIndex. null אם לא ידוע
    "book_id": 1,                                // book.id ב-DB — משמעותי רק יחד עם library_build_id
    "library_build_id": "27",                    // schema_meta.db_version; null אם לא נקרא
    "he_ref": "בראשית א"                          // line.heRef אם קיים
  },
  "source_hint": {
    "source_folder": "ToratEmetToOtzaria",
    "library_relative_path": "אוצריא/תנך/תורה/בראשית.txt",
    "repo_path": null                            // רק אם ידוע בוודאות; בדרך כלל null
  },
  "client": { "app_version": "0.9.98", "platform": "windows" },

  // רק ב-text_correction:
  "correction": {
    "original_line": "(א) <big>בְּ</big>רֵאשִׁ֖ית בָּרָ֣א אֱלֹהִ֑ים",   // line.content הגולמי, בלתי משתנה
    "original_selection": "אֱלֹהִ֑ים",            // תת-מחרוזת מדויקת של original_line; null = כל השורה
    "selection_offset": { "unit": "utf16_code_units", "start": 30, "end": 39 }, // בתוך original_line; null אם original_selection=null
    "proposed_text": "אֱלֹקִ֑ים",                 // null = לא הוצע; "" = מחיקת הבחירה
    "context_before": "(א) <big>בְּ</big>רֵאשִׁ֖ית בָּרָ֣א ",  // original_line[0:start] (מדויק)
    "context_after": ""                          // original_line[end:] (מדויק)
  }
}
```

כללי ולידציה בשרת (400 = לקוח חדש בלבד; לקוח ישן לא שולח את השדות):

- `schema_version` ∈ {חסר, 1, 2}. אחרת → `400 unsupported_schema_version`.
- ב-`text_correction`: `original_line` חובה; אם `original_selection` אינו null אז
  `selection_offset` חובה ו-`original_line.substring(start,end) === original_selection`
  ו-`context_before + original_selection + context_after === original_line`. אחרת 400.
- `proposed_text` שווה ל-`original_selection` (או ל-`original_line` כשהבחירה null) →
  `400 proposal_identical` (הצעה ריקה ממשמעות — התוכנה גם חוסמת זאת לפני שליחה).
- תקרות: `original_line` ≤ 20,000 code units, `proposed_text` ≤ 20,000, גוף ≤ 256KB
  (= 262,144 בתי UTF-8 של הגוף המדויק). חריגה בשדה מדויק או בגוף → 413/400, **לא חיתוך**.
- שדות תצוגה (`error_details`, `selected_text`, `context_text`, `book_title`, `current_ref`,
  `subject` וכו') **אינם נדחים על אורך**: השרת בודק טיפוס בלבד, וה-digest מחושב על הערכים
  כפי שהתקבלו. לתצוגה ולמייל הם נשמרים מקוצצים כמו בלקוח v1. (בלוק ה-fallback של §2.5
  מאריך את `error_details` עד כ-40K, ולכן אסור לדחות עליו.)
- כש-`original_selection` הוא null: `selection_offset` הוא null ו-`context_before`/`context_after`
  נשלחים כ-`""`. השרת מתעלם מהם במקרה זה.
- `proposed_text` שמכיל ירידת שורה נקלט ומנותב לידני (`structural_change`), לא נדחה.
- surrogate בודד: בשדות המדויקים התוכנה חוסמת לפני שליחה; בשדות החופשיים (`selected_text`,
  `error_details`, `context_text`) התוכנה מחליפה ב-U+FFFD לפני חישוב ה-digest. לקוח v1 שלא
  עשה זאת — השרת מחליף (`toWellFormed`) לפני החישוב, ולא דוחה.
- `content_digest` אם נשלח: השרת מחשב לפי §4.2; אי-התאמה → `400 digest_mismatch`.

### 2.3 תשובות

| מצב | HTTP | גוף |
|---|---|---|
| נקלט (חדש) | 200 | `{"success":true,"accepted":true,"reportId":"…","savedToDatabase":true,"correction_supported":true,"email_sent":bool,"duplicate":bool,"message":"הדיווח נקלט"}` |
| אותו `report_id` + אותו `content_digest` | 200 | כנ"ל + `"idempotent_replay":true` (אין רשומה כפולה) |
| אותו `report_id` + digest שונה (**v2 בלבד**) | 409 | `{"success":false,"error":"report_id_conflict","reportId":"…"}` |
| לקוח v1 (בלי `content_digest`) + אותו `report_id` + תוכן שונה | 200 | upsert כמו באתר הישן (רק על דיווח v1 פתוח; דיווח v2 לא נדרס). לעולם לא 409 — לקוחות ישנים מסווגים 409 כזמני ונתקעים |
| JSON פגום / ולידציה | 400 | `{"success":false,"error":"<reason_code>","reportId":null}` |
| גוף גדול | 413 | `{"success":false,"error":"body_too_large"}` |
| rate limit | 429 | `{"success":false,"error":"Too many requests"}` |
| כשל DB | 500 | `{"success":false,"savedToDatabase":false,...}` (**לא** מוצג כהצלחה) |
| קליטה כבויה (מתג `intakeEnabled` במסך הניהול) | 503 | `{"success":false,"error":"intake_disabled"}` — זמני |
| שבת/יו"ט (חסימת ה-proxy, לפני הראוט) | 503 | `{"error":"shabbat","message":"…","retryAt":"<ISO UTC>"}` + `Retry-After` — זמני; לנסות שוב בצאת השבת/החג (`retryAt`) |

`message` בתשובה מנוסח כ-"נקלט", לעולם לא "אושר".

### 2.4 התנהגות התוכנה מול התשובה

- 200 → "הדיווח נקלט". אם חסר `correction_supported:true` בתשובה ל-`text_correction`
  (אתר ישן): ההצעה **לא אובדת** — ה-payload נשמר בהיסטוריית הנשלחים עם דגל
  `serverAcceptedCorrection=false`, והמשתמש מקבל הודעה ברורה שהאתר אינו תומך עדיין
  בתיקון מובנה (ההצעה נכללה ב-`error_details` כטקסט — ראו 2.5 — ולכן הגיעה כטקסט חופשי).
- 409 → כשל **קבוע**: אין ניסיון חוזר אוטומטי. דיווח שכבר ישב בתור מקבל `report_id` חדש
  ונשאר בתור כ"ידני" — שליחה ביוזמת המשתמש היא הגשה חדשה. דיווח חדש מהדיאלוג אינו נכנס לתור.
- 400/413/422 → קבוע. 408/429/5xx (כולל 503 `intake_disabled`)/timeout/רשת → זמני (תור).
- כשל קבוע בשליחה אוטומטית מהתור: הדיווח יוצא מהתור אך נרשם בהיסטוריה עם סיבת הדחייה
  (`rejectionReason`) — לא נמחק בשקט.
- התוכנה בודקת את גודל הגוף המדויק מול 262,144 בתים לפני שליחה; בחריגה הדיאלוג נשאר פתוח.
- שדות חדשים חייבים לעבור **בכל המסלולים**: תור אופליין (Hive), גיבוי/שחזור, ייצוא
  סקריפט שליחה (bat/sh), ייבוא.

### 2.5 fallback של תיקוני טקסט לאתר ישן (חובה בלקוח החדש)

לקוח חדש תמיד ממלא גם את `error_details` כך שיכיל בסופו בלוק טקסטואלי קריא:

```
--- הצעת תיקון ---
מקור: <original_selection או original_line>
מוצע: <proposed_text | "(מחיקה)" | "(ללא הצעה)">
```
כך אתר ישן (שמתעלם מ-`correction`) עדיין מקבל את ההצעה במייל. האתר החדש מציג את
`correction` המובנה ואינו תלוי בבלוק הזה.

### 2.6 דיווחי יעד קישור — קליטה ובדיקה במאגר הקישורים

יש לפרוס את הרחבת השרת **לפני** שחרור הלקוח שתומך בה. דיווח מסוג זה חייב
`schema_version: 2`, `report_kind: "link_target"`, אובייקט `link_context` ושדה
`proposed_target` לא ריק (עד 2,000 יחידות UTF-16). ההצעה היא טקסט אנושי; השרת אינו
טוען שהיא מראה מקום קנוני או יעד מאומת. `correction` אסור בסוג זה. שדות יעד קישור
אסורים בסוגי הדיווח האחרים.

העותק המחייב לדוגמה נמצא ב־`fixtures/link_target_report_schema2.json`, וזהה
בייט־לבייט ל־`packages/otzaria_report_contract/test/fixtures/link_target_report_schema2.json`
בתוכנה. שני הצדדים מאמתים את גוף הבקשה, את `digestInput`, את `canonical` ואת `sha256`.

`link_context.version = 1` ומכיל:

| שדה | משמעות |
|---|---|
| `line_index_base: 1` | `sourceLines.first/last` ו־`targetLines.first/last` הם מספרי שורה החל מ־1, כולל הקצוות. `location.line_index` נשאר 0-based וחייב להתאים לתחילת המקור. |
| `sourceBook` | `id`, `title`, `source`, `categoryId`, `versionTitle`, `fileType`, `filePath`, `externalLibraryId`. `source` הוא namespace הספר באפליקציה (`o`, `u`, `d:...`), ולא תיקיית מקור הטקסט. |
| `sourceReference`, `sourceText`, `readerReference`, `linkedText` | מראה מקום, טקסט המקור הגולמי כפי שנשמר, הקשר קורא וקישור מוצג. נתונים שאינם זמינים עשויים להיות `null`; כותרת קישור מוצגת אינה בהכרח ציטוט מילולי. |
| `targetBook`, `targetLines` | זהות ונתיב ספר היעד, מספרי שורות ומראי מקום `heRef`/`heRefEnd`, כפי שהיו בספרייה שדווחה. `targetBook.path` הוא locator לא ריק של האפליקציה ועשוי להיות שם ספר בלבד; הוא אינו בהכרח נתיב קובץ. `targetBook.sourceFolder` (רשות, עד 200, הרחבה 2026-12-30) הוא תיקיית מקור הטקסט של ספר היעד, באותה משמעות של `source_folder` של המקור; לקוח ישן אינו שולח אותו. |
| `connectionType` | סוג הקישור בפועל. מנגנון התיקונים ב־SeforimLibrary מטפל ב־`LINKER`; סוגים אחרים דורשים טיפול אצל יוצר הקישורים המתאים. |
| `anchor` | `start`, `end`, `label`, `offsetsAreRaw`, וכל `spans` הידועים. `unit` תמיד `utf16_code_units`; `coordinate_space` הוא `raw_text` או `visible_text_with_notes`, בהתאם ל־`offsetsAreRaw`. |
| `targetAnchor`, `legacySpan` | הראשון במרחב `visible_text_with_notes` של היעד, והשני במרחב `raw_text`; היחידות מפורשות גם כשאין offset. |
| `selectedAnchorIndex` | אינדקס ב־`anchor.spans` רק אם המופע המסוים ידוע. הלקוח הנוכחי שולח `null`: הוא אינו מניח שהעוגן הראשון הוא זה שהמשתמש התכוון אליו. |

קצוות עוגן הם חצי־פתוחים (`end` אינו כלול). תחילה וסוף יכולים להיות `null` כשאינם
זמינים; סוף אינו יכול להקדים התחלה. מספרי שורה חיוביים ו־offsets לא־שליליים חייבים
להיות safe integers. לכל ספר כותרת לא ריקה. עד 256 spans, עד 100,000 יחידות UTF-16
ב־`sourceText`, והגוף כולו מוגבל ל־256 KiB. אובייקטי ההקשר משתמשים ברשימות מפתחות
סגורות. נתון פסול או גדול מדי נדחה: ההקשר והיעד המוצע **אינם נחתכים או מנורמלים**.
עוגן ב־`visible_text_with_notes` אינו נבדק מול אורך `sourceText`, מפני שהערות מורחבות
עשויות להיות מוצגות בלי להיכלל בשדה הגולמי הזה.

השרת שומר את הנתונים כ־`ErrorReport.linkContext` ו־`proposedTarget`, ואת המקור האמיתי
ב־`sourceFolder`. הוא שולח לאוצריא את ההצעה ואת מלוא ההקשר המובנה, עם escaping
ב־HTML. **קישור של ספריא** (`linkBelongsToSefaria` ב־`src/lib/corrections/link-target.js`) נשלח
לספריא בלבד, בלי עותק לאוצריא, במייל קריא לספריא (מראי מקום ספריא, קישורים
ל־sefaria.org, סוג הבעיה, היעד המוצע והסבר המדווח; בלי מזהים פנימיים, מספרי שורות ו־JSON).
קישור של ספריא = סוג הבעיה אינו `missing_link`, שני הספרים ב־namespace `o`, `source_folder`
ו־`targetBook.sourceFolder` מכילים `sefaria`, ו־`connectionType` הוא אחד מהסוגים שהייצוא של ספריא כותב בין ספרי ספריא: `COMMENTARY`,
`SUPER_COMMENTARY`, `TARGUM`, `REFERENCE`, `MIDRASH`, `OTHER`, `QUOTATION`, `MESORAT_HASHAS`,
`EIN_MISHPAT`, `MISHNAH_IN_TALMUD`, `SIFREI_MITZVOT`, `ESSAY`, `ALLUSION`, `LITURGY`, `ELUCIDATION`,
`EXPLICATION`, `LAW`, `SUMMARY`. נשארים אצל אוצריא בלבד: `LINKER` (המקשר שלנו), `RELATED` (רובו טור/שולחן
ערוך וסעיפים מקבילים שלנו), `FOOTNOTES` (ההערות שלנו), `SOURCE` (מראה של קישור הפוך שסוגו האמיתי אינו
ידוע) וכל סוג לא מוכר. בספרייה v44, מול ייצוא ספריא שממנו נבנתה, לכל היותר 2.7% מהקישורים מהסוגים
הנשלחים בין שני ספרי ספריא הם שלנו. הדיווח המלא נשמר במסד של האתר כ־`email_only`.
דיווח בלי `targetBook.sourceFolder` (לקוח ישן) נשאר אצל אוצריא בלבד. מפתח מניעת כפילות המייל נגזר מ־`content_digest` שחישב השרת לפני קיצור שדות התצוגה.
אותו קישור שדווח שוב בגרסת ספרייה אחרת נשלח לבדיקה מול ה־artifact של אותה גרסה.
הדיווח נמצא ב־`email_only`, והאירוע `report_received`
מציין `link_target_review`. הוא אינו נכנס לרשימת תיקוני הטקסט, לשירות הבדיקה או
למפרסם. גם ניסיון להשתמש בפעולות אישור/עריכה/פתיחה מחדש של תיקוני הטקסט נחסם לפי סוג
הדיווח, בלי להסתמך רק על מצבו.

רק דיווח שנשמר עם סוגו והנתונים המובנים מקבל `link_target_supported: true`. ניסיון
חוזר עם אותו מזהה מחייב digest זהה והקשר והצעה שמורים תואמים. רשומה ישנה בלי digest,
או רשומה שחסר בה ההקשר, אינה מספקת הוכחה: מוחזר 409. תשובת 200 משרת ישן בלי ה־ACK
הזה **אינה הצלחה לדיווח קישור**, ואין fallback לדיווח חופשי שהיה עלול להגיע למקור
הספר. כשל SMTP עדיין מחזיר אישור שמירה עם `email_sent: false`; האישור אינו אישור
נכונות התיקון, שליחת מייל או הכללה בבניית ספרייה.

#### 2.6.1 סוג הבעיה — `link_problem` (רשות)

| ערך | משמעות | `proposed_target` |
|---|---|---|
| חסר, `null` או `"target"` | הדיווח המקורי: הקישור קיים, והמדווח מציע יעד מדויק. | חובה, לא ריק (כמו קודם) |
| `"not_a_link"` | זה לא קישור: יש להסיר את הקישור. | רשות (חסר, `null` או מחרוזת עד 2,000) |
| `"wrong_target"` | הקישור לא נכון, והמדווח אולי לא יודע מה היעד הנכון. | רשות (חסר, `null` או מחרוזת עד 2,000) |
| `"missing_link"` | קישור חסר: אין קישור במקום שהמדווח סימן. `link_context` אחר — ראו למטה. | רשות (חסר, `null` או מחרוזת עד 2,000) |

- ערך אחר (גם רישיות שונה, רווח או טיפוס אחר) → `400 invalid_link_problem`. `proposed_target`
  שאינו מחרוזת → `400 invalid_proposed_target`; ארוך מ־2,000 → `413 proposed_target_too_long`.
  השדה אסור בסוגי דיווח אחרים (`400 link_target_fields_not_allowed`).
- דיווח בלי השדה, או עם `"target"`, זהה בייט־לבייט לדיווח שלפני ההרחבה: אותו `content_digest`
  (§4.2), אותה רשומה שמורה ואותה תשובה. השרת שומר `ErrorReport.linkProblem` רק לערך שאינו `"target"`.
- תשובת 200 לדיווח עם סוג בעיה שאינו `"target"` כוללת גם `link_problem_supported: true`.
  הלקוח שולח סוג כזה ומסמן אותו כנשלח רק כשהדגל הזה מופיע. שרת ישן דוחה דיווח כזה
  (`digest_mismatch` או `proposed_target_required`), ולכן לעולם לא "נקלט" בשקט בלי הסוג.
- ניסיון חוזר עם אותו `report_id` וסוג בעיה אחר → `409 report_id_conflict`, גם מול רשומה ישנה בלי השדה.
- הניתוב, מצב `email_only`, האירוע `link_target_review` והחסימות מול שירות הבדיקה, המפרסם ורשימת
  המתנדבים — בדיוק כמו בכל `link_target`. המייל ומסך הניהול מציגים את סוג הבעיה בעברית,
  ו"לא צוין" כשאין יעד מוצע.

**`link_context` של `"missing_link"`** (`version: 1`, רשימת מפתחות סגורה): אין קישור קיים, ולכן אין בו
אף שדה של יעד או של קישור (`targetBook`, `targetLines`, `connectionType`, `anchor`, `targetAnchor`,
`legacySpan`, `selectedAnchorIndex`, `linkedText`). שדה כזה, או חסר חובה → `400 invalid_missing_link_context`.

| שדה | |
|---|---|
| `line_index_base: 1`, `sourceBook`, `sourceLines` | חובה, בדיוק כמו בדיווח על קישור קיים (כולל ההתאמה ל־`location`). |
| `sourceReference`, `sourceText`, `readerReference` | רשות, כמו בדיווח על קישור קיים. |
| `selectedText` | חובה: הטקסט שהמדווח סימן, לא ריק, עד 20,000 יחידות UTF-16. |
| `selection` | רשות (חסר או `null`): `{start, end, unit: "utf16_code_units", coordinate_space: "visible_text_with_notes"}` של הסימון בטקסט המוצג של המקור; `start`/`end` עשויים להיות `null`. |

דיווח קישור חסר נשלח תמיד לצוות אוצריא, גם בספר שהטקסט שלו מספריא, כמו כל `link_target`.

הדוגמאות המחייבות: `fixtures/link_problem_reports_schema2.json` (גוף, `digestInput`, `canonical`,
`sha256` לכל מקרה). הקובץ יועתק בייט־לבייט לחבילת החוזה בתוכנה.

**תהליך הטיפול:** מתחזק מאתר את ה־artifact והספרייה התואמים לגרסה המדווחת, מכריע איזה
מופע דווח ומאמת את היעד המבוקש. לאחר מכן הוא מוסיף החלטה נבדקת ל־
`generator/sefariasqlite/src/jvmMain/resources/linker/approved-target-corrections.v1.json` ב־SeforimLibrary
לפי התיעוד באותו מאגר. אין להעתיק offset של טקסט מוצג או hash של טקסט האפליקציה
לכלל אוטומטי: המפיק והיבואן עשויים לשחזר הערות או להסוות טקסט. החלטת המאגר משתמשת
ב־BookKey, ב־hash וב־span המדויקים של קלט הלינקר, עם היעד הקודם והיעד המאומת החדש.
היבואן מחיל החלטה רק לאחר אימות מחודש בכל בנייה, ומשאיר אי־התאמות לבדיקה בדוח הבנייה.

---

## 3. חוזה B — אתר → שירות הבדיקה החיצוני

השירות הוא **קוד סגור עתידי**. כאן מוגדר רק הממשק. סודות וכתובת: **בצד השרת של האתר
בלבד** (`CORRECTIONS_VERIFY_URL`, `CORRECTIONS_VERIFY_SECRET`). הדפדפן והתוכנה לעולם
לא פונים אליו.

שני אופני העברה (`CORRECTIONS_VERIFY_TRANSPORT`): **`push`** (ברירת המחדל, §3.1–3.6) — האתר פונה
לשירות; **`pull`** (§3.7) — השירות מושך משימות מהאתר. גופי הבקשה והתשובה, האימות והניתוב זהים
בשניהם. בשניהם דיווח שהמקור שלו לא אותר אינו נשלח לשירות (ידני), וגם לא דיווח שהתיקון שלו כבר הוחל בוודאות —
נסגר באתר כ-`closed_already_fixed`, והמדווח מקבל את אותה הודעה כמו בסגירת מתנדב. "בוודאות" = כל התנאים:
בשורה המדווחת נמצאת בדיוק השורה המלאה המוצעת; השורה המקורית אינה מופיעה בשום מקום בקובץ; השורה המוצעת אינה
ריקה, כותרת או תגיות בלבד, ויש בה ≥15 תווים נראים; והיא מופיעה בקובץ פעם אחת בלבד. אחרת — ידני כמו קודם.

### 3.1 בקשה — `POST {CORRECTIONS_VERIFY_URL}/v1/verify`

כותרות: `Authorization: Bearer <secret>`, `Content-Type: application/json`,
`X-Request-Id: <request_id>`, `X-Api-Version: 1`.

```jsonc
{
  "api_version": "1",
  "request_id": "req_…",                 // יציב לכל *פעולת בדיקה*; זהה בניסיון חוזר; חדש כשההצעה/הפעולה משתנות
  "report_id": "<מזהה הדיווח באתר>",
  "client_report_id": "<report_id של התוכנה>",
  "proposal_revision": 1,                // גרסת ההצעה שנבדקת
  "workflow_generation": 3,              // fencing: תשובה עם generation ישן נשמרת לתיעוד בלבד
  "requested_review_scope": "technical_only" | "technical_and_content",
  "report": {
    "kind": "text_correction",
    "book_title": "…", "current_ref": "…", "he_ref": "…",
    "source_folder": "…", "library_build_id": "27",
    "user_explanation": "…",             // error_details
    "display_text": "…"                  // selected_text (צילום תצוגה)
  },
  "proposal": {
    "original_line": "…", "original_selection": "…" | null,
    "selection_offset": {…} | null, "proposed_text": "…" | "" | null,
    "context_before": "…", "context_after": "…"
  },
  "source": {                            // null אם ה-resolver באתר לא איתר מקור
    "repo": "Otzaria/otzaria-library", "ref": "main",
    "commit_sha": "<40 hex>", "path": "ToratEmetToOtzaria/ספרים/אוצריא/…txt",
    "blob_sha": "<40 hex>", "line_index": 2,
    "current_line": "…",                 // השורה כפי שהיא כעת במקור
    "match": "exact" | "unique_normalized" | "none" | "ambiguous"
    // unique_normalized + status relocated: השורה אותרה לפי התוכן בלי תגיות (ראו "איתור מקור" ב-OPERATIONS) — current_line
    // נושאת את התגיות שבקובץ, וה-diff נבנה ממנה ומהשינוי המוחל עליה (ולא מ-original_line של המשתמש)
  },
  "change": { "change_id": "chg_…", "change_digest": "<sha256>" } | null,  // אם כבר נבנתה חבילה
  "diff": {                              // null: אין הצעה (proposed_text=null), אין מקור שאותר בוודאות, או אין הקשר
    "format": "unified",
    "context_lines": 3,                  // קבוע DIFF_CONTEXT_LINES באתר (3; "הרחב הקשר" עד 50)
    "unified": "--- a/<path>\n+++ b/<path>\n@@ -1,4 +1,4 @@\n <h1>…</h1>\n \n-<current_line>\n+<new_line>\n סוף\n",
    "hunk": {
      "start_line": 1,                   // 1-based: השורה הראשונה ב-hunk
      "line_number": 3,                  // 1-based: השורה שמשתנה (= source.line_index + 1)
      "before": ["<h1>…</h1>", ""],      // שורות ההקשר שלפני, עד context_lines (פחות בתחילת הקובץ)
      "removed": ["<current_line>"],
      "added": ["<new_line>"],           // תמיד שורה אחת; "" = השורה נשארת בקובץ, ריקה
      "after": ["סוף"],                  // שורות ההקשר שאחרי (פחות בסוף הקובץ)
      "line_ending": "crlf" | "lf" | "cr" | "none"   // סיומת השורה שמשתנה; הקומיט שומר אותה כמו שהיא
    }
  } | null
}
```

**`diff` — השינוי כפי שייכתב לקובץ (לתצוגה ולעיון בלבד):**
- נגזר מ**אותו blob** (`source.blob_sha`) ומאותה שורה שמהם נגזר `change_digest` (§4.1):
  `removed[0]` = `source.current_line`, `added[0]` = `new_line` (אחרי הסרת BOM שהגיע מה-DB בשורה הראשונה).
- **אינו חלק מ-`change_digest`** ואינו משנה אותו. השירות לא משתמש בו כמקור אמת לשינוי: `change` בתשובה
  (§3.2) נבנה מ-`source` ומההצעה, כמו קודם.
- השורות מדויקות בבייט — בלי trim ובלי נרמול — **בלי** סיומת השורה: ה-CR של CRLF (וכל LF/CR) אינו חלק
  מתוכן השורה, והסוג מדווח ב-`line_ending` של השורה שמשתנה. ה-BOM של הקובץ אינו חלק משום שורה.
- `unified` בפורמט של `git diff`: כותרות `--- a/<path>` / `+++ b/<path>` עם הנתיב גולמי (UTF-8, בלי
  quoting), כותרת `@@ -s,n +s,n @@` (בלי `,n` כש-n=1), שורות מופרדות ב-LF ונגמרות ב-LF, וסימון
  `\ No newline at end of file` אחרי שורה שהיא האחרונה בקובץ ואין אחריה סיומת.
- `null` כש-`proposed_text` הוא `null`, כש-`source` אינו `exact`/`relocated`, או כשאין הקשר זמין
  (מקור שנשמר לפני שהשדה נוסף). שירות חייב לעבוד גם כש-`diff` הוא `null`.

### 3.2 תשובה מיידית — 200

```jsonc
{
  "api_version": "1",
  "request_id": "req_…",                 // חובה, זהה לבקשה
  "report_id": "…", "proposal_revision": 1, "workflow_generation": 3,
  "decision_id": "dec_…",                // ייחודי לכל החלטה
  "processing_status": "completed",
  "decision": "approved",
  "approval_scope": "technical_only",    // חובה כש-decision=approved; אחרת null
  "reason_code": "ok",
  "message": "הסבר לבני אדם",
  "change": {                            // חובה כש-decision=approved או already_fixed; אחרת null
    "change_id": "chg_…",
    "change_digest": "<sha256 לפי §4.1>",
    "target": { "repo": "Otzaria/otzaria-library", "path": "…", "line_index": 2 },
    "base": { "commit_sha": "<40 hex>", "blob_sha": "<40 hex>" },   // בסיס המקור שנבדק
    "original_line": "…", "new_line": "…"
  },
  "candidates": [ { "path": "…", "line_index": 5, "line": "…" } ],   // אופציונלי, ב-needs_review/source_ambiguous
  "retry_after_seconds": null
}
```

### 3.3 תשובה אסינכרונית — 202

```jsonc
{ "api_version":"1", "request_id":"req_…", "processing_status":"pending",
  "job_id":"job_…", "poll_after_seconds": 30 }
```
האתר מבצע polling ב-`GET {CORRECTIONS_VERIFY_URL}/v1/verify/{job_id}` (אותה כתובת
בסיס מההגדרה — **לעולם לא כתובת שהוחזרה בתשובה**), עם תקרת זמן כוללת
(`VERIFY_MAX_TOTAL_SECONDS`, קבוע באתר). מיצוי → ידני. 202 אינו אישור.

### 3.4 אימות התשובה באתר (כל סעיף = חובה, כשל = **ידני**, לא retry)

1. JSON תקין, `api_version` נתמך.
2. `request_id`, `report_id`, `proposal_revision` תואמים לבקשה. אחרת `response_mismatch`.
3. `workflow_generation` שווה ל-generation הנוכחי של הדיווח. ישן → נשמר ב-`history`
   בלבד, **לא מקדם מצב**.
4. `decision` ∈ המילון; `approved` ⇒ `approval_scope` ∈ {`technical_only`,
   `technical_and_content`} ו-`change` קיים ו-`change_digest` שווה לחישוב מקומי לפי §4.1
   על `change` שהוחזר. אי-התאמה → `invalid_response` → ידני.
5. `change.new_line` ≠ הצעה שנשלחה? → נוצרת **הצעה חדשה (revision+1)** מאת השירות;
   האישור מתייחס אליה, לא להצעת המשתמש; ניתוב: ידני (אלא אם המדיניות מתירה
   ואז נדרש סבב אימות מלא על הגרסה החדשה — ברירת המחדל: ידני).
6. `approval_scope=technical_and_content` כאשר `CORRECTIONS_VERIFY_AUTHORITY`
   באתר הוא `technical_only` → **מדורג ל-technical_only** ונרשם `authority_exceeded`.
7. `already_fixed` → האתר מאמת מקומית ש-`new_line` הוא **בדיוק** תוכן השורה
   `line_index` בקובץ `path` ב-`base.commit_sha`/ראש הענף הנוכחי. אחרת ידני.

### 3.5 ניתוב לאחר תשובה תקינה

```
approved + technical_only                → manual queue (needs_content_review)
approved + technical_and_content         → publish  אם: authority=technical_and_content
                                             && auto_publish_enabled && requested_scope היה technical_and_content
                                             && generation תואם && אין claim ידני פעיל && אין מצב סופי
                                             && change_digest תואם && מקור אומת מחדש לפני הפרסום
                                           אחרת → manual queue
needs_review / conflict                  → manual queue (עם candidates/message)
already_fixed (אומת מקומית בכלל המחמיר)   → closed_already_fixed, בלי קומיט (already-applied.js, מול HEAD)
already_fixed (לא אומת)                  → manual queue
rejected + authority מתירה דחייה אוטומטית → closed_rejected (reason_code נשמר)
rejected אחרת                            → manual queue (manual_reject_review)
```

### 3.6 סיווג תקלות (מסווג מרכזי אחד: `classifyVerifyFailure`)

| סיווג | מקרים | פעולה |
|---|---|---|
| `transient` | timeout; ECONNRESET/ECONNREFUSED/EAI_AGAIN; HTTP 408, 429, 500, 502, 503, 504; `processing_status:"failed"` עם `reason_code:"service_capacity"` | retry עם backoff+jitter, כיבוד `Retry-After` עד התקרה |
| `permanent` | שירות כבוי/לא מוגדר/חסר סוד; HTTP 400, 401, 403, 404, 405, 410, 422; ENOTFOUND (DNS קבוע); כשל TLS; JSON פגום; שדות חובה חסרים; `decision` לא מוכר; אי-התאמת מזהים; `unsupported_capability`; api_version לא נתמך | **ידני מיד** עם `handoff_reason` |
| `unknown` | כל דבר אחר | **ידני** (לא אישור, לא retry אינסופי) |

גבולות retry (קבועים באתר): `VERIFY_MAX_ATTEMPTS` (6) ו-
`VERIFY_MAX_TOTAL_SECONDS` (86400). מיצוי → ידני
(`handoff_reason: retries_exhausted | deadline_exhausted`).

### 3.7 העברה במשיכה (`CORRECTIONS_VERIFY_TRANSPORT=pull`)

השירות רץ מאחורי NAT, בלי כתובת ציבורית: הוא פונה לאתר, תופס משימה, מחזיק אותה ב-lease ומוסר
את ההחלטה. האתר אינו פונה לשירות כלל (אין `CORRECTIONS_VERIFY_URL`). `request` שהשירות מקבל הוא
גוף §3.1 **בדיוק**, וגוף התוצאה הוא תשובת §3.2; האימות (§3.4) והניתוב (§3.5) הם אותו קוד כמו בדחיפה.

**אימות וכללים לכל הנתיבים:**
- `Authorization: Bearer <CORRECTIONS_AGENT_SECRET>` — השוואה בזמן קבוע. הסוד חייב להיות חזק: ≥43 תווי ASCII
  מודפסים, או hex/base64 שמפוענח ל-≥32 בתים; ובנוסף לפחות 10 תווים שונים, אנטרופיה משוערת של ≥128 ביט ובלי
  תבנית חוזרת (סוד אקראי ב-base64url או ב-hex עובר; `'S'×48` לא; מייצרים מ-CSPRNG, למשל `openssl rand -base64 32` — סוד של ספרות בלבד עלול להידחות). חייב להיות **שונה מכל סוד אחר בשרת**
  (`CRON_SECRET`, `OCR_WORKER_SECRET`, `CORRECTIONS_VERIFY_SECRET`, `DICTA_LIBRARY_GITHUB_TOKEN`, `NEXTAUTH_SECRET` ועוד).
- `X-Agent-Id: <CORRECTIONS_AGENT_ID>` — חובה, `[A-Za-z0-9._-]{1,64}`, זהה להגדרת האתר. `X-Agent-Version` —
  אופציונלי (ASCII מודפס, עד 64 תווים), לתצוגה בדף הבריאות. כל קריאה מאומתת מעדכנת "נראה לאחרונה".
- כל תשובה היא JSON עם `Cache-Control: no-store` (חוץ מ-204 בלי גוף), שגיאה היא `{"error":"<code>"}`
  (ב-422 גם `reason`, וב-`503 shabbat` גם `retryAt`), ואין הפניות.
- **שבת ויו"ט:** כל נתיב בודק בעצמו, לפני האימות ובלי שום כתיבה, את חלונות המנוחה של `src/lib/pageProof/lease.js`
  (מהשקיעה בערב שבת/חג עד צאת הכוכבים — 8.5° — במוצאי שבת/חג, בירושלים) ומחזיר `503 {"error":"shabbat","retryAt":"<ISO UTC>"}`
  עם `Retry-After`: השניות עד סוף החלון, שלמות ומעוגלות למעלה, לפחות 60 **ובלי תקרה** (בשבת רגילה עד כ-25 שעות, ובחג
  שסמוך לשבת יותר). `retryAt` הוא סוף החלון עצמו (צאת הכוכבים, במילישניות); בדקה האחרונה — עכשיו ועוד 60 שניות, כמו
  הכותרת. כשלוח השנה זורק (נכשל-סגור) — 3600, ו-`retryAt` בעוד שעה. אלה הזמנים שלפיהם Hebcal חוסם את האתר, אבל הבדיקה
  מחושבת מקומית (`kosher-zmanim`), אופליין ונכשלת-סגורה: אינה תלויה ב-Hebcal ואינה נעקפת ב-User-Agent. שער ה-proxy
  (Hebcal) חוסם בנוסף, כמעט באותה צורה (`{"error":"shabbat","message":"…","retryAt":"…"}` ואותו `Retry-After`, לפי אותם זמנים); הוא
  שומר את תשובת Hebcal עד דקה, ולכן עשוי להיפתח כדקה-שתיים אחרי צאת הכוכבים — ובדקות האלה עונה `Retry-After: 60`.
  השירות צריך לחזור ב-`retryAt` (או אחרי `Retry-After`) ולא לחתוך את ההמתנה לשעה.

| נתיב | תשובה תקינה | שגיאות |
|---|---|---|
| `POST /api/worker/v1/corrections/claim` (בלי גוף) | `200 {jobId, leaseToken, leaseExpiresAt, request}`. אין משימה: `204` + `Retry-After` — 60 כשאין עבודה; **5** כשנגמר תקציב הזמן של התפיסה (20 שניות; יתרת התקציב מועברת כ-timeout לקריאות GitHub, ומשימה שהתקציב נגמר באמצע הכנתה חוזרת לתור בלי lease, בלי ניסיון ובלי פקיעה) או כשכל המשימות שנבדקו דולגו (ייתכן שיש עוד); 300 כשהבדיקה כבויה או מושהית; עד סוף החלון (בלי תקרה, ראו למעלה) כשחלון מנוחה מתחיל בתוך משך ה-lease | — |
| `POST /api/worker/v1/corrections/{jobId}/heartbeat` (`X-Lease-Token`) | `200 {leaseExpiresAt, cancelled}` | `409 lease_invalid` / `lease_expired`, `404 not_found` |
| `POST /api/worker/v1/corrections/{jobId}/release` (`X-Lease-Token`; גוף אופציונלי `{retry_after_seconds}`) | `200 {released, nextAttemptAt?}` | `400 bad_request`, `409 lease_invalid`, `404 not_found` |
| `POST /api/worker/v1/corrections/{jobId}/result` (`X-Lease-Token`; גוף §3.2 עד 1MiB) | `200 {outcome}` (ובשליחה חוזרת גם `duplicate:true`); בהשהיה/כיבוי `200 {outcome:"cancelled", cancelled:true}` — התוצאה אינה מוחלת | `400 bad_request`, `413 payload_too_large`, `404 not_found`, `409 lease_invalid` / `lease_expired` / `stale_generation` / `result_conflict` / `apply_failed`, `422 invalid_result`, `503 apply_in_progress` (+`Retry-After: 30`) |

בכל הנתיבים גם: `401 unauthorized` (Bearer חסר/שגוי), `403 agent_api_disabled` (האתר במצב `push`, או
שהסוד/המזהה בשרת חסרים או לא תקינים), `403 wrong_agent` (`X-Agent-Id`), `500 internal_error`, ו-`503 shabbat`.

**תפיסה.** מוסרת את הוותיקה שהגיע זמנה. דיווח שהמקור שלו לא אותר עובר לידני ו"כבר הוחל" מדויק נסגר (§3) —
שניהם אינם נמסרים, והתפיסה ממשיכה למשימה הבאה; דיווח שההכנה שלו נכשלת בחריגה עובר לידני (`prepare_failed`)
ואינו מפיל את התפיסה. לתפיסה תקציב זמן של 20 שניות מהכניסה לראוט (כולל האימות והמסד), שנבדק לפני כל תפיסה וממש לפני המסירה, כך שאין
משימה שנתפסה ולא נמסרה. **timeout מומלץ בלקוח לתפיסה: לפחות 120 שניות** (התקציב, ועוד איתור מקור אחד ב-GitHub). התפיסה גם יוצרת
משימות מה-outbox, מריצה את המטאטא, ומריצה אצווה מלאה אחרי התשובה כשיש פרסום ממתין או כשלא רצה אצווה 10 דקות —
ולכן אינה תלויה ב-cron.

**lease.** 600 שניות מהתפיסה; כל דופק מאריך ל-600 שניות מרגע הדופק (מומלץ דופק כל ≤120 שניות). האסימון
(`leaseToken`, 43 תווי base64url) נמסר פעם אחת, והאתר שומר רק sha256 שלו. תפיסה חדשה של אותה משימה מנפיקה
אסימון חדש ומעלה את ה-fence — אסימון קודם כבר אינו מחזיק אותה.

**`cancelled: true`** בדופק — המשימה כבר אינה של השירות: מתנדב לקח את הדיווח, הדיווח השתנה (`workflow_generation`),
המשימה בוטלה או נסגרה, הבדיקה הושהתה/כובתה, עבר מועד המיצוי, או שחלון מנוחה יתחיל לפני שה-lease המוארך ייגמר
(אז המשימה חוזרת לתור עד סוף החלון; אם ההחזרה לתור הפסידה במרוץ — למשל תוצאה שכבר באמצע החלה — הדופק עדיין מחזיר `cancelled`, וזה אינו מזיק: תשובת `result` היא שקובעת). יש להפסיק ולזרוק את העבודה. **ביטול מצד האתר משחרר מיד ובלי קנס:** המשימה
אינה נספרת כפקיעה ואינה צורכת ניסיון (בהשהיה ובכיבוי — גם בלי דופק: התפיסה הבאה מרוקנת את כל המשימות הפתוחות).
גם **תוצאה** שמגיעה בזמן השהיה/כיבוי אינה מוחלת (כולל `already_fixed`): התשובה `cancelled` כמו בדופק, המשימה
משוחררת והדיווח עובר לידני (`skipped_service_disabled`).

**`release`** — השירות מחזיר משימה לתור כשבניית db או OCR צריכים את המחשב: היא חוזרת ל-`pending` **בלי ניסיון
ובלי פקיעה**, האסימון מבוטל, והיא לא תימסר שוב לפני `retry_after_seconds` (0–3600, ברירת מחדל 0). `released:false`
כשהמשימה כבר אינה של השירות (בוטלה/נסגרה בצד האתר והאסימון עוד שלו). מועד המיצוי ממשיך לחול.
- **`release` שני** באותו אסימון מחזיר **409 `lease_invalid`** (האסימון כבר בוטל), לא `released:false`.
- **`release` אחרי שה-lease פג** (ולפני שהמשימה נתפסה מחדש) מתקבל, והפקיעה **אינה נספרת**: סוכן שחזר מקריסה יכול
  לנקות משימות ישנות בלי קנס.

**`outcome` ב-200:**
- `publish` — אישור מלא שמותר לפרסום; האתר מריץ אצווה מיד אחרי התשובה.
- `manual` — לתור הידני: אישור טכני בלבד, `needs_review`, `conflict`, דחייה בלי הרשאת דחייה אוטומטית,
  `reason_code` לא מוכר, `processing_status:"failed"` שאינו `service_capacity` (למשל `unsupported_capability`).
- `close_already_fixed`, `close_rejected`.
- `retry` — `processing_status:"failed"` + `reason_code:"service_capacity"`: המשימה חוזרת לתור **בלי לצרוך ניסיון**
  (רק מועד המיצוי מגביל אותה); `retry_after_seconds` שבגוף מכובד עד 3600. לוותר על משאבים עדיף ב-`release`.

**409** — לזרוק; אין טעם לשלוח שוב:
- `lease_invalid` / `lease_expired` — ה-lease אינו בתוקף.
- `stale_generation` — הדיווח השתנה מאז התפיסה, או `workflow_generation` ישן בגוף (במקרה השני הדיווח עובר לידני, כמו בדחיפה).
- `result_conflict` — גוף אחר אחרי שכבר נקלטה תוצאה.
- `apply_failed` — האתר נכשל ביישום (חריגה פנימית); הדיווח עבר לידני (`result_apply_failed`).
החלטה תקינה שהגיעה בלי lease בתוקף נשמרת ב-`decisions` עם `stale:true` (פעם אחת לכל `decision_id`) ואינה מקדמת מצב.

**422 `invalid_result`** — JSON תקין שמפר את §3.4; `reason` מפרט: מזהים לא תואמים (`response_mismatch`), digest
שגוי או שלא ניתן לחשב (למשל surrogate בודד — `invalid_response`), החלטה לא מוכרת (`unknown_decision`), החלטה
`completed` עם `reason_code:"unsupported_capability"`, או `processing_status:"pending"` (`pending_not_supported` — אין
202 במשיכה). הדיווח עובר לידני, כמו תשובה פגומה בדחיפה.

**שליחה חוזרת.** אותו גוף בדיוק (sha256 של הבתים) מקבל את אותה תשובה (כולל `reason` ב-422) בלי להחיל שוב; כשההחלה
הראשונה עדיין רצה — `503 apply_in_progress`. לכן אחרי כשל רשת, 5xx או 503 שולחים שוב את **אותו** גוף, ב-backoff
ובכיבוד `Retry-After`, ולא יותר מעד שה-lease פג (אחריו התשובה תהיה 409).

**ראיות (`evidence[]`).** אופציונלי בתשובת 200/202 וב-`result`: עד 24 פריטים `{kind, source, edition, ref, page, snippet,
supports, score, assetId?}` (`supports`: `fix` / `original` / `neither`; `snippet` עד 400 תווים, שאר המחרוזות עד 300). האתר
שומר אותם ב-`verification.evidence` (אחרי סניטציה — `sanitizeEvidence` ב-`verify-protocol.js`) ומציג למתנדבים בלבד בלוח
"ממצאי שירות הבדיקה", יחד עם ההחלטה (`decision`), הסיבה (`reason_code`) והנימוק (`message`). הם נתונים בלבד: אינם משפיעים
על האימות או הניתוב. שדות אחרים נסבלים ומתעלמים מהם. `candidates` מפוענחים ואינם נשמרים (בשלב הבא).

**הסבר אוטומטי (`volunteer_explanation`).** אופציונלי בתשובת 200/202 וב-`result`: `{text, source: "llm", model, note}` — הסבר קצר בעברית
למתנדב מאת מודל שפה מקומי; `note` הערה קבועה שההסבר אוטומטי ואינו החלטה או ראיה. השדה חסר כשהמודל כבוי או נכשל. האתר שומר
אותו ב-`verification.volunteerExplanation` (`sanitizeVolunteerExplanation` ב-`verify-protocol.js`) **רק** כש-`source === "llm"` וה-`text`
מחרוזת לא ריקה אחרי ניקוי: תווי בקרה ותווי כיוון נמחקים, ו-`text` עד 600 תווים, `model` עד 80, `note` עד 200. כל דבר אחר מתעלמים
ממנו (לעולם לא שגיאה). הוא מוצג למתנדבים בלבד, בלוח "ממצאי שירות הבדיקה" תחת "הסבר אוטומטי", ואינו משפיע על ההחלטה, המצב, האישור או
הפרסום. תשובה חדשה מחליפה את ההסבר הקודם (או מנקה אותו כשהוא חסר).

**מצב בצד האתר:**
- **מונה פקיעות lease** לכל משימה: תפיסה מחדש של משימה שה-lease שלה פג נספרת. בפקיעה החמישית
  (`AGENT_MAX_LEASE_EXPIRIES`) המשימה אינה נמסרת שוב, והדיווח עובר לידני עם `lease_expired_repeatedly`.
  שחרור (`release`), ביטול מצד האתר וחלון מנוחה אינם נספרים.
- **מועד מיצוי** (`deadlineAt`): `CORRECTIONS_VERIFY_DEADLINE_HOURS` (ברירת מחדל 24, טווח 1–168) שעות שנספרות **רק
  מחוץ לחלונות המנוחה** — ולכן שבת ויו"ט אינם גורמים לדיווח לפוג.
- **מטאטא** (באצווה ובתחילת כל תפיסה): משימה שעבר מועדה ואינה מוחזקת ב-lease בתוקף → ידני (`deadline_exhausted`).
  תוצאה שמגיעה אחרי המועד, כשה-lease עוד בתוקף, מתקבלת ומוחלת.
- **מתנדב שלוקח את הדיווח** באמצע הבדיקה פוסל אותה כמו בדחיפה: הדופק מחזיר `cancelled`, והתוצאה נענית ב-409.

---

## 4. חוזה C — digest קנוני (OCJ-1)

### 4.1 `change_digest`

```
change_digest = sha256_hex( OCJ1( {
  "v": 1,
  "path": <נתיב Git מלא בריפו>,
  "base_blob_sha": <git blob sha של הקובץ בבסיס>,
  "line_index": <int, 0-based>,
  "original_line": <string>,
  "new_line": <string>
} ) )
```

### 4.2 `content_digest` (idempotency של דיווח)

```
content_digest = sha256_hex( OCJ1( {
  "v": 1, "report_kind", "book_title", "current_ref",
  "line_index": <int|null>, "selected_text", "error_details", "context_text",
  "source_folder", "file_path", "library_version",
  "correction": null | { "original_line", "original_selection": <string|null>,
                          "proposed_text": <string|""|null>,
                          "selection_offset": null | {"unit","start","end"} }
} ) )
```
(שדות מחרוזת שחסרים בלקוח = `""`; `line_index` חסר = `null`.)

רק כאשר `report_kind = "link_target"` נוספים לאובייקט החתימה שני השדות
`link_context` (בדיוק כפי שנשלח) ו־`proposed_target` (ללא trim), ו־`correction` הוא `null`.
הם **אינם קיימים** באובייקט החתימה של `free_text` או `text_correction`, כדי לשמר את
כל החתימות והדיווחים הישנים שכבר נמצאים בתור. אין לשנות את סוג הדיווח בעת ניסיון חוזר.

כש־`link_problem` קיים ואינו `"target"` (§2.6.1), נוסף לאובייקט החתימה גם `link_problem`
(המחרוזת כפי שנשלחה), ו־`proposed_target` הוא המחרוזת שנשלחה או `null` כשהשדה חסר או `null`.
בלי השדה, או עם `"target"`, אובייקט החתימה זהה לזה שלמעלה — בלי `link_problem`.

### 4.3 OCJ-1 — סריאליזציה קנונית

- אובייקט: מפתחות ממוינים לפי **UTF-16 code units** (מיון ברירת המחדל של JS ושל
  `String.compareTo` ב-Dart). ללא רווחים.
- מחרוזת: escaping **בדיוק** כמו `JSON.stringify`/`jsonEncode`: `"`→`\"`, `\`→`\\`,
  U+0008/000C/000A/000D/0009 → `\b \f \n \r \t`, שאר < U+0020 → `\u00xx` (hex קטן),
  כל היתר (כולל עברית, ניקוד, U+00A0, U+200F, U+2028) **ליטרלי**. surrogate בודד = קלט פסול.
- מספרים: **שלמים בלבד** בטווח ±(2^53−1), עשרוני. מחוץ לטווח או לא-שלם = קלט פסול בשני הצדדים.
  `true/false/null`.
- מערכים: לפי הסדר.
- ה-sha256 מחושב על בתי ה-UTF-8 של המחרוזת הקנונית; פלט hex קטן.

ה-fixtures (`digest_fixtures.json`) מכילים לכל מקרה את `input`, את המחרוזת
הקנונית `canonical` ואת `sha256`. **בדיקה בכל צד חייבת לאמת את שניהם.**

---

## 5. מזהים ו-state machine (צד האתר)

### 5.1 מזהים

| מזהה | נוצר ב- | משמעות |
|---|---|---|
| `client_report_id` (= `report_id` בבקשה) | תוכנה | idempotency של קליטה |
| `report._id` | אתר | מזהה הדיווח |
| `proposal_revision` | אתר | 1 = הצעת המשתמש; +1 בכל עריכת מתנדב/שירות |
| `workflow_generation` | אתר | עולה בכל מעבר מצב שמפסיל עבודה ישנה (claim ידני, עריכה, ביטול) |
| `request_id` | אתר | פעולת בדיקה; זהה בניסיונות חוזרים של אותה פעולה |
| `change_id` + `change_digest` | אתר/שירות | חבילת שינוי בלתי משתנה |
| `decision_id` | שירות/מתנדב | כל החלטה |
| `publish_attempt_id` | אתר | כל ניסיון פרסום |

### 5.2 מצבים (מופרדים, לא enum יחיד)

```
verification.status : not_requested | queued | in_progress | completed | failed | superseded | skipped_service_disabled
approval.authority  : none | service | volunteer          approval.scope: none | technical_only | technical_and_content
manual.status       : none | queued | claimed | released  (+ handoff_reason, assignee, lease_expires_at)
publish.status      : not_ready | ready | in_progress | unknown_needs_reconcile | pr_opened | committed | failed | skipped_already_fixed
inclusion.status    : unknown | merged_to_main | included_in_release (+ release_id אם ידוע)
report.status       : open | email_only | closed_published | closed_already_fixed | closed_rejected | closed_manual
```

תת-מצב של `pr_opened`: עם `publish.pr_closed_at` (`prClosedAt`) — ה-PR נסגר בלי מיזוג והדיווח ממתין שהתיקון
ייקלט ב-main (§5.3); לא בתור הידני ולא ניתן ללקיחה. `committed` עם `publish.absorbed=true` ו-`close_reason=pr_absorbed`
= התיקון נמצא ב-main אחרי שה-PR נסגר בלי מיזוג.

מעברי מצב מתבצעים **תמיד** עם תנאי גרסה (`workflow_generation` / lease fence) בעדכון
אטומי יחיד (`findOneAndUpdate` עם התנאי בשאילתה). לחיצה כפולה, worker ישן או תשובה
מאוחרת נכשלים בשקט ונרשמים ב-`history`.

### 5.3 פרסום

- ברירת מחדל: **PR מבודד** לכל ניסיון פרסום (ענף `corrections/<report-id>-<publish-attempt-id>`,
  כדי שה-reconciliation יהיה חד-משמעי), `publish_mode=pr`.
- ה-worker מושהה בשבת וביום טוב (החלטת מוצר, ברירת מחדל פעילה; `health` מסמן `worker_paused`
  כשיש עבודה ממתינה). fence ו-lease נבדקים לפני **כל** כתיבה ל-GitHub.
- תשובת שירות עם `generation` ישן על המשימה הנוכחית: נשמרת להיסטוריה והדיווח עובר לידני
  (`response_mismatch`), כדי שלא ייתקע ב-`in_progress`. `already_fixed` (מהשירות) נסגר רק כשהתיקון
  נמצא בשורה המדווחת עצמה.
- **PR שנסגר בלי מיזוג** (מנהל הספרייה מחיל PRs בקומיט מקומי וסוגר אותם): "נקלט" נקבע רק לפי תוכן
  `main`, בשורת היעד המעוגנת — המקום שבו השכנים שלה בבסיס בזמן האישור (עד שתי שורות לא-ריקות מכל צד,
  עד 50 שורות מהמיקום המקורי) תואמים. בשורה הזו: השורה כולה היא `new_line`, או — כשהוחלו באותה שורה
  גם תיקונים אחרים — העריכה של הדיווח בהקשרה (עד 12 תווים מכל צד) נמצאת והמקורית לא. מופע של הנוסח
  המתוקן בשורה אחרת אינו ראיה. בלי עיגון — "נקלט" רק כשהמקור אינו נמצא עד 50 שורות מהמיקום המקורי, ועם
  הקובץ המלא בבסיס רק כשנוסף בסביבה בדיוק מופע אחד של התיקון לעומת הבסיס. נקלט → `committed`/`closed_published` (`close_reason=pr_absorbed`,
  `inclusion=merged_to_main`). אחרת — ממתין (`pr_opened` + `prClosedAt`) ונבדק שוב, עד 14 יום מזיהוי
  הסגירה, ואז ידני (`pr_closed_not_absorbed` / `source_changed_after_pr_close` / `pr_closed_unverified`).
  תווית דחייה על ה-PR → ידני מיד (`pr_rejected_by_maintainer`); תווית לעולם אינה סוגרת כ"נקלט". הערת
  הסגירה נשמרת להצגה בלבד ואינה מנותחת. פירוט תפעולי: OPERATIONS §4.
- `manual.status = released` = שחרור בידי מתנדב בלבד; אחרי אישור/סגירה הערך חוזר ל-`none`.
  `direct` = בחירה מפורשת של מנהל כללי במסך הניהול. `disabled` = לא מפרסמים (ברירת המחדל).
- יעד (ריפו/ענף) = קבוע בקוד (`Otzaria/otzaria-library@main`); לעולם לא מהבקשה/מהשירות.
- כתיבה ישירה: read head+blob באותו בסיס → אימות `base_blob_sha` ו-`original_line`
  בשורה `line_index` → הפקת התוכן (שימור BOM/CRLF/שאר הקובץ) → blob/tree/commit עם
  parent=head שנקרא → `PATCH refs` עם `force:false` → אם 422/ענף התקדם: קריאה מחדש
  ואימות מחדש (עד N פעמים). **אסור** לשלב תוכן מבסיס ישן עם parent חדש.
- אם השורה כבר שווה ל-`new_line` → `skipped_already_fixed`, בלי קומיט.
- תוצאה לא ידועה (נפילה אחרי `PATCH refs`/יצירת PR ולפני עדכון DB) →
  `unknown_needs_reconcile`; reconciliation קורא את הענף/PR לפי `publish_attempt_id`
  בהודעת הקומיט/שם הענף לפני כל ניסיון נוסף.
- בקומיט/PR: **אין** אימייל משתמש, נתיב מקומי או מידע פרטי. הודעת קומיט:
  `תיקון: <book_title> — <current_ref>` + `Report-Id: <report._id>` +
  `Publish-Attempt: <publish_attempt_id>`.
