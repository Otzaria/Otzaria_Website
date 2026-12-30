import { useId, useState } from 'react'
import DownloadOptionCard from '@/components/home/DownloadOptionCard'
import { formatSize } from '@/components/offline/offlinePlatforms'
import Button from '@/components/ui/Button'
import ExpandToggle from '@/components/ui/ExpandToggle'
import Ltr from '@/components/ui/Ltr'
import Notice from '@/components/ui/Notice'
import { BOOK_EDITOR_RELEASES_PAGE, selectBookEditorFiles } from '@/lib/bookEditorDownloads'
import { describeFile, stepsFor } from './downloadContent'

function FileCard({ file, primary = false }) {
  const { title, notes } = describeFile(file)
  const size = formatSize(file.size)
  return (
    <DownloadOptionCard
      href={file.url}
      icon={file.usage === 'portable' ? 'folder_zip' : 'install_desktop'}
      title={title}
      desc={<>{notes.join(' · ')}{size && <> · <Ltr>{size}</Ltr></>}</>}
      emphasis={primary ? 'primary' : 'tonal'}
    />
  )
}

/**
 * התוצאה של שתי הבחירות (מערכת ושימוש): קובץ אחד ראשי, חלופות מקופלות, ומה עושים אחרי ההורדה.
 * ל-Mac אין גרסה ניידת, ולכן מוצגת שם ההתקנה עם הסבר.
 */
export default function EditorDownloads({ files, releaseUrl = BOOK_EDITOR_RELEASES_PAGE, platform, usage, arch }) {
  const [showAlternatives, setShowAlternatives] = useState(false)
  const alternativesId = useId()
  const noPortable = usage === 'portable' && platform === 'macos'
  const shownUsage = noPortable ? 'installed' : usage
  const [main, ...others] = selectBookEditorFiles(files, platform, shownUsage, arch)

  if (!main) {
    return (
      <Notice tone="warning" action={<Button href={releaseUrl} external size="sm" variant="outlined" iconEnd="open_in_new">לדף ההורדות</Button>}>
        הקובץ המתאים לא נמצא כאן. אפשר לחפש אותו בדף ההורדות.
      </Notice>
    )
  }

  return (
    <div className="grid gap-4">
      {noPortable && (
        <Notice tone="info" title="ל-Mac אין גרסה ניידת">
          אפשר להתקין את התוכנה בכל מחשב Mac בנפרד. העמודים שמכינים במחשב אחד לא עוברים למחשב אחר.
        </Notice>
      )}
      <FileCard file={main} primary />
      {others.length > 0 && (
        <div>
          <ExpandToggle
            label="קבצים נוספים"
            expanded={showAlternatives}
            controls={alternativesId}
            onToggle={() => setShowAlternatives((visible) => !visible)}
          />
          <div id={alternativesId} hidden={!showAlternatives}>
            {showAlternatives && (
              <div className="mt-2 grid gap-3">
                {others.map((file) => <FileCard key={file.url} file={file} />)}
              </div>
            )}
          </div>
        </div>
      )}
      <section aria-labelledby="book-editor-steps">
        <h3 id="book-editor-steps" className="mb-2 text-title-md text-on-surface">מה עושים אחרי ההורדה?</h3>
        <ol className="list-decimal space-y-2 ps-6 text-body-md text-on-surface marker:font-bold marker:text-primary">
          {stepsFor(platform, shownUsage).map((step) => <li key={step} className="ps-1">{step}</li>)}
        </ol>
      </section>
    </div>
  )
}
