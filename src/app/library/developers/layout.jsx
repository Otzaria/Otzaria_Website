// אזור המפתחים (/library/developers/**) — Server Component.
//
// מאחורי DEVELOPER_HUB_ENABLED (src/lib/devhub/flags.js): כבוי = 404 לכל האזור.
// ההתחברות נאכפת ב-proxy (protected-routes.js), כמו בשאר /library/**; הלשוניות מסוננות לפי
// הצופה (devhubTabs), ודפי התורים הפנימיים בודקים את ההרשאה בעצמם. התשובה תלוית-session ולכן
// דינמית ו-no-store (בלי מטמון משותף).
import { notFound } from 'next/navigation'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import Header from '@/components/layout/Header'
import PageHeader from '@/components/ui/PageHeader'
import Notice from '@/components/ui/Notice'
import Link from 'next/link'
import { getDevhubReadConfig } from '@/lib/devhub/readConfig'
import DevhubTabs from '@/components/developers/DevhubTabs'
import { LabelNamesProvider } from '@/components/developers/LabelName'
import { labelNamesOf } from '@/components/developers/labelNames'
import glossary from '@/data/developers/glossary.json'
import { isAutomationFeatureEnabled } from '@/lib/devhub/automation/flags'
import { isDevhubEnabled } from '@/lib/devhub/flags'
import { isTransferEnabled } from '@/lib/devhub/transfer/flags'
import { devhubTabs } from '@/lib/devhub/sections'
import { isActionsEnabled } from '@/lib/devhubActions/flags'

const LABEL_NAMES = labelNamesOf(glossary.terms)

export const dynamic = 'force-dynamic'

export const metadata = {
  title: 'אזור המפתחים | ספריית אוצריא',
  robots: { index: false, follow: false },
}

export default async function DevelopersLayout({ children }) {
  if (!isDevhubEnabled()) notFound()
  const session = await getServerSession(authOptions)
  const read = getDevhubReadConfig()
  return (
    <>
      <Header />
      <main id="main-content" className="container mx-auto px-4 py-10">
        <div className="mx-auto max-w-6xl">
          <PageHeader
            title="אזור המפתחים"
            subtitle="משימות, סקירות, תורי אחריות והגדרות הפיתוח של אוצריא."
          />
          <DevhubTabs tabs={devhubTabs(session?.user, { actionsEnabled: isActionsEnabled(), takeEnabled: isAutomationFeatureEnabled('TAKE'), rulesEnabled: isAutomationFeatureEnabled('RULES'), transferEnabled: isTransferEnabled() })} className="mb-6" />
          {read.source === 'bot-read' && <Notice tone="info" title="חיבור קריאה באמצעות הבוט הקיים" className="mb-4">מוצגים מאגרים שההתקנה יכולה לקרוא ובהתאם להרשאות החשבון המקושר. פעולות כתיבה דורשות טוקן נפרד והרשאה מתאימה. <Link href="/library/developers/account" className="underline">מצב החיבור</Link></Notice>}
          <LabelNamesProvider names={LABEL_NAMES}>{children}</LabelNamesProvider>
        </div>
      </main>
    </>
  )
}
