'use client'

import { usePathname, useRouter } from 'next/navigation'
import SelectMenu from '@/components/ui/SelectMenu'

/**
 * בחירת מתחזק בתצוגת המתחזק — רק מהטבלה המשוערת בקטלוג. הבחירה נשמרת בכתובת (?m=login), כך שאפשר לשתף
 * קישור ולחזור אחורה בדפדפן.
 * @param {{ options: {value:string, label:string, hint?:string, count?:number}[], value: string|null }} props
 */
export default function MaintainerPicker({ options, value }) {
  const router = useRouter()
  const pathname = usePathname()
  return (
    <SelectMenu
      label="מתחזק"
      options={options}
      value={value}
      placeholder="בחרו מתחזק"
      allLabel={null}
      searchable={options.length > 8}
      onChange={(v) => router.push(v ? `${pathname}?m=${encodeURIComponent(v)}` : pathname)}
    />
  )
}
