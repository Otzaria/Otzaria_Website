'use client'

import { createContext, useCallback, useContext } from 'react'
import Ltr from '@/components/ui/Ltr'

const LabelNames = createContext({})

/** המפה (labelNamesOf) נבנית בשרת ב-layout, כך שהמילון המלא לא נשלח לדפדפן */
export function LabelNamesProvider({ names, children }) {
  return <LabelNames.Provider value={names}>{children}</LabelNames.Provider>
}

/** פונקציה: תווית → שמה בעברית, או null לתווית לא מוכרת (ואז מציגים אותה כפי שהיא) */
export function useHebrewLabel() {
  const names = useContext(LabelNames)
  return useCallback((label) => (Object.hasOwn(names, String(label).toLowerCase()) ? names[String(label).toLowerCase()] : null), [names])
}

/**
 * שם תווית לתצוגה: בעברית (והשם המקורי ב-title) או, כשאינה במילון, השם המקורי כפי שהוא.
 * @param {{ name: string }} props
 */
export default function LabelName({ name }) {
  const he = useHebrewLabel()(name)
  return he ? <span title={name}>{he}</span> : <Ltr>{name}</Ltr>
}
