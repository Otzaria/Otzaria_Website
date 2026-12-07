import AppIcon from '@/components/ui/AppIcon'
import { cx } from '@/components/ui/cx'
import { FOCUS_RING } from '@/components/ui/focusRing'

/**
 * קישור ישיר ל-GitHub (או לכל כתובת חיצונית) בכרטיסי אזור המפתחים: נפתח בלשונית חדשה,
 * עם אייקון "פתיחה בחלון חדש" ורמז לקורא המסך.
 * @param {{ href: string, children: import('react').ReactNode, className?: string }} props
 */
export default function ExternalLink({ href, children, className }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={cx('inline-flex min-h-[24px] items-center gap-1 rounded text-primary underline-offset-2 hover:underline', FOCUS_RING, className)}
    >
      {children}
      <AppIcon name="open_in_new" className="text-[1em]" />
      <span className="sr-only"> (נפתח בחלון חדש)</span>
    </a>
  )
}
