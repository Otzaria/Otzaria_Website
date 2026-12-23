import LegalPage, { LegalHeading } from '@/components/legal/LegalPage'
import { pageMetadata } from '@/lib/seo'
import { KEYS, SIGNED_RELEASE } from '@/lib/securityKeys'

export const metadata = pageMetadata({
  title: 'אבטחה ואימות הורדות',
  description: 'טביעות האצבע של מפתחות החתימה של אוצריא, והוראות לאימות הורדה: SHA256SUMS, חתימות OpenPGP, GitHub Artifact Attestations ואימות ללא אינטרנט.',
  path: '/security',
})

const KEYS_URL = 'https://github.com/Otzaria/otzaria/tree/dev/tool/signing/keys'
const KEYRING_URL = 'https://github.com/Otzaria/otzaria/blob/dev/tool/signing/keys/keyring.json'

function Code({ children }) {
  return (
    <pre
      dir="ltr"
      className="overflow-x-auto whitespace-pre rounded-xl border border-surface-variant bg-surface-variant/30 p-4 text-left font-mono text-sm leading-relaxed text-on-surface"
    >
      {children}
    </pre>
  )
}

function Ltr({ children }) {
  return <span dir="ltr" className="font-mono text-sm">{children}</span>
}

export default function SecurityPage() {
  return (
    <LegalPage title="אבטחה ואימות הורדות - אוצריא (Otzaria)">
      <div>
        <LegalHeading icon="verified_user">מה מצב החתימה היום</LegalHeading>
        <p>
          אוצריא נבנית ב-GitHub Actions מקוד פתוח. תשתית החתימה והאימות כלולה בקוד של התוכנה, ומפתחות החתימה
          של הפרויקט נוצרו ופורסמו (הטביעות בטבלה למטה).
        </p>
        {SIGNED_RELEASE.publishedTag ? (
          <div className="mt-4 rounded-2xl border border-primary/20 bg-primary/5 p-5">
            <p className="font-bold">
              הגרסה החתומה הראשונה של אוצריא היא <Ltr>{SIGNED_RELEASE.publishedTag}</Ltr>.
            </p>
            <p className="mt-2">
              גרסאות שקדמו לה, עד {SIGNED_RELEASE.latestUnsignedVersion} ובכלל זה, אינן כוללות <Ltr>SHA256SUMS</Ltr> חתום או Attestations,
              ולכן ההוראות שלמטה לגבי רשימת הגיבובים החתומה ולגבי Attestations אינן חלות עליהן.
            </p>
          </div>
        ) : (
          <div className="mt-4 rounded-2xl border border-primary/20 bg-primary/5 p-5">
            <p className="font-bold">
              נכון ל-{SIGNED_RELEASE.checkedOn} עדיין לא פורסמה גרסה חתומה של אוצריא.
            </p>
            <p className="mt-2">
              הגרסה האחרונה שפורסמה, {SIGNED_RELEASE.latestUnsignedVersion}, יצאה לפני כן ואין בה <Ltr>SHA256SUMS</Ltr> חתום או Attestations,
              ולכן ההוראות שלמטה לגבי רשימת הגיבובים החתומה ולגבי Attestations יחולו מהגרסה החתומה הראשונה ואילך.
              חתימת Android של הגרסאות הקיימות היא המפתח שבטבלה, ואותה אפשר לבדוק כבר עכשיו.
            </p>
          </div>
        )}
        <p className="mt-4">כל גרסה חתומה תכלול שלוש שכבות, שאפשר לבדוק כל אחת מהן בנפרד:</p>
        <ol className="list-decimal mr-6 mt-2 space-y-2">
          <li>
            <strong>חתימות של מערכת ההפעלה</strong> - Authenticode ב-Windows, חתימת קוד ב-macOS, חתימת חבילה ב-Linux RPM,
            וחתימת ה-APK ב-Android.
          </li>
          <li>
            <strong>רשימת גיבובים חתומה</strong> - הקובץ <Ltr>SHA256SUMS</Ltr> ומניפסטי ההפצה חתומים ב-OpenPGP
            במפתח ההפצה של הפרויקט.
          </li>
          <li>
            <strong>GitHub Artifact Attestations</strong> - הוכחה קריפטוגרפית איזה workflow ואיזה commit בנו כל קובץ.
          </li>
        </ol>
      </div>

      <div>
        <LegalHeading icon="warning">תעודה עצמאית: מה זה אומר</LegalHeading>
        <p>
          חתימות Windows ו-macOS של אוצריא נעשות בתעודה <strong>עצמאית (self-signed)</strong>: הפרויקט הוציא אותה לעצמו,
          ולא רשות אישורים ש-Microsoft או Apple מכירות.
        </p>
        <ul className="list-disc mr-6 mt-3 space-y-3">
          <li>
            <strong>תעודה עצמאית אינה מהימנה אוטומטית.</strong> מערכת ההפעלה אינה סומכת עליה מעצמה, וייתכן ש-Windows SmartScreen
            או macOS Gatekeeper יציגו אזהרה או יחסמו את הפתיחה.
          </li>
          <li>
            <strong>מה החתימה כן נותנת:</strong> היא מאפשרת לבדוק שהקובץ לא שונה אחרי החתימה, ושהוא נחתם במפתח שהטביעה שלו
            מפורסמת בעמוד הזה ובמאגר. אימות כזה מחייב להשוות את הטביעה בעצמכם.
          </li>
          <li>
            <strong>מה היא לא נותנת:</strong> היא אינה מבטלת את אזהרות מערכת ההפעלה, ואינה תחליף לתעודה שמערכת ההפעלה מכירה.
            ב-macOS האפליקציה אינה חתומה ב-Developer ID ואינה עוברת notarization.
          </li>
          <li>
            <strong>אין להוסיף את התעודה לשורשי האמון של המחשב</strong> ואין לבטל הגנות של המערכת כדי להתגבר על האזהרה.
            אמתו את הקובץ כמתואר למטה, ורק אם האימות עבר החליטו אם להמשיך.
          </li>
        </ul>
        <p className="mt-4">
          ב-Android החתימה היא מפתח ה-Keystore הקיים של הפרויקט, ואימות ה-APK נעשה מול הטביעה שבטבלה. ב-Linux חבילות RPM
          נחתמות במפתח OpenPGP ייעודי.
        </p>
      </div>

      <div>
        <LegalHeading icon="fingerprint">מפתחות וטביעות אצבע</LegalHeading>
        <p className="mb-4">
          את הטביעה יש להשוות לפחות לשני מקורות עצמאיים: העמוד הזה והקובץ{' '}
          <a href={KEYRING_URL} target="_blank" rel="noopener noreferrer" dir="ltr" className="text-primary underline">
            keyring.json
          </a>{' '}
          במאגר הרשמי. קובץ מפתח שהגיע יחד עם ההורדה אינו מוכיח דבר בפני עצמו: מה שסומכים עליו הוא הטביעה.
        </p>
        <div className="overflow-x-auto rounded-2xl border border-surface-variant">
          <table className="w-full min-w-[40rem] text-right text-sm">
            <thead className="bg-surface-variant/40">
              <tr>
                <th className="p-3 font-bold">שימוש</th>
                <th className="p-3 font-bold">טביעת אצבע מלאה</th>
                <th className="p-3 font-bold">סטטוס</th>
              </tr>
            </thead>
            <tbody>
              {KEYS.map((key) => (
                <tr key={key.fingerprint} className="border-t border-surface-variant align-top">
                  <td className="p-3">
                    <div className="font-bold">{key.purpose}</div>
                    <div className="mt-1 text-xs text-on-surface/70">{key.detail}</div>
                    {key.subkey && (
                      <div className="mt-1 text-xs text-on-surface/70">
                        טביעת תת-מפתח החתימה:{' '}
                        <span dir="ltr" className="break-all font-mono">{key.subkey}</span>
                      </div>
                    )}
                  </td>
                  <td className="p-3">
                    <span dir="ltr" className="block break-all text-left font-mono text-xs">{key.fingerprint}</span>
                    <span dir="ltr" className="mt-1 block text-left font-mono text-xs text-on-surface/60">{key.file}</span>
                  </td>
                  <td className="p-3">פעיל</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-4">
          המפתחות הציבוריים והתעודות נמצאים ב-
          <a href={KEYS_URL} target="_blank" rel="noopener noreferrer" dir="ltr" className="text-primary underline">
            tool/signing/keys
          </a>
          , ובכל גרסה חתומה יצורף גם <Ltr>otzaria-release-signing-key.asc</Ltr>. מפתחות פרטיים ותעודות ביטול אינם מתפרסמים לעולם.
          מפתח שפרש או בוטל יופיע בטבלה הזו עם תאריך וסיבה.
        </p>
      </div>

      <div>
        <LegalHeading icon="task_alt">איך מאמתים הורדה</LegalHeading>
        <p className="mb-4">
          הפקודות הבאות מתייחסות לגרסה חתומה. כל גרסה כזו תכלול גם <Ltr>VERIFY.md</Ltr> עם אותן הוראות,
          כשהטביעה והתג כבר מולאו בו.
        </p>

        <h3 className="mb-2 mt-6 text-lg font-bold">1. רשימת הגיבובים החתומה</h3>
        <p className="mb-2">מייבאים את מפתח ההפצה, בודקים שהטביעה זהה לטבלה למעלה, ואז בודקים את החתימה:</p>
        <Code>{`gpg --import otzaria-release-signing-key.asc
gpg --fingerprint 9C7D57DB621206A60481CEEEF94CEF2388BF47A1
gpg --verify SHA256SUMS.asc SHA256SUMS`}</Code>
        <p className="mt-2">
          הפלט חייב לכלול <Ltr>Good signature</Ltr>, ו-<Ltr>Primary key fingerprint</Ltr> חייב להיות זהה לטביעה בטבלה.
          החתימה נעשית בתת-המפתח, ולכן תופיע גם טביעת תת-המפתח. ההודעה{' '}
          <Ltr>This key is not certified with a trusted signature</Ltr> צפויה: היא אומרת שלא סימנתם את המפתח כמהימן
          אצלכם, והבדיקה שחשובה היא ההשוואה של הטביעה.
        </p>

        <h3 className="mb-2 mt-6 text-lg font-bold">2. גיבוב הקובץ שהורדתם</h3>
        <p className="mb-2">
          מחפשים ב-<Ltr>SHA256SUMS</Ltr> את השם המדויק של הקובץ, ומשווים לגיבוב שמחושב אצלכם. קובץ שאין לו שורה ברשימה אינו מאומת.
        </p>
        <Code>{`# Linux (מחשב את הגיבוב; ואפשר גם לבדוק מול הרשימה ישירות)
sha256sum FILE
sha256sum --ignore-missing -c SHA256SUMS
# macOS
shasum -a 256 FILE
# Windows PowerShell
(Get-FileHash .\\FILE -Algorithm SHA256).Hash`}</Code>
        <p className="mt-2">
          ההשוואה אינה תלויה באותיות גדולות או קטנות (PowerShell מדפיס אותיות גדולות, ו-<Ltr>SHA256SUMS</Ltr> אותיות קטנות). גיבוב רגיל מוכיח שהקובץ זהה לרשימה. רק רשימה <strong>חתומה</strong> (שלב 1) מוכיחה מי פרסם אותה.
        </p>

        <h3 className="mb-2 mt-6 text-lg font-bold">3. המניפסטים החתומים</h3>
        <Code>{`gpg --verify otzaria-release-assets.json.asc otzaria-release-assets.json
gpg --verify otzaria-release-manifest.json.asc otzaria-release-manifest.json`}</Code>

        <h3 className="mb-2 mt-6 text-lg font-bold">4. מקור הבנייה (GitHub Artifact Attestations)</h3>
        <p className="mb-2">
          דורש את{' '}
          <a href="https://cli.github.com/" target="_blank" rel="noopener noreferrer" className="text-primary underline">
            GitHub CLI
          </a>
          . הבדיקה המחמירה מוודאת גם שה-workflow שחתם הוא ה-workflow הרשמי של הפרויקט:
        </p>
        <Code>{`gh attestation verify FILE --repo Otzaria/otzaria \\
  --signer-workflow Otzaria/otzaria/.github/workflows/build-and-announce.yml`}</Code>

        <h3 className="mb-2 mt-6 text-lg font-bold">5. חתימות מערכת ההפעלה</h3>
        <p className="mb-2">בכל פלטפורמה משווים את טביעת החותם לטבלה למעלה, ולא מסתפקים ב"החתימה תקינה":</p>
        <p className="mb-2">
          ב-macOS הציבו בשתי פקודות <Ltr>codesign</Ltr> את הנתיב לחבילת <Ltr>אוצריא.app</Ltr> מתוך ההורדה שבודקים.
          הנתיב <Ltr>/Applications/אוצריא.app</Ltr> שבדוגמה מתאים רק אם התקנתם שם את אותה הורדה;
          בדיקת התקנה ישנה אינה מאמתת את הקובץ החדש שהורדתם.
        </p>
        <Code>{`# Windows PowerShell: טביעת SHA-256 של תעודת החותם
$c = (Get-AuthenticodeSignature .\\otzaria.exe).SignerCertificate
[BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($c.RawData)) -replace '-'

# macOS: שלמות החבילה, וטביעת תעודת החותם
codesign --verify --deep --strict --verbose=2 "/Applications/אוצריא.app"
codesign -d --extract-certificates=cert "/Applications/אוצריא.app"
openssl x509 -inform DER -in cert0 -noout -fingerprint -sha256

# Linux RPM: אחרי ייבוא מפתח ה-RPM מהטבלה
rpm --import otzaria-linux-rpm-signing-key.asc
rpm --checksig package.rpm

# Android: ה-SHA-256 של התעודה חייב להיות זהה לטבלה
apksigner verify --print-certs otzaria-android.apk`}</Code>
        <p className="mt-2">
          ב-Windows וב-macOS, מכיוון שהתעודה עצמאית, סטטוס האמון שמערכת ההפעלה מדווחת עליו (למשל ש-Windows אינו סומך על
          השורש) אינו מעיד על תקלה. מה שבודקים הוא הטביעה.
        </p>
      </div>

      <div>
        <LegalHeading icon="wifi_off">אימות ללא אינטרנט</LegalHeading>
        <p className="mb-3">אפשר לבצע את האימות כולו על מחשב מנותק, אם מכינים מראש, בזמן שיש רשת:</p>
        <ol className="list-decimal mr-6 space-y-3">
          <li>
            מורידים את הקובץ, את <Ltr>SHA256SUMS</Ltr> ואת <Ltr>SHA256SUMS.asc</Ltr>, את המניפסטים עם קובצי ה-<Ltr>.asc</Ltr> שלהם,
            ואת מפתח ההפצה <Ltr>otzaria-release-signing-key.asc</Ltr>.
          </li>
          <li>
            את טביעת המפתח מצליבים מראש מול העמוד הזה ומול המאגר, ושומרים אותה (למשל מודפסת). אל תסתמכו על קובץ המפתח
            שהגיע עם ההורדה בלי להשוות את הטביעה.
          </li>
          <li>
            לבדיקת חתימות הרשימה והמניפסטים נדרש רק <Ltr>gpg</Ltr> (שלבים 1 עד 3 למעלה), ואין בהם צורך ברשת.
          </li>
          <li>
            ל-Attestations, כשיש רשת, מורידים את ההוכחה של הקובץ ואת שורש האמון:
            <Code>{`gh attestation download FILE --repo Otzaria/otzaria
gh attestation trusted-root > trusted_root.jsonl`}</Code>
            ואז, בלי רשת, מאמתים מול הקבצים המקומיים (שם קובץ ההוכחה שירד, מהצורה <Ltr>sha256-…jsonl</Ltr>, מודפס בפלט ההורדה):
            <Code>{`gh attestation verify FILE --repo Otzaria/otzaria \\
  --bundle BUNDLE_FILE.jsonl --custom-trusted-root trusted_root.jsonl`}</Code>
          </li>
          <li>
            אם יש לכם עותק מקומי של{' '}
            <a href="https://github.com/Otzaria/otzaria" target="_blank" rel="noopener noreferrer" dir="ltr" className="text-primary underline">
              Otzaria/otzaria
            </a>
            , אפשר לבדוק תיקייה שלמה של קבצי גרסה בפקודה אחת, גם היא ללא רשת:
            <Code>{`python3 tool/signing/release/cli.py verify --dir DOWNLOAD_DIRECTORY \\
  --fingerprint 9C7D57DB621206A60481CEEEF94CEF2388BF47A1`}</Code>
          </li>
        </ol>
      </div>

      <div>
        <LegalHeading icon="account_tree">מהם GitHub Artifact Attestations</LegalHeading>
        <p>
          Attestation הוא אישור חתום ש-GitHub מפיק בזמן הבנייה: הוא קושר כל קובץ שנוצר (לפי הגיבוב שלו) ל-workflow שבנה אותו, ל-commit
          ולריצה הספציפית, בתוך המאגר <Ltr>Otzaria/otzaria</Ltr>. הבדיקה <Ltr>gh attestation verify</Ltr> מוודאת את החתימה מול
          שורש האמון של Sigstore ומשווה את הזהות לזו שביקשתם.
        </p>
        <ul className="list-disc mr-6 mt-3 space-y-2">
          <li>הוא מוכיח <strong>מאיפה</strong> הקובץ נבנה, ולא שהקוד עצמו בטוח. את הקוד אפשר לקרוא במאגר הפתוח.</li>
          <li>הוא אינו חתימה של מערכת ההפעלה ואינו מחליף אותה, והוא גם אינו מבטל אזהרת SmartScreen או Gatekeeper.</li>
          <li>הוא משלים את חתימת ה-OpenPGP: הראשון מוכיח מקור בנייה, והשני מוכיח שהפרויקט עצמו פרסם את הרשימה.</li>
        </ul>
      </div>

      <div>
        <LegalHeading icon="autorenew">החלפת מפתח או ביטולו</LegalHeading>
        <ul className="list-disc mr-6 space-y-3">
          <li>
            <strong>תת-מפתח חתימה של OpenPGP</strong> (תפוגה שנתית) מוחלף בלי עדכון של התוכנה, מכיוון שהאמון מעוגן בטביעת המפתח
            הראשי. אחרי החלפה תעודכן הטבלה למעלה, וקובץ המפתח הציבורי בגרסה הבאה יכלול את התת-מפתח החדש.
          </li>
          <li>
            <strong>החלפת מפתח ראשי, או תעודת Windows או macOS</strong> תפורסם כאן ובמאגר לפני השימוש בה, עם הטביעה החדשה, תאריך
            ההחלפה והסיבה. המפתח הקודם יסומן בטבלה כפורש או מבוטל.
          </li>
          <li>
            <strong>כך נוהגים בהודעה על החלפה:</strong> אל תקבלו מפתח או תעודה חדשים רק מהודעה, מאימייל או מקובץ שהגיע עם ההורדה. בדקו שהטביעה
            החדשה מופיעה גם בעמוד הזה וגם ב-<Ltr>keyring.json</Ltr> במאגר, ושהשינוי מופיע שם בהיסטוריה של המאגר.
          </li>
          <li>
            <strong>מפתח שנחשד כפרוץ:</strong> הוא יבוטל ויפורסם כאן. אין רשימת ביטול אוטומטית ש-Windows או macOS מעדכנות בעצמן, ולכן ההודעה
            הזו, יחד עם המאגר, היא ערוץ ההודעה. ביטול מגן על מי שקיבל אותו, ולכן אל תתקינו גרסה שנחתמה במפתח שפורסם כמבוטל.
          </li>
          <li>
            <strong>Android:</strong> מפתח ה-Android נשאר כפי שהוא. החלפתו הייתה עוצרת את העדכונים להתקנות הקיימות, ולכן אינה מתוכננת.
          </li>
        </ul>
      </div>

      <div>
        <LegalHeading icon="mail">דיווח על בעיית אבטחה</LegalHeading>
        <p>
          ניתן לדווח על בעיית אבטחה, על חשד לגרסה שלא עוברת אימות, או על אי-התאמה בין טביעה בעמוד זה לטביעה במאגר, בכתובת{' '}
          <a href="mailto:otzaria.1@gmail.com?subject=SECURITY" dir="ltr" className="text-primary underline">
            otzaria.1@gmail.com
          </a>{' '}
          עם הנושא <Ltr>SECURITY</Ltr>. נא לא לפרסם פרטי חולשה בפומבי לפני שנתקבלה תגובה.
        </p>
      </div>

      <div className="border-t border-surface-variant pt-8">
        <h2 className="mb-4 text-2xl font-bold text-on-surface">In English</h2>
        <div dir="ltr" className="space-y-3 text-left font-sans text-sm text-neutral-700">
          <p>
            Otzaria is built by GitHub Actions from open source. A signed release will carry (1) operating-system signatures,
            (2) a checksum list and release manifests signed with the project&apos;s OpenPGP release key, and (3) GitHub Artifact
            Attestations.{' '}
            {SIGNED_RELEASE.publishedTag ? (
              <strong>The first signed release is {SIGNED_RELEASE.publishedTag}; earlier releases are not signed.</strong>
            ) : (
              <strong>As of {SIGNED_RELEASE.checkedOnEn} no signed release has been published yet.</strong>
            )}
          </p>
          <p>
            The Windows and macOS signatures use <strong>self-signed</strong> certificates. A self-signed certificate is{' '}
            <strong>not trusted automatically</strong> by the operating system, and Windows SmartScreen or macOS Gatekeeper may
            warn or block. The macOS app is not signed with a Developer ID and is not notarized. Verify the published fingerprints
            above instead of lowering any security setting, and do not add the certificate to your trusted roots.
          </p>
          <p>
            Compare fingerprints with at least two sources: this page and{' '}
            <a href={KEYRING_URL} target="_blank" rel="noopener noreferrer" className="text-primary underline">keyring.json</a>{' '}
            in the official repository. A key file delivered together with a download proves nothing on its own. Report security
            issues to <span className="font-mono">otzaria.1@gmail.com</span> (subject <span className="font-mono">SECURITY</span>).
          </p>
        </div>
      </div>

      <p className="text-sm text-on-surface/60">עדכון אחרון: 7 בדצמבר 2026</p>
    </LegalPage>
  )
}
