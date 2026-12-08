// התחומים האלה נפרדים מרשימת הספרים הזמינים לעריכה באתר.
export const UPDATE_TOPICS = Object.freeze({
  software: { label: 'עדכוני תוכנה', description: 'גרסאות אוצריא ופירוט השינויים בתוכנה.' },
  library: { label: 'עדכוני ספרייה', description: 'גרסאות הספרייה המותקנת, כולל שמות הספרים שנוספו או השתנו.' },
  plugins: { label: 'עדכוני תוספים', description: 'תוספים חדשים וגרסאות חדשות של תוספים שפורסמו בחנות.' },
});

export const isUpdateTopic = (value) => Object.hasOwn(UPDATE_TOPICS, value);

export function updateReplyDomain(env = process.env) {
  const domain = (env.APP_REPORTS_REPLY_DOMAIN || '').trim().toLowerCase();
  const labels = domain.split('.');
  if (domain.length > 253 || labels.length < 2 || !/^[a-z]{2,63}$/.test(labels.at(-1))) return null;
  return labels.every((label) => label.length > 0 && label.length <= 63 &&
    /^[a-z0-9-]+$/.test(label) && !label.startsWith('-') && !label.endsWith('-')) ? domain : null;
}

export function updateNotificationsEnabled(env = process.env) {
  return env.UPDATE_NOTIFICATIONS_ENABLED === 'true';
}

export function signupAddress(topic, domain) {
  if (!isUpdateTopic(topic) || !domain) return null;
  return `updates-${topic}@${domain}`;
}
