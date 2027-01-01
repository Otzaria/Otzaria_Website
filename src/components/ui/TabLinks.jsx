'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import AppIcon from './AppIcon'
import { cx } from './cx'
import TabCount from './TabCount'
import { tabClasses } from './tabStyles'

/**
 * לשוניות ניווט בין עמודים (קישורים, לא tabpanel): שורה עם קו תחתון דק, והלשונית הפעילה
 * מסומנת בטקסט primary ובפס primary בתחתיתה (לא בצבע בלבד) ו-aria-current="page".
 * בכל לשונית מטרת מגע מלאה (44px). כשאין מקום — השורה נגללת בתוך עצמה ולא מרחיבה את הדף.
 * בטלפון (מתחת ל-sm) — בלי האייקונים ועם ריפוד קטן יותר, כדי שארבע לשוניות ייכנסו בלי גלילה. אם בכל זאת
 * נגללת, הלשונית הפעילה נגללת לתוך השורה — לא לגעת בגלילה של הדף.
 *
 * @param {{ label: string, items: { id: string, href: string, label: string, shortLabel?: string, icon?: string, count?: number, countLabel?: string, countOnPhone?: boolean }[],
 *   activeId?: string | null, className?: string }} props
 * label — שם הניווט לקוראי מסך. activeId — הלשונית הפעילה (נקבעת אצל הקורא, לפי הכתובת).
 * count — מספר שקט אחרי השם ("אשפה 291"); בשם הנגיש — עם רווח ("אשפה 291", לא "אשפה291").
 * countLabel — מה המספר אומר, לקורא המסך ("8 חדשות" — השם הנגיש "נכנסות, 8 חדשות"); המספר עצמו אז מוסתר ממנו.
 * shortLabel — שם קצר לרוחב צר (כמו ב-ui/Tabs); השם הנגיש — תמיד המלא.
 * countOnPhone=false — המספר לא מוצג בטלפון (מידע, לא משימה), אבל נשאר בשם הנגיש.
 * disabled — הלשוניות נעולות (למשל בזמן פעולה מרובה): נראות אותו דבר אבל עמומות, ולחיצה עליהן לא עוברת.
 * wrap — במסך רחב (md ומעלה) השורה עוברת לשורות נוספות במקום לגלול (ניווט עם עשרות לשוניות, כמו אזור המפתחים ב-1366px);
 * בטלפון היא נשארת נגללת.
 * כשהשורה גולשת מהמסך, הקצה שבו יש עוד לשוניות נדהה (mask) ומסומן ב-data-overflow-left / data-overflow-right — כדי שלא ייראה כאילו הניווט נחתך.
 */
// המסכה משתמשת רק בערוץ השקיפות; "black" ולא hex, כדי לעמוד בבדיקת הטוקנים של הניהול (check:admin-tokens)
const FADE = '2.5rem'
const fadeMask = (left, right) => {
  const stops = [left ? `transparent 0, black ${FADE}` : 'black 0', right ? `black calc(100% - ${FADE}), transparent 100%` : 'black 100%']
  return `linear-gradient(to right, ${stops.join(', ')})`
}

export default function TabLinks({ label, items, activeId, className, disabled = false, wrap = false, currentType = 'page' }) {
  const navRef = useRef(null)
  const [overflow, setOverflow] = useState({ left: false, right: false })

  const measure = useCallback(() => {
    const nav = navRef.current
    if (!nav) return
    const max = nav.scrollWidth - nav.clientWidth
    if (max <= 1) {
      setOverflow((o) => (o.left || o.right ? { left: false, right: false } : o))
      return
    }
    const rtl = nav.closest('[dir]')?.getAttribute('dir') === 'rtl'
    // ב-RTL scrollLeft שלילי: 0 = קצה ימין (התחלה), -max = קצה שמאל
    const left = rtl ? nav.scrollLeft > -(max - 1) : nav.scrollLeft > 1
    const right = rtl ? nav.scrollLeft < -1 : nav.scrollLeft < max - 1
    setOverflow((o) => (o.left === left && o.right === right ? o : { left, right }))
  }, [])

  useEffect(() => {
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [measure, items.length])

  useEffect(() => {
    const nav = navRef.current
    const active = nav?.querySelector('[aria-current]')
    if (!active || nav.scrollWidth <= nav.clientWidth) return
    const box = nav.getBoundingClientRect()
    const tab = active.getBoundingClientRect()
    if (tab.left < box.left) nav.scrollLeft -= box.left - tab.left
    else if (tab.right > box.right) nav.scrollLeft += tab.right - box.right
    measure()
  }, [activeId, measure])

  return (
    <nav
      ref={navRef}
      aria-label={label}
      onScroll={measure}
      data-overflow-left={overflow.left ? '' : undefined}
      data-overflow-right={overflow.right ? '' : undefined}
      style={overflow.left || overflow.right ? { maskImage: fadeMask(overflow.left, overflow.right), WebkitMaskImage: fadeMask(overflow.left, overflow.right) } : undefined}
      className={cx('scrollbar-thin overflow-x-auto border-b border-outline-variant', wrap && 'md:overflow-visible', className)}
    >
      <ul className={cx('flex min-w-max gap-1', wrap && 'md:min-w-0 md:flex-wrap')}>
        {items.map((item) => {
          const active = item.id === activeId
          return (
            <li key={item.id}>
              <Link
                href={item.href}
                aria-current={active ? currentType : undefined}
                aria-disabled={disabled || undefined}
                tabIndex={disabled && !active ? -1 : undefined}
                onClick={disabled ? (e) => e.preventDefault() : undefined}
                className={cx(tabClasses(active), disabled && 'cursor-not-allowed opacity-(--button-disabled-opacity)')}
              >
                {item.icon && <AppIcon name={item.icon} className="shrink-0 text-icon-lg max-sm:hidden" />}
                {item.shortLabel ? (
                  <>
                    <span aria-hidden="true" className="whitespace-nowrap sm:hidden">{item.shortLabel}</span>
                    <span className="whitespace-nowrap max-sm:sr-only">{item.label}</span>
                  </>
                ) : <span className="whitespace-nowrap">{item.label}</span>}
                {typeof item.count === 'number' && <TabCount count={item.count} countLabel={item.countLabel} countOnPhone={item.countOnPhone !== false} />}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
