import { describe, expect, it } from 'vitest'

import {
  escapeMarkdownImageCaption,
  unescapeMarkdownImageCaption,
} from '#markdown/image-caption'

describe('Markdown image captions', () => {
  it('escapes caption punctuation and flattens line breaks', () => {
    const input = '日本語 [x] \\ *a* _b_ ~c~ <d> {e} & `f`\nsecond'
    const expected =
      '日本語 \\[x\\] \\\\ \\*a\\* \\_b\\_ \\~c\\~ \\<d\\> \\{e\\} \\& \\`f\\` second'
    expect(escapeMarkdownImageCaption(input)).toEqual(expected)
  })

  it('restores the original text after escaping and unescaping it', () => {
    const original = '日本語 [x] \\ *a* _b_ ~c~ <d> {e} & `f` second'
    expect(
      unescapeMarkdownImageCaption(escapeMarkdownImageCaption(original)),
    ).toEqual(original)
  })

  it('unescapes any ASCII punctuation after a backslash', () => {
    const punctuation = [
      '!',
      '"',
      '#',
      '$',
      '%',
      '&',
      "'",
      '(',
      ')',
      '*',
      '+',
      ',',
      '-',
      '.',
      '/',
      ':',
      ';',
      '<',
      '=',
      '>',
      '?',
      '@',
      '[',
      '\\',
      ']',
      '^',
      '_',
      String.fromCharCode(96),
      '{',
      '|',
      '}',
      '~',
    ]
    const encoded = punctuation.map((character) => `\\${character}`).join('')
    expect(unescapeMarkdownImageCaption(encoded)).toEqual(punctuation.join(''))
  })
})
