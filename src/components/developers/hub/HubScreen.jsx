'use client'

import { usePathname, useRouter } from 'next/navigation'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react'
import Button from '@/components/ui/Button'
import EmptyState from '@/components/ui/EmptyState'
import Loader from '@/components/ui/Loader'
import Tabs, { tabPanelProps } from '@/components/ui/Tabs'
import { visibleColumns } from '@/lib/devhub/hub/columns'
import { applyInlineChange, milestoneOptionsByRepo } from '@/lib/devhub/hub/inlineActions'
import { mineTabById, mineTabsFor, tabCounts, tabPredicate } from '@/lib/devhub/hub/mineTabs'
import { buildScreenModel } from '@/lib/devhub/hub/screenModel'
import { DEFAULT_SORT, toggleSort } from '@/lib/devhub/hub/sorting'
import { encodeHubState } from '@/lib/devhub/hub/urlState'
import { upsertView, removeView } from '@/lib/devhub/hub/views'
import HubFilterBar from './HubFilterBar'
import HubToolbar from './HubToolbar'
import InlineActionPanel from './InlineActionPanel'
import ItemDrawer from './ItemDrawer'
import ItemsTable from './ItemsTable'
import PartialNotice from './PartialNotice'
import RepoScopePicker from './RepoScopePicker'
import { useHubPrefs } from './useHubPrefs'

const PAGE_SIZE = 100
const NOUNS = { issues: { plural: 'איסויים', empty: 'אין איסויים שמתאימים לבחירה.' }, prs: { plural: 'PR', empty: 'אין PR שמתאימים לבחירה.' } }

/**
 * מסך כל האיסויים / כל ה-PR (לקוח): מקבל מהשרת רק מה שהצופה רשאי לראות (מתארי מאגרים + פריטים) ומפעיל עליו את צינור
 * הבחירה, המסננים והמיון. רק מעבר "מצב" (פתוחים / סגורים...) או "כולל ארכיוניים" דורש טעינה מחדש מהשרת (router.replace);
 * כל השאר מתעדכן במקום ובכתובת (history.replaceState), בלי להכניס לכתובת שם של מאגר פרטי.
 * @param {{ kind: 'issues'|'prs', descriptors: object[], items: object[], partial: boolean, reasons: object[], repos: object[],
 *   total: number, fetchedAt: string, serverState: { state: string, includeArchived: boolean }, initialState: object,
 *   viewerLogin: string|null, userId: string|null, manage?: { actionsEnabled?: boolean, takeEnabled?: boolean }, mineTab?: string|null }} props
 * manage — ניהול ישיר מתוך הרשימה והחלונית (issues בלבד; כבוי כברירת מחדל, לפי מתגי השרת). mineTab — מזהה לשונית ראשונית: מפעיל את
 * לשוניות "שלי" (mineTabs.js) מעל אותו מסך, עם אותם מסננים, עמודות, מיון, חלונית ופעולות — בלי לוגיקה כפולה.
 */
export default function HubScreen({ kind, descriptors, items, partial, reasons, repos, total, fetchedAt, serverState, initialState, viewerLogin, userId, manage = {}, mineTab = null }) {
  const router = useRouter()
  const pathname = usePathname()
  const [pending, startTransition] = useTransition()
  const { prefs, update, ready } = useHubPrefs(userId)
  const [state, setState] = useState(initialState)
  const [activeViewId, setActiveViewId] = useState(null)
  const [limit, setLimit] = useState(PAGE_SIZE)
  const [open, setOpen] = useState(null)
  const [tab, setTab] = useState(mineTab)
  const [reload, setReload] = useState(0)
  // עדכון מקומי אחרי שינוי מוצלח, עד שהנתונים נטענים מחדש מהשרת (אז הפריטים החדשים מחליפים אותו)
  const [applied, setApplied] = useState({ base: items, map: {} })
  const nouns = NOUNS[kind]
  const manageOn = kind === 'issues' && Boolean(manage.actionsEnabled || manage.takeEnabled)
  const liveItems = useMemo(() => (applied.base === items ? items.map((i) => applied.map[i.key] ?? i) : items), [items, applied])
  const milestonesByRepo = useMemo(() => milestoneOptionsByRepo(items), [items])

  // צפיפות מההעדפות האישיות, אלא אם הכתובת קבעה אחרת
  const densityApplied = useRef(false)
  useEffect(() => {
    if (!ready || densityApplied.current) return
    densityApplied.current = true
    // eslint-disable-next-line react-hooks/set-state-in-effect -- העדפה מ-localStorage, שנטענת רק אחרי ה-hydration
    if (!new URLSearchParams(window.location.search).has('density') && prefs.density !== state.density) setState((s) => ({ ...s, density: prefs.density }))
  }, [ready, prefs.density, state.density])

  const predicate = useMemo(() => (tab ? tabPredicate(kind, tab, viewerLogin) : null), [kind, tab, viewerLogin])
  const model = useMemo(() => buildScreenModel({ items: liveItems, descriptors, state, prefs, viewerLogin, predicate }), [liveItems, descriptors, state, prefs, viewerLogin, predicate])
  const columns = useMemo(() => visibleColumns(kind, prefs.columns[kind]), [kind, prefs.columns])
  const repoCounts = useMemo(() => {
    const counts = {}
    for (const i of liveItems) counts[i.repo] = (counts[i.repo] || 0) + 1
    return counts
  }, [liveItems])
  const tabs = mineTab ? mineTabsFor(kind) : null
  const counts = useMemo(() => (tab ? tabCounts(kind, liveItems, { loadedState: serverState.state, viewerLogin }) : {}), [kind, tab, liveItems, serverState.state, viewerLogin])

  // סנכרון הכתובת; מצב/ארכיון שונים ממה שנטען — טעינה מחדש מהשרת
  const publicRepos = useMemo(() => new Set(descriptors.filter((d) => !d.private).map((d) => d.repo.toLowerCase())), [descriptors])
  const query = useMemo(() => encodeHubState(state, { isPublicRepo: (n) => publicRepos.has(String(n).toLowerCase()), resolvedRepos: model.scopeRepos }), [state, publicRepos, model.scopeRepos])
  const stale = state.filters.state !== serverState.state || state.scope.includeArchived !== serverState.includeArchived
  const first = useRef(true)
  const routerRef = useRef(router)
  useEffect(() => { routerRef.current = router })
  useEffect(() => {
    if (first.current) { first.current = false; return }
    const params = new URLSearchParams(query)
    if (tab) params.set('tab', tab)
    const qs = params.toString()
    const href = qs ? `${pathname}?${qs}` : pathname
    if (stale) startTransition(() => routerRef.current.replace(href, { scroll: false }))
    else window.history.replaceState(window.history.state, '', href)
  }, [query, stale, pathname, tab])

  const changeTab = (id) => {
    const t = mineTabById(kind, id)
    if (!t) return
    setTab(id)
    setActiveViewId(null)
    setLimit(PAGE_SIZE)
    setState((s) => ({ ...s, filters: { ...s.filters, state: t.serverState }, sort: t.sort ? t.sort : [...DEFAULT_SORT] }))
  }

  const patch = useCallback((next) => { setState((s) => ({ ...s, ...next })); setLimit(PAGE_SIZE) }, [])
  const setDensity = (density) => { patch({ density }); update((p) => ({ ...p, density })) }
  const views = prefs.views[kind]

  const saveView = (name) => {
    const next = upsertView(views, { id: activeViewId, name, state: { scope: state.scope, filters: state.filters, sort: state.sort } })
    setActiveViewId(activeViewId || next[next.length - 1].id)
    update((p) => ({ ...p, views: { ...p.views, [kind]: next } }))
  }
  const applyView = (id) => {
    const view = views.find((v) => v.id === id)
    if (!view) return
    setActiveViewId(id)
    patch({ scope: view.state.scope, filters: view.state.filters, sort: view.state.sort })
  }
  const deleteView = (id) => {
    setActiveViewId(null)
    update((p) => ({ ...p, views: { ...p.views, [kind]: removeView(p.views[kind], id) } }))
  }

  const activeItem = open ? liveItems.find((i) => i.key === open.key) ?? null : null
  const refresh = () => routerRef.current.refresh()
  const onApplied = (item, actionId, input) => {
    setApplied((a) => {
      const base = a.base === items ? a : { base: items, map: {} }
      const next = applyInlineChange(base.map[item.key] ?? item, actionId, input, { viewerLogin, milestones: milestonesByRepo.get(String(item.repo).toLowerCase()) ?? [] })
      return { base: items, map: { ...base.map, [item.key]: next } }
    })
    setReload((n) => n + 1)
  }
  const panelFor = (item) => (
    <InlineActionPanel key={item.key} item={item} viewerLogin={viewerLogin} actionsEnabled={Boolean(manage.actionsEnabled)} takeEnabled={Boolean(manage.takeEnabled)}
      milestones={milestonesByRepo.get(String(item.repo).toLowerCase()) ?? []} onApplied={onApplied} onRefresh={refresh} />
  )
  const rowActions = manageOn ? {
    render: (item, { expanded, toggle, panelId }) => (
      <Button variant={expanded ? 'filled' : 'tonal'} size="sm" onClick={toggle} aria-expanded={expanded} aria-controls={expanded ? panelId : undefined} aria-label={`ניהול: ${item.title}`}>ניהול</Button>
    ),
    renderPanel: (item) => <div className="max-w-xl">{panelFor(item)}</div>,
  } : null
  const shown = model.rows.slice(0, limit)
  const Panel = tabs ? 'div' : Fragment
  const panelProps = tabs ? { ...tabPanelProps('mine', tab), className: 'flex flex-col gap-4' } : {}

  if (!descriptors.length) return <EmptyState icon="account_tree" title="אין מאגרים להצגה" description="לא נמצאו מאגרים שאתם רשאים לראות." />

  return (
    <div className="flex flex-col gap-4" aria-busy={pending || stale}>
      {tabs && (
        <Tabs label={kind === 'issues' ? 'המשימות שלי' : 'ה-PRs שלי'} idPrefix="mine" value={tab} onChange={changeTab}
          items={tabs.map((t) => ({ id: t.id, label: t.label, count: counts[t.id] ?? undefined, countLabel: counts[t.id] == null ? undefined : `${counts[t.id]} ב${t.label}` }))} />
      )}
      {tabs && <p className="text-body-sm text-on-surface-variant">{mineTabById(kind, tab)?.hint}</p>}
      <Panel {...panelProps}>
      <PartialNotice partial={partial} reasons={reasons} total={total} repoCount={repos.filter((r) => r.ok).length} fetchedAt={fetchedAt} kind={kind} />
      <RepoScopePicker descriptors={descriptors} scope={state.scope} onScopeChange={(scope) => { setActiveViewId(null); patch({ scope }) }}
        groups={prefs.groups} onGroupsChange={(groups) => update((p) => ({ ...p, groups }))}
        favorites={prefs.favorites} onFavoritesChange={(favorites) => update((p) => ({ ...p, favorites }))} viewerLogin={viewerLogin} repoCounts={repoCounts} />
      <HubFilterBar kind={kind} filters={state.filters} onChange={(filters) => { setActiveViewId(null); patch({ filters }) }} facets={model.facets} viewerLogin={viewerLogin} />
      <HubToolbar kind={kind} sort={state.sort} onSortChange={(sort) => patch({ sort })} density={state.density} onDensityChange={setDensity}
        columns={prefs.columns[kind]} onColumnsChange={(c) => update((p) => ({ ...p, columns: { ...p.columns, [kind]: c } }))}
        views={views} activeViewId={activeViewId} onApplyView={applyView} onSaveView={saveView} onDeleteView={deleteView} />

      <p className="text-body-sm text-on-surface-variant" role="status">
        {pending || stale ? 'טוען מחדש מ-GitHub…' : `מוצגים ${shown.length} מתוך ${model.counts.shown} ${nouns.plural} (מתוך ${model.counts.total} בבחירת המאגרים)`}
      </p>

      {pending || stale ? <Loader label="טוען מחדש מ-GitHub" /> : model.scopeRepos.length === 0 ? (
        <EmptyState tone="plain" icon="account_tree" title="לא נבחרו מאגרים" description="בחרו מאגר אחד או יותר, או חזרו ל״כל המאגרים״." />
      ) : model.rows.length === 0 ? (
        <EmptyState tone="plain" icon="search_off" role="status" title={nouns.empty} description="נסו להסיר מסננים או להרחיב את בחירת המאגרים." />
      ) : (
        <>
          <ItemsTable kind={kind} rows={shown} columns={columns} sort={state.sort} onSort={(key) => patch({ sort: toggleSort(state.sort, key) })}
            density={state.density} activeKey={activeItem?.key ?? null} onOpen={(item, trigger) => setOpen({ key: item.key, trigger })} rowActions={rowActions} />
          {model.rows.length > shown.length && (
            <div className="flex justify-center"><Button variant="tonal" onClick={() => setLimit((n) => n + PAGE_SIZE)}>הצגת עוד {Math.min(PAGE_SIZE, model.rows.length - shown.length)}</Button></div>
          )}
        </>
      )}

      </Panel>

      {activeItem && <ItemDrawer item={activeItem} onClose={() => setOpen(null)} returnFocus={open?.trigger} reloadToken={reload} manage={manageOn ? panelFor(activeItem) : null} />}
    </div>
  )
}
