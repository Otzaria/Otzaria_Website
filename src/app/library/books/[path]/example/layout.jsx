// שם הספר מהכתובת, כדי שיופיע מיד וגם בהיסטוריית הדפדפן; אחרי הטעינה העמוד מעדכן לשם המדויק (useDocumentTitle)
import { bookNameFromPath, libraryTitle } from '@/lib/pageTitle'

export async function generateMetadata({ params }) {
  const { path } = await params
  return { title: libraryTitle('עמוד לדוגמה', bookNameFromPath(path)) }
}

export default function BookExampleLayout({ children }) {
  return children
}
