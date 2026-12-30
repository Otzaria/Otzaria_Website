// שם הספר מהכתובת, כדי שיופיע מיד וגם בהיסטוריית הדפדפן; אחרי הטעינה העמוד מעדכן לשם המדויק (useDocumentTitle)
import { bookNameFromPath, libraryTitle } from '@/lib/pageTitle'

export async function generateMetadata({ params }) {
  const { path } = await params
  return { title: libraryTitle(bookNameFromPath(path) || 'עמודי הספר') }
}

export default function BookLayout({ children }) {
  return children
}
