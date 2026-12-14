'use client'

// סרגל העיצוב שמעל שדה העריכה הידנית (מודגש, כותרות, גדול/קטן, הסרת תגים).
// שורה אחת קומפקטית: אייקונים בלבד, והשם המלא בטולטיפ (יחד עם קיצור המקלדת). השמות
// מוצגים ליד האייקונים רק כשהפאנל רחב מספיק (container query — CSS בלבד, בלי מדידה ב-JS),
// למשל כשהתצוגה המקדימה מוסתרת במסך גדול. קודם כל כפתור הציג גם שם, והסרגל נשבר
// לשתיים-שלוש שורות שתפסו חלק ניכר מגובה המסך.

function FormatButton({ icon, text, label, title, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={label}
      className="inline-flex items-center justify-center gap-1 h-8 min-w-8 px-1.5 rounded-md text-sm font-medium text-primary hover:bg-primary/10 transition-colors cursor-pointer"
    >
      {icon && <span className="material-symbols-outlined text-xl" aria-hidden="true">{icon}</span>}
      {text && <span aria-hidden="true">{text}</span>}
      {icon && <span className="hidden @5xl:inline" aria-hidden="true">{label}</span>}
    </button>
  )
}

function ToolbarDivider() {
  return <div className="w-px h-5 bg-outline-variant mx-1 shrink-0" aria-hidden="true"></div>
}

const HEADING_LEVELS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6']

/**
 * @param {{
 *   insertTag: (tag: string) => void,
 *   removeTags: () => void,
 *   tip: (base: string, actionId: string) => string,
 *   showPreview: boolean,
 *   onShowPreview: () => void,
 * }} props
 */
export default function EditorFormatToolbar({ insertTag, removeTags, tip, showPreview, onShowPreview }) {
  return (
    <div className="@container bg-surface-container-low border-b px-2 py-1">
      <div className="flex items-center justify-between gap-2 flex-wrap" role="toolbar" aria-label="עיצוב טקסט">
        <div className="flex items-center gap-0.5 flex-wrap">
          <FormatButton icon="format_bold" label="מודגש" title={tip('מודגש', 'bold')} onClick={() => insertTag('b')} />
          <FormatButton icon="format_italic" label="נטוי" title={tip('נטוי', 'italic')} onClick={() => insertTag('i')} />
          <FormatButton icon="format_underlined" label="קו תחתון" title={tip('קו תחתון', 'underline')} onClick={() => insertTag('u')} />

          <ToolbarDivider />

          {HEADING_LEVELS.map((tag) => (
            <FormatButton
              key={tag}
              text={tag.toUpperCase()}
              label={`כותרת ${tag.toUpperCase()}`}
              title={tip(`כותרת ${tag.toUpperCase()}`, tag)}
              onClick={() => insertTag(tag)}
            />
          ))}

          <ToolbarDivider />

          <FormatButton icon="text_increase" label="גדול" title={tip('הגדל גופן טקסט', 'bigger')} onClick={() => insertTag('big')} />
          <FormatButton icon="text_decrease" label="קטן" title={tip('הקטן גופן טקסט', 'smaller')} onClick={() => insertTag('small')} />

          <ToolbarDivider />

          <FormatButton icon="format_clear" label="הסר תגים" title={tip('הסרת תגי HTML מהטקסט הנבחר', 'removeTags')} onClick={removeTags} />
        </div>

        {!showPreview && (
          <button
            type="button"
            onClick={onShowPreview}
            className="flex items-center gap-1 text-xs text-on-surface-variant hover:text-on-surface hover:bg-surface-container px-2 py-1 rounded transition-colors"
            title="הצג תצוגה מקדימה"
          >
            <span className="material-symbols-outlined text-sm" aria-hidden="true">visibility</span>
            <span>הצג תצוגה מקדימה</span>
          </button>
        )}
      </div>
    </div>
  )
}
