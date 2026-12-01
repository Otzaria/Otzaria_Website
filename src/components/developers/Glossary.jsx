'use client'

import { useMemo, useState } from 'react'
import Badge from '@/components/ui/Badge'
import Card from '@/components/ui/Card'
import Chip from '@/components/ui/Chip'
import EmptyState from '@/components/ui/EmptyState'
import Ltr from '@/components/ui/Ltr'
import SearchField from '@/components/ui/SearchField'
import { filterTerms, labelSearchUrl, termGroups } from '@/lib/devhub/catalog'
import ExternalLink from './ExternalLink'

const AUTOMATION = {
  yes: { tone: 'warning', text: 'אוטומציה תלויה בשם — לא לשנות' },
  unknown: { tone: 'neutral', text: 'לא ידוע אם אוטומציה תלויה בשם' },
}

/**
 * מילון התוויות והמונחים: השם המקורי ב-GitHub, השם המוצע בעברית והסבר. חיפוש עברי/אנגלי וסינון לפי קבוצה.
 * initialQuery — מהכתובת (?q=), למשל קישור ממסלול ההצטרפות אל run-ci.
 * @param {{ terms: object[], initialQuery?: string }} props
 */
export default function Glossary({ terms, initialQuery = '' }) {
  const [q, setQ] = useState(initialQuery)
  const [group, setGroup] = useState(null)
  const groups = useMemo(() => termGroups(terms), [terms])
  const shown = useMemo(() => filterTerms(terms, { q, group }), [terms, q, group])

  return (
    <section aria-labelledby="glossary-heading" className="flex flex-col gap-4">
      <h2 id="glossary-heading" className="sr-only">מילון מונחים</h2>
      <SearchField label="חיפוש מונח" value={q} onSearch={setQ} placeholder="למשל: run-ci, טיוטה, סקירה" />
      <div className="flex flex-wrap gap-x-2 gap-y-2.5" role="group" aria-label="קבוצה">
        <Chip selected={!group} onClick={() => setGroup(null)} count={terms.length}>הכול</Chip>
        {groups.map((g) => (
          <Chip key={g.value} selected={group === g.value} onClick={() => setGroup(group === g.value ? null : g.value)} count={g.count}>
            {g.label}
          </Chip>
        ))}
      </div>
      <p role="status" className="text-body-sm text-on-surface-variant">
        {shown.length === 1 ? 'מונח אחד' : `${shown.length} מונחים`}
      </p>
      {shown.length ? (
        <ul className="grid gap-3 md:grid-cols-2">
          {shown.map((t) => (
            <Card as="li" key={`${t.group}:${t.en}`} tone="raised" padding="md" className="flex flex-col gap-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-title-sm text-on-surface">{t.he || <Ltr>{t.en}</Ltr>}</h3>
                <Badge>{t.groupHe}</Badge>
              </div>
              {t.he && <p className="text-body-sm text-on-surface-variant">ב-GitHub: <Ltr className="font-mono">{t.en}</Ltr></p>}
              {t.explanation && <p className="text-body-md text-on-surface">{t.explanation}</p>}
              {t.usage && <p className="text-body-sm text-on-surface-variant">מי ומתי: {t.usage}</p>}
              <div className="flex flex-wrap items-center gap-2">
                {AUTOMATION[t.automation] && <Badge tone={AUTOMATION[t.automation].tone}>{AUTOMATION[t.automation].text}</Badge>}
                {t.group === 'labels' && (
                  <ExternalLink href={labelSearchUrl(t.en)} className="text-body-sm">issues עם התווית ב-GitHub</ExternalLink>
                )}
              </div>
            </Card>
          ))}
        </ul>
      ) : (
        <EmptyState icon="search_off" title="לא נמצאו מונחים" description="נסו מילה אחרת, בעברית או באנגלית." role="status" />
      )}
    </section>
  )
}
