// שם הספר מהכתובת, כדי שיופיע מיד וגם בהיסטוריית הדפדפן; אחרי הטעינה העמוד מעדכן לשם המדויק (useDocumentTitle)
import { bookNameFromPath, libraryTitle } from '@/lib/pageTitle'

export async function generateMetadata({ params }) {
  const { path, pageNumber } = await params
  return { title: libraryTitle(`עמוד ${pageNumber}`, bookNameFromPath(path)) }
}

export default function BookPageEditorLayout({ children }) {
  return children
}
