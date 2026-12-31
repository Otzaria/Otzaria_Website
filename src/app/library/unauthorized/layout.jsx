import { libraryTitle } from '@/lib/pageTitle'

export const metadata = { title: libraryTitle('אין הרשאת גישה') }

export default function UnauthorizedLayout({ children }) {
  return children
}
