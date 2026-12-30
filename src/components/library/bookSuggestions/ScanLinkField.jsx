'use client'

import { useRef, useState } from 'react'
import AppIcon from '@/components/ui/AppIcon'
import Loader from '@/components/ui/Loader'
import { cx } from '@/components/ui/cx'
import { fieldA11yProps, fieldClasses } from '@/components/ui/fieldStyles'
import FormField from '@/components/plugins/form/FormField'
import { normalizeLink } from '@/lib/bookSuggestions/rules'
import { checkSuggestionLink } from './bookSuggestionsApi'

const SOURCES = [
  { href: 'https://hebrewbooks.org/', name: 'HebrewBooks' },
  { href: 'https://books.google.co.il/', name: 'Google Books', note: '(חסום בנטפרי)' },
  { href: 'https://www.nli.org.il/he', name: 'הספרייה הלאומית' },
]

const RESULTS = {
  ok: { icon: 'check_circle', tone: 'text-success', text: 'הקישור נבדק ונפתח.' },
  invalid: { icon: 'link_off', tone: 'text-error', text: 'אי אפשר להשתמש בקישור הזה. יש להביא קישור לאתר ציבורי.' },
  missing: { icon: 'link_off', tone: 'text-error', text: 'הקישור לא נמצא באתר. כדאי לפתוח אותו בדפדפן ולהעתיק שוב.' },
  unverified: { icon: 'info', tone: 'text-on-surface-variant', text: 'האתר לא מאפשר לנו לבדוק את הקישור אוטומטית. אם הוא נפתח אצלך, אפשר לשלוח.' },
}

/**
 * קישור לסריקה: מאיפה אפשר להביא, ובדיקה שהקישור באמת קיים — כשיוצאים מהשדה. הבדיקה כאן היא עזרה בלבד: השרת
 * בודק שוב בשליחה, והוא שקובע.
 * @param {{ id: string, value: string, onChange: (value: string) => void, error?: string, disabled?: boolean }} props
 */
export default function ScanLinkField({ id, value, onChange, error, disabled = false }) {
  const [check, setCheck] = useState(null) // { link, status }
  const checkedRef = useRef(null)

  const runCheck = async () => {
    const link = normalizeLink(value)
    if (!link.ok || checkedRef.current?.link === link.value) return
    const pending = { link: link.value, status: 'checking' }
    checkedRef.current = pending
    setCheck(pending)
    let status = null
    try {
      status = (await checkSuggestionLink(link.value)).status
    } catch { /* בלי תוצאה — השליחה תבדוק */ }
    // קישור אחר נבדק בינתיים — התשובה הזו כבר לא רלוונטית
    if (checkedRef.current !== pending) return
    const recognized = Object.hasOwn(RESULTS, status)
    if (!recognized) checkedRef.current = null
    setCheck(recognized ? { link: link.value, status } : null)
  }

  const current = normalizeLink(value)
  const shown = check && current.ok && current.value === check.link && !error ? check.status : null
  const result = RESULTS[shown]

  return (
    <FormField
      id={id}
      label="קישור לסריקת PDF חופשית"
      required
      error={error}
      hint={(
        <>
          אפשר להביא מכל מקור שאין עליו זכויות יוצרים, לדוגמה:{' '}
          {SOURCES.map((source, index) => (
            <bdi key={source.href} dir="rtl">
              {index > 0 && (index === SOURCES.length - 1 ? ' או ' : ', ')}
              <a href={source.href} target="_blank" rel="noopener noreferrer" className="whitespace-nowrap text-primary underline underline-offset-2"><bdi>{source.name}</bdi></a>
              {source.note && ` ${source.note}`}
            </bdi>
          ))}
          . אפשר להביא קישור גם ממקורות נוספים.
        </>
      )}
    >
      <input
        {...fieldA11yProps(id, { required: true, hint: true, error })}
        type="url"
        dir="ltr"
        autoComplete="off"
        placeholder="https://"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={runCheck}
        disabled={disabled}
        className={fieldClasses({ invalid: Boolean(error) })}
      />
      <div role="status">
        {shown === 'checking' && <p className="mt-2 flex items-center gap-2 text-body-sm text-on-surface-variant"><Loader size="inline" decorative />בודקים את הקישור…</p>}
        {result && <p className={cx('mt-2 flex items-start gap-1.5 text-body-sm', result.tone)}><AppIcon name={result.icon} className="mt-0.5 shrink-0 text-[1.1rem]" /><span>{result.text}</span></p>}
      </div>
    </FormField>
  )
}
