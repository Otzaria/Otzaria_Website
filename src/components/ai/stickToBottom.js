/**
 * גלילה אוטומטית בשרשור — לוגיקה טהורה (stickToBottom.test.js).
 * כל עוד הקורא בתחתית, התוכן שגדל (טקסט חי) גולל איתו; גלל למעלה — לא נלחמים בו.
 */

export const BOTTOM_THRESHOLD_PX = 80

/** האם אזור הגלילה בתחתית (בסף סלחני — כדי שגלילה זעירה לא תנתק את המעקב) */
export function isNearBottom({ scrollTop, scrollHeight, clientHeight }, threshold = BOTTOM_THRESHOLD_PX) {
  return scrollHeight - (scrollTop + clientHeight) <= threshold
}
