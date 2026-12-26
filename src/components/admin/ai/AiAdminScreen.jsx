'use client'

import { useState } from 'react'
import { cardClasses } from '@/components/ui/Card'
import { cx } from '@/components/ui/cx'
import { FOCUS_RING } from '@/components/ui/focusRing'
import Skeleton from '@/components/ui/Skeleton'
import Tabs, { tabPanelProps } from '@/components/ui/Tabs'
import AdminScreenHeader from '@/components/admin/list/AdminScreenHeader'
import LoadError from '@/components/admin/list/LoadError'
import { adminScreenTitle } from '@/lib/adminNav'
import AuditTab from './AuditTab'
import GeneralTab from './GeneralTab'
import ModelsTab from './ModelsTab'
import OverviewTab from './OverviewTab'
import ProviderTab from './ProviderTab'
import ReposTab from './ReposTab'
import UsersTab from './UsersTab'
import { useAiSettings } from './useAiSettings'

const ID = 'ai-admin'

export const AI_ADMIN_TABS = [
  { id: 'overview', label: 'סקירה', icon: 'bar_chart' },
  { id: 'users', label: 'משתמשים ומכסות', shortLabel: 'משתמשים', icon: 'group' },
  { id: 'models', label: 'מודלים', icon: 'smart_toy' },
  { id: 'provider', label: 'ספק API', icon: 'key' },
  { id: 'repos', label: 'מאגרים', icon: 'folder' },
  { id: 'general', label: 'כללי', icon: 'settings' },
  { id: 'audit', label: 'יומן', icon: 'history' },
]

/** לשוניות שתלויות בהגדרות (נטענות פעם אחת לכל המסך) */
const NEEDS_SETTINGS = new Set(['overview', 'models', 'provider', 'repos', 'general'])

/**
 * מסך ניהול ה-AI (/library/admin/ai) — מנהל כללי בלבד. שבע לשוניות; לשונית נטענת בפעם הראשונה שנפתחת ונשארת
 * בזיכרון (מוסתרת) כשעוברים לאחרת — כך טיוטה שלא נשמרה לא הולכת לאיבוד במעבר בין לשוניות.
 * @param {{ initialTab?: string }} props
 */
export default function AiAdminScreen({ initialTab = 'overview' }) {
  const first = AI_ADMIN_TABS.some((t) => t.id === initialTab) ? initialTab : 'overview'
  const [tab, setTab] = useState(first)
  const [visited, setVisited] = useState(() => new Set([first]))
  const { settings, error, reload, save, replace } = useAiSettings()

  const choose = (id) => {
    setTab(id)
    setVisited((v) => (v.has(id) ? v : new Set(v).add(id)))
  }

  const renderPanel = (id) => {
    if (NEEDS_SETTINGS.has(id) && !settings) {
      if (error) return <LoadError error={error} title="לא הצלחנו לטעון את ההגדרות." onRetry={reload} />
      return (
        <div className={cardClasses({ className: 'flex flex-col gap-3 p-4' })} aria-busy="true" aria-label="טוען">
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-14" />)}
        </div>
      )
    }
    switch (id) {
      case 'overview': return <OverviewTab adminKeyConfigured={Boolean(settings.adminApiKey?.configured)} />
      case 'users': return <UsersTab />
      case 'models': return <ModelsTab settings={settings} onSave={save} />
      case 'provider': return <ProviderTab settings={settings} onReplace={replace} />
      case 'repos': return <ReposTab settings={settings} onSave={save} />
      case 'general': return <GeneralTab settings={settings} onSave={save} />
      case 'audit': return <AuditTab />
      default: return null
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <AdminScreenHeader
        title={adminScreenTitle('ai-admin')}
        description="צ'אט ה-AI של אוצריא: שימוש ועלויות, מכסות למשתמשים, מודלים, מפתח ה-API, מאגרים והגדרות."
      />
      <Tabs label="אזורי ניהול ה-AI" idPrefix={ID} items={AI_ADMIN_TABS} value={tab} onChange={choose} />
      {/* כל הלוחות קיימים (aria-controls של כל לשונית מצביע על לוח אמיתי); התוכן — רק אחרי ביקור ראשון */}
      {AI_ADMIN_TABS.map((t) => (
        <div key={t.id} {...tabPanelProps(ID, t.id)} hidden={t.id !== tab} className={cx('rounded-card', FOCUS_RING)}>
          {visited.has(t.id) && renderPanel(t.id)}
        </div>
      ))}
    </div>
  )
}
