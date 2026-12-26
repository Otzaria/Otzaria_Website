'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import MenuButton from '@/components/ui/MenuButton'
import { conversationUrl } from './chatApi'
import SidebarToggleButton from './SidebarToggleButton'
import TitleEditor from './TitleEditor'

/**
 * ראש השיחה: פתיחת הסרגל, הכותרת (שינוי שם במקום), מי פתח את השיחה, ותפריט — שינוי שם, ייצוא ל-Markdown
 * וכל ההסתעפויות שיצאו מהשיחה.
 *
 * @param {{ conversation: any, forks: any[], onRename: (title: string) => Promise<{ ok: boolean, error?: string|null }> }} props
 */
export default function ConversationHeader({ conversation, forks, onRename }) {
  const router = useRouter()
  const [editing, setEditing] = useState(false)

  const items = [
    { id: 'rename', label: 'שינוי שם', icon: 'edit', onSelect: () => setEditing(true) },
    {
      id: 'export',
      label: 'ייצוא ל-Markdown',
      icon: 'download',
      // התשובה היא קובץ להורדה (content-disposition: attachment) — הדף עצמו לא מתחלף
      onSelect: () => window.location.assign(conversationUrl(conversation.id, '/export')),
    },
  ]
  if (forks?.length) {
    items.push({ separator: true, id: 'forks-sep' })
    for (const f of forks) {
      items.push({ id: `fork-${f.id}`, label: `הסתעפות: ${f.title || 'שיחה'} (${f.createdByName || ''})`, icon: 'fork_right', onSelect: () => router.push(`/library/ai/${encodeURIComponent(f.id)}`) })
    }
  }

  return (
    <div className="flex h-14 shrink-0 items-center gap-2 border-b border-outline-variant px-2 sm:px-4">
      <SidebarToggleButton />
      <div className="flex min-w-0 flex-1 flex-col justify-center">
        <TitleEditor title={conversation.title || 'שיחה חדשה'} onRename={onRename} editing={editing} onEditingChange={setEditing} />
        {!editing && conversation.createdByName && (
          <p className="truncate px-1 text-label-sm text-on-surface-variant">
            נפתחה על ידי <span dir="auto">{conversation.createdByName}</span>
            {forks?.length ? ` · ${forks.length === 1 ? 'הסתעפות אחת' : `${forks.length} הסתעפויות`}` : ''}
          </p>
        )}
      </div>
      <MenuButton label="פעולות בשיחה" menuLabel="פעולות בשיחה" items={items} />
    </div>
  )
}
