'use client'

import { useState } from 'react'
import { APP_ONLY_KINDS, RULE_KINDS, RULE_KIND_INFO, describeRule, normalizeRuleText, previewRuleOp, ruleProblem, sameRule } from '@/lib/acronyms/aliasRules'
import { isRuleOp } from '@/lib/acronyms/changes'

const PREVIEW_LIMIT = 200

function RulePreview({ preview, room, onConfirm, onCancel }) {
  const { op, diff } = preview
  const gained = diff.filter((d) => d.gained.length).length
  const lost = diff.filter((d) => d.lost.length).length
  return (
    <div className="mt-3 rounded-lg border border-info-200 bg-info-50 p-3 text-sm">
      <div className="font-medium text-on-surface mb-1">
        {op.type === 'rule-add' ? 'הוספת' : 'מחיקת'} הכלל "{describeRule(op)}" ({RULE_KIND_INFO[op.kind]?.label || op.kind})
      </div>
      <div className="text-on-surface/80 mb-2">
        {APP_ONLY_KINDS.has(op.kind)
          ? 'התוכנה מחילה את הכלל לפי הקטגוריות שבספרייה, ולכן אי אפשר להציג כאן את הכינויים שישתנו.'
          : diff.length === 0 ? 'לא ישתנה אף כינוי נגזר.' : `${gained} ספרים יקבלו כינויים נגזרים, ו-${lost} יאבדו כינויים נגזרים.`}
      </div>
      {diff.length > 0 && (
        <div className="max-h-64 overflow-y-auto border rounded-lg divide-y bg-white">
          {diff.slice(0, PREVIEW_LIMIT).map((d) => (
            <div key={d.book} className="px-3 py-1.5">
              <span className="font-medium">{d.book}</span>
              {d.gained.length > 0 && <span className="text-success-800"> + {d.gained.join(', ')}</span>}
              {d.lost.length > 0 && <span className="text-danger-700 line-through"> − {d.lost.join(', ')}</span>}
            </div>
          ))}
          {diff.length > PREVIEW_LIMIT && <div className="px-3 py-1.5 text-on-surface/60">ועוד {diff.length - PREVIEW_LIMIT} ספרים</div>}
        </div>
      )}
      <div className="mt-2 flex flex-wrap justify-end items-center gap-2">
        {room < 1 && <span className="text-danger-700">הסל מלא; שלחו אותו קודם.</span>}
        <button type="button" onClick={onCancel} className="px-3 py-1.5 rounded-lg border border-neutral-300">ביטול</button>
        <button type="button" disabled={room < 1} onClick={onConfirm} className="px-3 py-1.5 rounded-lg bg-primary text-on-primary disabled:opacity-50 flex items-center gap-1">
          <span className="material-symbols-outlined text-base">playlist_add</span>
          לסל
        </button>
      </div>
    </div>
  )
}

function NewRuleForm({ onPreview, onError }) {
  const [kind, setKind] = useState('phrase')
  const [pattern, setPattern] = useState('')
  const [replacement, setReplacement] = useState('')
  const op = { type: 'rule-add', kind, pattern: normalizeRuleText(pattern), replacement: kind === 'novellae_prefix' ? '' : normalizeRuleText(replacement) }
  const changed = (pattern && op.pattern !== pattern.trim()) || (replacement && op.replacement !== replacement.trim())

  const submit = () => {
    const problem = ruleProblem(op)
    if (problem) return onError(problem)
    onPreview(op, () => {
      setPattern('')
      setReplacement('')
    })
  }

  return (
    <div className="mt-4 border-t pt-3">
      <h3 className="font-bold text-on-surface mb-2">הצעת כלל חדש</h3>
      <div className="flex flex-col md:flex-row gap-2">
        <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="סוג הכלל" className="border rounded-lg px-3 py-2 bg-white">
          {RULE_KINDS.map((k) => (
            <option key={k} value={k}>{RULE_KIND_INFO[k].label}</option>
          ))}
        </select>
        <input type="text" value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder="המילים שבכותרת, למשל: תוספות" className="flex-1 border rounded-lg px-3 py-2" />
        {kind !== 'novellae_prefix' && (
          <input
            type="text"
            value={replacement}
            onChange={(e) => setReplacement(e.target.value)}
            placeholder={kind === 'after_al' ? 'החלופה (ריק = השמטה)' : 'החלופה, למשל: תוס'}
            className="flex-1 border rounded-lg px-3 py-2"
          />
        )}
        <button type="button" onClick={submit} className="px-4 py-2 rounded-lg border border-primary text-primary flex items-center gap-1">
          <span className="material-symbols-outlined text-base">visibility</span>
          תצוגה מקדימה
        </button>
      </div>
      <p className="text-xs text-on-surface/60 mt-1">{RULE_KIND_INFO[kind].help}</p>
      {changed && (
        <p className="text-xs text-on-surface/70 mt-1">
          הכלל נשמר בלי גרשיים ופיסוק: "{describeRule(op)}"
        </p>
      )}
    </div>
  )
}

/**
 * הכללים הכלליים (AliasRules): רשימה לפי סוג עם מספר הספרים שכל כלל תורם להם, והצעת הוספה או
 * מחיקה דרך הסל, אחרי תצוגה מקדימה של הספרים שמקבלים או מאבדים כינויים.
 * @param {{rules:object[], catalog:{ready:boolean, perRule:Map<number,number>, prepared:object[]|null, effective:Map, effectiveRules:object[]}, basket:object[], pending:object[], room:number, onAdd:(op:object)=>void, onError:(msg:string)=>void, onClose:()=>void}} props
 */
export default function AliasRulesPanel({ rules, catalog, basket, pending, room, onAdd, onError, onClose }) {
  const [preview, setPreview] = useState(null)
  const basketRules = basket.filter(isRuleOp)
  const pendingRules = pending.flatMap((cs) => (cs.ops || []).filter(isRuleOp).map((op) => ({ op, prNumber: cs.prNumber, prUrl: cs.prUrl })))
  const known = new Set(RULE_KINDS)
  const groups = [...RULE_KINDS, ...new Set(rules.map((r) => r.kind).filter((k) => !known.has(k)))]

  const showPreview = (op, after) => {
    if (!catalog.ready) return onError('הכינויים הנגזרים עדיין מחושבים; נסו שוב בעוד רגע')
    if (op.type === 'rule-add' && catalog.effectiveRules.some((r) => sameRule(r, op))) return onError('הכלל הזה כבר קיים')
    setPreview({ op, after, diff: previewRuleOp(catalog.prepared, catalog.effectiveRules, catalog.effective, op) })
  }

  const rowsOf = (kind) => [
    ...rules.filter((r) => r.kind === kind).map((r) => ({ rule: r, removing: basketRules.some((o) => o.type === 'rule-remove' && sameRule(o, r)) })),
    ...basketRules.filter((o) => o.type === 'rule-add' && o.kind === kind).map((o) => ({ rule: o, adding: true })),
  ]

  return (
    <div className="rounded-xl border border-surface-variant bg-white p-4 mb-4">
      <div className="flex items-center justify-between mb-2">
        <h2 className="text-lg font-bold text-on-surface flex items-center gap-1">
          <span className="material-symbols-outlined">rule</span>
          כללים כלליים
        </h2>
        <button type="button" onClick={onClose} aria-label="סגירה" className="p-1 rounded hover:bg-surface-variant">
          <span className="material-symbols-outlined">close</span>
        </button>
      </div>
      <p className="text-sm text-on-surface/70 mb-3">
        כלל כללי גוזר כינויים משם הספר, לכל הספרים שהוא מתאים להם, בלי כינוי מפורש לכל ספר. כינוי נגזר לא נוצר כשהוא שם או כינוי מפורש של ספר אחר,
        או כשהוא נגזר גם לספר אחר. המספר ליד כל כלל הוא מספר הספרים ברשימה שהוא תורם להם כינוי.
      </p>

      {groups.map((kind) => {
        const rows = rowsOf(kind)
        const info = RULE_KIND_INFO[kind]
        return (
          <section key={kind} className="mb-4">
            <h3 className="font-bold text-on-surface">{info?.label || `${kind} (סוג לא מוכר — אינו מוחל)`}</h3>
            {info && <p className="text-xs text-on-surface/60 mb-1">{info.help}</p>}
            {rows.length === 0 ? (
              <p className="text-sm text-on-surface/50">אין כללים מהסוג הזה</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {rows.map(({ rule, removing, adding }) => (
                  <div
                    key={`${rule.pattern}\u0000${rule.replacement}`}
                    className={`px-2 py-1 text-sm rounded-md border flex items-center gap-1 ${removing ? 'bg-danger-50 text-danger-700 border-danger-200 line-through' : adding ? 'bg-info-50 text-info-800 border-info-200' : 'bg-white border-neutral-300'}`}
                  >
                    <span>{describeRule(rule)}</span>
                    {adding ? (
                      <span className="text-xs text-on-surface/60">(בסל)</span>
                    ) : (
                      <span className="text-xs text-on-surface/60" title="מספר הספרים שהכלל תורם להם כינוי">
                        {APP_ONLY_KINDS.has(rule.kind) ? 'בתוכנה' : catalog.ready ? `${catalog.perRule.get(rule.id) || 0} ספרים` : '…'}
                      </span>
                    )}
                    {removing || adding ? (
                      <button type="button" onClick={() => onAdd({ ...rule, type: adding ? 'rule-remove' : 'rule-add' })} className="text-xs px-1 rounded bg-white border" aria-label="ביטול השינוי בסל">
                        <span className="material-symbols-outlined text-sm align-middle">undo</span>
                      </button>
                    ) : (
                      known.has(kind) && (
                        <button
                          type="button"
                          onClick={() => showPreview({ type: 'rule-remove', kind: rule.kind, pattern: rule.pattern, replacement: rule.replacement })}
                          className="text-xs px-1 rounded bg-white border border-danger-300 text-danger-700"
                          aria-label="הצעת מחיקה"
                        >
                          <span className="material-symbols-outlined text-sm align-middle">delete</span>
                        </button>
                      )
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        )
      })}

      {pendingRules.length > 0 && (
        <div className="mb-3 flex flex-wrap gap-2 text-sm">
          {pendingRules.map((p, i) => (
            <a key={i} href={p.prUrl} target="_blank" rel="noreferrer" className="px-2 py-1 rounded-md bg-warning-strong-50 text-warning-strong-800 border border-warning-strong-200 flex items-center gap-1">
              <span className="material-symbols-outlined text-sm">pending</span>
              {p.op.type === 'rule-add' ? 'כלל חדש' : 'מחיקת כלל'}: {describeRule(p.op)} (בבדיקה, #{p.prNumber})
            </a>
          ))}
        </div>
      )}

      {preview ? (
        <RulePreview
          preview={preview}
          room={room}
          onCancel={() => setPreview(null)}
          onConfirm={() => {
            onAdd(preview.op)
            preview.after?.()
            setPreview(null)
          }}
        />
      ) : (
        <NewRuleForm onPreview={showPreview} onError={onError} />
      )}
    </div>
  )
}
