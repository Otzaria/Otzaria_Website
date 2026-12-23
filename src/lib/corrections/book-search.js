/**
 * חיפוש ספר לפי שם בכל תיקיות המקור של otzaria-library — לבחירת מקור ידנית, בלי להכיר את הנתיב בגיטהאב.
 * רק מציע נתיבים שמותר לבחור (isAllowedRepoPath); הבחירה עצמה עוברת את אותן בדיקות כמו נתיב שהוקלד.
 */
import { comparableSegment, isAllowedRepoPath, rootsForFolder } from './resolver.js';

export const BOOK_SEARCH_LIMIT = 20;

/** מפתח חיפוש: בלי מירכאות/גרשיים/ניקוד, ופיסוק (מקף, פסיק, סוגריים) כרווח. */
export const bookSearchKey = (s) => comparableSegment(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * נתיבי כל הספרים שאפשר לבחור. incomplete — גיטהאב חתך את הרשימה של תיקייה אחת לפחות (הספרים שבה חסרים).
 * @returns {Promise<{paths:string[], incomplete:boolean}>}
 */
export async function listBookPaths(gitSource, commitSha) {
  const top = (await gitSource.listDir('', commitSha)) || [];
  const roots = top.filter((e) => e.type === 'dir').flatMap((e) => rootsForFolder(e.name) || []);
  const lists = await Promise.all(roots.map(async (root) => {
    const files = await gitSource.listTxtFilesUnder(root, commitSha);
    if (files) return { paths: files.map((f) => `${root}/${f}`), cut: false };
    // null: תיקייה שאין בה ספרים, או עץ שנחתך — רק השני הוא חיפוש חלקי
    const at = root.lastIndexOf('/');
    const siblings = await gitSource.listDir(root.slice(0, at), commitSha);
    return { paths: [], cut: Boolean(siblings?.some((e) => e.name === root.slice(at + 1))) };
  }));
  return { paths: lists.flatMap((l) => l.paths).filter(isAllowedRepoPath), incomplete: lists.some((l) => l.cut) };
}

/**
 * ספרים שכל מילות החיפוש נמצאות בשמם או בשמות התיקיות שלהם, בכל סדר; שם זהה קודם, אחר כך תחילת השם,
 * הביטוי כולו, מילים בשם, ולבסוף מילים מהתיקיות.
 * @returns {{books:Array<{path:string, name:string, folder:string}>, total:number}}
 */
export function searchBooks(paths, query, limit = BOOK_SEARCH_LIMIT) {
  const q = bookSearchKey(query);
  if (q.length < 2) return { books: [], total: 0 };
  const words = q.split(' ');
  const hits = [];
  for (const path of paths) {
    const cut = path.lastIndexOf('/');
    const name = path.slice(cut + 1).replace(/\.txt$/i, '');
    const key = bookSearchKey(name);
    let rank;
    if (key === q) rank = 0;
    else if (key.startsWith(`${q} `)) rank = 1;
    else if (key.includes(q)) rank = 2;
    else if (words.every((w) => key.includes(w))) rank = 3;
    else {
      const full = `${bookSearchKey(path.slice(0, cut))} ${key}`;
      if (!words.every((w) => full.includes(w))) continue;
      rank = 4;
    }
    hits.push({ rank, path, name, folder: path.slice(0, cut) });
  }
  hits.sort((a, b) => a.rank - b.rank || a.name.length - b.name.length || a.path.localeCompare(b.path, 'he'));
  return { books: hits.slice(0, limit).map(({ path, name, folder }) => ({ path, name, folder })), total: hits.length };
}
