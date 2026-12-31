// אזור המפתחים — מסלול ההצטרפות (העמוד הראשי). תוכן סטטי מ-src/data/developers/onboarding.json.
import Notice from '@/components/ui/Notice'
import OnboardingSteps from '@/components/developers/OnboardingSteps'
import onboarding from '@/data/developers/onboarding.json'
import { devhubPageTitle } from '@/lib/devhub/sections'

export const metadata = { title: devhubPageTitle('overview') }

export default function DevelopersOverviewPage() {
  return (
    <div className="flex flex-col gap-5">
      <Notice tone="info" title="כל שלב עובד גם ישירות ב-GitHub">
        לא צריך הרשאה מיוחדת כדי לתרום: עובדים מ-Fork אישי ופותחים Pull Request. ההסבר כאן הוא ניסוח ראשוני.
      </Notice>
      <OnboardingSteps steps={onboarding.steps} />
    </div>
  )
}
