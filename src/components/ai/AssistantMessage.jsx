'use client'

import { memo } from 'react'
import AppIcon from '@/components/ui/AppIcon'
import Button from '@/components/ui/Button'
import CopyButton from '@/components/ui/CopyButton'
import Loader from '@/components/ui/Loader'
import Notice from '@/components/ui/Notice'
import { fullDateText } from '@/lib/adminTerms'
import ApprovalCard from './ApprovalCard'
import MarkdownContent from './MarkdownContent'
import MessageForks from './MessageForks'
import ThinkingSection from './ThinkingSection'
import ToolActivity from './ToolActivity'
import { messageTimeText } from './timeFormat'

function InlineNote({ icon, children }) {
  return (
    <p className="inline-flex items-center gap-1.5 self-start rounded-pill bg-surface-container px-3 py-1 text-label-md text-on-surface-variant">
      <AppIcon name={icon} className="text-icon-sm" />
      {children}
    </p>
  )
}

/**
 * תשובה של Otzaria AI: חשיבה (מקופלת), פעילות כלים, הטקסט (Markdown, מתעדכן חי בזמן הכתיבה), כרטיסי
 * אישור לפעולות גיטהאב, הודעות (מודל חלופי / סיכום הקשר), שגיאה עם "נסה שוב", שם המודל, ופעולות —
 * העתקה והסתעפות מכאן.
 *
 * @param {{ message: any, results: Map<string, any>, forks?: any[], canRetry?: boolean, onRetry?: () => void,
 *   retrying?: boolean, onFork?: () => void, forking?: boolean, onDecide?: (action: any, decision: 'approve'|'reject') => Promise<unknown>,
 *   decidingId?: string|null, approvalBusy?: boolean, approvalDisabledReason?: string|null }} props
 */
function AssistantMessage({ message: m, results, forks, canRetry, onRetry, retrying, onFork, forking, onDecide, decidingId, approvalBusy, approvalDisabledReason }) {
  const streaming = m.status === 'streaming'
  const text = m.text || ''
  const time = messageTimeText(m.createdAt)
  return (
    <article aria-label="תשובת Otzaria AI" className="group flex flex-col gap-2">
      <p className="flex items-center gap-1.5 text-label-md text-on-surface-variant">
        <AppIcon name="smart_toy" className="text-icon-sm text-primary" />
        <span>Otzaria AI</span>
      </p>

      <ThinkingSection text={m.thinking || ''} thinkingNow={streaming && !text && !(m.tools || []).length} />
      <ToolActivity tools={m.tools} results={results} streaming={streaming} messageStatus={m.status} />
      {m.compacted && <InlineNote icon="history">ההקשר הקודם של השיחה סוכם כדי לפנות מקום</InlineNote>}

      {text ? (
        <div dir="auto" className="min-w-0">
          <MarkdownContent text={text} />
        </div>
      ) : (
        streaming && (m.tools || []).length > 0 && (
          <span className="text-primary">
            <Loader size="sm" decorative />
          </span>
        )
      )}

      {(m.actions || []).map((a) => (
        <ApprovalCard
          key={a.toolUseId}
          action={a}
          onDecide={(decision) => onDecide?.(a, decision)}
          busy={approvalBusy || decidingId === a.toolUseId}
          disabled={Boolean(approvalDisabledReason)}
          disabledReason={approvalDisabledReason || undefined}
        />
      ))}

      {m.fallback && <InlineNote icon="swap_horiz">התשובה הושלמה במודל חלופי</InlineNote>}
      {m.status === 'stopped' && <InlineNote icon="stop_circle">התשובה נעצרה</InlineNote>}
      {m.status === 'error' && (
        <Notice tone="error" role="alert" title="התשובה לא הושלמה">
          {m.error || 'אירעה שגיאה בזמן כתיבת התשובה.'}
        </Notice>
      )}
      {canRetry && (
        <div>
          <Button variant="outlined" size="sm" icon="refresh" loading={retrying} onClick={onRetry}>
            נסה שוב
          </Button>
        </div>
      )}

      {!streaming && (
        <div className="flex flex-wrap items-center gap-x-2 text-label-sm text-on-surface-variant">
          {text && <CopyButton text={text} label="העתקת התשובה" copiedLabel="התשובה הועתקה" />}
          {onFork && <Button variant="text" size="sm" icon="fork_right" iconOnly aria-label="הסתעפות מכאן" loading={forking} onClick={onFork} />}
          {m.model && <span dir="ltr" className="font-code">{m.model}</span>}
          {time && (
            <time dateTime={new Date(m.createdAt).toISOString()} title={fullDateText(m.createdAt)} suppressHydrationWarning>
              {time}
            </time>
          )}
        </div>
      )}
      <MessageForks forks={forks} />
    </article>
  )
}

export default memo(AssistantMessage)
