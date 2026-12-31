'use client'

import { useEffect, useMemo, useState } from 'react'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import { cardClasses } from '@/components/ui/Card'
import CheckRow from '@/components/ui/CheckRow'
import Ltr from '@/components/ui/Ltr'
import Notice from '@/components/ui/Notice'
import Skeleton from '@/components/ui/Skeleton'
import LoadError from '@/components/admin/list/LoadError'
import SaveBar from './SaveBar'
import { loadRepos } from './aiAdminApi'

const LOAD_FAILED = 'לא הצלחנו לטעון את רשימת המאגרים.'
const keyOf = (names) => [...names].map((n) => n.toLowerCase()).sort().join('\n')

/**
 * לשונית "מאגרים": אילו מאגרים פרטיים של הארגון ב-GitHub ה-AI רשאי לקרוא ולשנות (באישור). ציבוריים — תמיד מותרים.
 * שמות ברשימה שכבר לא נמצאים בארגון — מוצגים בנפרד, ואפשר להסיר אותם.
 * @param {{ settings: any, onSave: (patch: object) => Promise<any> }} props
 */
export default function ReposTab({ settings, onSave }) {
  const savedList = useMemo(() => settings.privateRepoAllowlist || [], [settings.privateRepoAllowlist])
  const [selected, setSelected] = useState(savedList)
  const [base, setBase] = useState(savedList)
  const [data, setData] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [refresh, setRefresh] = useState({ key: 0, force: false })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [justSaved, setJustSaved] = useState(false)

  if (keyOf(savedList) !== keyOf(base)) {
    setBase(savedList)
    setSelected(savedList)
  }

  useEffect(() => {
    if (!settings.githubConfigured) return undefined
    let cancelled = false
    loadRepos(refresh.force)
      .then((json) => { if (!cancelled) { setData(json); setLoadError(null) } })
      .catch((err) => { if (!cancelled) { setLoadError(err); setData(null) } })
    return () => { cancelled = true }
  }, [refresh, settings.githubConfigured])

  const isOn = (name) => selected.some((n) => n.toLowerCase() === name.toLowerCase())
  const toggle = (name, on) => {
    setJustSaved(false)
    setError(null)
    setSelected((list) => (on ? [...list, name] : list.filter((n) => n.toLowerCase() !== name.toLowerCase())))
  }
  const dirty = keyOf(selected) !== keyOf(savedList)

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      const fresh = await onSave({ privateRepoAllowlist: selected })
      setBase(fresh.privateRepoAllowlist)
      setSelected(fresh.privateRepoAllowlist)
      setJustSaved(true)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  if (!settings.githubConfigured) {
    return (
      <Notice tone="warning" title="אין חיבור ל-GitHub">
        לא הוגדר בשרת חיבור ל-GitHub (Otzaria Bot), ולכן כלי ה-GitHub של ה-AI לא זמינים ואי אפשר לבחור מאגרים.
      </Notice>
    )
  }

  const privateRepos = data?.repos.filter((r) => r.private) || []
  const publicCount = data ? data.repos.length - privateRepos.length : 0
  const missing = (data?.missing || []).filter((n) => isOn(n))

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-body-md text-on-surface-variant">
          ה-AI ניגש ל-GitHub דרך Otzaria Bot. מאגרים ציבוריים מותרים תמיד{data ? ` (${publicCount} בארגון)` : ''}; מאגר פרטי — רק אם סומן כאן.
          כל שינוי במאגר מחכה לאישור של משתמש בשיחה.
        </p>
        <Button variant="text" size="sm" icon="refresh" onClick={() => { setData(null); setRefresh((r) => ({ key: r.key + 1, force: true })) }}>רענן מ-GitHub</Button>
      </div>
      {!settings.githubTools && <Notice tone="info">כלי ה-GitHub כבויים כרגע (לשונית &quot;כללי&quot;) — הבחירה כאן תחול כשיופעלו.</Notice>}

      {loadError ? (
        <LoadError error={loadError} title={LOAD_FAILED} onRetry={() => setRefresh((r) => ({ key: r.key + 1, force: false }))} />
      ) : !data ? (
        <div className={cardClasses({ className: 'flex flex-col gap-3 p-4' })} aria-busy="true" aria-label="טוען">
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-10" />)}
        </div>
      ) : (
        <section aria-labelledby="ai-private-repos" className={cardClasses({ padding: 'md', className: 'flex flex-col gap-2' })}>
          <h2 id="ai-private-repos" className="text-title-md text-on-surface">מאגרים פרטיים ({privateRepos.length})</h2>
          {privateRepos.length === 0 ? (
            <p className="text-body-sm text-on-surface-variant">לבוט אין גישה לאף מאגר פרטי בארגון.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-outline-variant">
              {privateRepos.map((r) => (
                <li key={r.name}>
                  <CheckRow checked={isOn(r.name)} onChange={(on) => toggle(r.name, on)} disabled={busy}>
                    <span className="flex flex-col">
                      <span className="flex flex-wrap items-center gap-2">
                        <Ltr className="font-mono">{r.name}</Ltr>
                        {r.archived && <Badge>בארכיון (קריאה בלבד)</Badge>}
                      </span>
                      {r.description && <span className="text-body-sm text-on-surface-variant"><bdi>{r.description}</bdi></span>}
                    </span>
                  </CheckRow>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {missing.length > 0 && (
        <Notice tone="warning" title="מאגרים ברשימה שלא נמצאו בארגון">
          <span className="flex flex-col gap-1">
            <span>ייתכן שנמחקו, ששמם שונה או שלבוט אין אליהם גישה. אפשר להסיר אותם מהרשימה:</span>
            {missing.map((n) => (
              <CheckRow key={n} checked onChange={(on) => toggle(n, on)} disabled={busy}><Ltr className="font-mono">{n}</Ltr></CheckRow>
            ))}
          </span>
        </Notice>
      )}

      <SaveBar dirty={dirty} busy={busy} onSave={save} onReset={() => { setSelected(savedList); setError(null) }} error={error} saved={justSaved} />
    </div>
  )
}
