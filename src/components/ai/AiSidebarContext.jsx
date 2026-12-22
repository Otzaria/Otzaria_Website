'use client'

import { createContext, useContext } from 'react'

/**
 * מצב סרגל השיחות: במחשב — מוצג/מוסתר (נשמר בדפדפן); בטלפון — מגירה שנפתחת מעל המסך.
 * @type {import('react').Context<{ desktopOpen: boolean, toggleDesktop: () => void, mobileOpen: boolean,
 *   openMobile: () => void, closeMobile: () => void }>}
 */
export const AiSidebarContext = createContext({
  desktopOpen: true,
  toggleDesktop: () => {},
  mobileOpen: false,
  openMobile: () => {},
  closeMobile: () => {},
})

export function useAiSidebar() {
  return useContext(AiSidebarContext)
}
