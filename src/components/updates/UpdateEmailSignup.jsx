import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import { UPDATE_TOPICS, signupAddress } from '@/lib/update-notifications/topics';

export default function UpdateEmailSignup({ domain }) {
  return (
    <div className="space-y-8" dir="rtl">
      <div className="max-w-3xl mx-auto space-y-3 text-on-surface-variant leading-relaxed">
        <p>בחר את הנושאים שמעניינים אותך. בכל הודעה יופיע פירוט העדכון, כדי שתוכל להחליט מתי להוריד אותו גם בלי לפתוח אתר.</p>
        <p>להרשמה, שלח מייל לכתובת של הנושא הרצוי והשב להודעת האישור שתקבל. כל נושא דורש אישור נפרד, ואין צורך בחשבון באתר.</p>
        <p>ההרשמה מיועדת לפרסומים חדשים. אפשר להסיר כל נושא בתשובה להודעה שהתקבלה ממנו; ההרשמות האחרות יישמרו.</p>
      </div>
      {!domain && <p role="status" className="text-center text-on-surface-variant">ההרשמה לעדכונים אינה זמינה כרגע. אפשר לנסות שוב מאוחר יותר.</p>}
      <div className="grid gap-5 md:grid-cols-3">
        {Object.entries(UPDATE_TOPICS).map(([key, topic]) => {
          const address = signupAddress(key, domain);
          return (
            <Card as="section" key={key} padding="md" className="flex min-w-0 flex-col gap-4" aria-labelledby={`update-${key}`}>
              <h2 id={`update-${key}`} className="text-xl font-bold text-on-surface">{topic.label}</h2>
              <p className="flex-1 text-on-surface-variant leading-relaxed">{topic.description}</p>
              {address && <>
                <p dir="ltr" className="break-all text-sm text-on-surface-variant">{address}</p>
                <Button href={`mailto:${address}?subject=${encodeURIComponent(`הרשמה לקבלת ${topic.label}`)}`} icon="mail" fullWidth aria-label={`הרשמה במייל: ${topic.label}`}>
                  הרשמה במייל
                </Button>
              </>}
            </Card>
          );
        })}
      </div>
      <p className="text-center text-sm text-on-surface-variant">העדכונים כאן עוסקים בתוכנה ובתוכן המותקן בה. הרשמתך להתראות על ספרים הזמינים לעריכה באתר נשארת כפי שבחרת.</p>
    </div>
  );
}
