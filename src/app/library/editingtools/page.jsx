'use client'

import Link from 'next/link'
import Header from '@/components/layout/Header'
import { useDialog } from '@/components/providers/DialogContext'
import ToolVersionInfo from '@/components/editingTools/ToolVersionInfo'
import useEditingToolReleases from '@/components/editingTools/useEditingToolReleases'
import { pickDictaDownloads, pickExeDownload, versionedFileName } from '@/lib/editingToolReleases'

const ORECH_MENACHEM_PY_RELEASES_URL = 'https://github.com/Otzaria/OrechMenachemPy/releases/latest'

export default function EditingToolsPage() {
  const { showAlert } = useDialog()
  const { loading, tools, offlineEditor } = useEditingToolReleases()
  const dictaRelease = tools.dictaEditor ?? null
  const dictaDownloads = pickDictaDownloads(dictaRelease?.assets)
  // בלי מידע מ-GitHub — הכפתור מוביל לדף ה-Release, ששם ה-EXE להורדה
  const orechMenachemPyExe = pickExeDownload(tools.orechMenachemPy?.assets)

  const handleDownloadOfflineEditor = () => {
    const link = document.createElement('a')
    link.href = '/export-editor/dicta-editor-offline.html'
    // שם הקובץ כולל את מספר הגרסה, כדי שיהיה אפשר לדעת איזו גרסה שמורה במחשב
    link.download = offlineEditor?.fileName ?? 'dicta-editor-offline.html'
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
  }

  const handleDownloadHeaderProcessor = async () => {
    try {
      const response = await fetch('/api/header-processor')
      const blob = await response.blob()
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = versionedFileName('מעבד כותרות ומחלק קבצים', tools.headerProcessor?.version, ' ')
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      window.URL.revokeObjectURL(url)
    } catch (error) {
      console.error('Error downloading header processor:', error)
      showAlert('שגיאה', 'לא ניתן להוריד את כלי עיבוד הכותרות')
    }
  }

  const handleDownloadLinkNotes = async () => {
    try {
      const response = await fetch('https://raw.githubusercontent.com/Otzaria/Link-Notes/main/index.html')
      const blob = await response.blob()
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = versionedFileName('מקשר-הערות-אוטומטי', tools.linkNotes?.version)
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      window.URL.revokeObjectURL(url)
    } catch (error) {
      console.error('Error downloading link notes:', error)
      showAlert('שגיאה', 'לא ניתן להוריד את כלי מקשר ההערות')
    }
  }

  const handleDownloadOtzariaLinker = async () => {
    try {
      const response = await fetch('https://raw.githubusercontent.com/Otzaria/OtzariaLinker/refs/heads/main/index.html')
      if (!response.ok) throw new Error('Failed to fetch OtzariaLinker')
      const blob = await response.blob()
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = versionedFileName('מנהל-הקישורים-אוצריא', tools.otzariaLinker?.version)
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      window.URL.revokeObjectURL(url)
    } catch (error) {
      console.error('Error downloading OtzariaLinker:', error)
      showAlert('שגיאה', 'לא ניתן להוריד את מנהל הקישורים')
    }
  }

  return (
    <div className="min-h-screen bg-background">
      <Header />

      <main id="main-content" className="container mx-auto px-4 py-12">
        <div className="max-w-5xl mx-auto">
          <div className="text-center mb-12">
            <h1 className="text-4xl font-bold mb-3 font-frank">
              כלי עריכה
            </h1>
            <p className="text-on-surface/70 text-lg">
              הורד כלים לעריכת ספרים ללא חיבור לאינטרנט
            </p>
          </div>

          <div className="space-y-8">
            {/* תוכנת עריכת ספרי דיקטה */}
            <div className="glass p-8 rounded-2xl">
              <div className="flex items-start gap-6">
                <div className="flex-shrink-0">
                  <div className="w-16 h-16 bg-primary/10 rounded-xl flex items-center justify-center">
                    <span className="material-symbols-outlined text-4xl text-primary">
                      desktop_windows
                    </span>
                  </div>
                </div>

                <div className="flex-1">
                  <h2 className="text-2xl font-bold mb-2 font-frank">
                    תוכנת עריכת ספרי דיקטה
                  </h2>
                  <p className="text-on-surface/70 mb-6">
                    תוכנה ייעודית לעריכת ספרי דיקטה עם כלים מתקדמים לניקוי טקסט, הוספת כותרות, ניקוד ועוד
                  </p>
                  <ToolVersionInfo info={dictaRelease} loading={loading} />

                  {loading ? null : dictaRelease ? (
                    <div className="space-y-4">
                      <div className="flex flex-wrap gap-3">
                        {dictaDownloads.installer && (
                          <a
                            href={dictaDownloads.installer}
                            className="inline-flex items-center gap-2 px-6 py-3 bg-primary text-on-primary rounded-lg font-bold hover:bg-accent transition-colors"
                          >
                            <span className="material-symbols-outlined">download</span>
                            הורד תוכנת התקנה
                          </a>
                        )}

                        {dictaDownloads.portable && (
                          <a
                            href={dictaDownloads.portable}
                            className="inline-flex items-center gap-2 px-6 py-3 bg-secondary text-on-primary rounded-lg font-bold hover:bg-accent transition-colors"
                          >
                            <span className="material-symbols-outlined">download</span>
                            הורד גרסה ניידת
                          </a>
                        )}

                        <a
                          href={dictaRelease.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-2 px-6 py-3 border-2 border-primary text-primary rounded-lg font-bold hover:bg-primary/10 transition-colors"
                        >
                          <span className="material-symbols-outlined">open_in_new</span>
                          פרטים נוספים
                        </a>
                      </div>
                    </div>
                  ) : (
                    <div className="text-on-surface/60">
                      לא ניתן לטעון מידע על גרסאות
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* עורך אופליין */}
            <div className="glass p-8 rounded-2xl">
              <div className="flex items-start gap-6">
                <div className="flex-shrink-0">
                  <div className="w-16 h-16 bg-accent/10 rounded-xl flex items-center justify-center">
                    <span className="material-symbols-outlined text-4xl text-accent">
                      edit_document
                    </span>
                  </div>
                </div>

                <div className="flex-1">
                  <h2 className="text-2xl font-bold mb-2 font-frank">
                    עורך אופליין
                  </h2>
                  <p className="text-on-surface/70 mb-6">
                    ממשק עריכה מלא כמו באתר, בקובץ HTML יחיד שניתן להוריד ולהשתמש בו ללא חיבור לאינטרנט
                  </p>
                  <ToolVersionInfo info={offlineEditor} />

                  <div className="space-y-4">
                    <div className="bg-primary-container/50 border border-primary/20 rounded-lg p-4">
                      <div className="flex items-start gap-3">
                        <span className="material-symbols-outlined text-primary mt-0.5">
                          lightbulb
                        </span>
                        <div className="text-sm text-on-surface/80">
                          <p className="font-bold mb-1">איך זה עובד?</p>
                          <ul className="list-disc list-inside space-y-1 mr-4">
                            <li>הורד קובץ HTML יחיד</li>
                            <li>פתח אותו בדפדפן (Chrome, Firefox, Edge)</li>
                            <li>ערוך טקסטים עם כל הכלים המתקדמים</li>
                            <li>שמור את העבודה למחשב שלך (בכרום ובאדג&apos; ישירות לקובץ שפתחת, בפיירפוקס כהורדה)</li>
                          </ul>
                        </div>
                      </div>
                    </div>

                    <button
                      onClick={handleDownloadOfflineEditor}
                      className="inline-flex items-center gap-2 px-6 py-3 bg-accent text-on-primary rounded-lg font-bold hover:bg-primary transition-colors cursor-pointer"
                    >
                      <span className="material-symbols-outlined">download</span>
                      הורד עורך אופליין
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* עורך מנחם */}
            <div className="glass p-8 rounded-2xl">
              <div className="flex items-start gap-6">
                <div className="flex-shrink-0">
                  <div className="w-16 h-16 bg-secondary/10 rounded-xl flex items-center justify-center">
                    <span className="material-symbols-outlined text-4xl text-secondary">
                      description
                    </span>
                  </div>
                </div>

                <div className="flex-1">
                  <h2 className="text-2xl font-bold mb-2 font-frank">
                    עורך מנחם
                  </h2>
                  <p className="text-on-surface/70 mb-6">
                    תבנית וורד (dotm) לעריכת קבצי טקסט של אוצריא בתוכנת Word, עם כרטיסייה ייעודית לפתיחה, עריכה ושמירה נוחה
                  </p>
                  <ToolVersionInfo info={tools.orechMenachem} />

                  <div className="space-y-4">
                    <div className="bg-secondary-container/50 border border-secondary/20 rounded-lg p-4">
                      <div className="flex items-start gap-3">
                        <span className="material-symbols-outlined text-secondary mt-0.5">
                          lightbulb
                        </span>
                        <div className="text-sm text-on-surface/80">
                          <p className="font-bold mb-1">איך זה עובד?</p>
                          <ul className="list-disc list-inside space-y-1 mr-4">
                            <li>הורד את קובץ התבנית והסר את חסימת האינטרנט (לחצן ימני ← מאפיינים)</li>
                            <li>פתח את הקובץ — תיפתח כרטיסיית "עורך לאוצריא" בסרגל הכלים</li>
                            <li>לחץ על "פתיחה" כדי לטעון קובץ טקסט — ייפתח ללא תגי עיצוב</li>
                            <li>לאחר עריכה — "הגדרות שמירה" ← "הוספת תגים" ← "שמירה"</li>
                          </ul>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-3">
                      <a
                        href="https://github.com/Otzaria/Orech-Menachem/releases/latest/download/Orech-Menachem.dotm"
                        className="inline-flex items-center gap-2 px-6 py-3 bg-secondary text-on-primary rounded-lg font-bold hover:bg-accent transition-colors"
                      >
                        <span className="material-symbols-outlined">download</span>
                        הורד עורך מנחם
                      </a>

                      <a
                        href="https://otzaria.org/forum/topic/740"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-2 px-6 py-3 border-2 border-secondary text-secondary rounded-lg font-bold hover:bg-secondary/10 transition-colors"
                      >
                        <span className="material-symbols-outlined">forum</span>
                        מדריך ודיון בפורום
                      </a>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* עורך מנחם — גרסת פייתון */}
            <div className="glass p-8 rounded-2xl">
              <div className="flex items-start gap-6">
                <div className="flex-shrink-0">
                  <div className="w-16 h-16 bg-secondary/10 rounded-xl flex items-center justify-center">
                    <span className="material-symbols-outlined text-4xl text-secondary">
                      rocket_launch
                    </span>
                  </div>
                </div>

                <div className="flex-1">
                  <h2 className="text-2xl font-bold mb-2 font-frank">
                    עורך מנחם — המרה מהירה (גרסת פייתון)
                  </h2>
                  <p className="text-on-surface/70 mb-6">
                    אותה המרה של עורך מנחם מקובצי Word לטקסט עם תגי העיצוב של אוצריא, בלי עריכה ידנית בתוך Word — ומהירה הרבה יותר. תוכנה ניידת לווינדוס שאינה צריכה Word מותקן, וממירה הרבה קבצים בבת אחת
                  </p>
                  <ToolVersionInfo info={tools.orechMenachemPy} />

                  <div className="space-y-4">
                    <div className="bg-secondary-container/50 border border-secondary/20 rounded-lg p-4">
                      <div className="flex items-start gap-3">
                        <span className="material-symbols-outlined text-secondary mt-0.5">
                          lightbulb
                        </span>
                        <div className="text-sm text-on-surface/80">
                          <p className="font-bold mb-1">איך זה עובד?</p>
                          <ul className="list-disc list-inside space-y-1 mr-4">
                            <li>הורד את קובץ ה-EXE והפעל אותו — אין צורך בהתקנה</li>
                            <li>בחר קובץ Word אחד או כמה (מסוג docx) ותיקיית יעד</li>
                            <li>כותרות, הדגשות, גודל כתב והערות שוליים הופכים לתגים של אוצריא, כמו בעורך מנחם</li>
                            <li>הערות השוליים נשמרות בקובץ נפרד: &quot;הערות על &lt;שם הספר&gt;&quot;</li>
                          </ul>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-3">
                      <a
                        href={orechMenachemPyExe ?? ORECH_MENACHEM_PY_RELEASES_URL}
                        className="inline-flex items-center gap-2 px-6 py-3 bg-secondary text-on-primary rounded-lg font-bold hover:bg-accent transition-colors"
                      >
                        <span className="material-symbols-outlined">download</span>
                        הורד עורך מנחם בפייתון
                      </a>

                      <a
                        href="https://github.com/Otzaria/OrechMenachemPy"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-2 px-6 py-3 border-2 border-secondary text-secondary rounded-lg font-bold hover:bg-secondary/10 transition-colors"
                      >
                        <span className="material-symbols-outlined">code</span>
                        מדריך וקוד המקור
                      </a>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* כלי לחלוקת ספרים וטיפול בכותרות */}
            <div className="glass p-8 rounded-2xl">
              <div className="flex items-start gap-6">
                <div className="flex-shrink-0">
                  <div className="w-16 h-16 bg-secondary/10 rounded-xl flex items-center justify-center">
                    <span className="material-symbols-outlined text-4xl text-secondary">
                      splitscreen
                    </span>
                  </div>
                </div>

                <div className="flex-1">
                  <h2 className="text-2xl font-bold mb-2 font-frank">
                    מעבד כותרות ומחלק קבצים
                  </h2>
                  <p className="text-on-surface/70 mb-6">
                    כלי מתקדם לחלוקת ספרים, נירמול כותרות, חיבור כותרות דינמי וסינכרון שמות קבצים
                  </p>
                  <ToolVersionInfo info={tools.headerProcessor} />

                  <div className="space-y-4">
                    <div className="bg-secondary-container/50 border border-secondary/20 rounded-lg p-4">
                      <div className="flex items-start gap-3">
                        <span className="material-symbols-outlined text-secondary mt-0.5">
                          checklist
                        </span>
                        <div className="text-sm text-on-surface/80">
                          <p className="font-bold mb-1">יכולות הכלי:</p>
                          <ul className="list-disc list-inside space-y-1 mr-4">
                            <li>חיתוך מסמכים חכם לפי רמת כותרת</li>
                            <li>נירמול היררכיה של כותרות</li>
                            <li>חיבור כותרות דינמי (למשל דף לעמוד)</li>
                            <li>חיפוש והחלפה ממוקד בכותרות</li>
                            <li>סינכרון כותרת H1 ושם הקובץ</li>
                            <li>עורך ידני מובנה</li>
                            <li>הוספת שם מחבר ושם ספר לקבצים</li>
                          </ul>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-3">
                      <button
                        onClick={handleDownloadHeaderProcessor}
                        className="inline-flex items-center gap-2 px-6 py-3 bg-secondary text-on-primary rounded-lg font-bold hover:bg-accent transition-colors cursor-pointer"
                      >
                        <span className="material-symbols-outlined">download</span>
                        הורד כלי עיבוד כותרות
                      </button>

                      <a
                        href="https://otzaria.org/forum/topic/838"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-2 px-6 py-3 border-2 border-secondary text-secondary rounded-lg font-bold hover:bg-secondary/10 transition-colors"
                      >
                        <span className="material-symbols-outlined">forum</span>
                        מדריך ודיון בפורום
                      </a>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* מקשר הערות אוטומטי */}
            <div className="glass p-8 rounded-2xl">
              <div className="flex items-start gap-6">
                <div className="flex-shrink-0">
                  <div className="w-16 h-16 bg-primary/10 rounded-xl flex items-center justify-center">
                    <span className="material-symbols-outlined text-4xl text-primary">
                      link
                    </span>
                  </div>
                </div>

                <div className="flex-1">
                  <h2 className="text-2xl font-bold mb-2 font-frank">
                    מקשר הערות אוטומטי
                  </h2>
                  <p className="text-on-surface/70 mb-6">
                    כלי לקישור אוטומטי בין הערות בקובץ הספר לקובץ ההערות הנפרד, יוצר קובץ JSON המקשר בין ההערות
                  </p>
                  <ToolVersionInfo info={tools.linkNotes} />

                  <div className="space-y-4">
                    <div className="bg-primary-container/50 border border-primary/20 rounded-lg p-4">
                      <div className="flex items-start gap-3">
                        <span className="material-symbols-outlined text-primary mt-0.5">
                          auto_fix_high
                        </span>
                        <div className="text-sm text-on-surface/80">
                          <p className="font-bold mb-1">איך זה עובד?</p>
                          <ul className="list-disc list-inside space-y-1 mr-4">
                            <li>טען קובץ ספר וקובץ הערות נפרד</li>
                            <li>בחר את התו שעוטף את מספרי ההערות (ברירת מחדל: sup)</li>
                            <li>התוכנה מזהה ומקשרת אוטומטית בין ההערות</li>
                            <li>יוצר קובץ JSON לתיקיית links באוצריא</li>
                          </ul>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-3">
                      <a
                        href="https://otzaria.github.io/Link-Notes/"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-2 px-6 py-3 bg-primary text-on-primary rounded-lg font-bold hover:bg-accent transition-colors"
                      >
                        <span className="material-symbols-outlined">open_in_new</span>
                        פתח כלי מקשר הערות
                      </a>

                      <button
                        onClick={handleDownloadLinkNotes}
                        className="inline-flex items-center gap-2 px-6 py-3 bg-secondary text-on-primary rounded-lg font-bold hover:bg-accent transition-colors cursor-pointer"
                      >
                        <span className="material-symbols-outlined">download</span>
                        הורד לעבודה אופליין
                      </button>

                      <a
                        href="https://otzaria.org/forum/topic/934"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-2 px-6 py-3 border-2 border-primary text-primary rounded-lg font-bold hover:bg-primary/10 transition-colors"
                      >
                        <span className="material-symbols-outlined">forum</span>
                        מדריך ודיון בפורום
                      </a>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* מנהל הקישורים */}
            <div className="glass p-8 rounded-2xl">
              <div className="flex items-start gap-6">
                <div className="flex-shrink-0">
                  <div className="w-16 h-16 bg-accent/10 rounded-xl flex items-center justify-center">
                    <span className="material-symbols-outlined text-4xl text-accent">
                      hub
                    </span>
                  </div>
                </div>

                <div className="flex-1">
                  <h2 className="text-2xl font-bold mb-2 font-frank">
                    מנהל הקישורים
                  </h2>
                  <p className="text-on-surface/70 mb-6">
                    כלי ליצירת קובצי הקישורים של אוצריא: בין ספר לפירושו, בין גמרא למפרשים ובין טקסט להערות. קובץ HTML יחיד, קורא בלבד, ועובד גם ללא אינטרנט
                  </p>
                  <ToolVersionInfo info={tools.otzariaLinker} />

                  <div className="space-y-4">
                    <div className="bg-primary-container/50 border border-primary/20 rounded-lg p-4">
                      <div className="flex items-start gap-3">
                        <span className="material-symbols-outlined text-primary mt-0.5">
                          lightbulb
                        </span>
                        <div className="text-sm text-on-surface/80">
                          <p className="font-bold mb-1">איך זה עובד?</p>
                          <ul className="list-disc list-inside space-y-1 mr-4">
                            <li>חבר מקור: מסד הנתונים של אוצריא (seforim.db), קובצי טקסט או תיקיית ספרים</li>
                            <li>פתח ספר כמקור וספר שני כיעד</li>
                            <li>לחץ על שורה במקור ואז על שורה ביעד ליצירת קישור, או השתמש ביצירה אוטומטית</li>
                            <li>ייצא קובצי _links.json להעתקה לתיקיית links באוצריא</li>
                          </ul>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-3">
                      <a
                        href="https://otzaria.github.io/OtzariaLinker/"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-2 px-6 py-3 bg-accent text-on-primary rounded-lg font-bold hover:bg-primary transition-colors"
                      >
                        <span className="material-symbols-outlined">open_in_new</span>
                        פתח מנהל קישורים
                      </a>

                      <button
                        onClick={handleDownloadOtzariaLinker}
                        className="inline-flex items-center gap-2 px-6 py-3 bg-secondary text-on-primary rounded-lg font-bold hover:bg-accent transition-colors cursor-pointer"
                      >
                        <span className="material-symbols-outlined">download</span>
                        הורד לעבודה אופליין
                      </button>

                      <a
                        href="https://github.com/Otzaria/OtzariaLinker"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-2 px-6 py-3 border-2 border-accent text-accent rounded-lg font-bold hover:bg-accent/10 transition-colors"
                      >
                        <span className="material-symbols-outlined">code</span>
                        מדריך וקוד המקור
                      </a>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* מידע נוסף */}
            <div className="glass-strong p-6 rounded-xl">
              <div className="flex items-start gap-4">
                <span className="material-symbols-outlined text-2xl text-primary">
                  help
                </span>
                <div>
                  <h3 className="font-bold mb-2">זקוק לעזרה?</h3>
                  <p className="text-sm text-on-surface/70 mb-3">
                    למדריכים מפורטים על שימוש בכלי העריכה, בקר בעמוד המדריכים או בפורום הקהילה
                  </p>
                  <div className="flex gap-3">
                    <Link
                      href="/docs"
                      className="text-sm text-primary hover:underline font-medium"
                    >
                      מדריכים
                    </Link>
                    <span className="text-on-surface/30">•</span>
                    <a
                      href="https://otzaria.org/forum"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm text-primary hover:underline font-medium"
                    >
                      פורום
                    </a>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  )
}
