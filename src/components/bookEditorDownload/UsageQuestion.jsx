import AppIcon from '@/components/ui/AppIcon'
import { CHECKBOX } from '@/components/ui/fieldStyles'

const optionsFor = (mobile) => [
  {
    value: 'installed',
    icon: 'install_desktop',
    title: mobile ? 'במחשב אחד קבוע' : 'במחשב הזה',
    text: 'מתקינים פעם אחת, והתוכנה והעמודים נשמרים במחשב.',
  },
  {
    value: 'portable',
    icon: 'usb',
    title: 'במחשב אחר, או בכמה מחשבים',
    text: 'בלי התקנה. שומרים את התוכנה על דיסק-און-קי, והעבודה עוברת איתו ממחשב למחשב.',
  },
]

/**
 * השאלה שקובעת אם להציע התקנה או גרסה ניידת, במילים של המשתמש ולא במונחים טכניים.
 * value=null — עוד לא נענתה. mobile — החלון נפתח מטלפון, ולכן אין "המחשב הזה".
 */
export default function UsageQuestion({ value, onChange, mobile = false }) {
  return (
    <fieldset>
      <legend className="mb-3 text-title-md text-on-surface">איפה תשתמשו בתוכנה?</legend>
      <div className="grid gap-3">
        {optionsFor(mobile).map((option) => (
          <label
            key={option.value}
            className="flex cursor-pointer items-start gap-3 rounded-(--radius-control) border border-outline-variant bg-(--field-bg) p-4 hover:bg-surface-selected has-checked:border-primary has-checked:bg-secondary-container"
          >
            <input
              type="radio"
              name="book-editor-usage"
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
              className={`${CHECKBOX} mt-1`}
            />
            <span className="min-w-0 flex-1">
              <span className="block text-title-sm text-on-surface">{option.title}</span>
              <span className="mt-0.5 block text-body-sm text-on-surface-variant">{option.text}</span>
            </span>
            <AppIcon name={option.icon} className="shrink-0 text-icon-xl text-primary" />
          </label>
        ))}
      </div>
    </fieldset>
  )
}
