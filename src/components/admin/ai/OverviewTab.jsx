'use client'

import { useEffect, useState } from 'react'
import SegmentedControl from '@/components/ui/SegmentedControl'
import Skeleton from '@/components/ui/Skeleton'
import LoadError from '@/components/admin/list/LoadError'
import { PERIOD_OPTIONS } from '@/lib/ai/adminFormat'
import { loadStats } from './aiAdminApi'
import BudgetBar from './BudgetBar'
import DailyChart from './DailyChart'
import PlatformCostCard from './PlatformCostCard'
import StatCards from './StatCards'
import UsageTables from './UsageTables'

const LOAD_FAILED = 'לא הצלחנו לטעון את הסטטיסטיקה.'

/**
 * לשונית "סקירה": בחירת תקופה, כרטיסי סיכום, ההוצאה החודשית מול התקרה, תרשים יומי, פירוק לפי משתמש ומודל,
 * והעלות בפועל מ-Anthropic (לפי בקשה).
 * @param {{ adminKeyConfigured: boolean }} props
 */
export default function OverviewTab({ adminKeyConfigured }) {
  const [period, setPeriod] = useState('30d')
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let cancelled = false
    loadStats(period)
      .then((json) => { if (!cancelled) { setData(json); setError(null) } })
      .catch((err) => { if (!cancelled) { setError(err); setData(null) } })
    return () => { cancelled = true }
  }, [period, reloadKey])

  const choose = (p) => { setData(null); setError(null); setPeriod(p) }

  return (
    <div className="flex flex-col gap-4">
      <SegmentedControl label="תקופה" options={PERIOD_OPTIONS} value={period} onChange={choose} className="self-start" />
      {error ? (
        <LoadError error={error} title={LOAD_FAILED} onRetry={() => { setError(null); setReloadKey((k) => k + 1) }} />
      ) : !data ? (
        <div className="flex flex-col gap-3" aria-busy="true" aria-label="טוען">
          <Skeleton className="h-24" />
          <Skeleton className="h-20" />
          <Skeleton className="h-56" />
        </div>
      ) : (
        <>
          <StatCards totals={data.totals} />
          <BudgetBar month={data.month} />
          <DailyChart series={data.series} granularity={data.granularity} />
          <UsageTables byUser={data.byUser} byModel={data.byModel} />
        </>
      )}
      <PlatformCostCard adminKeyConfigured={adminKeyConfigured} />
    </div>
  )
}
