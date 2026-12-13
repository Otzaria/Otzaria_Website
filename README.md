This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

## ולידציה של תוספים — הלוגיקה אינה כאן

חנות התוספים אינה מממשת את כללי ה‑SDK. היא צורכת אותם מחבילת
[`otzaria-plugin-validator`](https://github.com/Otzaria/otzaria-plugin-validator),
אותה חבילה שמריצה את בדיקות ה‑CI של התוספים עצמם.

| שכבה | סמכות | איפה |
|---|---|---|
| **נתונים** — מתודות, הרשאות, אירועים, גרסאות מינימום, מדיניות ההגדרות | `spec.json`, מחולל בריפו של אוצריא מקוד האפליקציה | נוסע בתוך החבילה (`src/spec.json`) |
| **לוגיקה** — תאימות למפרט: כללי מניפסט, תנאי `when`, כללי רשת, platforms, סריקת קוד, הצלבת הרשאות ותאימות עיצוב | החבילה | `otzaria-plugin-validator` |
| **מדיניות** — מה חוסם ובאיזו חומרה, ומה נדרש כדי להתפרסם: צילום מסך חובה, `homepage` חייב http(s), אורכי `author`/`description`, חסימה על אזהרות | האתר | `src/lib/pluginValidation.js` (חומרה), `src/app/api/plugins/upload/route.js` ו-`admin/plugins/[id]/edit` (שערי פרסום), `src/lib/pluginSubmission.js` (מגבלות שדה) |

**אין כאן עותק של המפרט.** היה כאן `src/lib/pluginSdkSpec.js` עם סקריפט סנכרון,
והוא נסחף (מפת ההרשאות שלו פיגרה ב‑10 מתודות אחרי האפליקציה). המפרט מגיע עכשיו
מהחבילה בלבד; `src/lib/pluginValidationPackage.test.mjs` נכשל אם החנות מפסיקה
להישען עליה.

### הצמדה מקומית ופריסה של גרסה שנבדקה

`package.json` ו-`package-lock.json` מוצמדים לארכיון של קומיט בלתי משתנה של
הוולידטור, עם בדיקת שלמות ב-lock וללא צורך בשליפת Git בזמן ההתקנה המקומית.
`npm ci --legacy-peer-deps` משחזר את התלות שנבדקה עם קוד האתר.

בפריסה האוטומטית נשמר מנגנון הרענון: `.github/workflows/deploy.yml` פותר את
תגית `v1` פעם אחת, מעביר את ה-SHA המדויק לבדיקות ולסקריפט הפריסה, ומתקין אותו
בשני המקומות. אין פתרון מחדש של תגית נעה באמצע הפריסה:

```bash
npm install "github:Otzaria/otzaria-plugin-validator#COMMIT_SHA" --legacy-peer-deps --no-save
```

שחרור וולידטור מפעיל בדיקות תאימות בחנות לפני העדכון האוטומטי; בדיקות ההעלאה,
התאימות והבנייה באתר חייבות לעבור לפני הפעלת הגרסה בשרת. כלל חוסם חדש בחבילה
משפיע גם על עדכון תוסף קיים, ולכן שינוי כזה דורש בדיקת תאימות מפורשת.

כללי הרשת והשדה `platforms` נצרכים מהחבילה ללא עותק מקומי. שדה פלטפורמות
לא תקין חוסם, אך ההסקה מהקוד היא advisory בלבד: היא אינה מוכיחה תאימות,
אינה מחליפה את הצהרת המפתח ואינה מסננת תוספים בחנות. תיקון הסורק מגיע
מהחבילה עצמה; אין עוד סקריפט שמשכתב קוד בתוך `node_modules`.

### בפיתוח מקומי: רענון הוולידטור

`node_modules` מקומי **לא** מתעדכן מעצמו כשהתגית `v1` זזה, ולא כשה‑lock מתעדכן
ב‑`git pull`. התקנה ישנה מדי הייתה מפילה את טסטי הוולידציה ב‑TypeError סתום. היום
`npm run check:plugin-validator` משווה את הגרסה המותקנת לזו שב‑`package-lock.json`
ונכשל עם שתיהן ועם הפקודה לתיקון. הבדיקה רצה אוטומטית לפני `npm test`,
`npm run test:node` ו‑`npm run test:vitest`. גרסה *חדשה* מה‑lock אינה שגיאה.

```bash
# חזרה לגרסה הנעולה ב-package-lock.json (התיקון הרגיל):
npm ci --legacy-peer-deps

# בדיקה מול קומיט חדש שנבחר במפורש (ה-lock לא משתנה):
npm install "https://github.com/Otzaria/otzaria-plugin-validator/archive/COMMIT_SHA.tar.gz" --legacy-peer-deps --no-save
npm run test:plugin-compatibility
```

עדכון הגרסה הנעולה עצמה (אותה פקודה עם `--save-exact` במקום `--no-save`)
נשמר יחד ב-`package.json` וב-`package-lock.json`, לאחר הבדיקות.

ב-npm 12 התקנת URL דורשת הסכמה מפורשת. לאחר סקירת התלות המוצהרת, הוסיפו
`--allow-remote=root` לפקודת `npm ci` או `npm install`: הדגל מאפשר באותה
פקודה רק תלויות URL שהוגדרו ישירות ב-`package.json`, ללא שינוי הגדרה גלובלית.
ראו [תיעוד npm](https://docs.npmjs.com/cli/using-npm/config/#allow-remote).

### הוספת כלל

- כלל תאימות למפרט (מתודה, הרשאה, `when`, אריזה) → בוולידטור.
- כלל שהוא דרישת חנות בלבד → כאן, ולא בוולידטור. ערבוב היה מפיל ב‑CI של מפתחי
  התוספים דברים שהם דרישת חנות ואינם קיימים באפליקציה.
- שינוי בנתוני המשטח (API/הרשאה חדשים) → בריפו של אוצריא, שממנו `spec.json`
  מחולל. לא כאן ולא בוולידטור.

## OCR מקומי (ספק `local`)

ספק OCR שלישי בדיאלוג "OCR לספר שלם": האתר מכין PDF מתמונות העמודים, ושירות Windows ייעודי
(`OtzariaTaskAgent`, ריפו נפרד) מושך את העבודה דרך `/api/worker/v1`, מעבד אותה ומחזיר תוצאה
שנקלטת לעמודים בלי לדרוס עריכה אנושית. הנתיבים נצרכים ע"י השירות, ולכן אסור לשנות בהם סטטוס או
מבנה JSON בלי לבדוק מול החוזה.

- תפעול (env, מיגרציה, nginx, cron, גיבוי, התנגשויות, מגבלות): [`docs/ocr-local-worker/OPERATIONS.md`](docs/ocr-local-worker/OPERATIONS.md)
- החוזה מול השירות וקודי השגיאה: [`docs/ocr-local-worker/CONTRACT.md`](docs/ocr-local-worker/CONTRACT.md)

## דיווחי תוכנה

מגבלות צרופות, גרסאות החוזה וסדר הפריסה של האתר, התוכנה והעדכון אופליין: [חוזה הצרופות](docs/app-reports/CONTRACT.md).
