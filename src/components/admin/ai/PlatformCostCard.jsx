'use client'

import { useId, useState } from 'react'
import Button from '@/components/ui/Button'
import { cardClasses } from '@/components/ui/Card'
import Ltr from '@/components/ui/Ltr'
import RelativeTime from '@/components/ui/RelativeTime'
import { formatUsd } from '@/lib/ai/adminFormat'
import { loadPlatformCost } from './aiAdminApi'

/**
 * העלות בפועל מ-Anthropic מתחילת החודש (Usage & Cost Analytics, במפתח ה-Admin) — רק בלחיצה, להשוואה מול
 * ההערכה הפנימית. של כל הארגון ב-Anthropic, בפיגור של עד 24 שעות. בלי מפתח Admin — הסבר איך מוסיפים.
 * @param {{ adminKeyConfigured: boolean }} props
 */
export default function PlatformCostCard({ adminKeyConfigured }) {
  const titleId = useId()
  const [state, setState] = useState({ data: null, error: null, busy: false })

  const load = async (refresh) => {
    setState((s) => ({ ...s, busy: true, error: null }))
    try {
      const data = await loadPlatformCost(refresh)
      setState({ data, error: data.ok === false ? data.error : null, busy: false })
    } catch (err) {
      setState({ data: null, error: err.message, busy: false })
    }
  }

  const ok = state.data?.ok
  return (
    <section aria-labelledby={titleId} className={cardClasses({ padding: 'md', className: 'flex flex-col gap-3' })}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={titleId} className="text-title-md text-on-surface">עלות בפועל מ-Anthropic (החודש)</h2>
        {adminKeyConfigured && (
          <Button variant="tonal" size="sm" icon="sync" onClick={() => load(Boolean(state.data))} loading={state.busy}>
            {state.data ? 'רענן' : 'טען עלות בפועל'}
          </Button>
        )}
      </div>
      {!adminKeyConfigured ? (
        <p className="text-body-sm text-on-surface-variant">כדי לראות כאן את החיוב בפועל, הוסיפו מפתח Admin API בלשונית &quot;ספק API&quot;. המספרים במסך הם הערכה לפי המחירון.</p>
      ) : (
        <>
          {state.error && <p role="alert" className="text-body-sm font-semibold text-error">{state.error}</p>}
          {ok && (
            <div className="flex flex-col gap-2" aria-live="polite">
              <p className="text-headline-sm tabular-nums text-on-surface"><Ltr>{formatUsd(state.data.totalUsd)}</Ltr></p>
              {state.data.byModel.length > 0 && (
                <ul className="flex flex-wrap gap-x-4 gap-y-1 text-body-sm text-on-surface-variant">
                  {state.data.byModel.map((m) => (
                    <li key={m.model || 'other'}><Ltr>{m.model || 'אחר'}</Ltr>: <Ltr>{formatUsd(m.usd)}</Ltr></li>
                  ))}
                </ul>
              )}
              <p className="text-body-sm text-on-surface-variant">
                {state.data.dataRefreshedAt ? <>הנתונים מלאים עד <RelativeTime date={state.data.dataRefreshedAt} /> · </> : 'עוד אין נתונים לחודש הזה · '}
                כל הארגון ב-Anthropic, לא רק האתר; מתעדכן בפיגור של עד 24 שעות.
              </p>
            </div>
          )}
          {!state.data && !state.error && <p className="text-body-sm text-on-surface-variant">נטען מ-Anthropic רק לפי בקשה.</p>}
        </>
      )}
    </section>
  )
}
