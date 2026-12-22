'use client'

import { useId, useState } from 'react'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import { cardClasses } from '@/components/ui/Card'
import ConfirmDialog from '@/components/ui/ConfirmDialog'
import Ltr from '@/components/ui/Ltr'
import Notice from '@/components/ui/Notice'
import RelativeTime from '@/components/ui/RelativeTime'
import { FIELD_ERROR, FIELD_HINT, FIELD_LABEL, fieldClasses } from '@/components/ui/fieldStyles'
import { saveApiKey } from './aiAdminApi'

const SOURCE = {
  env: { tone: 'info', text: 'מוגדר בשרת (משתנה סביבה)' },
  db: { tone: 'success', text: 'נשמר כאן (מוצפן)' },
  none: { tone: 'warning', text: 'לא הוגדר' },
}

const COPY = {
  api: {
    title: 'מפתח API',
    env: 'ANTHROPIC_API_KEY',
    placeholder: 'sk-ant-api…',
    hint: 'המפתח שבו הצ\'אט פונה ל-Claude. יוצרים אותו ב-Claude Console ← API keys. אחרי השמירה הוא מוצפן בשרת ולא מוצג שוב — רק 4 התווים האחרונים.',
  },
  admin: {
    title: 'מפתח Admin API (לא חובה)',
    env: 'ANTHROPIC_ADMIN_API_KEY',
    placeholder: 'sk-ant-admin…',
    hint: 'רק לקריאת העלות בפועל של הארגון ("סקירה"). לא משמש לשיחות. יוצרים אותו ב-Claude Console ← Settings ← Admin keys (מנהל הארגון ב-Anthropic).',
  },
}

/**
 * מצב מפתח אחד (API / Admin) וטופס להחלפה או מחיקה. המפתח שהוקלד נשלח לשרת ונמחק מהטופס מיד — הוא לא חוזר
 * מהשרת אף פעם (רק מקור ורמז "…1234"). מפתח ממשתנה סביבה — מוצג, ואי אפשר לערוך אותו כאן (ההסבר — בכרטיס).
 *
 * @param {{ field: 'api'|'admin', info: { source: 'env'|'db'|null, hint: string|null, updatedAt?: string|null, updatedByName?: string|null, decryptable?: boolean|null },
 *   onSaved: (settings: any) => void }} props
 */
export default function ApiKeyCard({ field, info, onSaved }) {
  const id = useId()
  const copy = COPY[field]
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [message, setMessage] = useState(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const source = SOURCE[info.source || 'none']
  const fromEnv = info.source === 'env'

  const send = async (next) => {
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      const data = await saveApiKey(field, next)
      setValue('')
      setConfirmClear(false)
      setMessage(next ? 'המפתח נשמר.' : 'המפתח נמחק.')
      onSaved(data.settings)
    } catch (err) {
      setError(err.message)
      setConfirmClear(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-labelledby={`${id}-title`} className={cardClasses({ padding: 'md', className: 'flex flex-col gap-4' })}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={`${id}-title`} className="text-title-md text-on-surface">{copy.title}</h2>
        <Badge tone={source.tone}>{source.text}</Badge>
      </div>

      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-body-md">
        <dt className="text-on-surface-variant">המפתח</dt>
        <dd>{info.hint ? <Ltr className="font-mono">{info.hint}</Ltr> : '—'}</dd>
        {info.updatedAt && (
          <>
            <dt className="text-on-surface-variant">עודכן</dt>
            <dd><RelativeTime date={info.updatedAt} />{info.updatedByName ? <> · <bdi>{info.updatedByName}</bdi></> : null}</dd>
          </>
        )}
      </dl>

      {info.decryptable === false && (
        <Notice tone="error" title="אי אפשר לפענח את המפתח השמור">מפתח ההצפנה בשרת הוחלף מאז שהמפתח נשמר. הזינו את המפתח מחדש.</Notice>
      )}

      {fromEnv ? (
        <p className="text-body-sm text-on-surface-variant">
          המפתח מוגדר במשתנה הסביבה <Ltr className="font-mono">{copy.env}</Ltr> בשרת, ולכן אי אפשר להחליף או למחוק אותו כאן.
          כדי לנהל אותו מהמסך — יש להסיר את המשתנה מהגדרות השרת.
        </p>
      ) : (
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (value.trim()) send(value) }}>
          <div>
            <label htmlFor={`${id}-input`} className={FIELD_LABEL}>{info.source ? 'מפתח חדש (במקום הנוכחי)' : 'מפתח'}</label>
            <input
              id={`${id}-input`}
              type="password"
              dir="ltr"
              value={value}
              onChange={(e) => { setValue(e.target.value); setError(null) }}
              placeholder={copy.placeholder}
              autoComplete="off"
              spellCheck={false}
              disabled={busy}
              aria-invalid={error ? true : undefined}
              aria-describedby={`${id}-hint${error ? ` ${id}-error` : ''}`}
              className={fieldClasses({ invalid: Boolean(error), className: 'font-mono' })}
            />
            <p id={`${id}-hint`} className={FIELD_HINT}>{copy.hint}</p>
            {error && <p id={`${id}-error`} role="alert" className={FIELD_ERROR}>{error}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="filled" size="sm" icon="key" loading={busy} disabled={!value.trim() || busy}>{info.source ? 'החלף מפתח' : 'שמור מפתח'}</Button>
            {info.source === 'db' && (
              <Button variant="text" size="sm" icon="delete" onClick={() => setConfirmClear(true)} disabled={busy}>מחק מפתח</Button>
            )}
            <p role="status" className="text-body-sm text-on-surface-variant">{message}</p>
          </div>
        </form>
      )}

      {confirmClear && (
        <ConfirmDialog
          title={`למחוק את ${copy.title.replace(' (לא חובה)', '')}?`}
          body={field === 'api' ? 'בלי מפתח הצ\'אט יפסיק לעבוד לכל המשתמשים, עד שיוזן מפתח חדש.' : 'העלות בפועל מ-Anthropic לא תוצג עוד במסך הסקירה.'}
          confirmLabel="מחק"
          busyLabel="מוחק…"
          busy={busy}
          tone="danger"
          onConfirm={() => send('')}
          onCancel={() => setConfirmClear(false)}
        />
      )}
    </section>
  )
}
