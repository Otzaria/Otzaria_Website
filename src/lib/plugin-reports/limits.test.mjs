import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as limits from './limits.js';
import * as app from '../app-reports/validation.js';

test('מגבלות התמונות זהות לדיווחי התוכנה', () => {
  assert.equal(limits.MAX_REPORT_IMAGES, app.MAX_IMAGES);
  assert.equal(limits.MAX_REPORT_IMAGE_BYTES, app.MAX_IMAGE_BYTES);
  assert.equal(limits.MAX_REPORT_IMAGES_TOTAL_BYTES, app.MAX_IMAGES_TOTAL_BYTES);
  assert.deepEqual([...limits.REPORT_IMAGE_MIME_TYPES].sort(), Object.keys(app.IMAGE_TYPES).sort());
});

test('תקרת הגוף מכסה 20MiB בקידוד base64 ועוד מעטפת', () => {
  const base64 = Math.ceil(limits.MAX_REPORT_IMAGES_TOTAL_BYTES / 3) * 4;
  assert.ok(limits.MAX_PLUGIN_REPORT_BODY_BYTES > base64 + 64 * 1024);
});
