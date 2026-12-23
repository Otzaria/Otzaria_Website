'use client'

import { useMemo } from 'react'
import { useRouter } from 'next/navigation'
import Notice from '@/components/ui/Notice'
import Ltr from '@/components/ui/Ltr'
import SearchField from '@/components/ui/SearchField'
import SelectMenu from '@/components/ui/SelectMenu'
import { matchesItem, repoOptions } from '@/lib/devhub/listFilters'
import FetchedAt from '@/components/developers/FetchedAt'
import { useUrlState } from '@/components/developers/useUrlState'
import FreeTasksView from './FreeTasksView'

/** אותו מודל, רק עם השורות שמתאימות לחיפוש ולמאגרים (אותם כללי חיפוש כמו בשאר הרשימות) */
function filterModel(model, q, repos, names) {
  if (!q && !repos.length) return model
  const groups = model.groups.map((g) => { const rows = g.rows.filter((r) => (!repos.length || repos.includes(r.repo)) && matchesItem(r, q, names)); return { ...g, rows, count: rows.length } })
  return { ...model, groups, total: groups.reduce((n, g) => n + g.count, 0) }
}

/**
 * מסך "משימות פנויות" (§32): FreeTasksView + כפתור "קח לטיפולי" מחוברים לעמוד. אחרי לקיחה / שחרור מוצלחים — רענון הנתונים מהשרת
 * (router.refresh). שלמות הרשימה מוצגת תמיד: רשימה חלקית אינה מוצגת כשלמה. אחראי הניתוב (תווית route:<תור>) מוצג בנפרד מהמפתח
 * המבצע, ואינו מוציא משימה מהרשימה. חיפוש ובחירת כמה מאגרים יחד — בצד הלקוח, ונשמרים בכתובת (?q=, ?repos=).
 * @param {{ model: object, partial: boolean, reasons: {code:string, he:string, affectsCompleteness?:boolean}[], fetchedAt?: string, claimsFailed?: boolean,
 *   takeEnabled?: boolean }} props
 */
export default function FreeTasksScreen({ model, partial, reasons, fetchedAt, claimsFailed = false }) {
  const router = useRouter()
  const [q, setQ] = useUrlState('q', '')
  const [repoList, setRepoList] = useUrlState('repos', '')
  const rows = useMemo(() => model.groups.flatMap((g) => g.rows), [model])
  const names = useMemo(() => Object.fromEntries(rows.filter((r) => r.repoHe && r.repoHe !== r.repo).map((r) => [r.repo, r.repoHe])), [rows])
  const options = useMemo(() => repoOptions(rows, names), [rows, names])
  // מאגר שכבר אין בו משימה פנויה (או שאינו נראה לצופה) אינו נשאר כסינון סמוי
  const repos = useMemo(() => repoList.split(',').filter((r) => options.some((o) => o.value === r)), [repoList, options])
  const shown = useMemo(() => filterModel(model, q, repos, names), [model, q, repos, names])
  const incomplete = reasons.filter((r) => r.affectsCompleteness !== false)
  return (
    <div className="flex flex-col gap-4">
      <Notice tone="info" role={null} title="אחראי ניתוב אינו המפתח שמבצע">
        אחראי ניתוב נקבע לפי התווית <Ltr className="font-mono">route:&lt;תור&gt;</Ltr> (או, כשאין תור, לפי מתחזקי המאגר — "לפי פעילות, לא רשמי").
        הוא מוצג בנפרד, ומשימה עם אחראי ניתוב עדיין פנויה לקיחה. מפתח מבצע הוא מי שמשויך ל-issue ב-GitHub.
      </Notice>
      {partial && (
        <Notice tone="warning" role="alert" title="הרשימה חלקית, לא כל המשימות נטענו">
          <ul className="list-disc ps-5">{incomplete.map((r) => <li key={r.code}>{r.he}</li>)}</ul>
        </Notice>
      )}
      {claimsFailed && <Notice tone="warning" role="alert">לא הצלחנו לטעון בקשות לקיחה שממתינות לאישור. ייתכן שחלק מהמשימות מסומנות כפנויות אף שיש עליהן בקשה.</Notice>}
      {fetchedAt && <p className="text-label-md text-on-surface-variant"><FetchedAt date={fetchedAt} /></p>}
      {model.total > 0 && (
        <div className="flex flex-col gap-3 md:flex-row md:items-end">
          <SearchField label="חיפוש משימה פנויה" value={q} onSearch={setQ} placeholder="כותרת, מאגר, תווית או מספר" className="md:flex-1" />
          <SelectMenu label="מאגרים" multiple options={options} value={repos} onChange={(v) => setRepoList(v.join(','))} placeholder="כל המאגרים" />
        </div>
      )}
      <p role="status" className="text-body-sm text-on-surface-variant">{shown === model ? `${model.total} משימות פנויות` : `${shown.total} מתוך ${model.total} משימות פנויות`}</p>
      <FreeTasksView key={`${q}|${repos.join()}`} model={shown} filtered={shown !== model} onChanged={() => router.refresh()} />
    </div>
  )
}
