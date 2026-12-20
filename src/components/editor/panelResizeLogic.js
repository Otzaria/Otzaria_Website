// לוגיקה טהורה לשינוי רוחב של פאנל צד בגרירה/במקלדת (PanelResizeHandle). בלי DOM — נבדקת בנפרד.

/**
 * @param {number} width
 * @param {{ min: number, max: number }} bounds
 */
export function clampPanelWidth(width, { min, max }) {
  if (!Number.isFinite(width)) return min
  return Math.round(Math.min(max, Math.max(min, width)))
}

/**
 * הרוחב בזמן גרירה. growDirection: 1 — גרירה ימינה מרחיבה (פאנל בצד שמאל), -1 — גרירה שמאלה מרחיבה.
 *
 * @param {{ startWidth: number, startX: number, currentX: number, growDirection: 1 | -1, min: number, max: number }} args
 */
export function widthFromDrag({ startWidth, startX, currentX, growDirection, min, max }) {
  return clampPanelWidth(startWidth + (currentX - startX) * growDirection, { min, max })
}

/**
 * הרוחב אחרי מקש בידית (חיצים — צעד, Home/End — מינימום/מקסימום). מקש אחר → null.
 *
 * @param {{ width: number, key: string, growDirection: 1 | -1, min: number, max: number, step?: number }} args
 */
export function widthFromKey({ width, key, growDirection, min, max, step = 16 }) {
  if (key === 'Home') return min
  if (key === 'End') return max
  let delta = 0
  if (key === 'ArrowRight') delta = step
  else if (key === 'ArrowLeft') delta = -step
  else return null
  return clampPanelWidth(width + delta * growDirection, { min, max })
}

/** רוחב שמור (מ-localStorage) → מספר תקין בטווח, או fallback אם אין/לא תקין */
export function parseStoredWidth(raw, { min, max, fallback }) {
  const value = Number.parseInt(raw, 10)
  return Number.isFinite(value) ? clampPanelWidth(value, { min, max }) : fallback
}
