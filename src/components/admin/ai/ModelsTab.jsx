'use client'

import { useId, useMemo, useState } from 'react'
import Notice from '@/components/ui/Notice'
import AddModelForm from './AddModelForm'
import ModelRow from './ModelRow'
import SaveBar from './SaveBar'
import { addCustomModel, draftErrors, removeCustomModel, sameDraft, toDraft, toPayload, updateModel } from './modelsDraft'

/**
 * לשונית "מודלים": הפעלה/השבתה, ברירת מחדל, רמת מאמץ, שם ומחירים, והוספת מודל מותאם. הכול בטיוטה מקומית,
 * ונשמר יחד ב"שמור שינויים" (הבדיקה הסופית — בשרת).
 * @param {{ settings: any, onSave: (patch: object) => Promise<any> }} props
 */
export default function ModelsTab({ settings, onSave }) {
  const radioName = useId()
  const saved = useMemo(() => toDraft(settings.models, settings.defaultModel), [settings.models, settings.defaultModel])
  const [draft, setDraft] = useState(saved)
  const [base, setBase] = useState(saved)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [justSaved, setJustSaved] = useState(false)

  // ההגדרות התעדכנו מבחוץ (שמירה, או טעינה מחדש אחרי התנגשות) — הטיוטה מתאפסת לגרסה החדשה
  if (!sameDraft(saved, base)) {
    setBase(saved)
    setDraft(saved)
  }

  const errors = draftErrors(draft)
  const dirty = !sameDraft(draft, saved)
  const hasErrors = Boolean(errors.general) || Object.keys(errors.byModel).length > 0

  const save = async () => {
    if (hasErrors) {
      setError('יש שדות שגויים — תקנו אותם ונסו שוב.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const fresh = await onSave(toPayload(draft))
      // מה שהשרת שמר בפועל (מחירים מנורמלים) — כדי ש"יש שינויים" לא יישאר דלוק בגלל "4.0" מול "4"
      const next = toDraft(fresh.models, fresh.defaultModel)
      setBase(next)
      setDraft(next)
      setJustSaved(true)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const change = (next) => { setDraft(next); setJustSaved(false); setError(null) }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-body-md text-on-surface-variant">
        המודלים שמופעלים כאן מופיעים בבורר של המשתמשים. רמת המאמץ קובעת כמה המודל &quot;חושב&quot; לפני תשובה (יותר מאמץ — איטי ויקר יותר).
        המחירים משמשים להערכת העלות ולמכסות.
      </p>
      {errors.general && <Notice tone="warning">{errors.general}</Notice>}
      <ul className="flex flex-col gap-3" aria-label="המודלים">
        {draft.models.map((m) => (
          <ModelRow
            key={m.id}
            model={m}
            isDefault={draft.defaultModel === m.id}
            radioName={radioName}
            effortLevels={settings.effortLevels}
            errors={errors.byModel[m.id]}
            disabled={busy}
            onChange={(patch) => change(updateModel(draft, m.id, patch))}
            onMakeDefault={() => change({ ...draft, defaultModel: m.id })}
            onRemove={() => change(removeCustomModel(draft, m.id))}
          />
        ))}
      </ul>
      <AddModelForm
        disabled={busy}
        onAdd={(form) => {
          const r = addCustomModel(draft, form)
          if (r.errors) return r.errors
          change(r.draft)
          return null
        }}
      />
      <SaveBar dirty={dirty} busy={busy} onSave={save} onReset={() => change(saved)} error={error} saved={justSaved} />
    </div>
  )
}
