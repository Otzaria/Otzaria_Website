// גיאומטריית layout v1 של OCR מקומי — מודול טהור בלי imports (שמיש גם בדפדפן).
//
// כל הקואורדינטות ב-layout נמצאות ב"מרחב מיושר" (coordSpace "aligned": פיקסלי הרינדור אחרי
// ביטול ההשטחה ולפני ביטול היישור). toSource = [a,b,c,d,e,f] היא מטריצה אפינית שממפה נקודה
// מהמרחב המיושר לפיקסלי תמונת העמוד באתר (Page.imagePath, בכיוון האחסון — לפני EXIF):
//   x_s = a·x + b·y + c,   y_s = d·x + e·y + f
// מילה היא [x0, x1, wc]. הגובה מגיע מ-wordYBounds אם קיים, או מתיבת השורה.
// דיוק מובטח: ±1px במרחב המקור (pdfium מותח את הרינדור בפיקסל בגדלים מסוימים, לא ניתן לשחזור) —
// אין להניח דיוק תת-פיקסלי בחפיפה או בבדיקת פגיעה. בעמוד שהושטח (geometry "approx") ה-y מקורב יותר.

/** נקודה מהמרחב המיושר → פיקסלי תמונת המקור */
export function toSourcePoint(M, x, y) {
  return [M[0] * x + M[1] * y + M[2], M[3] * x + M[4] * y + M[5]];
}

/** פיקסלי תמונת המקור → המרחב המיושר (היפוך אפיני; לבדיקת פגיעה). מטריצה סינגולרית → null */
export function fromSourcePoint(M, x, y) {
  const [a, b, c, d, e, f] = M;
  const det = a * e - b * d;
  if (!Number.isFinite(det) || det === 0) return null;
  const dx = x - c;
  const dy = y - f;
  return [(e * dx - b * dy) / det, (a * dy - d * dx) / det];
}

/** תיבה [x0,y0,x1,y1] במרחב המיושר → ארבע פינות במרחב המקור: TL, TR, BR, BL */
export function boxToSourceQuad(M, box) {
  const [x0, y0, x1, y1] = box;
  return [toSourcePoint(M, x0, y0), toSourcePoint(M, x1, y0), toSourcePoint(M, x1, y1), toSourcePoint(M, x0, y1)];
}

/** המעטפה הישרה [minX,minY,maxX,maxY] של התיבה אחרי המיפוי למרחב המקור */
export function boxToSourceEnvelope(M, box) {
  const quad = boxToSourceQuad(M, box);
  const xs = quad.map((p) => p[0]);
  const ys = quad.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** Word geometry in aligned coordinates. Older results inherit the line height. */
export function wordBox(line, word, yBounds) {
  const [x0, x1] = word;
  const [y0, y1] = Array.isArray(yBounds) ? yBounds : [];
  if (Number.isFinite(y0) && Number.isFinite(y1) && y1 > y0) return [x0, y0, x1, y1];
  return [x0, line.bbox[1], x1, line.bbox[3]];
}


// A high-resolution source PDF and the editor JPEG show the same page at different
// sizes. Raw worker geometry stays stored unchanged. Only display output is scaled.
export function layoutForDisplay(layout, size) {
  if (!layout || !Array.isArray(size) || size.length !== 2 || !size.every(n => Number.isSafeInteger(n) && n > 0)) return layout;
  const image = layout.image;
  if (!(image?.width > 0 && image?.height > 0) || !Array.isArray(layout.toSource)) return layout;
  const [width, height] = size;
  const sx = width / image.width, sy = height / image.height;
  const [a, b, c, d, e, f] = layout.toSource;
  return { ...layout, image: { ...image, width, height }, toSource: [a * sx, b * sx, c * sx, d * sy, e * sy, f * sy] };
}
