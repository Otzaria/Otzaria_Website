/** Captured link evidence is reviewed by a maintainer; it never authorizes a text edit. */
export const LINK_TARGET_KIND = 'link_target';

/**
 * What is wrong with the link. "target" (also an absent field) is the original report: a link with
 * a proposed exact target. The other values may come without a proposed target.
 */
export const LINK_PROBLEMS = ['target', 'not_a_link', 'wrong_target', 'missing_link'];
export const linkProblemOf = (raw) => raw?.link_problem ?? 'target';

/** Plain Hebrew for the e-mail and the admin screen. */
export const LINK_PROBLEM_LABELS = {
  target: 'הצעת יעד מדויק לקישור',
  not_a_link: 'זה לא קישור (יש להסיר את הקישור)',
  wrong_target: 'הקישור לא נכון',
  missing_link: 'קישור חסר',
};

/** Kind label of a report in the admin screens. */
export function reportKindLabel(kind, linkProblem) {
  if (kind === LINK_TARGET_KIND) return `דיווח על קישור: ${LINK_PROBLEM_LABELS[linkProblem ?? 'target'] ?? linkProblem}`;
  return kind === 'text_correction' ? 'הצעת תיקון' : 'דיווח חופשי';
}

const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const closed = (value, keys) => object(value) && Object.keys(value).every((key) => keys.includes(key));
const optionalString = (value, max) => value == null || (typeof value === 'string' && value.length <= max);
const nonblank = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
const optionalId = (value) => value == null || Number.isSafeInteger(value);
const SEFARIA_FOLDER_RE = /sefaria/i;

/**
 * Stored link types that Sefaria's export writes between two Sefaria books (SeforimLibrary,
 * generator/sefariasqlite). Not listed, so they stay with Otzaria: LINKER (our linker), RELATED
 * (mostly Tur/Shulchan Arukh and parallel sections built by us), FOOTNOTES (our companion notes),
 * SOURCE (a mirror whose real type is unknown), and every unknown type. Measured in library v44
 * against the Sefaria export it was built from: at most 2.7% of the listed links between two
 * Sefaria books are ours (Otzaria always gets a copy of these).
 */
export const SEFARIA_LINK_TYPES = new Set([
  'COMMENTARY', 'SUPER_COMMENTARY', 'TARGUM', 'REFERENCE', 'MIDRASH', 'OTHER', 'QUOTATION',
  'MESORAT_HASHAS', 'EIN_MISHPAT', 'MISHNAH_IN_TALMUD', 'SIFREI_MITZVOT', 'ESSAY', 'ALLUSION',
  'LITURGY', 'ELUCIDATION', 'EXPLICATION', 'LAW', 'SUMMARY',
]);

/**
 * True only when the reported link is Sefaria's: both books are official library books whose
 * text comes from Sefaria, and the type is one of [SEFARIA_LINK_TYPES]. A missing link, a book of
 * the user or of an attached library, or a report of a client without `targetBook.sourceFolder`
 * stays with Otzaria. When in doubt: Otzaria.
 */
export function linkBelongsToSefaria(payload) {
  if (payload?.report_kind !== LINK_TARGET_KIND || linkProblemOf(payload) === 'missing_link') return false;
  const c = payload.link_context;
  if (!object(c) || !object(c.sourceBook) || !object(c.targetBook)) return false;
  return c.sourceBook.source === 'o' && c.targetBook.source === 'o'
    && typeof payload.source_folder === 'string' && SEFARIA_FOLDER_RE.test(payload.source_folder)
    && typeof c.targetBook.sourceFolder === 'string' && SEFARIA_FOLDER_RE.test(c.targetBook.sourceFolder)
    && SEFARIA_LINK_TYPES.has(c.connectionType);
}
const offset = (value) => Number.isSafeInteger(value) && value >= 0;
const fail = (error, status = 400) => ({ ok: false, status, error });

function book(value, source) {
  const fields = source
    ? ['id', 'title', 'source', 'categoryId', 'versionTitle', 'fileType', 'filePath', 'externalLibraryId']
    : ['id', 'title', 'path', 'source', 'categoryId', 'fileType', 'sourceFolder'];
  return closed(value, fields) && nonblank(value.title, 500)
    && optionalId(value.id) && optionalId(value.categoryId)
    && optionalString(value.source, 200) && optionalString(value.fileType, 100)
    && (source
      ? optionalString(value.versionTitle, 1000) && optionalString(value.filePath, 2000)
        && optionalString(value.externalLibraryId, 200)
      : nonblank(value.path, 2000) && optionalString(value.sourceFolder, 200));
}

function lines(value, target) {
  return closed(value, target ? ['first', 'last', 'heRef', 'heRefEnd'] : ['first', 'last'])
    && Number.isSafeInteger(value.first) && value.first >= 1
    && Number.isSafeInteger(value.last) && value.last >= value.first
    && (!target || (optionalString(value.heRef, 2000) && optionalString(value.heRefEnd, 2000)));
}

function span(value, requiredStart = false) {
  if (requiredStart && !offset(value.start)) return false;
  if (value.start == null) return value.end == null;
  return offset(value.start) && (value.end == null || (offset(value.end) && value.end >= value.start));
}

function anchor(value, source, coordinateSpace) {
  const keys = ['start', 'end', 'unit', 'coordinate_space'];
  if (source) keys.push('label', 'offsetsAreRaw', 'spans');
  if (!closed(value, keys) || value.unit !== 'utf16_code_units' || !span(value)) return false;
  if (!source) return value.coordinate_space === coordinateSpace;
  if (typeof value.offsetsAreRaw !== 'boolean' || !optionalString(value.label, 2000)) return false;
  if (value.coordinate_space !== (value.offsetsAreRaw ? 'raw_text' : 'visible_text_with_notes')) return false;
  return Array.isArray(value.spans) && value.spans.length <= 256 && value.spans.every((item) =>
    closed(item, ['start', 'end', 'label']) && span(item, true) && optionalString(item.label, 2000));
}

/**
 * A missing link has no link yet: the source and the text the user marked, without any target field.
 * The marked position, if known, is in the visible text of the source.
 */
function validateMissingLinkContext(raw, c) {
  if (!closed(c, [
    'version', 'line_index_base', 'sourceBook', 'sourceLines', 'sourceReference', 'sourceText',
    'readerReference', 'selectedText', 'selection',
  ]) || c.version !== 1 || c.line_index_base !== 1 || !object(c.sourceBook) || !object(c.sourceLines)
    || !nonblank(c.selectedText, 20_000)) return fail('invalid_missing_link_context');
  if (!book(c.sourceBook, true)) return fail('invalid_link_book');
  if (!lines(c.sourceLines, false)) return fail('invalid_link_lines');
  if (!optionalString(c.sourceReference, 2000) || !optionalString(c.readerReference, 2000)) return fail('invalid_link_reference');
  if (typeof c.sourceText === 'string' && c.sourceText.length > 100_000) return fail('link_source_text_too_long', 413);
  if (!optionalString(c.sourceText, 100_000)) return fail('invalid_link_source_text');
  if (c.selection != null && !anchor(c.selection, false, 'visible_text_with_notes')) return fail('invalid_link_anchor');
  return locationMismatch(raw, c);
}

function locationMismatch(raw, c) {
  if (raw.location?.line_index != null && raw.location.line_index !== c.sourceLines.first - 1) return fail('link_location_mismatch');
  if (raw.location?.book_id != null && c.sourceBook.id != null && raw.location.book_id !== c.sourceBook.id) return fail('link_location_mismatch');
  return null;
}

/** Preserve exact evidence, including UTF-16 positions and the distinction between raw and visible text. */
export function validateLinkTarget(raw) {
  const linkProblem = linkProblemOf(raw);
  if (!LINK_PROBLEMS.includes(linkProblem)) return fail('invalid_link_problem');
  if (typeof raw.proposed_target === 'string' && raw.proposed_target.length > 2000) return fail('proposed_target_too_long', 413);
  if (linkProblem === 'target' && !nonblank(raw.proposed_target, 2000)) return fail('proposed_target_required');
  if (!optionalString(raw.proposed_target, 2000)) return fail('invalid_proposed_target');
  const c = raw.link_context;
  if (linkProblem === 'missing_link') {
    const error = validateMissingLinkContext(raw, c);
    return error ?? { ok: true, linkContext: c, proposedTarget: raw.proposed_target ?? null, linkProblem };
  }
  if (!closed(c, [
    'version', 'line_index_base', 'sourceBook', 'sourceLines', 'sourceReference', 'sourceText',
    'readerReference', 'linkedText', 'targetBook', 'targetLines', 'connectionType',
    'anchor', 'targetAnchor', 'legacySpan', 'selectedAnchorIndex',
  ]) || c.version !== 1 || c.line_index_base !== 1) return fail('invalid_link_context');
  if (!book(c.sourceBook, true) || !book(c.targetBook, false)) return fail('invalid_link_book');
  if (!lines(c.sourceLines, false) || !lines(c.targetLines, true)) return fail('invalid_link_lines');
  if (!nonblank(c.connectionType, 100) || !optionalString(c.linkedText, 20_000)
    || !optionalString(c.sourceReference, 2000) || !optionalString(c.readerReference, 2000)) return fail('invalid_link_reference');
  if (typeof c.sourceText === 'string' && c.sourceText.length > 100_000) return fail('link_source_text_too_long', 413);
  if (!optionalString(c.sourceText, 100_000)) return fail('invalid_link_source_text');
  if (!anchor(c.anchor, true) || !anchor(c.targetAnchor, false, 'visible_text_with_notes')
    || !anchor(c.legacySpan, false, 'raw_text')) return fail('invalid_link_anchor');
  if (c.selectedAnchorIndex != null && (!offset(c.selectedAnchorIndex) || c.selectedAnchorIndex >= c.anchor.spans.length)) {
    return fail('invalid_selected_link_anchor');
  }
  return locationMismatch(raw, c) ?? { ok: true, linkContext: c, proposedTarget: raw.proposed_target ?? null, linkProblem };
}
