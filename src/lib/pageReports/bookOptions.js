import Book from '../../models/Book.js'
import PageReport from '../../models/PageReport.js'
import { REPORT_KINDS } from './rules.js'

// Equality on kind lets Mongo use the kind/book/date index to skip directly to the
// first report of each book, rather than sorting every report on every list request.
export function latestReportBooksQuery(kind) {
  return PageReport.aggregate([
    { $match: { kind } },
    { $sort: { book: 1, createdAt: -1, _id: -1 } },
    { $group: { _id: '$book', bookPath: { $first: '$bookPath' }, bookName: { $first: '$bookName' },
      createdAt: { $first: '$createdAt' }, reportId: { $first: '$_id' } } },
  ])
}

/** All reported books, independent of the selected tab, status, book or list page. */
export async function listReportBookOptions() {
  const groups = await Promise.all(REPORT_KINDS.map(latestReportBooksQuery))
  const latest = new Map()
  for (const row of groups.flat()) {
    const id = String(row._id)
    const previous = latest.get(id)
    if (!previous || row.createdAt > previous.createdAt ||
      (+row.createdAt === +previous.createdAt && String(row.reportId) > String(previous.reportId))) latest.set(id, row)
  }
  if (!latest.size) return []
  const books = await Book.find({ _id: { $in: [...latest.values()].map((row) => row._id) } }).select('name slug').lean()
  const current = new Map(books.map((book) => [String(book._id), book]))
  const options = new Map()
  for (const [id, report] of latest) {
    const book = current.get(id)
    const bookPath = book?.slug || book?.name || report.bookPath
    if (bookPath) options.set(bookPath, { bookPath, bookName: book?.name || report.bookName || '' })
  }
  return [...options.values()]
}
