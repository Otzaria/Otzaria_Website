import Badge from '@/components/ui/Badge'
import Ltr from '@/components/ui/Ltr'
import RelativeTime from '@/components/ui/RelativeTime'
import LabelName from '@/components/developers/LabelName'
import { ROUTE_LABEL_PREFIX } from '@/lib/devhub/automation/freeTasks'
import { INFERRED_LABEL } from '@/lib/devhub/catalog'
import { PRIORITIES, priorityLabel } from '@/lib/devhub/projectFields'
import {
  CI_LABELS, EFFORT_LABELS, ISSUE_TYPE_LABELS, ITEM_STATE_LABELS, MERGEABLE_LABELS, PR_STATE_LABELS, REVIEW_DECISION_LABELS,
  SOURCE_BASIS_LABELS, SOURCE_LABELS, STATE_REASON_LABELS, WAITING_ON_LABELS, labelOf,
} from '@/lib/devhub/hub/labels'

const CI_TONE = { passing: 'success', failing: 'error', pending: 'warning', none: 'neutral', unknown: 'neutral' }
const dash = <span aria-label="אין ערך" className="text-on-surface-variant">—</span>

function List({ values, render = (v) => <Ltr>{v}</Ltr> }) {
  if (!values?.length) return dash
  return <span className="flex flex-wrap gap-x-2 gap-y-0.5">{values.map((v) => <span key={v}>{render(v)}</span>)}</span>
}

const prStateOf = (l) => (l.merged ? 'merged' : l.state === 'open' ? (l.draft ? 'draft' : 'open') : 'closed')

/** תא בודד לפי מזהה העמודה (columns.js); הקלט הוא WorkItem */
export default function ItemCell({ id, item }) {
  switch (id) {
    case 'number': return <Ltr>#{item.number}</Ltr>
    case 'repoHe': return <span>{item.repoHe}</span>
    case 'repo': return <Ltr className="font-mono">{item.repo}</Ltr>
    case 'state':
      return (
        <span className="flex flex-wrap items-center gap-1">
          <Badge tone={item.state === 'open' ? 'success' : 'neutral'} size="sm">{item.merged ? PR_STATE_LABELS.merged : labelOf(ITEM_STATE_LABELS, item.state)}</Badge>
          {item.stateReason && <span className="text-label-sm text-on-surface-variant">{labelOf(STATE_REASON_LABELS, item.stateReason)}</span>}
        </span>
      )
    case 'status': return item.status ? <span>{item.status}</span> : dash
    case 'assignees': return <List values={item.assignees} />
    case 'owner': {
      // אחראי ניתוב = תור (תווית route:<queue>), בנפרד מהמפתח המבצע (עמודת "מטפל"); בלי תור — המתחזקים המשוערים של המאגר
      const queue = (item.labels || []).find((l) => String(l).toLowerCase().startsWith(ROUTE_LABEL_PREFIX))
      if (queue) return <span title={`תווית ${queue}`} className="flex flex-wrap gap-x-2">תור: <Ltr>{queue.slice(ROUTE_LABEL_PREFIX.length)}</Ltr></span>
      return item.maintainers?.length
        ? <span title={INFERRED_LABEL} className="flex flex-wrap gap-x-2">{item.maintainers.map((m) => <span key={m.login}><Ltr>{m.login}</Ltr></span>)}<span className="text-label-sm text-on-surface-variant">(משוער)</span></span>
        : dash
    }
    case 'labels': return item.labels?.length ? <span className="flex flex-wrap gap-1">{item.labels.map((l) => <Badge key={l} size="sm"><LabelName name={l} /></Badge>)}</span> : dash
    case 'type': return item.issueType ? <span>{labelOf(ISSUE_TYPE_LABELS, item.issueType)}</span> : dash
    case 'priority':
      return item.priority
        ? <Badge size="sm" tone={item.priority === PRIORITIES[0].value || item.priority === PRIORITIES[1].value ? 'warning' : 'neutral'}>{priorityLabel(item.priority)}</Badge>
        : dash
    case 'effort': return item.effort ? <span>{labelOf(EFFORT_LABELS, item.effort)}</span> : dash
    case 'version': return item.milestone ? <Ltr>{item.milestone.title}</Ltr> : dash
    case 'prs':
      return item.linkedPrs?.length
        ? <span className="flex flex-wrap gap-x-2">{item.linkedPrs.map((p) => <span key={p.key}><Ltr>{p.key.slice(p.key.indexOf('#'))}</Ltr> <span className="text-label-sm text-on-surface-variant">{PR_STATE_LABELS[prStateOf(p)]}</span></span>)}</span>
        : <span className="text-on-surface-variant">{PR_STATE_LABELS.none}</span>
    case 'prState': {
      const open = (item.linkedPrs || []).find((p) => p.state === 'open' && !p.merged)
      return open ? <Badge tone={CI_TONE[open.ci]} size="sm">{labelOf(CI_LABELS, open.ci)}</Badge> : dash
    }
    case 'created': return item.createdAt ? <RelativeTime date={item.createdAt} /> : dash
    case 'updated': return item.updatedAt ? <RelativeTime date={item.updatedAt} /> : dash
    case 'waitingOn': return item.waitingOn && item.waitingOn !== 'none' ? <span>{labelOf(WAITING_ON_LABELS, item.waitingOn)}</span> : dash
    case 'area': return item.area ? <span>{item.area}{item.areaSource === 'repo' ? ' (לפי המאגר)' : ''}</span> : dash
    case 'source':
      return <span title={labelOf(SOURCE_BASIS_LABELS, item.sourceBasis || 'none')}>{labelOf(SOURCE_LABELS, item.source)}</span>
    case 'comments': return <span>{item.commentsCount}</span>
    // ===== PR =====
    case 'author': return item.author ? <Ltr>{item.author}</Ltr> : dash
    case 'reviewers': {
      const names = [...new Set([...(item.requestedReviewers || []), ...(item.reviewers || [])])]
      return <List values={names} />
    }
    case 'draft': return item.draft ? <Badge size="sm" tone="warning">{PR_STATE_LABELS.draft}</Badge> : dash
    case 'ci': return <Badge tone={CI_TONE[item.ci] || 'neutral'} size="sm">{labelOf(CI_LABELS, item.ci)}</Badge>
    case 'review':
      return item.reviewDecision
        ? <Badge size="sm" tone={item.reviewDecision === 'APPROVED' ? 'success' : item.reviewDecision === 'CHANGES_REQUESTED' ? 'warning' : 'info'}>{labelOf(REVIEW_DECISION_LABELS, item.reviewDecision)}</Badge>
        : dash
    case 'conflicts': return item.mergeable === 'CONFLICTING' ? <Badge size="sm" tone="error">{MERGEABLE_LABELS.CONFLICTING}</Badge> : <span className="text-on-surface-variant">{labelOf(MERGEABLE_LABELS, item.mergeable)}</span>
    case 'issues': return <List values={item.closingIssues} />
    case 'dependsOn': return item.stackedOn ? <Ltr>{item.stackedOn}</Ltr> : dash
    case 'idle':
      return item.idleDays == null ? dash : <span>{item.idleDays === 0 ? 'היום' : item.idleDays === 1 ? 'יום אחד' : `${item.idleDays} ימים`}</span>
    default: return null
  }
}

/** מוכן למיזוג — רק כש-classify קבע זאת (לא על סמך CI ירוק בלבד) */
export function ReadyBadge({ item }) {
  return item.kind === 'pr' && item.readyToMerge ? <Badge size="sm" tone="success">מוכן למיזוג</Badge> : null
}
