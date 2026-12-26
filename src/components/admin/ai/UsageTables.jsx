import { cardClasses } from '@/components/ui/Card'
import Ltr from '@/components/ui/Ltr'
import RelativeTime from '@/components/ui/RelativeTime'
import { formatNumber } from '@/lib/adminTerms'
import { formatTokens, formatUsd } from '@/lib/ai/adminFormat'
import AiTable from './AiTable'

const tokens = (r) => <Ltr>{`${formatTokens(r.inputTokens + r.cacheReadTokens)} / ${formatTokens(r.outputTokens)}`}</Ltr>

/** פירוק השימוש בתקופה לפי משתמש ולפי מודל — שתי טבלאות זו לצד זו במסך רחב */
export default function UsageTables({ byUser, byModel }) {
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <section aria-labelledby="ai-usage-by-user" className={cardClasses({ padding: 'md', className: 'flex min-w-0 flex-col gap-2' })}>
        <h2 id="ai-usage-by-user" className="text-title-md text-on-surface">לפי משתמש</h2>
        <AiTable
          caption="שימוש לפי משתמש"
          rowKey={(r) => r.userId || r.userName}
          rows={byUser}
          emptyText="אין שימוש בתקופה הזו."
          columns={[
            { key: 'userName', label: 'משתמש', render: (r) => <bdi>{r.userName}</bdi> },
            { key: 'calls', label: 'קריאות', align: 'end', render: (r) => formatNumber(r.calls) },
            { key: 'tokens', label: 'טוקנים (קלט / פלט)', align: 'end', render: tokens },
            { key: 'costUsd', label: 'עלות', align: 'end', render: (r) => <Ltr>{formatUsd(r.costUsd)}</Ltr> },
            { key: 'lastAt', label: 'פעילות אחרונה', render: (r) => (r.lastAt ? <RelativeTime date={r.lastAt} /> : '—') },
          ]}
        />
      </section>
      <section aria-labelledby="ai-usage-by-model" className={cardClasses({ padding: 'md', className: 'flex min-w-0 flex-col gap-2' })}>
        <h2 id="ai-usage-by-model" className="text-title-md text-on-surface">לפי מודל</h2>
        <AiTable
          caption="שימוש לפי מודל"
          rowKey={(r) => r.model}
          rows={byModel}
          emptyText="אין שימוש בתקופה הזו."
          columns={[
            { key: 'label', label: 'מודל', render: (r) => <Ltr>{r.label}</Ltr> },
            { key: 'calls', label: 'קריאות', align: 'end', render: (r) => formatNumber(r.calls) },
            { key: 'tokens', label: 'טוקנים (קלט / פלט)', align: 'end', render: tokens },
            { key: 'costUsd', label: 'עלות', align: 'end', render: (r) => <Ltr>{formatUsd(r.costUsd)}</Ltr> },
          ]}
        />
      </section>
    </div>
  )
}
