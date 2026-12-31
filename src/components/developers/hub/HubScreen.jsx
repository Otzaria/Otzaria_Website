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
import { BULK_LIMIT } from '@/lib/devhub/hub/bulkActions'
import BulkActionPanel from './BulkActionPanel'
import HubFilterBar from './HubFilterBar'
import HubToolbar from './HubToolbar'
import InlineActionPanel from './InlineActionPanel'
import ItemDrawer from './ItemDrawer'
import ItemsTable from './ItemsTable'
import PartialNotice from './PartialNotice'
import RepoScopePicker from './RepoScopePicker'
import UnscannedRepos, { unscannedRepos } from './UnscannedRepos'
import { useHubPrefs } from './useHubPrefs'
import { useProgressiveHub } from './useProgressiveHub'

const PAGE_SIZE = 100
const NOUNS = { issues: { plural: 'איסויים', empty: 'אין איסויים שמתאימים לבחירה.' }, prs: { plural: 'PR', empty: 'אין PR שמתאימים לבחירה.' } }

/**
 * מסך כל האיסויים / כל ה-PR (לקוח): מקבל מהשרת רק מה שהצופה רשאי לראות (מתארי מאגרים + פריטים) ומפעיל עליו את צינור
 * הבחירה, המסננים והמיון. רק מעבר "מצב" (פתוחים / סגורים...) או "כולל ארכיוניים" דורש טעינה מחדש מהשרת (router.replace);
 * כל השאר מתעדכן במקום ובכתובת (history.replaceState), בלי להכניס לכתובת שם של מאגר פרטי.
 * @param {{ kind: 'issues'|'prs', descriptors: object[], items: object[], partial: boolean, reasons: object[], repos: object[],
 *   total: number, fetchedAt: string, serverState: { state: string, includeArchived: boolean }, initialState: object,
 *   viewerLogin: string|null, userId: string|null, manage?: { actionsEnabled?: boolean, takeEnabled?: boolean }, mineTab?: string|null,
 *   progressive?: { continuation: object[]|null, totals: Record<string, number>, ciRepos: string[], ciDegraded: boolean, capped: boolean,
 *     limits: { maxPages: number, maxItems: number } }|null }} props
 * manage — ניהול ישיר מתוך הרשימה והחלונית (issues בלבד; כבוי כברירת מחדל, לפי מתגי השרת). mineTab — מזהה לשונית ראשונית: מפעיל את
 * לשוניות "שלי" (mineTabs.js) מעל אותו מסך, עם אותם מסננים, עמודות, מיון, חלונית ופעולות — בלי לוגיקה כפולה.
 * progressive — טעינה מדורגת (useProgressiveHub): הפריטים שהגיעו הם השלב הראשון, וההמשכים נטענים ברקע; בלעדיו — כמו קודם.
 */
export default function HubScreen({ kind, descriptors, items: serverItems, partial: serverPartial, reasons: serverReasons, repos: serverRepos, total: serverTotal, fetchedAt, serverState, initialState, viewerLogin, userId, manage = {}, mineTab = null, progressive = null }) {
  const router = useRouter()
  const pathname = usePathname()
  const [pending, startTransition] = useTransition()
  const { prefs, update, settled, sync } = useHubPrefs(userId)
  const [state, setState] = useState(initialState)
  const [activeViewId, setActiveViewId] = useState(null)
  const [limit, setLimit] = useState(PAGE_SIZE)
  const [open, setOpen] = useState(null)
  const [tab, setTab] = useState(mineTab)
  const [reload, setReload] = useState(0)
  const [selected, setSelected] = useState([])
  const [bulkBusy, setBulkBusy] = useState(false)
  // עדכון מקומי אחרי שינוי מוצלח, עד שהנתונים נטענים מחדש מהשרת (אז הפריטים החדשים מחליפים אותו)
  const [applied, setApplied] = useState({ base: serverItems, map: {} })
  const nouns = NOUNS[kind]
  const manageOn = kind === 'issues' && Boolean(manage.actionsEnabled || manage.takeEnabled)
  const staleServer = state.filters.state !== serverState.state || state.scope.includeArchived !== serverState.includeArchived
  const base = useMemo(() => ({ items: serverItems, repos: serverRepos, continuation: progressive?.continuation ?? null, totals: progressive?.totals ?? {}, ciRepos: progressive?.ciRepos ?? [], ciDegraded: progressive?.ciDegraded ?? false, capped: progressive?.capped ?? false }), [serverItems, serverRepos, progressive])
  const live = useProgressiveHub({ kind, serverState, base, version: fetchedAt, limits: progressive?.limits ?? { maxPages: 15, maxItems: 8000 }, enabled: Boolean(progressive) && !staleServer })
  const { items, partial, reasons, repos, total } = progressive ? live : { items: serverItems, partial: serverPartial, reasons: serverReasons, repos: serverRepos, total: serverTotal }
  const loading = Boolean(progressive) && live.loading
  // העדכון המקומי נקשר לעומס השרת (serverItems), לא לרשימה המדורגת: פריטים שמגיעים ברקע לא מאפסים אותו, ורענון מהשרת כן
  const liveItems = useMemo(() => (applied.base === serverItems ? items.map((i) => applied.map[i.key] ?? i) : items), [items, serverItems, applied])
  const milestonesByRepo = useMemo(() => milestoneOptionsByRepo(items), [items])

  // צפיפות וברירת המחדל האישית של הסוג (מאגרים + מסננים + מיון) מההעדפות בחשבון, אחרי שהן נטענו (settled) ורק פעם אחת, ורק אם הכתובת לא
  // קבעה אחרת. ההעדפות הן הגדרות תצוגה בלבד: מאגר פרטי שנשמר בהן מסונן מחדש מול מה שהשרת שלח לצופה (resolveScope), ולכן אינו נחשף.
  const prefsApplied = useRef(false)
  useEffect(() => {
    if (!settled || prefsApplied.current) return
    prefsApplied.current = true
    const params = new URLSearchParams(window.location.search)
    const fromUrl = [...params.keys()].filter((k) => k !== 'tab')
    const saved = prefs.defaults[kind]
    setState((s) => ({
      ...s,
      ...(!params.has('density') && prefs.density !== s.density ? { density: prefs.density } : {}),
      ...(saved && !fromUrl.length && !mineTab ? { scope: saved.scope, filters: saved.filters, sort: saved.sort } : {}),
    }))
  }, [settled, prefs.density, prefs.defaults, kind, mineTab])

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
  const stale = staleServer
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
    if (!bulkBusy) setSelected([])
    setTab(id)
    setActiveViewId(null)
    setLimit(PAGE_SIZE)
    setState((s) => ({ ...s, filters: { ...s.filters, state: t.serverState }, sort: t.sort ? t.sort : [...DEFAULT_SORT] }))
  }

  const patch = useCallback((next) => { if (!bulkBusy) setSelected([]); setState((s) => ({ ...s, ...next })); setLimit(PAGE_SIZE) }, [bulkBusy])
  const setDensity = (density) => { patch({ density }); update((p) => ({ ...p, density })) }
  const views = prefs.views[kind]
  const defaultView = prefs.defaults[kind]
  const saveDefault = () => update((p) => ({ ...p, defaults: { ...p.defaults, [kind]: { scope: state.scope, filters: state.filters, sort: state.sort } } }))
  const clearDefault = () => update((p) => ({ ...p, defaults: { ...p.defaults, [kind]: null } }))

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
      const base = a.base === serverItems ? a : { base: serverItems, map: {} }
      const next = applyInlineChange(base.map[item.key] ?? item, actionId, input, { viewerLogin, milestones: milestonesByRepo.get(String(item.repo).toLowerCase()) ?? [] })
      return { base: serverItems, map: { ...base.map, [item.key]: next } }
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
    // הטבלה רחבה וגוללת לרוחב; הכפתור בעמודה האחרונה והלוח בשורה שמתחתיו נפתח בתחילת השורה — sticky שומר אותו בתחום הנראה בכל גלילה
    renderPanel: (item) => <div className="sticky start-0 w-[min(36rem,calc(100vw-4rem))]">{panelFor(item)}</div>,
  } : null
  const shown = model.rows.slice(0, limit)
  const bulkOn = kind === 'issues' && Boolean(manage.bulkActions?.length)
  const selectedItems = useMemo(() => {
    if (!bulkOn || !selected.length) return []
    const keys = new Set(selected)
    const matches = new Map()
    for (const item of liveItems) {
      if (keys.has(item.key)) matches.set(item.key, item)
      if (matches.size === keys.size) break
    }
    return selected.map((key) => matches.get(key)).filter(Boolean)
  }, [bulkOn, liveItems, selected])
  const toggleSelected = (item) => setSelected((prev) => prev.includes(item.key) ? prev.filter((key) => key !== item.key) : prev.length < BULK_LIMIT ? [...prev, item.key] : prev)
  const unscanned = useMemo(() => (staleServer ? [] : unscannedRepos(model.scopeRepos, descriptors, repos)), [staleServer, model.scopeRepos, descriptors, repos])
  const noneScanned = unscanned.length > 0 && unscanned.length === model.scopeRepos.length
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
      <PartialNotice partial={partial} loading={loading} reasons={reasons} total={total} repoCount={repos.filter((r) => r.ok).length} fetchedAt={fetchedAt} kind={kind} />
      <RepoScopePicker descriptors={descriptors} scope={state.scope} onScopeChange={(scope) => { setActiveViewId(null); patch({ scope }) }}
        groups={prefs.groups} onGroupsChange={(groups) => update((p) => ({ ...p, groups }))}
        favorites={prefs.favorites} onFavoritesChange={(favorites) => update((p) => ({ ...p, favorites }))} viewerLogin={viewerLogin} repoCounts={repoCounts} />
      <UnscannedRepos key={String(noneScanned)} repos={unscanned} kind={kind} open={noneScanned} />
      <HubFilterBar kind={kind} filters={state.filters} onChange={(filters) => { setActiveViewId(null); patch({ filters }) }} facets={model.facets} viewerLogin={viewerLogin} />
      <HubToolbar kind={kind} sort={state.sort} onSortChange={(sort) => patch({ sort })} density={state.density} onDensityChange={setDensity}
        columns={prefs.columns[kind]} onColumnsChange={(c) => update((p) => ({ ...p, columns: { ...p.columns, [kind]: c } }))}
        views={views} activeViewId={activeViewId} onApplyView={applyView} onSaveView={saveView} onDeleteView={deleteView}
        home={prefs.home} onHomeChange={(home) => update((p) => ({ ...p, home }))} hasDefault={Boolean(defaultView)} canSaveDefault={!mineTab}
        onSaveDefault={saveDefault} onClearDefault={clearDefault} sync={sync} />

      <p className="text-body-sm text-on-surface-variant" role="status">
        {pending || stale ? 'טוען מחדש מ-GitHub…' : `מוצגים ${shown.length} מתוך ${model.counts.shown} ${nouns.plural} (מתוך ${model.counts.total} בבחירת המאגרים)${loading ? ' · עוד פריטים נטענים ברקע' : ''}`}
      </p>

      {bulkOn && selectedItems.length > 0 && <BulkActionPanel key={selectedItems.map((item) => item.key).join('|')}
            items={selectedItems} actions={manage.bulkActions} onBusy={setBulkBusy} onApplied={onApplied} onRefresh={refresh} onClear={() => setSelected([])} />}

      {pending || stale ? <Loader label="טוען מחדש מ-GitHub" /> : model.scopeRepos.length === 0 ? (
        <EmptyState tone="plain" icon="account_tree" title="לא נבחרו מאגרים" description="בחרו מאגר אחד או יותר, או חזרו ל״כל המאגרים״." />
      ) : noneScanned ? (
        <EmptyState tone="plain" icon="account_tree" role="status" title="המאגרים שנבחרו אינם נסרקים" description="הסיבה והקישורים ל-GitHub מופיעים מתחת לבחירת המאגרים." />
      ) : model.rows.length === 0 ? (
        <EmptyState tone="plain" icon="search_off" role="status" title={nouns.empty} description="נסו להסיר מסננים או להרחיב את בחירת המאגרים." />
      ) : (
        <>
          <ItemsTable kind={kind} rows={shown} columns={columns} sort={state.sort} onSort={(key) => patch({ sort: toggleSort(state.sort, key) })}
            density={state.density} activeKey={activeItem?.key ?? null} onOpen={(item, trigger) => setOpen({ key: item.key, trigger })} rowActions={rowActions} selection={bulkOn ? { keys: selected, toggle: toggleSelected, busy: bulkBusy, limit: BULK_LIMIT } : null} />
          {model.rows.length > shown.length && (
            <div className="flex justify-center"><Button variant="tonal" onClick={() => setLimit((n) => n + PAGE_SIZE)}>הצגת עוד {Math.min(PAGE_SIZE, model.rows.length - shown.length)}</Button></div>
          )}
        </>
      )}

      </Panel>

      {activeItem && <ItemDrawer item={activeItem} onClose={() => setOpen(null)} returnFocus={open?.trigger} reloadToken={reload} commentEnabled={Boolean(manage.commentEnabled && !activeItem.repoArchived)} manage={manageOn ? panelFor(activeItem) : null} />}
    </div>
  )
}
