// לשונית "קטגוריות" של מסך הספרים (/library/admin/books/categories) — Server Component.
import CategoriesScreen from '@/components/admin/books/CategoriesScreen'
import { loadBooksScreenData } from '../booksPageData'
import { libraryTitle } from '@/lib/pageTitle'

export const metadata = { title: libraryTitle('קטגוריות', 'ספרים', 'ניהול') }

export const dynamic = 'force-dynamic'

export default async function AdminBookCategoriesPage() {
  const { books, categories, error } = await loadBooksScreenData()
  return <CategoriesScreen initialBooks={books} initialCategories={categories} initialError={error} />
}
