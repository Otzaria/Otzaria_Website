'use client'

import { useEffect, useState } from 'react'
import Button from '@/components/ui/Button'
import Dialog from '@/components/ui/Dialog'
import Loader from '@/components/ui/Loader'
import Notice from '@/components/ui/Notice'
import { BOOK_EDITOR_RELEASES_PAGE, detectEditorDevice, isArm64EditorDevice } from '@/lib/bookEditorDownloads'
import EditorDownloads from './EditorDownloads'
import PlatformChoice from './PlatformChoice'
import UsageQuestion from './UsageQuestion'
import useBookEditorRelease from './useBookEditorRelease'

/**
 * חלון ההורדה של עורך הספרים לשולחן העבודה: שאלה אחת בשפה פשוטה (המחשב הזה או מחשבים אחרים),
 * ולפי התשובה והמערכת — הקובץ המתאים והצעדים שאחריו. נטען רק בלחיצה, ולכן navigator תמיד קיים.
 */
export default function BookEditorDownloadDialog({ onClose }) {
  const [device] = useState(() => detectEditorDevice(navigator))
  const [platform, setPlatform] = useState(device.platform)
  const [usage, setUsage] = useState(null)
  const [arm64, setArm64] = useState(() => isArm64EditorDevice(navigator))
  const { status, release } = useBookEditorRelease()

  useEffect(() => {
    const userAgentData = navigator.userAgentData
    if ((device.platform !== 'windows' && device.platform !== 'linux') || !userAgentData?.getHighEntropyValues) return
    let active = true
    userAgentData.getHighEntropyValues(['architecture', 'bitness'])
      .then(({ architecture, bitness }) => {
        if (active && architecture === 'arm' && bitness === '64') setArm64(true)
      })
      .catch(() => {})
    return () => { active = false }
  }, [device.platform])

  return (
    <Dialog
      title="עריכת ספרים בלי אינטרנט"
      subtitle="תוכנה למחשב עם אותו עורך שבאתר. מכינים עמודים כשיש אינטרנט, עורכים בכל זמן, והשינויים נשלחים לאתר כשהחיבור חוזר."
      onClose={onClose}
      showScrollbar
    >
      <div className="grid gap-6">
        {device.mobile && (
          <Notice tone="info">התוכנה פועלת במחשב בלבד. אפשר להוריד כאן את הקובץ ולהעביר אותו למחשב.</Notice>
        )}
        <UsageQuestion value={usage} onChange={setUsage} mobile={device.mobile} />
        {usage && (
          <>
            <PlatformChoice detected={device.platform} value={platform} onChange={setPlatform} />
            {status === 'loading' && <div className="flex justify-center py-4"><Loader size="md" /></div>}
            {status === 'error' && (
              <Notice tone="error" role="alert" action={<Button href={BOOK_EDITOR_RELEASES_PAGE} external size="sm" variant="outlined" iconEnd="open_in_new">לדף ההורדות</Button>}>
                לא הצלחנו לטעון את קובצי ההורדה. אפשר להוריד אותם ישירות מדף ההורדות.
              </Notice>
            )}
            {status === 'ready' && platform && (
              <EditorDownloads
                files={release.files}
                releaseUrl={release.releaseUrl}
                platform={platform}
                usage={usage}
                arch={platform === device.platform && arm64 ? 'arm64' : undefined}
              />
            )}
          </>
        )}
      </div>
    </Dialog>
  )
}
