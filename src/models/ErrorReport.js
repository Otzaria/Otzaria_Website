import mongoose from 'mongoose';
import { libraryVersionSortFields, VERSION_SORT_INDEX, STATE_VERSION_SORT_INDEX } from '../lib/corrections/listSort.js';
import {
  VERIFICATION_STATUS, APPROVAL_AUTHORITY, APPROVAL_SCOPE, MANUAL_STATUS, PUBLISH_STATUS, INCLUSION_STATUS, REPORT_STATE,
} from '../lib/corrections/states.js';

// גרסת הצעה — בלתי משתנה אחרי יצירתה; עריכה יוצרת revision חדשה.
const ProposalSchema = new mongoose.Schema({
  revision: { type: Number, required: true },
  author: { type: String, enum: ['user', 'service', 'volunteer'], required: true },
  authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  authorName: { type: String, default: null },
  originalLine: { type: String, required: true },
  originalSelection: { type: String, default: null },
  selectionOffset: { type: { unit: String, start: Number, end: Number, _id: false }, default: null },
  proposedText: { type: String, default: null },
  contextBefore: { type: String, default: '' },
  contextAfter: { type: String, default: '' },
  targetPath: { type: String, default: null },
  targetLineIndex: { type: Number, default: null },
  note: { type: String, default: null },
  createdAt: { type: Date, default: Date.now },
}, { _id: false });

const DecisionSchema = new mongoose.Schema({
  decisionId: String,
  source: { type: String, enum: ['service', 'volunteer', 'system'] },
  decision: String,
  scope: String,
  reasonCode: String,
  message: String,
  actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  actorName: String,
  revision: Number,
  generation: Number,
  changeId: String,
  stale: { type: Boolean, default: false },
  at: { type: Date, default: Date.now },
}, { _id: false });

const ErrorReportSchema = new mongoose.Schema({
  reportId: { type: String, required: true, unique: true }, // מזהה ייחודי לדיווח (client_report_id)
  senderEmail: { type: String, required: true }, // כתובת השולח
  subject: { type: String, required: true }, // נושא הדיווח
  bookTitle: { type: String, required: true }, // שם הספר
  currentRef: { type: String, required: true }, // מיקום בספר
  lineNumber: { type: Number, required: true }, // מספר שורה (לתצוגה בלבד)
  selectedText: { type: String, required: true }, // הטקסט המסומן (צילום תצוגה, לא מקור)
  errorDetails: { type: String, required: true }, // פירוט הטעות
  contextText: { type: String, required: true }, // טקסט הקשר
  filePath: { type: String, required: true }, // נתיב הקובץ (יחסי לספרייה, לא נתיב Git)
  sourceFolder: { type: String, required: true }, // תיקיית המקור
  libraryVersion: { type: String, default: 'unknown' }, // גרסת ספרייה של המשתמש
  // No defaults: an absent schema marker identifies reports awaiting the explicit backfill.
  libraryVersionSortKey: Number,
  libraryVersionSortSchema: Number,
  status: {
    type: String,
    enum: ['pending', 'in_progress', 'resolved', 'rejected'],
    default: 'pending'
  }, // סטטוס ישן — מסונכרן מ-state לתאימות
  assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, // למי הוקצה הדיווח
  adminNotes: { type: String }, // הערות מנהל
  resolvedAt: { type: Date }, // תאריך פתרון
  emailSent: { type: Boolean, default: false }, // האם נשלח מייל
  emailSentAt: { type: Date }, // תאריך שליחת המייל

  // ---- מערכת תיקוני הטקסט (כל השדות אופציונליים; דיווח ישן = free_text) ----
  schemaVersion: { type: Number, default: 1 },
  reportKind: { type: String, enum: ['free_text', 'text_correction', 'link_target'], default: 'free_text' },
  linkContext: { type: mongoose.Schema.Types.Mixed, default: undefined },
  proposedTarget: { type: String, default: undefined },
  // Only for a link report that is not the original "target" report (CONTRACT §2.6).
  linkProblem: { type: String, enum: ['not_a_link', 'wrong_target', 'missing_link'], default: undefined },
  contentDigest: { type: String, default: null },
  location: {
    type: { lineIndex: Number, bookId: Number, libraryBuildId: String, heRef: String, _id: false },
    default: null,
  },
  sourceHint: {
    type: { sourceFolder: String, sourceName: String, libraryRelativePath: String, repoPath: String, _id: false },
    default: null,
  },
  client: { type: { appVersion: String, platform: String, _id: false }, default: null },
  proposals: { type: [ProposalSchema], default: undefined },
  currentRevision: { type: Number, default: 0 },
  workflowGeneration: { type: Number, default: 0 },
  state: { type: String, enum: REPORT_STATE },
  resolvedSource: { type: mongoose.Schema.Types.Mixed, default: null },
  verification: {
    status: { type: String, enum: VERIFICATION_STATUS },
    requestId: String,
    requestedScope: String,
    attempts: Number,
    lastErrorClass: String,
    lastError: String,
    nextAttemptAt: Date,
    decisionId: String,
    decision: String,
    reasonCode: String,
    message: String,
    authorityExceeded: Boolean,
    completedAt: Date,
    // ראיות השירות (evidence[], חוזה B): להצגה למתנדבים בלבד
    evidence: {
      type: [{ kind: String, source: String, edition: String, ref: String, page: String, snippet: String, supports: String, score: Number, assetId: String, role: String, _id: false }],
      default: undefined,
    },
    // הסבר אוטומטי של מודל שפה (volunteer_explanation): להצגה למתנדבים בלבד, אינו משפיע על ההחלטה
    volunteerExplanation: { type: { text: String, model: String, note: String, _id: false }, default: undefined },
    // כלל בניסיון שהכריע אישור (trial_rule): הפרסום של האישור הזה רק ב-PR, בלי קשר למצב הפרסום הכללי
    trialRule: { type: String, default: undefined },
    // השירות השמיט באישור סימן ?/! שהמדווח הוסיף; מתפרסמת שורת השירות — לתצוגה בלבד
    markDropped: { type: Boolean, default: undefined },
    // המשימה הפעילה (worker.js): מזהה המשימה, ה-fence של התפיסה הנוכחית ותוקף ה-lease שלה (לעולם לא מאוחר מזה
    // שבמשימה). כל כתיבת החלטה מותנית בו — fence זהה ו-lease בתוקף ברגע הכתיבה; ביטול, השהיה, מתנדב או מעבר לידני
    // מנקים אותו באותו עדכון אטומי.
    activeJob: { type: { id: mongoose.Schema.Types.ObjectId, fence: Number, leaseExpiresAt: Date, _id: false }, default: undefined },
  },
  approval: {
    authority: { type: String, enum: APPROVAL_AUTHORITY },
    scope: { type: String, enum: APPROVAL_SCOPE },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    byName: String,
    at: Date,
    revision: Number,
    changeId: String,
  },
  manual: {
    status: { type: String, enum: MANUAL_STATUS },
    handoffReason: String,
    assignee: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    assigneeName: String,
    claimedAt: Date,
    leaseExpiresAt: Date,
    queuedAt: Date,
  },
  publish: {
    status: { type: String, enum: PUBLISH_STATUS },
    changeId: String,
    attemptId: String,
    attempts: Number,
    lastError: String,
    conflictReason: String,
    // כמה פעמים אישור של השירות שנפסל בהתנגשות פרסום חזר לשירות אחרי איתור מחדש (worker.js, MAX_CONFLICT_RESUBMITS)
    conflictResubmits: Number,
    commitSha: String,
    prNumber: Number,
    prUrl: String,
    branch: String,
    // ה-PR נסגר בלי מיזוג (זוהה ב-worker): ממתינים שהתיקון ייקלט ב-main. absorbed: נמצא שם ונסגר כפורסם.
    prClosedAt: Date,
    absorbed: Boolean,
    // תום ההמתנה, הבדיקה האחרונה מול main (תוצאה, sha של main ושל הקובץ) והערת הסגירה של מנהל הספרייה.
    absorptionDeadline: Date,
    absorptionCheck: { type: mongoose.Schema.Types.Mixed, default: undefined },
    prCloseComment: { type: mongoose.Schema.Types.Mixed, default: undefined },
    // הראיה האחרונה מקומיט (commit-evidence.js) — כשלא אומתה, כדי לא לחשב שוב על אותו main.
    commitEvidence: { type: mongoose.Schema.Types.Mixed, default: undefined },
    // ה-PR נבנה מחדש על main (pr-heal.js): הבסיס החדש (sha של main ושל הקובץ, השורה שנכתבה) ומספר הבניות.
    rebuilt: { type: mongoose.Schema.Types.Mixed, default: undefined },
    // מתי נקבע לראשונה שאי אפשר לבנות את ה-PR מחדש בוודאות (בתום healGraceSeconds — ידני).
    unhealableSince: Date,
    // המתנה מכוונת ({reason, at, by}): האוטומציה אינה בונה מחדש, אינה סוגרת ואינה מעבירה לידני עד שהסימון מוסר.
    hold: { type: mongoose.Schema.Types.Mixed, default: undefined },
    updatedAt: Date,
  },
  inclusion: {
    status: { type: String, enum: INCLUSION_STATUS },
    releaseId: String,
    at: Date,
  },
  // outbox: הצורך בעיבוד נשמר באותו מסמך כמו הדיווח (קליטה אטומית בלי טרנזקציה).
  dispatch: {
    verify: Boolean,
    publish: Boolean,
  },
  decisions: { type: [DecisionSchema], default: undefined },
  closedAt: Date,
  closeReason: String,
  // מייל התודה למדווח נשלח פעם אחת לדיווח, גם אם האישור נפסל ואושר שוב.
  reporterThanks: { sentAt: { type: Date, default: null } },
  reporterUnsubscribed: { type: Boolean, default: false },
}, { timestamps: true });

ErrorReportSchema.pre('validate', async function () {
  if (this.isNew || this.isModified('libraryVersion') || this.isModified('location.libraryBuildId')) {
    const hasVersion = this.isSelected('libraryVersion') || this.isModified('libraryVersion');
    const hasBuild = this.isSelected('location.libraryBuildId') || this.isModified('location.libraryBuildId');
    // A projected edit still needs both version sources. Read omitted values for the
    // calculation only: assigning them to the document would overwrite unselected data.
    const stored = !this.isNew && (!hasVersion || !hasBuild)
      ? await this.constructor.findById(this._id).select('libraryVersion location.libraryBuildId').lean()
      : null;
    Object.assign(this, libraryVersionSortFields({
      libraryVersion: hasVersion ? this.libraryVersion : stored?.libraryVersion,
      location: { libraryBuildId: hasBuild ? this.location?.libraryBuildId : stored?.location?.libraryBuildId },
    }));
  }
});

// אינדקס לחיפוש מהיר (reportId מקבל אינדקס אוטומטית דרך unique: true בהגדרת השדה)
ErrorReportSchema.index({ senderEmail: 1 });
ErrorReportSchema.index({ bookTitle: 1 });
ErrorReportSchema.index({ status: 1 });
ErrorReportSchema.index({ createdAt: -1 });
ErrorReportSchema.index(VERSION_SORT_INDEX);
ErrorReportSchema.index(STATE_VERSION_SORT_INDEX);
ErrorReportSchema.index({ state: 1, 'manual.status': 1, createdAt: -1 });
ErrorReportSchema.index({ 'dispatch.verify': 1 }, { partialFilterExpression: { 'dispatch.verify': true } });
ErrorReportSchema.index({ 'dispatch.publish': 1 }, { partialFilterExpression: { 'dispatch.publish': true } });
ErrorReportSchema.index({ 'publish.status': 1 });

export default mongoose.models.ErrorReport || mongoose.model('ErrorReport', ErrorReportSchema);
