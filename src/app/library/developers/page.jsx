// אזור המפתחים — מסלול ההצטרפות (העמוד הראשי). תוכן סטטי מ-src/data/developers/onboarding.json.
import Notice from '@/components/ui/Notice'
import OnboardingSteps from '@/components/developers/OnboardingSteps'
import onboarding from '@/data/developers/onboarding.json'
import { devhubPageTitle } from '@/lib/devhub/sections'

export const metadata = { title: devhubPageTitle('overview') }

export default function DevelopersOverviewPage() {
  return (
    <div className="flex flex-col gap-5">
      <Notice tone="info" title="איך מתחילים לתרום">
        אפשר לתרום גם בלי הרשאת כתיבה למאגר. התחילו במשימה קטנה, תאמו עבודה עם המתחזק, ובצעו שינוי בענף אישי. הקישור לאתר מסייע בניהול, אך אינו תנאי לפתיחת PR ב-GitHub.
      </Notice>
      <OnboardingSteps steps={onboarding.steps} />
    </div>
  )
}
