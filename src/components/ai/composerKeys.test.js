import { describe, expect, it } from 'vitest'
import { ATTACHMENT_LIMITS } from '@/lib/ai/attachments'
import { formatBytes, guessAttachmentKind, shouldSubmitOnKeyDown, UNSUPPORTED_TYPE_ERROR, validateAttachmentFile } from './composerKeys'

describe('shouldSubmitOnKeyDown', () => {
  it('Enter רגיל שולח', () => {
    expect(shouldSubmitOnKeyDown({ key: 'Enter' })).toBe(true)
  })
  it('Shift+Enter ו-Alt+Enter לא שולחים', () => {
    expect(shouldSubmitOnKeyDown({ key: 'Enter', shiftKey: true })).toBe(false)
    expect(shouldSubmitOnKeyDown({ key: 'Enter', altKey: true })).toBe(false)
  })
  it('בזמן הרכבת תווים (IME) לא שולח', () => {
    expect(shouldSubmitOnKeyDown({ key: 'Enter', isComposing: true })).toBe(false)
    expect(shouldSubmitOnKeyDown({ key: 'Enter', keyCode: 229 })).toBe(false)
  })
  it('מקש אחר לא שולח', () => {
    expect(shouldSubmitOnKeyDown({ key: 'a' })).toBe(false)
    expect(shouldSubmitOnKeyDown(null)).toBe(false)
  })
  it('Ctrl/Cmd+Enter שולח גם במחשב', () => {
    expect(shouldSubmitOnKeyDown({ key: 'Enter', ctrlKey: true })).toBe(true)
    expect(shouldSubmitOnKeyDown({ key: 'Enter', metaKey: true })).toBe(true)
  })
  it('במסך מגע: Enter מוסיף שורה, Ctrl/Cmd+Enter שולח', () => {
    expect(shouldSubmitOnKeyDown({ key: 'Enter' }, { coarsePointer: true })).toBe(false)
    expect(shouldSubmitOnKeyDown({ key: 'Enter', ctrlKey: true }, { coarsePointer: true })).toBe(true)
    expect(shouldSubmitOnKeyDown({ key: 'Enter', metaKey: true }, { coarsePointer: true })).toBe(true)
    expect(shouldSubmitOnKeyDown({ key: 'Enter', ctrlKey: true, isComposing: true }, { coarsePointer: true })).toBe(false)
  })
})

describe('guessAttachmentKind', () => {
  it('לפי סיומת', () => {
    expect(guessAttachmentKind({ name: 'a.PDF', type: '' })).toBe('pdf')
    expect(guessAttachmentKind({ name: 'מסמך.docx', type: '' })).toBe('docx')
    expect(guessAttachmentKind({ name: 'x.jpeg', type: '' })).toBe('image')
    expect(guessAttachmentKind({ name: 'notes.md', type: '' })).toBe('text')
    expect(guessAttachmentKind({ name: 'main.dart', type: '' })).toBe('text')
  })
  it('לפי MIME כשאין סיומת מתאימה — רק PDF ותמונות', () => {
    expect(guessAttachmentKind({ name: 'image', type: 'image/png' })).toBe('image')
    expect(guessAttachmentKind({ name: 'file', type: 'application/pdf' })).toBe('pdf')
    expect(guessAttachmentKind({ name: 'file', type: 'text/plain' })).toBe(null)
  })
  it('לא נתמך', () => {
    expect(guessAttachmentKind({ name: 'setup.exe', type: 'application/octet-stream' })).toBe(null)
    expect(guessAttachmentKind({ name: 'a.doc', type: 'application/msword' })).toBe(null)
    expect(guessAttachmentKind({})).toBe(null)
  })
})

describe('validateAttachmentFile', () => {
  it('קובץ תקין', () => {
    expect(validateAttachmentFile({ name: 'a.pdf', type: 'application/pdf', size: 1000 })).toBe(null)
  })
  it('יותר מדי קבצים בהודעה', () => {
    expect(validateAttachmentFile({ name: 'a.pdf', size: 10 }, { existingCount: ATTACHMENT_LIMITS.perMessage })).toMatch(/עד 5 קבצים/)
  })
  it('סוג לא נתמך', () => {
    expect(validateAttachmentFile({ name: 'a.exe', size: 10 })).toBe(UNSUPPORTED_TYPE_ERROR)
  })
  it('קובץ ריק', () => {
    expect(validateAttachmentFile({ name: 'a.txt', size: 0 })).toBe('הקובץ ריק')
  })
  it('גדול מדי לפי הסוג', () => {
    expect(validateAttachmentFile({ name: 'a.png', size: ATTACHMENT_LIMITS.maxBytes.image + 1 })).toBe('הקובץ גדול מדי (עד 5 MB לקובץ מסוג זה)')
    expect(validateAttachmentFile({ name: 'a.png', size: ATTACHMENT_LIMITS.maxBytes.image })).toBe(null)
  })
})

describe('formatBytes', () => {
  it('יחידות', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(1024)).toBe('1 KB')
    expect(formatBytes(340 * 1024)).toBe('340 KB')
    expect(formatBytes(1.2 * 1024 * 1024)).toBe('1.2 MB')
    expect(formatBytes(10 * 1024 * 1024)).toBe('10 MB')
    expect(formatBytes(-5)).toBe('0 B')
  })
})
