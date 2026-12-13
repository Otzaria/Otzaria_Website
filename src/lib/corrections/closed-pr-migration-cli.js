/**
 * הסקריפט scripts/migrate-corrections-closed-prs.mjs (הקובץ שם רק מחבר את המסד): ארגומנטים → שער שבת/יו"ט →
 * הגדרות → migration או ביטול → סיכום. הלוגיקה: migrate.js. הבדיקות: closed-pr.int.test.mjs,
 * closed-pr-migration-cli.int.test.mjs.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { migrateClosedPullReports, revertClosedPullMigration } from './migrate.js';
import { loadCorrectionsConfig } from './runtime.js';
import { locateLimits } from './locate-edit.js';
import { isAllowedRepoPath } from './resolver.js';
import { EXIT, restClosed } from './resubmit-backlog.js';
import { COMMIT_EVIDENCE_LIMITS } from './commit-evidence.js';

export { EXIT };

/**
 * מגבלות החישוב של שלב האיתור להרצה ידנית בלבד (--locate-budget). אותו כלל בדיוק; רק פחות "לא ודאי" בקובץ צפוף.
 * large: כויל ב-27.11.2026 על 515 הדיווחים של חקירת failed-publish (main 630b4d5), מקומית: מכריע את כל 366 שבסוג 4א,
 * בהכרעות זהות למגבלות ה"מה אם" של החקירה, בכ-480 שניות מעבד ובשיא זיכרון של כ-1.5GB (כ-1.44GB עם
 * --max-old-space-size=1024). maxCells (תאי טבלת יישור אחת, 4 בתים לתא) נדרש כאן במלואו: ב-32M נשאר דיווח אחד
 * "לא ודאי" (crowded_too_long) והשיא כמעט אינו יורד — הזיכרון הוא בעיקר הקבצים עצמם. --max-cells מקטין אותו בכל זאת.
 */
export const LOCATE_BUDGETS = Object.freeze({
  large: Object.freeze({ maxWork: 2_000_000_000, maxPostings: 50_000_000, maxCells: 64_000_000, maxScan: 2_000_000_000 }),
});
/** --commit-evidence בהרצה ידנית: קבצים עד 64MB ועד 10 קומיטים לדיווח (ה-worker: COMMIT_EVIDENCE_LIMITS). אותו כלל. */
export const MANUAL_COMMIT_EVIDENCE = Object.freeze({ ...COMMIT_EVIDENCE_LIMITS, maxBytes: 64 * 1024 * 1024, maxCommits: 10 });

const ID_RE = /^[0-9a-f]{24}$/;
const RUN_RE = /^[A-Za-z0-9_.:-]{1,80}$/;
const MAX_CELLS_MAX = 256_000_000;

/** מפת נתיבים (ספר שהועבר / ששמו שונה): {"<נתיב ישן>": "<נתיב חדש>"}, שני הנתיבים מותרים (isAllowedRepoPath). */
export function parsePathMap(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('מפת הנתיבים חייבת להיות אובייקט JSON של נתיב ישן → נתיב חדש');
  const map = new Map();
  for (const [from, to] of Object.entries(obj)) {
    if (typeof to !== 'string' || from === to || !isAllowedRepoPath(from) || !isAllowedRepoPath(to)) {
      throw new Error(`נתיב לא תקין במפת הנתיבים: ${from}`);
    }
    map.set(from, to);
  }
  if (!map.size) throw new Error('מפת הנתיבים ריקה');
  return map;
}

export function loadPathMap(file) {
  let obj;
  try {
    obj = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`לא ניתן לקרוא את מפת הנתיבים ${file}: ${err?.code || err?.message}`);
  }
  return parsePathMap(obj);
}

/** מזהה הרצה: closed-prs-YYYYMMDDTHHMMSSZ (נרשם ביומן הדיווח, data.migrationRun). */
export const migrationRunId = (now = new Date()) => `closed-prs-${now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}`;

export const USAGE = [
  'שימוש: node scripts/migrate-corrections-closed-prs.mjs [--apply] [--out <file.jsonl>] [--locate-budget large [--max-cells N]]',
  '         [--path-map <file.json>] [--exclude <id>]... [--include-awaiting] [--commit-evidence] [--only-close]',
  '       node scripts/migrate-corrections-closed-prs.mjs --revert [--run <runId> | --all-runs] [--apply]',
  '  בלי --apply: dry-run.',
  '  --out F            שורת JSON לכל דיווח (מזהה, PR, נתיב, שורה, תוצאה, פעולה) — בלי פרטים אישיים',
  '  --locate-budget B  מגבלות חישוב גדולות יותר לשלב האיתור, להרצה ידנית בלבד (B: large). הכלל עצמו זהה.',
  '  --max-cells N      עם --locate-budget: תקרת תאי טבלת יישור אחת (4 בתים לתא) — להקטנת שיא הזיכרון',
  '  --path-map F       ספרים שהועברו: {"<נתיב ישן>": "<נתיב חדש>"}; רק כשהישן חסר ב-main והחדש קיים',
  '  --exclude ID       דיווח שההרצה אינה נוגעת בו (אפשר כמה פעמים)',
  '  --include-awaiting גם דיווחים שה-PR שלהם נסגר והם ממתינים לקליטה (לא בתור הידני): נסגרים רק כשנקלטו; השאר — בלי שינוי',
  '  --commit-evidence  כשמנהל הספרייה כתב שנקלט והתוכן לא הכריע: ראיה מהקומיט שהחיל את התיקון (commit-evidence.js)',
  '  --only-close       כותבים רק סגירה כ"נקלט"; מעברים אחרים (המתנה, סיבה אחרת בתור הידני) — בלי כתיבה',
  '  --revert           ביטול: חזרה למצב שלפני ה-migration; עם --run — של הרצה אחת בלבד (מזהה ההרצה מהפלט שלה)',
  '  --all-runs         עם --revert --apply בלי --run: אישור מפורש לביטול כל ההרצות, כולל הקודמות והערות מנהל הספרייה שנוספו בהן',
  'קודי יציאה: 0 הצלחה; 1 שגיאות (הרצה חוזרת משלימה); 2 ארגומנטים שגויים; 3 סירוב או עצירה — שבת/יו"ט (גם ב-dry-run).',
].join('\n');

/** @returns {object | {error:string}} */
export function parseMigrationArgs(argv) {
  const opts = { apply: false, revert: false, allRuns: false, run: null, out: null, budget: null, maxCells: null, pathMapFile: null, exclude: [], includeAwaiting: false, commitEvidence: false, onlyClose: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const raw = String(argv[i]);
    const eq = raw.startsWith('--') ? raw.indexOf('=') : -1;
    const name = eq === -1 ? raw : raw.slice(0, eq);
    const inline = eq === -1 ? undefined : raw.slice(eq + 1);
    const value = () => (inline !== undefined ? inline : argv[++i]);
    switch (name) {
      case '--apply':
      case '--revert':
      case '--all-runs':
      case '--include-awaiting':
      case '--commit-evidence':
      case '--only-close':
      case '--help':
      case '-h':
        if (inline !== undefined) return { error: `${name} אינו מקבל ערך` };
        if (name === '--apply') opts.apply = true;
        else if (name === '--revert') opts.revert = true;
        else if (name === '--all-runs') opts.allRuns = true;
        else if (name === '--include-awaiting') opts.includeAwaiting = true;
        else if (name === '--commit-evidence') opts.commitEvidence = true;
        else if (name === '--only-close') opts.onlyClose = true;
        else opts.help = true;
        break;
      case '--out': {
        const v = value();
        if (!v || v.startsWith('-')) return { error: '--out דורש נתיב קובץ' };
        opts.out = v;
        break;
      }
      case '--run': {
        const v = value();
        if (!RUN_RE.test(v ?? '')) return { error: '--run דורש מזהה הרצה (למשל closed-prs-20261128T201500Z)' };
        opts.run = v;
        break;
      }
      case '--locate-budget': {
        const v = value();
        if (!Object.hasOwn(LOCATE_BUDGETS, v ?? '')) return { error: `--locate-budget: אחד מ-${Object.keys(LOCATE_BUDGETS).join(', ')}` };
        opts.budget = v;
        break;
      }
      case '--max-cells': {
        const v = value();
        if (!/^\d{1,9}$/.test(v ?? '') || Number(v) < 1_000_000 || Number(v) > MAX_CELLS_MAX) return { error: `--max-cells דורש מספר בין 1000000 ל-${MAX_CELLS_MAX}` };
        opts.maxCells = Number(v);
        break;
      }
      case '--path-map': {
        const v = value();
        if (!v || v.startsWith('-')) return { error: '--path-map דורש נתיב קובץ JSON' };
        opts.pathMapFile = v;
        break;
      }
      case '--exclude': {
        const v = value();
        if (!ID_RE.test(v ?? '')) return { error: '--exclude דורש מזהה דיווח (24 תווים הקסדצימליים)' };
        if (!opts.exclude.includes(v)) opts.exclude.push(v);
        break;
      }
      default:
        return { error: `ארגומנט לא מוכר: ${raw}` };
    }
  }
  if (opts.maxCells && !opts.budget) return { error: '--max-cells רק עם --locate-budget' };
  if (opts.run && !opts.revert) return { error: '--run רק עם --revert' };
  if (opts.allRuns && (!opts.revert || opts.run)) return { error: '--all-runs רק עם --revert ובלי --run' };
  // ביטול כללי מחזיר גם הרצות קודמות (כולל זו של #312) ומוחק את הערות מנהל הספרייה שנוספו בהן — רק באישור מפורש
  if (opts.revert && opts.apply && !opts.run && !opts.allRuns) {
    return { error: '--revert --apply בלי --run מבטל את כל הרצות ה-migration, כולל הקודמות. ציין --run <runId>, או --all-runs במפורש' };
  }
  if (opts.revert && (opts.budget || opts.pathMapFile || opts.exclude.length || opts.out || opts.includeAwaiting || opts.commitEvidence || opts.onlyClose)) {
    return { error: '--revert אינו מקבל --locate-budget/--path-map/--exclude/--out/--include-awaiting/--commit-evidence/--only-close' };
  }
  return opts;
}

/**
 * @param {string[]} argv
 * @param {object} [deps] connect/disconnect, ולבדיקות: env, loadConfig, isRestClosed, githubFetch, now, out, err
 * @returns {Promise<number>} קוד היציאה (EXIT)
 */
export async function runClosedPrMigrationCli(argv, deps = {}) {
  const out = deps.out || ((s) => console.log(s));
  const errOut = deps.err || ((s) => console.error(s));
  const opts = parseMigrationArgs(argv);
  if (opts.error) {
    errOut(opts.error);
    errOut(USAGE);
    return EXIT.USAGE;
  }
  if (opts.help) {
    out(USAGE);
    return EXIT.OK;
  }
  let pathMap = null;
  if (opts.pathMapFile) {
    try {
      pathMap = loadPathMap(opts.pathMapFile);
    } catch (err) {
      errOut(err.message);
      return EXIT.USAGE;
    }
  }
  const limits = opts.budget ? locateLimits({ ...LOCATE_BUDGETS[opts.budget], ...(opts.maxCells ? { maxCells: opts.maxCells } : {}) }) : null;
  const isRestClosed = async () => {
    try {
      return Boolean(await (deps.isRestClosed || (() => restClosed()))());
    } catch {
      return true;
    }
  };
  // לפני כל גישה למסד, גם ב-dry-run ובביטול: בשבת/יו"ט האתר סגור וה-worker מושהה.
  if (await isRestClosed()) {
    errOut('שבת/יום טוב (חלון המנוחה של האתר: מהשקיעה בערב שבת/חג עד צאת הכוכבים במוצאי שבת/חג בירושלים, או לפי Hebcal) — הסקריפט אינו רץ. יש להריץ אחרי סוף החלון.');
    return EXIT.REFUSED;
  }

  let githubRequests = 0;
  const baseFetch = deps.githubFetch || fetch;
  const githubFetch = (...a) => {
    githubRequests += 1;
    return baseFetch(...a);
  };
  if (deps.connect) await deps.connect();
  try {
    if (opts.revert) {
      const res = await revertClosedPullMigration({ apply: opts.apply, runId: opts.run, isRestClosed: opts.apply ? isRestClosed : null });
      out(JSON.stringify(res, null, 2));
      if (!opts.apply) out('dry-run בלבד. להחלה: --apply');
      if (res.stoppedForRest) {
        errOut('הביטול נעצר: התחיל חלון שבת/יום טוב. הרצה חוזרת אחרי סוף החלון ממשיכה.');
        return EXIT.REFUSED;
      }
      return EXIT.OK;
    }
    const config = await (deps.loadConfig || loadCorrectionsConfig)(deps.env || process.env);
    if (!config.source.token) errOut('אזהרה: אין טוקן GitHub — הקריאות מוגבלות ל-60 בשעה.');
    // דיווח בהמתנה נבדק רק במעקב ה-PR, שאינו רץ כשהפרסום כבוי — לכן במצב הזה אין העברה להמתנה.
    if (config.publish.mode === 'disabled') errOut('אזהרה: מצב הפרסום כבוי — דיווחים שהיו עוברים להמתנה נשארים בתור הידני (skipped.awaitPublishDisabled).');
    const now = deps.now ? deps.now() : new Date();
    const rows = opts.out ? [] : null;
    const res = await migrateClosedPullReports({
      config, apply: opts.apply, now, rows, pathMap, exclude: opts.exclude, includeAwaiting: opts.includeAwaiting,
      commitEvidence: opts.commitEvidence ? MANUAL_COMMIT_EVIDENCE : null, onlyClose: opts.onlyClose,
      deps: { githubFetch, ...(limits ? { locateLimits: limits } : {}) },
      isRestClosed: opts.apply ? isRestClosed : null, runId: opts.apply ? migrationRunId(now) : null,
    });
    if (rows) writeFileSync(opts.out, rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''));
    out(JSON.stringify({ ...res, githubRequests }, null, 2));
    if (!opts.apply) out('dry-run בלבד. להחלה: --apply');
    else if (res.runId) out(`מזהה ההרצה: ${res.runId} (לביטול שלה בלבד: --revert --run ${res.runId})`);
    if (res.stoppedForRest) {
      errOut('ההרצה נעצרה: התחיל חלון שבת/יום טוב. הרצה חוזרת אחרי סוף החלון ממשיכה (הסקריפט אידמפוטנטי).');
      return EXIT.REFUSED;
    }
    if (res.errors > 0) {
      errOut(`${res.errors} דיווחים לא נבדקו בגלל שגיאות — יש להריץ שוב.`);
      return EXIT.ERRORS;
    }
    return EXIT.OK;
  } finally {
    if (deps.disconnect) await deps.disconnect();
  }
}
