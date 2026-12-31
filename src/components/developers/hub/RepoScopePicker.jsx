'use client'

import { useId, useMemo, useState } from 'react'
import AppIcon from '@/components/ui/AppIcon'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import { cx } from '@/components/ui/cx'
import CheckRow from '@/components/ui/CheckRow'
import { fieldClasses } from '@/components/ui/fieldStyles'
import { FOCUS_RING } from '@/components/ui/focusRing'
import Ltr from '@/components/ui/Ltr'
import SearchField from '@/components/ui/SearchField'
import SelectMenu from '@/components/ui/SelectMenu'
import { INFERRED_LABEL } from '@/lib/devhub/catalog'
import {
  clearRepos, removeGroup, resolveScope, scopeFacets, searchRepos, selectRepos, toggleRepo, upsertGroup,
} from '@/lib/devhub/hub/repoScope'

const MODES = [
  { value: 'all', label: 'כל המאגרים' },
  { value: 'repos', label: 'בחירה ידנית (יחיד או כמה)' },
  { value: 'group', label: 'קבוצה אישית' },
  { value: 'area', label: 'לפי תחום' },
  { value: 'maintainer', label: 'לפי מתחזק (משוער)' },
  { value: 'mine', label: 'המאגרים שלי' },
  { value: 'favorites', label: 'מועדפים' },
]

/** תקציר הבחירה לכפתור הפתיחה */
export function scopeSummary(scope, resolved, descriptors, groups) {
  const n = resolved.count
  const name = (repo) => descriptors.find((d) => d.repo === repo)?.heName || repo
  switch (scope.mode) {
    case 'repos': return n === 0 ? 'לא נבחר מאגר' : n === 1 ? name(resolved.repos[0]) : `${n} מאגרים`
    case 'group': return `קבוצה: ${groups.find((g) => g.id === scope.group)?.name ?? 'לא נבחרה'} (${n})`
    case 'area': return scope.area ? `תחום: ${scope.area} (${n})` : 'לא נבחר תחום'
    case 'maintainer': return scope.maintainer ? `מתחזק: ${scope.maintainer} (${n})` : 'לא נבחר מתחזק'
    case 'mine': return `המאגרים שלי (${n})`
    case 'favorites': return `מועדפים (${n})`
    default: return `כל המאגרים (${n})`
  }
}

/**
 * בורר המאגרים המשותף ל-issues ול-PR (§24). כל האפשרויות, הספירות והקבוצות נגזרות מ-descriptors — המאגרים שהשרת קבע שהצופה
 * רשאי לראות; מאגר אחר אינו קיים כאן בשום צורה. קבוצות ומועדפים נשמרים בהעדפות האישיות בלבד.
 * @param {{ descriptors: object[], scope: object, onScopeChange: (s: object) => void, groups: object[], onGroupsChange: (g: object[]) => void,
 *   favorites: string[], onFavoritesChange: (f: string[]) => void, viewerLogin: string|null, repoCounts?: Record<string, number> }} props
 */
export default function RepoScopePicker({ descriptors, scope, onScopeChange, groups, onGroupsChange, favorites, onFavoritesChange, viewerLogin, repoCounts = {} }) {
  const panelId = useId()
  const nameId = useId()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [groupName, setGroupName] = useState('')
  const [groupError, setGroupError] = useState('')
  const resolved = useMemo(() => resolveScope(scope, { descriptors, groups, favorites, viewerLogin }), [scope, descriptors, groups, favorites, viewerLogin])
  const facets = useMemo(() => scopeFacets(descriptors), [descriptors])
  const shown = useMemo(() => searchRepos(descriptors, query), [descriptors, query])
  const selected = new Set(resolved.repos.map((r) => r.toLowerCase()))
  const favSet = new Set(favorites.map((f) => f.toLowerCase()))

  const set = (patch) => onScopeChange({ ...scope, ...patch })
  const fromResolved = () => (scope.mode === 'repos' ? scope : selectRepos(scope, resolved.repos))
  const toggle = (repo) => onScopeChange(toggleRepo(fromResolved(), repo))
  const toggleFavorite = (repo) => onFavoritesChange(favSet.has(repo.toLowerCase()) ? favorites.filter((f) => f.toLowerCase() !== repo.toLowerCase()) : [...favorites, repo])
  const saveGroup = () => {
    try {
      onGroupsChange(upsertGroup(groups, { name: groupName, repos: resolved.repos }, descriptors))
      setGroupName('')
      setGroupError('')
    } catch (error) {
      setGroupError(/limit/.test(error.message) ? 'אפשר לשמור עד 20 קבוצות.' : /name/.test(error.message) ? 'נדרש שם לקבוצה.' : 'בחרו לפחות מאגר אחד.')
    }
  }

  return (
    <section aria-label="בחירת מאגרים" className="rounded-(--card-radius) bg-(--card-bg) p-3 ring-1 ring-(--card-raised-ring)">
      <button type="button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}
        className={cx('flex w-full items-center gap-2 rounded text-start text-title-sm text-on-surface', FOCUS_RING)}>
        <AppIcon name="account_tree" className="text-icon-lg text-primary" />
        <span>מאגרים: {scopeSummary(scope, resolved, descriptors, groups)}</span>
        <AppIcon name={open ? 'expand_less' : 'expand_more'} className="ms-auto text-icon-lg text-on-surface-variant" />
      </button>

      {open && (
        <div id={panelId} className="mt-3 flex flex-col gap-4">
          <div className="flex flex-wrap items-end gap-3">
            <SelectMenu label="אופן הבחירה" options={MODES} value={scope.mode} onChange={(v) => set({ mode: v || 'all' })} />
            {scope.mode === 'group' && (
              <>
                <SelectMenu label="קבוצה" options={groups.map((g) => ({ value: g.id, label: g.name, count: g.repos.length }))} value={scope.group} onChange={(v) => set({ group: v || null })} placeholder="בחרו קבוצה" emptyText="אין עדיין קבוצות שמורות" />
                {scope.group && <Button variant="text" size="sm" icon="delete" onClick={() => { onGroupsChange(removeGroup(groups, scope.group)); set({ group: null }) }}>מחיקת הקבוצה</Button>}
              </>
            )}
            {scope.mode === 'area' && <SelectMenu label="תחום" options={facets.areas.map((a) => ({ value: a.value, label: a.value, count: a.count }))} value={scope.area} onChange={(v) => set({ area: v || null })} placeholder="בחרו תחום" />}
            {scope.mode === 'maintainer' && <SelectMenu label="מתחזק" options={facets.maintainers.map((m) => ({ value: m.value, label: m.value, count: m.count }))} value={scope.maintainer} onChange={(v) => set({ maintainer: v || null })} placeholder="בחרו מתחזק" searchable />}
          </div>
          {(scope.mode === 'maintainer' || scope.mode === 'mine') && <p className="text-body-sm text-on-surface-variant">המתחזקים משוערים לפי פעילות ב-GitHub, לא רשמיים ({INFERRED_LABEL}).</p>}
          {scope.mode === 'mine' && !viewerLogin && <p className="text-body-sm text-on-surface-variant">"המאגרים שלי" דורש חשבון GitHub מקושר באזור האישי.</p>}
          {scope.mode === 'favorites' && !favorites.length && <p className="text-body-sm text-on-surface-variant">סמנו מאגרים בכוכב כדי להוסיף אותם למועדפים.</p>}

          <div className="flex flex-wrap gap-x-6">
            <CheckRow checked={scope.activeOnly} onChange={(v) => set({ activeOnly: v })}>מאגרים פעילים בלבד</CheckRow>
            <CheckRow checked={scope.includeArchived} onChange={(v) => set({ includeArchived: v })}>כולל מאגרים ארכיוניים</CheckRow>
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex flex-col gap-3 md:flex-row md:items-end">
              <SearchField label="חיפוש מאגר" value={query} onSearch={setQuery} placeholder="שם בעברית או באנגלית" className="md:flex-1" shortcut="" />
              <div className="flex flex-wrap gap-2">
                <Button variant="tonal" size="sm" onClick={() => onScopeChange(selectRepos(scope, shown.map((d) => d.repo)))}>בחר הכל{query ? ' (מוצגים)' : ''}</Button>
                <Button variant="text" size="sm" onClick={() => onScopeChange(clearRepos(scope))}>נקה הכל</Button>
              </div>
            </div>
            {shown.length === 0 ? <p className="text-body-sm text-on-surface-variant">לא נמצאו מאגרים.</p> : (
              <ul className="grid max-h-72 grid-cols-1 gap-x-4 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3" aria-label="רשימת מאגרים">
                {shown.map((d) => (
                  <li key={d.repo} className="flex items-center gap-1">
                    <CheckRow checked={selected.has(d.repo.toLowerCase())} onChange={() => toggle(d.repo)} className="flex-1">
                      <span>{d.heName || d.repo}</span>
                      {d.heName && <> <Ltr className="font-mono text-on-surface-variant">({d.repo})</Ltr></>}
                      {d.archived && <> <Badge size="sm">ארכיוני</Badge></>}
                      {d.private && <> <Badge size="sm" tone="info">פרטי</Badge></>}
                      {repoCounts[d.repo] != null && <span className="ms-1 text-label-sm text-on-surface-variant">{repoCounts[d.repo]}</span>}
                    </CheckRow>
                    <button type="button" onClick={() => toggleFavorite(d.repo)} aria-pressed={favSet.has(d.repo.toLowerCase())}
                      aria-label={`מועדף: ${d.heName || d.repo}`} className={cx('flex size-9 shrink-0 items-center justify-center rounded', FOCUS_RING, favSet.has(d.repo.toLowerCase()) ? 'text-primary' : 'text-on-surface-variant opacity-40')}>
                      <AppIcon name="star" className="text-icon-lg" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex flex-col gap-1 border-t border-outline-variant pt-3">
            <div className="flex flex-wrap items-end gap-2">
              <div className="flex flex-col gap-1">
                <label htmlFor={nameId} className="text-label-md text-on-surface">שמירת הבחירה כקבוצה אישית</label>
                <input id={nameId} className={fieldClasses({ className: 'w-64' })} maxLength={40} value={groupName} onChange={(e) => setGroupName(e.target.value)} placeholder="שם הקבוצה" />
              </div>
              <Button variant="tonal" size="sm" icon="bookmark_add" onClick={saveGroup} disabled={!resolved.count}>שמירת קבוצה</Button>
            </div>
            {groupError && <p role="alert" className="text-body-sm text-error">{groupError}</p>}
            <p className="text-label-sm text-on-surface-variant">הקבוצות והמועדפים נשמרים בחשבון שלכם (ובדפדפן, כגיבוי) ואינם משנים הרשאות.</p>
          </div>
        </div>
      )}
    </section>
  )
}
