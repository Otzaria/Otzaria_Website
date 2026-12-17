/**
 * בדיקות רגרסיה לפרצות האבטחה של mongoose שתוקנו ב-9.11.4 (npm audit: GHSA-gg4r-jv3p-qx3c,
 * GHSA-pcrw-h46h-c93h, GHSA-wr5m-5jph-8m96, GHSA-8332-j7wj-wjw4, GHSA-6972-9mcm-vhwj) וב-9.12.2
 * (GHSA-25v4-hrwm-qj9f, GHSA-xfcm-rmv3-crmq; פורסמו ב-4.12.2026, אחרי פתיחת PR #332).
 * הקוד שלנו אינו משתמש כיום ב-sanitizeFilter, בדיסקרימינטורים או ב-virtual() עם קלט משתמש -
 * הבדיקות נועדו לנעול את ההתנהגות המתוקנת, כדי ששדרוג/הורדת גרסה לא יחזיר את הפרצות בשקט.
 * הבדיקות שנוגעות ב-DB רצות מול mongodb-memory-server (מסומנות skip אם הבינארי חסר).
 * הרצה: npm run test:node
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { startMongo } from './corrections/testing/mongo.js';

let db;
before(async () => {
  db = await startMongo();
});
after(async () => {
  if (db && !db.skip) await db.stop();
});

const dbTest = (name, fn) =>
  test(name, async (ctx) => {
    if (db.skip) return ctx.skip(db.skip);
    await fn();
  });

// GHSA-6972-9mcm-vhwj: Schema.virtual() עם נתיב מסוכן כתב על Object.prototype
test('GHSA-6972-9mcm-vhwj: virtual() דוחה מקטעי נתיב מסוכנים ואינו מזהם את Object.prototype', () => {
  const schema = new mongoose.Schema({});
  try {
    assert.throws(() => schema.virtual('__proto__.polluted'));
    assert.throws(() => schema.virtual('constructor.prototype.opol'));
    assert.equal(Object.prototype.hasOwnProperty.call(Object.prototype, 'polluted'), false);
    assert.equal(({}).opol, undefined);
  } finally {
    delete Object.prototype.polluted;
    delete Object.prototype.opol;
  }
});

// GHSA-8332-j7wj-wjw4: מפתח שמתאים למאפיין מוּרש (toString) דרס את Object.prototype.toString.call
test('GHSA-8332-j7wj-wjw4: מפתח toString בקלט אינו דורס את Object.prototype.toString', () => {
  const originalCall = Object.prototype.toString.call;
  const Loose = mongoose.model(
    `AdvisoryLoose${Date.now()}`,
    new mongoose.Schema({ name: String }, { strict: false }),
  );
  try {
    new Loose({ name: 'x', toString: { call: 1 } });
    const hydrated = Loose.hydrate({ name: 'y', toString: { call: 1 } });
    hydrated.set('valueOf.call', 1);
  } catch {
    // הדחייה עצמה תקינה; חשוב שלא נדרס דבר
  } finally {
    const survived = Object.prototype.toString.call === originalCall;
    if (!survived) Object.prototype.toString.call = originalCall;
    assert.ok(survived, 'Object.prototype.toString.call נדרס על ידי קלט');
  }
  assert.equal(Object.prototype.toString.call([]), '[object Array]');
});

// GHSA-wr5m-5jph-8m96: ערך discriminator שמתאים למאפיין מוּרש (constructor) החזיר את הקלט הגולמי
test('GHSA-wr5m-5jph-8m96: ערך __t של "constructor" אינו עוקף את המסמך של mongoose', () => {
  const suffix = Date.now();
  const Base = mongoose.model(
    `AdvisoryBase${suffix}`,
    new mongoose.Schema({ name: String }),
  );
  Base.discriminator(`AdvisoryChild${suffix}`, new mongoose.Schema({ extra: String }));
  let doc;
  try {
    doc = new Base({ name: 'x', __t: 'constructor' });
  } catch {
    return; // זריקת שגיאה אף היא התנהגות תקינה (לא type confusion)
  }
  assert.ok(doc instanceof mongoose.Document, 'התקבל אובייקט גולמי במקום מסמך mongoose');
});

// GHSA-pcrw-h46h-c93h: sanitizeFilter לא הופעל על countDocuments
dbTest('GHSA-pcrw-h46h-c93h: sanitizeFilter חל על countDocuments (אופרטור בקלט מותאם כערך מילולי)', async () => {
  const Account = mongoose.model(
    `AdvisoryAccount${Date.now()}`,
    new mongoose.Schema({ username: String, password: mongoose.Schema.Types.Mixed }),
  );
  await Account.create({ username: 'victim', password: 'secret' });
  const injected = { username: 'victim', password: { $ne: null } };
  assert.equal(await Account.countDocuments(injected).setOptions({ sanitizeFilter: true }), 0);
  // ביקורת: בלי ההגנה אותו מסנן מתאים, כלומר המבחן באמת בודק משהו
  assert.equal(await Account.countDocuments({ ...injected }), 1);
});

// GHSA-gg4r-jv3p-qx3c: sanitizeFilter ברמת החיבור דווח כפעיל אך לא הופעל בשאילתות
dbTest('GHSA-gg4r-jv3p-qx3c: sanitizeFilter ברמת החיבור מופעל בפועל על שאילתות', async () => {
  const { host, port } = mongoose.connection;
  const conn = await mongoose
    .createConnection(`mongodb://${host}:${port}/advisory_conn_test`, { sanitizeFilter: true })
    .asPromise();
  try {
    const Account = conn.model(
      'AdvisoryConnAccount',
      new mongoose.Schema({ username: String, password: mongoose.Schema.Types.Mixed }),
    );
    await Account.create({ username: 'victim', password: 'secret' });
    const injected = { username: 'victim', password: { $ne: null } };
    assert.equal(await Account.findOne(injected).lean(), null);
    assert.equal(await Account.countDocuments(injected), 0);
    assert.ok(await Account.findOne({ username: 'victim', password: 'secret' }).lean());
  } finally {
    await conn.dropDatabase();
    await conn.close();
  }
});

// GHSA-25v4-hrwm-qj9f: sanitizeFilter לא חסם אופרטורים פנימיים ברמה העליונה ($_internalSchemaXor)
dbTest('GHSA-25v4-hrwm-qj9f: sanitizeFilter דוחה אופרטור $ פנימי ברמה העליונה של המסנן', async () => {
  const Account = mongoose.model(
    `AdvisoryXor${Date.now()}`,
    new mongoose.Schema({ username: String, password: mongoose.Schema.Types.Mixed }),
  );
  await Account.create({ username: 'victim', password: 'secret' });
  const injected = { $_internalSchemaXor: [{ password: { $ne: null } }, { username: 'nobody' }] };
  let result;
  try {
    result = await Account.find(injected).setOptions({ sanitizeFilter: true }).lean();
  } catch {
    return; // דחייה מפורשת של המסנן היא התנהגות תקינה
  }
  assert.equal(result.length, 0, 'האופרטור הפנימי עקף את sanitizeFilter');
});

// GHSA-xfcm-rmv3-crmq: sanitizeProjection אפשר לכלול שדות select:false דרך +path
dbTest('GHSA-xfcm-rmv3-crmq: sanitizeProjection אינו מחזיר שדה select:false שהתבקש עם +path', async () => {
  const User = mongoose.model(
    `AdvisoryProjection${Date.now()}`,
    new mongoose.Schema({
      name: String,
      password: { type: String, select: false },
    }),
  );
  await User.create({ name: 'victim', password: 'secret' });
  let doc;
  try {
    doc = await User.findOne({ name: 'victim' })
      .sanitizeProjection(true)
      .select('-name +password')
      .lean();
  } catch {
    return; // דחייה מפורשת היא התנהגות תקינה
  }
  assert.equal(doc?.password, undefined, 'שדה select:false דלף דרך הקרנה לא מהימנה');
});
