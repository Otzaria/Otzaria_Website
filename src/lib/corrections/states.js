/**
 * מצבי מערכת התיקונים (CONTRACT §5.2) — מופרדים, לא enum יחיד.
 * מעברים מתבצעים רק בעדכון אטומי מותנה-גרסה (ראו store.js).
 */

export const VERIFICATION_STATUS = ['not_requested', 'queued', 'in_progress', 'completed', 'failed', 'superseded', 'skipped_service_disabled'];
export const APPROVAL_AUTHORITY = ['none', 'service', 'volunteer'];
export const APPROVAL_SCOPE = ['none', 'technical_only', 'technical_and_content'];
export const MANUAL_STATUS = ['none', 'queued', 'claimed', 'released'];
export const PUBLISH_STATUS = ['not_ready', 'ready', 'in_progress', 'unknown_needs_reconcile', 'pr_opened', 'committed', 'failed', 'skipped_already_fixed'];
export const INCLUSION_STATUS = ['unknown', 'merged_to_main', 'included_in_release'];
// email_only: נשמר ונשלח במייל, בלי עיבוד במסלול תיקוני הטקסט; כולל דיווחי יעד קישור לצוות אוצריא.
export const REPORT_STATE = ['open', 'email_only', 'closed_published', 'closed_already_fixed', 'closed_rejected', 'closed_manual'];
export const JOB_TYPES = ['verify', 'publish'];
export const JOB_STATUS = ['pending', 'leased', 'done', 'failed', 'cancelled'];

export const isFinalState = (state) => typeof state === 'string' && state.startsWith('closed_');

export const HANDOFF_REASON_LABELS = {
  free_text: 'דיווח חופשי',
  legacy_report: 'דיווח ישן (לפני מערכת התיקונים)',
  reopened: 'נפתח מחדש אחרי סגירה',
  no_proposal: 'לא הוצע תיקון',
  service_disabled: 'השירות כבוי',
  service_not_configured: 'שירות בדיקה חיצונית עצמאית אינו מוגדר',
  service_misconfigured: 'הגדרת השירות שגויה',
  service_secret_missing: 'חסר סוד לשירות',
  service_paused: 'השירות הושהה ע"י מנהל',
  mock_forbidden_in_production: 'שרת דמה חסום בייצור',
  retries_exhausted: 'מוצו הניסיונות',
  deadline_exhausted: 'מוצה זמן ההמתנה',
  needs_content_review: 'נדרש אישור תוכן',
  needs_review: 'השירות ביקש הכרעה אנושית',
  service_conflict: 'השירות דיווח על התנגשות',
  service_modified_proposal: 'השירות שינה את ההצעה',
  inexact_match_review: 'השורה אותרה לפי התוכן בלי תגיות — נדרש אישור אנושי',
  auto_publish_not_permitted: 'פרסום אוטומטי אינו מותר',
  already_fixed_unverified: 'השירות טען "כבר תוקן" ולא אומת',
  manual_reject_review: 'השירות המליץ לדחות',
  unknown_reason_code: 'קוד סיבה לא מוכר מהשירות',
  invalid_response: 'תשובה פגומה מהשירות',
  response_mismatch: 'מזהים לא תואמים בתשובה',
  source_not_found: 'המקור לא אותר',
  source_ambiguous: 'המקור עמום (כמה התאמות)',
  source_changed: 'המקור השתנה',
  manual_only_source: 'מקור שאינו ניתן לאיתור אוטומטי',
  structural_change: 'שינוי מבני',
  source_changed_after_approval: 'המקור השתנה אחרי האישור',
  publish_failed: 'הפרסום נכשל',
  large_file_manual_apply: 'הקובץ גדול מדי לפרסום אוטומטי — מנהל הספרייה מחיל אותו ידנית',
  pr_closed_not_absorbed: 'ה-PR נסגר בלי מיזוג והתיקון לא נקלט ב-main',
  source_changed_after_pr_close: 'המקור השתנה אחרי סגירת ה-PR',
  pr_rejected_by_maintainer: 'מנהל הספרייה סימן את ה-PR כלא נקלט',
  pr_closed_unverified: 'ה-PR נסגר ולא ניתן היה לבדוק את main עד תום ההמתנה',
  pr_conflict_unhealable: 'ה-PR מתנגש עם main ואי אפשר להחיל את התיקון מחדש בוודאות',
  worker_error: 'תקלה פנימית חוזרת בעיבוד האוטומטי',
  volunteer_released: 'שוחרר ע"י מתנדב',
  claim_expired: 'תוקף השיוך פג',
  final_state: 'הדיווח כבר סגור',
  manual_active: 'מתנדב כבר מטפל',
  // מצב משיכה (CONTRACT §3.7)
  agent_not_configured: 'שירות הבדיקה (משיכה) אינו מוגדר',
  agent_misconfigured: 'הגדרת שירות הבדיקה (משיכה) שגויה',
  lease_expired_repeatedly: 'שירות הבדיקה איבד את המשימה שוב ושוב (קריסה או ניתוק)',
  prepare_failed: 'תקלה פנימית בהכנת הבדיקה האוטומטית',
  result_apply_failed: 'תקלה פנימית ביישום תשובת שירות הבדיקה',
};

// תצוגת הראיות של שירות הבדיקה למתנדבים (VerificationEvidence.jsx). קוד שאינו כאן מוצג כמו שהוא.
export const VERIFY_DECISION_LABELS = {
  approved: 'השירות המליץ לאשר',
  rejected: 'השירות המליץ לדחות',
  needs_review: 'השירות ביקש הכרעה אנושית',
  conflict: 'השירות דיווח על התנגשות',
  already_fixed: 'השירות טען שכבר תוקן',
}
export const VERIFY_REASON_LABELS = {
  ok: 'תקין',
  source_not_found: 'המקור לא אותר',
  source_ambiguous: 'המקור עמום',
  selection_not_found: 'הקטע המסומן לא נמצא',
  selection_ambiguous: 'הקטע המסומן עמום',
  source_changed: 'המקור השתנה',
  proposal_identical: 'ההצעה זהה למקור',
  proposal_invalid: 'ההצעה אינה תקינה',
  content_doubtful: 'התוכן מוטל בספק',
  content_wrong: 'התוכן שגוי',
  structural_change: 'שינוי מבני',
  out_of_scope: 'מחוץ לתחום הבדיקה',
  service_capacity: 'השירות עמוס',
  manual_required: 'נדרשת בדיקה ידנית',
}
export const EVIDENCE_KIND_LABELS = {
  scan_ocr: 'סריקה (זיהוי תווים)',
  scan_textlayer: 'שכבת טקסט של הסריקה',
  parallel_text: 'טקסט מקביל',
  site_page: 'עמוד באתר העריכה',
  lexical: 'מילון ולשון',
  llm: 'מודל שפה',
}
// תפקיד הראיה (evidence[].role); copy_of:<קבוצה> — לפי הקידומת
export const EVIDENCE_ROLE_LABELS = {
  same_work_witness: 'עד מאותו חיבור',
  quotation: 'ציטוט בחיבור אחר',
  copy_of: 'עותק של אותו נוסח (נספר כמקור אחד)',
  weak_lexical: 'ראיה מילונית חלשה',
}
/** תווית לתפקיד ראיה; תפקיד חסר או לא מוכר → null (בלי תווית). */
export function evidenceRoleLabel(role) {
  if (typeof role !== 'string' || !role) return null
  if (role.startsWith('copy_of:')) return EVIDENCE_ROLE_LABELS.copy_of
  return Object.prototype.hasOwnProperty.call(EVIDENCE_ROLE_LABELS, role) && role !== 'copy_of' ? EVIDENCE_ROLE_LABELS[role] : null
}
export const TRIAL_RULE_LABEL = 'כלל בניסיון — PR'
// אישור שבו השירות השמיט סימן ?/! שהמדווח הוסיף להצעה (verify-protocol.js, isAddedMarkDrop)
export const MARK_DROPPED_LABEL = 'הושמט סימן שהמדווח הוסיף'
export const MARK_DROPPED_NOTE = 'השירות אישר את תיקון המילה והשמיט סימן (? או !) שהמדווח הוסיף; מתפרסמת השורה בלי הסימן.'
// אישור שבו השירות תיקן את הרווח שבקצה הבחירה (trial_rule עם הסיומת _edge_space; verify-protocol.js, isEdgeSpaceRepair)
export const EDGE_SPACE_NOTE = 'השירות אישר את תיקון המילה והחזיר את הרווח שנשמט (או הסיר רווח כפול) בקצה הקטע שהמדווח סימן.'
export const EVIDENCE_SUPPORTS_LABELS = {
  fix: 'תומך בתיקון',
  original: 'תומך בנוסח הקיים',
  neither: 'אינו מכריע',
}
