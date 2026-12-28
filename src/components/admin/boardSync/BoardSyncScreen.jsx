'use client'

import { useCallback, useEffect, useState } from 'react'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import CardSection from '@/components/ui/CardSection'
import ConfirmDialog from '@/components/ui/ConfirmDialog'
import ListLoading from '@/components/ui/ListLoading'
import Notice from '@/components/ui/Notice'
import RefreshButton from '@/components/ui/RefreshButton'
import { useToast } from '@/components/ui/Toast'
import AdminScreenHeader from '@/components/admin/list/AdminScreenHeader'
import LoadError from '@/components/admin/list/LoadError'
import { errorToast, requestJson } from '@/components/admin/list/adminRequest'
import { alertTexts, detailRows, gapRows, headlineNumbers, runRows, syncState } from '@/lib/adminBoardSync/boardSyncTerms'
import { adminScreenTitle } from '@/lib/adminNav'
import { fullDateText } from '@/lib/adminTerms'

const URL = '/api/ingest/control'
const LOAD_FAILED = 'לא הצלחנו לטעון את מצב הסנכרון.'

/**
 * מסך "סנכרון הלוחות" (/library/admin/board-sync): מצב השירות שמכניס משימות ובקשות מיזוג ללוחות של GitHub, מה דורש
 * טיפול, ומתג עצירה. קורא וכותב רק דרך /api/ingest/control; העצירה חלה מיד, בלי פריסה.
 */
export default function BoardSyncScreen() {
  const toast = useToast()
  const [health, setHealth] = useState(null)
  const [error, setError] = useState(null)
  const [loadedAt, setLoadedAt] = useState(null)
  const [loading, setLoading] = useState(true)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await requestJson(URL, { fallback: LOAD_FAILED, cache: 'no-store' })
      setHealth(data)
      setLoadedAt(Date.now())
      setError(null)
      return data
    } catch (err) {
      setError(err)
      return null
    } finally {
      setLoading(false)
    }
  }, [])

  // eslint-disable-next-line react-hooks/set-state-in-effect -- טעינה ראשונה של המסך
  useEffect(() => { load() }, [load])

  const setKill = async (stop) => {
    setBusy(true)
    try {
      await requestJson(URL, { method: 'POST', body: { action: stop ? 'kill' : 'resume' }, fallback: stop ? 'לא הצלחנו לעצור את הסנכרון.' : 'לא הצלחנו להפעיל את הסנכרון.' })
      const after = await load()
      if (after && after.killed !== stop) toast.show({ tone: 'error', message: 'הסנכרון עצור גם בהגדרות השרת, ואפשר להפעיל אותו רק שם.' })
      else toast.show({ message: stop ? 'הסנכרון נעצר' : 'הסנכרון הופעל' })
    } catch (err) {
      toast.show(errorToast(err, 'הפעולה נכשלה.'))
    } finally {
      setBusy(false)
      setConfirming(false)
    }
  }

  const state = health && syncState(health)
  const alerts = health ? alertTexts(health.alerts) : []

  return (
    <div className="flex flex-col gap-5">
      <AdminScreenHeader
        title={adminScreenTitle('board-sync')}
        description={<>משימות ובקשות מיזוג מכל מאגרי הארגון, בלוחות של GitHub.{loadedAt && <span className="block">נכון ל-{fullDateText(loadedAt)}</span>}</>}
        action={<RefreshButton onClick={load} busy={loading} />}
      />

      {error && !health && <LoadError error={error} title={LOAD_FAILED} onRetry={load} />}
      {!health && !error && <ListLoading rows={4} label="טוען את מצב הסנכרון" />}

      {health && (
        <>
          {error && <Notice tone="warning" title="הרענון נכשל">מוצג המצב האחרון שנטען.</Notice>}
          <Notice
            tone={state.tone}
            title={state.title}
            action={health.killed
              ? <Button variant="filled" size="sm" onClick={() => setKill(false)} loading={busy}>הפעל את הסנכרון</Button>
              : <Button variant="outlined" size="sm" onClick={() => setConfirming(true)}>עצור את הסנכרון</Button>}
          >
            {state.text}
          </Notice>

          <CardSection title="דורש טיפול">
            {alerts.length === 0
              ? <p className="text-body-md text-on-surface-variant">אין כרגע תקלות.</p>
              : <ul className="flex list-disc flex-col gap-1 ps-5 text-body-md text-on-surface">{alerts.map((a) => <li key={a.id}>{a.text}</li>)}</ul>}
          </CardSection>

          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {headlineNumbers(health).map((n) => (
              <div key={n.id} className="flex flex-col-reverse justify-end gap-1 rounded-(--card-radius) bg-surface-container-low p-4">
                <dt className="text-body-sm text-on-surface-variant">{n.label}</dt>
                <dd className={n.warn ? 'text-title-lg text-error' : 'text-title-lg text-on-surface'}>{n.value}</dd>
              </div>
            ))}
          </dl>

          <CardSection title="GitHub מול הלוחות" description={health.items.measuredAt ? `הספירה ב-GitHub: ${fullDateText(health.items.measuredAt)}.` : 'הספירה ב-GitHub תופיע אחרי ההשוואה הראשונה.'}>
            <table className="w-full text-body-md text-on-surface">
              <thead>
                <tr className="text-body-sm text-on-surface-variant">
                  <th scope="col" className="py-1 text-start font-normal"><span className="sr-only">מצב</span></th>
                  <th scope="col" className="py-1 text-start font-normal">משימות</th>
                  <th scope="col" className="py-1 text-start font-normal">בקשות מיזוג</th>
                </tr>
              </thead>
              <tbody>
                {gapRows(health).map((r) => (
                  <tr key={r.id} className="border-t border-outline-variant">
                    <th scope="row" className="py-2 text-start font-normal">{r.label}</th>
                    <td className="py-2">{r.issues}</td>
                    <td className="py-2">{r.prs}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardSection>

          <div className="grid gap-5 lg:grid-cols-2">
            <CardSection title="הרצות אחרונות">
              <ul className="flex flex-col text-body-md text-on-surface">
                {runRows(health).map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-outline-variant py-2 first:border-t-0">
                    <span className="min-w-0 flex-1">{r.label}</span>
                    {r.failed && <Badge tone="error">ההרצה האחרונה נכשלה</Badge>}
                    <span className="text-body-sm text-on-surface-variant">הצליחה לאחרונה: {r.lastOk}</span>
                  </li>
                ))}
              </ul>
            </CardSection>
            <CardSection title="פירוט">
              <dl className="flex flex-col text-body-md text-on-surface">
                {detailRows(health).map(([label, value]) => (
                  <div key={label} className="flex flex-wrap gap-x-3 border-t border-outline-variant py-2 first:border-t-0">
                    <dt className="min-w-0 flex-1">{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            </CardSection>
          </div>
        </>
      )}

      {confirming && (
        <ConfirmDialog
          title="לעצור את הסנכרון?"
          details={['אירועים חדשים מ-GitHub לא ייקלטו, ושום דבר לא ייכתב ללוחות.', 'פריטים שכבר בלוחות לא ישתנו.', 'אחרי הפעלה מחדש הסריקה תשלים את מה שהוחמץ.']}
          confirmLabel="עצור"
          busyLabel="עוצר…"
          busy={busy}
          tone="danger"
          onConfirm={() => setKill(true)}
          onCancel={() => setConfirming(false)}
        />
      )}
    </div>
  )
}
