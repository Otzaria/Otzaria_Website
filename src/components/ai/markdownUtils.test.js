import { describe, expect, test } from 'vitest'
import {
  codeLanguage,
  findChildElement,
  hastText,
  imageAlts,
  isMailto,
  safeImageHref,
  safeLinkHref,
  stripTrailingNewline,
} from './markdownUtils'

describe('codeLanguage', () => {
  test('מחלקה language-xxx — מחרוזת או מערך', () => {
    expect(codeLanguage('language-js')).toBe('js')
    expect(codeLanguage(['foo', 'language-python'])).toBe('python')
    expect(codeLanguage('hljs language-tsx')).toBe('tsx')
  })

  test('בלי שפה — מחרוזת ריקה', () => {
    expect(codeLanguage(undefined)).toBe('')
    expect(codeLanguage('')).toBe('')
    expect(codeLanguage(['language-'])).toBe('')
  })

  test('שפה ארוכה מדי — נחתכת', () => {
    expect(codeLanguage(`language-${'x'.repeat(100)}`)).toHaveLength(24)
  })
})

describe('stripTrailingNewline', () => {
  test('מסיר ירידת שורה אחת בלבד', () => {
    expect(stripTrailingNewline('a\n')).toBe('a')
    expect(stripTrailingNewline('a\n\n')).toBe('a\n')
    expect(stripTrailingNewline('a\r\n')).toBe('a')
    expect(stripTrailingNewline('a')).toBe('a')
    expect(stripTrailingNewline(undefined)).toBe('')
  })
})

describe('hastText / findChildElement / imageAlts', () => {
  const pre = {
    type: 'element',
    tagName: 'pre',
    children: [
      {
        type: 'element',
        tagName: 'code',
        properties: { className: ['language-js'] },
        children: [{ type: 'text', value: 'let a = 1\n' }],
      },
    ],
  }

  test('טקסט מקונן וצאצא לפי תג', () => {
    expect(hastText(pre)).toBe('let a = 1\n')
    expect(findChildElement(pre, 'code')?.properties.className).toEqual(['language-js'])
    expect(findChildElement(pre, 'span')).toBeUndefined()
    expect(hastText(null)).toBe('')
  })

  test('טקסטי חלופה של תמונות; null כשאין תמונה', () => {
    const link = {
      type: 'element',
      tagName: 'a',
      children: [{ type: 'element', tagName: 'img', properties: { alt: ' לוגו ' }, children: [] }],
    }
    expect(imageAlts(link)).toEqual(['לוגו'])
    expect(imageAlts(pre)).toBeNull()
  })
})

describe('safeLinkHref', () => {
  test('http/https/mailto מוחלטים — מותרים', () => {
    expect(safeLinkHref('https://example.com/a?b=1')).toBe('https://example.com/a?b=1')
    expect(safeLinkHref('http://example.com')).toBe('http://example.com/')
    expect(safeLinkHref('mailto:a@b.c')).toBe('mailto:a@b.c')
    expect(safeLinkHref('  https://example.com/x  ')).toBe('https://example.com/x')
  })

  test('scheme מסוכן, יחסי, ריק — נדחים', () => {
    expect(safeLinkHref('javascript:alert(1)')).toBeUndefined()
    expect(safeLinkHref('java\tscript:alert(1)')).toBeUndefined()
    expect(safeLinkHref('data:text/html,hi')).toBeUndefined()
    expect(safeLinkHref('tel:123')).toBeUndefined()
    expect(safeLinkHref('/library')).toBeUndefined()
    expect(safeLinkHref('//evil.com')).toBeUndefined()
    expect(safeLinkHref('#x')).toBeUndefined()
    expect(safeLinkHref('')).toBeUndefined()
    expect(safeLinkHref(undefined)).toBeUndefined()
    expect(safeLinkHref('https:')).toBeUndefined()
  })
})

describe('safeImageHref / isMailto', () => {
  test('תמונה: רק http(s)', () => {
    expect(safeImageHref('https://x.org/a.png')).toBe('https://x.org/a.png')
    expect(safeImageHref('mailto:a@b.c')).toBeUndefined()
    expect(safeImageHref('data:image/png;base64,AAAA')).toBeUndefined()
  })

  test('isMailto', () => {
    expect(isMailto('MAILTO:a@b.c')).toBe(true)
    expect(isMailto('https://x')).toBe(false)
    expect(isMailto(undefined)).toBe(false)
  })
})
