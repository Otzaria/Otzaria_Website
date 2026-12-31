'use client'

import { useEffect, useId, useRef, useState } from 'react'
import Button from '@/components/ui/Button'
import CheckRow from '@/components/ui/CheckRow'
import Dialog from '@/components/ui/Dialog'
import Notice from '@/components/ui/Notice'
import { fieldA11yProps, fieldClasses, fieldErrorId, fieldHintId } from '@/components/ui/fieldStyles'
import FormField, { FieldError, RequiredMark } from '@/components/plugins/form/FormField'
import ActionError from '@/components/admin/list/ActionError'
import { CLARITY_OPTIONS, LIMITS, MIN_PAGES, SCRIPT_OPTIONS, firstErrorField, validateSuggestion } from '@/lib/bookSuggestions/rules'
import RadioField from './RadioField'
import ScanLinkField from './ScanLinkField'
import { sendSuggestion } from './bookSuggestionsApi'

export const EMPTY_FORM = Object.freeze({
  bookName: '', authorEra: '', link: '', confirmedNew: false, pagesCommitment: '', clarity: '', scriptType: '', textStreams: '', notifyByEmail: false,
})

const digits = (value) => value.replace(/\D/g, '')

/**
 * טופס "הצעת ספר חדש" — כל השדות חובה; שליחה עם שדה חסר מסמנת את כל החסרים ומעבירה את הפוקוס לראשון.
 * הטיוטה (form) אצל ההורה, כך שסגירה בטעות לא מוחקת מה שכבר מולא.
 * @param {{ form: typeof EMPTY_FORM, onFormChange: (form: typeof EMPTY_FORM) => void, onSent: () => void, onClose: () => void }} props
 */
export default function SuggestBookDialog({ form, onFormChange, onSent, onClose }) {
  const base = useId()
  const ids = Object.fromEntries(Object.keys(EMPTY_FORM).map((field) => [field, `${base}-${field}`]))
  const [errors, setErrors] = useState({})
  const [focusRequest, setFocusRequest] = useState(null)
  const [failure, setFailure] = useState(null)
  const [sending, setSending] = useState(false)
  const inFlight = useRef(false)
  useEffect(() => {
    if (!sending && focusRequest?.field) document.getElementById(`${base}-${focusRequest.field}`)?.focus()
  }, [base, focusRequest, sending])

  const change = (field) => (value) => {
    onFormChange({ ...form, [field]: value })
    if (errors[field]) setErrors({ ...errors, [field]: undefined })
  }
  const showErrors = (next) => {
    setErrors(next)
    setFocusRequest({ field: firstErrorField(next) })
  }

  const submit = async (event) => {
    event.preventDefault()
    if (inFlight.current) return
    setFailure(null)
    const checked = validateSuggestion(form)
    if (!checked.ok) return showErrors(checked.errors)
    setErrors({})
    setFocusRequest(null)
    inFlight.current = true
    setSending(true)
    try {
      await sendSuggestion(checked.value)
      onSent()
    } catch (error) {
      if (Object.hasOwn(EMPTY_FORM, error?.code)) showErrors({ [error.code]: error.message })
      else setFailure({ text: error?.message || 'לא הצלחנו לשלוח את ההצעה. נסה שוב.', sessionExpired: Boolean(error?.sessionExpired) })
    } finally {
      inFlight.current = false
      setSending(false)
    }
    return undefined
  }

  const input = (field, props) => (
    <input
      {...fieldA11yProps(ids[field], { required: true, hint: true, error: errors[field] })}
      type="text"
      autoComplete="off"
      value={form[field]}
      maxLength={LIMITS[field]}
      onChange={(e) => change(field)(e.target.value)}
      className={fieldClasses({ invalid: Boolean(errors[field]) })}
      {...props}
    />
  )
  const numberInput = (field, maxLength) => input(field, {
    inputMode: 'numeric',
    maxLength,
    onChange: (e) => change(field)(digits(e.target.value)),
    className: fieldClasses({ invalid: Boolean(errors[field]), className: 'max-w-32' }),
  })

  return (
    <Dialog
      title="הצעת ספר חדש"
      subtitle="יש למלא את כל השדות המסומנים בכוכבית."
      onClose={() => { if (!inFlight.current) onClose() }}
      dismissible={!sending}
      footer={(
        <>
          <Button variant="text" onClick={onClose} disabled={sending}>ביטול</Button>
          <Button type="submit" form={`${base}-form`} variant="filled" icon="send" loading={sending} softDisabled={sending}>
            {sending ? 'בודקים ושולחים…' : 'שלח את ההצעה'}
          </Button>
        </>
      )}
    >
      <form id={`${base}-form`} noValidate onSubmit={submit}>
        <fieldset disabled={sending} className="flex min-w-0 flex-col gap-6 pt-1">
          <FormField id={ids.bookName} label="שם הספר" required error={errors.bookName}>
            {input('bookName', fieldA11yProps(ids.bookName, { required: true, error: errors.bookName }))}
          </FormField>

          <div className="flex flex-col gap-3">
            <FormField id={ids.authorEra} label="דור המחבר" required hint="למשל: ראשונים, אחרונים, או השנים שבהן חי המחבר." error={errors.authorEra}>
              {input('authorEra')}
            </FormField>
            <Notice tone="warning" role={null} title="איננו מכניסים ספרים של מחברים בני דורנו" />
          </div>

          <ScanLinkField id={ids.link} value={form.link} onChange={change('link')} error={errors.link} />

          <div>
            <p className="text-label-lg text-on-surface">האם בדקת שהספר אינו קיים כבר בתוכנה?<RequiredMark /></p>
            <CheckRow
              id={ids.confirmedNew}
              checked={form.confirmedNew}
              onChange={change('confirmedNew')}
              aria-required="true"
              aria-invalid={errors.confirmedNew ? true : undefined}
              aria-describedby={errors.confirmedNew ? fieldErrorId(ids.confirmedNew) : undefined}
            >
              כן, בדקתי בתוכנת אוצריא, והספר אינו קיים בה
            </CheckRow>
            {errors.confirmedNew && <FieldError id={ids.confirmedNew}>{errors.confirmedNew}</FieldError>}
          </div>

          <FormField id={ids.pagesCommitment} label="אם הספר יאושר, כמה עמודים תהיה מוכן לקחת על עצמך?" required hint={`מספר העמודים שתערוך בעצמך. כדי להציע ספר יש לקחת לפחות ${MIN_PAGES} עמודים.`} error={errors.pagesCommitment}>
            {numberInput('pagesCommitment', 5)}
          </FormField>

          <RadioField id={ids.clarity} label="האם הכתב ברור?" options={CLARITY_OPTIONS} value={form.clarity} onChange={change('clarity')} error={errors.clarity} />
          <RadioField id={ids.scriptType} label="איזה כתב זה?" options={SCRIPT_OPTIONS} value={form.scriptType} onChange={change('scriptType')} error={errors.scriptType} />

          <FormField id={ids.textStreams} label="כמה זרמי טקסט יש בדף?" required error={errors.textStreams}>
            <div id={fieldHintId(ids.textStreams)} className="mb-3 rounded-(--radius-control) bg-surface-container-low px-4 py-3 text-body-sm text-on-surface-variant">
              <p><strong className="text-on-surface">מה זה זרם טקסט?</strong> טקסט שנקרא ברצף בפני עצמו, וממשיך מעמוד לעמוד. סופרים כמה טקסטים כאלה מודפסים זה לצד זה באותו דף:</p>
              <ul className="mt-2 list-disc space-y-1 ps-5">
                <li>ספר רגיל, עם טקסט אחד בלבד: <strong>1</strong>. גם אם הוא מודפס בשני טורים, כי ממשיכים לקרוא מטור לטור.</li>
                <li>ספר עם הערות בתחתית הדף: <strong>2</strong> (הספר וההערות).</li>
                <li>דף גמרא עם רש&quot;י ותוספות: <strong>3</strong> (גמרא, רש&quot;י ותוספות).</li>
              </ul>
              <p className="mt-2">כותרות ומספרי עמודים לא נספרים. אם המספר משתנה מדף לדף, כתוב את המספר הגבוה ביותר.</p>
            </div>
            {numberInput('textStreams', 2)}
          </FormField>

          <Notice tone="info" role={null} title="את ההצעה ואת התשובה אפשר לראות בכל עת באזור האישי">
            <p>הכול נמצא שם, תחת &quot;הצעות הספרים שלי&quot;.</p>
            <CheckRow checked={form.notifyByEmail} onChange={change('notifyByEmail')} aria-describedby={`${base}-mail-hint`} className="mt-1">
              שלחו לי גם מייל כשהמנהלים יענו
            </CheckRow>
            <p id={`${base}-mail-hint`}>לא חובה. המייל יישלח לכתובת שבחשבון שלך, אם היא מאומתת.</p>
          </Notice>

          <ActionError error={failure} />
        </fieldset>
      </form>
    </Dialog>
  )
}
