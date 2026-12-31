import { checkSharedRateLimit } from '../rate-limit.js'

export const LINK_RATE_LIMIT_MESSAGE = 'יותר מדי בדיקות קישור ברצף. נסה שוב בעוד דקה.'

export function allowLinkCheck(userId) {
  return Boolean(userId) && checkSharedRateLimit(String(userId), 'book-suggestion-link', 10, 'minute')
}
