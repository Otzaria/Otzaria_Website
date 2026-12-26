// כרטיס משימה למתחילים: נתיבי קבצים ארוכים נשברים בתוך הכרטיס (בטלפון, אחרי פתיחת הפרטים, הם הרחיבו את הדף לרוחב).
import { expect, test } from 'vitest'
import { render, screen } from '@testing-library/react'
import data from '@/data/developers/newcomer-tasks.json'
import { toNewcomerRow } from '@/lib/devhub/newcomerTasks'
import NewcomerTaskCard from './NewcomerTaskCard'

test('נתיב קובץ מוצג משמאל לימין ורשאי להישבר (בלי whitespace-nowrap)', () => {
  const task = data.tasks.find((t) => t.files.length)
  render(<NewcomerTaskCard task={toNewcomerRow(task, data)} />)
  const file = screen.getByText(task.files[0])
  expect(file).toHaveAttribute('dir', 'ltr')
  const classes = file.className.split(/\s+/)
  expect(classes).not.toContain('whitespace-nowrap')
  expect(classes).toContain('[overflow-wrap:anywhere]')
  // גם נתיבים בתוך משפטי הבדיקות ותנאי הקבלה: המאפיין נורש מהפירוט כולו
  expect(screen.getByText('בדיקות נדרשות').closest('details > div').className.split(/\s+/)).toContain('[overflow-wrap:anywhere]')
})
