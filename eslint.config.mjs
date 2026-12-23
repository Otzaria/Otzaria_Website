import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next";
import nextTs from "eslint-config-next/typescript";
import pluginSecurity from "eslint-plugin-security";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  pluginSecurity.configs.recommended,

  // כיבוי כללי אבטחה רועשים (false-positives ברובם המוחלט בקוד שרת לגיטימי).
  // נשמרים detect-unsafe-regex ו-detect-possible-timing-attacks שתופסים בעיות אמיתיות.
  {
    rules: {
      "security/detect-object-injection": "off",
      "security/detect-non-literal-fs-filename": "off",
      "security/detect-non-literal-regexp": "off",
      // מרכאות/גרשיים בעברית בתוך טקסט JSX אינן בעיה — כלל סגנוני שמיותר באתר תוכן עברי.
      "react/no-unescaped-entities": "off",
      // לא לסמן binding לא-בשימוש ב-catch (תקני ומקובל), ולתמוך בקונבנציית '_' למשתנה זרוק.
      "@typescript-eslint/no-unused-vars": ["warn", {
        argsIgnorePattern: "^_",
        varsIgnorePattern: "^_",
        caughtErrors: "none",
        // דפוס השמטת שדות רגישים: const { password, ...safe } = user — השדות המושמטים מכוונים.
        ignoreRestSiblings: true,
      }],
      // הרמז של next/image לא מתאים כאן: רוב התמונות דינמיות/תוכן-משתמש (עמודי ספרים, OCR,
      // אייקוני תוספים, אווטרים) או SVG — next/image דורש קונפיג מקור ומידות קבועות ומסכן פריסה.
      "@next/next/no-img-element": "off",
    },
  },

  // מסכי הניהול: בלי alert/confirm/prompt של הדפדפן — חוסמים, לא מעוצבים ולא נגישים.
  // במקומם ConfirmDialog (useConfirm) ו-Toast הקיימים. confirm מקומי (מ-useConfirm) לא נתפס.
  {
    files: ["src/components/admin/**", "src/app/library/admin/**"],
    rules: {
      "no-alert": "error",
    },
  },

  // Override default ignores of eslint-config-next.
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // סקריפטי Node תחזוקה (CommonJS) — לא חלק מאפליקציית Next.js.
    "scripts/**",
    // worktrees של סוכנים (.claude/worktrees) — עותקים מלאים של הריפו, לא קוד לבדיקה.
    ".claude/**",
    // ספריות צד שלישי מוקטנות שמוגשות כנכסים סטטיים (למשל tesseract) — לא קוד שלנו.
    "public/vendor/**",
    // אפליקציית שולחן העבודה (Electron, CommonJS) — פרויקט נפרד עם תלויות משלו, ראו desktop/README.md.
    "desktop/**",
  ]),
]);

export default eslintConfig;
