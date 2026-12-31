/**
 * תיאור קריא בעברית של הפעלת כלי — לשורת "פעילות" בצ'אט. לוגיקה טהורה (toolDisplay.test.mjs), משמשת גם בדפדפן.
 */

/** הכלים שמחייבים אישור של אדם לפני ביצוע */
export const APPROVAL_TOOLS = new Set(['github_commit_changes', 'github_create_pull_request'])

const repoOf = (input) => (input?.repo ? String(input.repo).replace(/^Otzaria\//i, '') : '')

/**
 * @param {string} name
 * @param {any} input
 * @returns {{ icon: string, label: string }}
 */
export function describeToolCall(name, input) {
  const repo = repoOf(input)
  switch (name) {
    case 'github_list_repos':
      return { icon: 'folder_open', label: input?.query ? `חיפוש מאגרים: ${input.query}` : 'רשימת המאגרים' }
    case 'github_get_tree':
      return { icon: 'account_tree', label: `מבנה התיקיות ב-${repo}${input?.path ? `/${input.path}` : ''}` }
    case 'github_read_file':
      return { icon: 'description', label: `קריאת ${repo}/${input?.path || ''}` }
    case 'github_search_code':
      return { icon: 'search', label: `חיפוש קוד: ${input?.query || ''}${repo ? ` ב-${repo}` : ''}` }
    case 'github_list_issues':
      return { icon: 'list', label: `${input?.type === 'pr' ? 'Pull Requests' : 'Issues'} ב-${repo}${input?.query ? `: ${input.query}` : ''}` }
    case 'github_get_issue':
      return { icon: 'article', label: `${repo} #${input?.number ?? ''}` }
    case 'github_list_branches':
      return { icon: 'call_split', label: `ענפים ב-${repo}` }
    case 'github_list_commits':
      return { icon: 'history', label: `קומיטים ב-${repo}${input?.path ? ` (${input.path})` : ''}` }
    case 'github_commit_changes':
      return { icon: 'edit_document', label: `קומיט ל-${repo} (${input?.branch || ''})` }
    case 'github_create_pull_request':
      return { icon: 'merge', label: `Pull Request ב-${repo}: ${input?.title || ''}` }
    case 'web_search':
      return { icon: 'public', label: `חיפוש ברשת: ${input?.query || ''}` }
    case 'web_fetch':
      return { icon: 'open_in_new', label: `קריאת דף: ${input?.url || ''}` }
    default:
      return { icon: 'construction', label: name }
  }
}
