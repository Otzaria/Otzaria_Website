import { memo } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import AppIcon from '@/components/ui/AppIcon'
import NewWindowHint from '@/components/ui/NewWindowHint'
import { cx } from '@/components/ui/cx'
import CodeBlock from './CodeBlock'
import { MD } from './markdownClasses'
import {
  codeLanguage,
  findChildElement,
  hastText,
  imageAlts,
  isMailto,
  safeImageHref,
  safeLinkHref,
} from './markdownUtils'

// תצוגת Markdown של תשובת המודל. פלט המודל אינו אמין, ולכן:
// - אין HTML גולמי (react-markdown מדלג עליו כברירת מחדל; אסור להוסיף rehype-raw);
// - urlTransform של ברירת המחדל נשאר (מנטרל javascript: וכו'), ועליו safeLinkHref: רק http(s)/mailto מוחלטים;
// - תמונות לא נטענות (מעקב/פרטיות) — מוצגות כקישור לכתובת שלהן;
// - KaTeX בלי trust (בלי \href/\url וכו'), ושגיאת תחביר מוצגת כטקסט במקום לזרוק.
// הטקסט יכול להגיע בזרימה (Markdown לא גמור, גדר קוד לא סגורה) — remark מתמודד עם זה בלי חריגה.

// נוסחה רק בין $$…$$ (גם בתוך שורה): $ בודד הוא סימן דולר רגיל — "$5 ועוד $10" לא הופך לנוסחה.
// ההנחיה למודל (lib/ai/prompts.js) מבקשת בהתאם רק $$.
const REMARK_PLUGINS = [remarkGfm, [remarkMath, { singleDollarTextMath: false }]]
const REHYPE_PLUGINS = [[rehypeKatex, { throwOnError: false, strict: 'ignore', trust: false }]]

/** יעד חיצוני: לשונית חדשה. mailto: — לאפליקציית הדואר, בלי לשונית ריקה */
function externalProps(href) {
  return isMailto(href) ? {} : { target: '_blank', rel: 'noopener noreferrer' }
}

function MdLink({ node, href, children }) {
  const safe = safeLinkHref(href)
  // קישור שעוטף תמונה ([![alt](src)](href)) — התמונה לא נטענת ולא הופכת לקישור מקונן
  const alts = imageAlts(node)
  const content = alts ? (
    <span className={MD.imageLink}>
      <AppIcon name="image" className={MD.imageIcon} />
      <span dir="auto">{alts.join(', ') || safe || 'תמונה'}</span>
    </span>
  ) : (
    children
  )
  if (!safe) return <>{content}</>
  const mailto = isMailto(safe)
  return (
    <a href={safe} {...externalProps(safe)} className={MD.link}>
      {content}
      {!mailto && <NewWindowHint />}
    </a>
  )
}

function MdImage({ src, alt }) {
  const label = typeof alt === 'string' ? alt.trim() : ''
  const safe = safeImageHref(src)
  if (!safe) return label ? <span dir="auto">{label}</span> : null
  return (
    <a href={safe} target="_blank" rel="noopener noreferrer" className={cx(MD.link, MD.imageLink)}>
      <AppIcon name="image" className={MD.imageIcon} />
      <span dir="auto">{label || safe}</span>
      <NewWindowHint destination="תמונה" />
    </a>
  )
}

/** בלוק קוד: react-markdown v10 אין לו inline ב-code — הזיהוי הוא pre שעוטף code */
function MdPre({ node, children }) {
  const codeNode = findChildElement(node, 'code')
  if (!codeNode) return <pre dir="ltr">{children}</pre>
  return <CodeBlock code={hastText(codeNode)} language={codeLanguage(codeNode.properties?.className)} />
}

function MdInput({ type, checked }) {
  if (type !== 'checkbox') return null
  return <input type="checkbox" checked={Boolean(checked)} disabled readOnly className={MD.checkbox} />
}

function hasClass(className, name) {
  return typeof className === 'string' && className.split(/\s+/).includes(name)
}

const COMPONENTS = {
  h1: ({ children }) => <h1 className={MD.h1}>{children}</h1>,
  h2: ({ children }) => <h2 className={MD.h2}>{children}</h2>,
  h3: ({ children }) => <h3 className={MD.h3}>{children}</h3>,
  h4: ({ children }) => <h4 className={MD.h4}>{children}</h4>,
  h5: ({ children }) => <h5 className={MD.h4}>{children}</h5>,
  h6: ({ children }) => <h6 className={MD.h4}>{children}</h6>,
  p: ({ children }) => <p className={MD.p}>{children}</p>,
  ul: ({ className, children }) => (
    <ul className={hasClass(className, 'contains-task-list') ? MD.taskList : MD.ul}>{children}</ul>
  ),
  ol: ({ className, start, children }) => (
    <ol start={start} className={hasClass(className, 'contains-task-list') ? MD.taskList : MD.ol}>
      {children}
    </ol>
  ),
  li: ({ className, children }) => (
    <li className={cx(MD.li, hasClass(className, 'task-list-item') && MD.taskItem)}>{children}</li>
  ),
  input: MdInput,
  a: MdLink,
  img: MdImage,
  strong: ({ children }) => <strong className={MD.strong}>{children}</strong>,
  em: ({ children }) => <em className={MD.em}>{children}</em>,
  del: ({ children }) => <del className={MD.del}>{children}</del>,
  blockquote: ({ children }) => <blockquote className={MD.blockquote}>{children}</blockquote>,
  hr: () => <hr className={MD.hr} />,
  pre: MdPre,
  // כאן מגיע רק קוד בתוך שורה: בלוק קוד מטופל כולו ב-pre ולא מרנדר את ה-code שבתוכו
  code: ({ children }) => (
    <code dir="auto" className={MD.code}>
      {children}
    </code>
  ),
  table: ({ children }) => (
    <div tabIndex={0} role="region" aria-label="טבלה" className={MD.tableWrap}>
      <table className={MD.table}>{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className={MD.thead}>{children}</thead>,
  th: ({ style, children }) => (
    <th style={style} className={MD.th}>
      {children}
    </th>
  ),
  td: ({ style, children }) => (
    <td style={style} className={MD.td}>
      {children}
    </td>
  ),
}

/**
 * תוכן Markdown של הודעה בצ'אט ה-AI: GFM (טבלאות, רשימות משימות, קו חוצה, קישורים אוטומטיים),
 * מתמטיקה (KaTeX; ה-CSS של katex נטען בפריסה של עמודי ה-AI, לא כאן) ובלוקי קוד עם כפתור העתקה.
 * כיוון הטקסט (dir="auto") נקבע אצל ההורה.
 *
 * @param {{ text: string, className?: string }} props
 */
function MarkdownContent({ text, className }) {
  return (
    <div className={cx(MD.root, className)}>
      <ReactMarkdown remarkPlugins={REMARK_PLUGINS} rehypePlugins={REHYPE_PLUGINS} components={COMPONENTS}>
        {typeof text === 'string' ? text : ''}
      </ReactMarkdown>
    </div>
  )
}

export default memo(MarkdownContent)
