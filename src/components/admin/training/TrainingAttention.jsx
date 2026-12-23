import WorkerAttentionNotice from '@/components/admin/ocr/WorkerAttentionNotice'

/**
 * אימון שהתחנה עצרה (needs_attention): הסיבה בעברית (אותה טבלת סיבות כמו בלוח ה-OCR) והנחיה שמתאימה לאימון.
 * הפעולות המוצעות של לוח ה-OCR מוסתרות, כי חלקן ("בטלו כאן") לא נכונות לאימון. האם אפשר לבטל מכאן — לפי
 * job.cancellable מהשרת: רק כשהתחנה עצרה מסיבה שמשמעותה שהאימון לא רץ (trainingCancellable).
 *
 * @param {{ job: { message?: string|null, cancellable?: boolean } }} props
 */
export default function TrainingAttention({ job }) {
  return <div className="flex flex-col gap-1">
    <WorkerAttentionNotice message={job.message} showAction={false} />
    <p>{job.cancellable
      ? 'התחנה עצרה לפני שהאימון רץ, ולכן מודל הספר לא השתנה. אפשר לתקן את התחנה ולהחזיר בה את העבודה לתור (requeue), או לבטל כאן ולשלוח בקשת אימון חדשה.'
      : 'ייתכן שהתחנה כבר יצרה או הפעילה מודל חדש, ולכן אי אפשר לבטל את האימון מכאן. הטיפול נעשה בתחנת האימון.'}</p>
  </div>
}
