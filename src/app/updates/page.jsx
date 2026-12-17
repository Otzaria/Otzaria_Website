import OtzariaSoftwareHeader from '@/components/layout/OtzariaSoftwareHeader';
import OtzariaSoftwareFooter from '@/components/layout/OtzariaSoftwareFooter';
import PageHeader from '@/components/ui/PageHeader';
import Section from '@/components/ui/Section';
import UpdateEmailSignup from '@/components/updates/UpdateEmailSignup';
import { pageMetadata } from '@/lib/seo';
import { updateNotificationsEnabled, updateReplyDomain } from '@/lib/update-notifications/topics';

export const dynamic = 'force-dynamic';
export const metadata = pageMetadata({
  title: 'עדכונים במייל',
  description: 'הרשמה לעדכוני אוצריא במייל לפי נושא: תוכנה, ספרייה ותוספים, עם פירוט השינויים בגוף ההודעה.',
  path: '/updates',
});

export default function UpdatesPage() {
  const domain = updateNotificationsEnabled() ? updateReplyDomain() : null;
  return (
    <div className="flex min-h-screen flex-col bg-background text-on-surface">
      <OtzariaSoftwareHeader />
      <main id="main-content" className="flex-1">
        <Section labelledBy="updates-title">
          <PageHeader id="updates-title" title="עדכוני אוצריא במייל" subtitle="כל מה שחדש, בנושאים שמעניינים אותך" />
          <UpdateEmailSignup domain={domain} />
        </Section>
      </main>
      <OtzariaSoftwareFooter />
    </div>
  );
}
