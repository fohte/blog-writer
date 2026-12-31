import { describe, expect, it } from 'vitest'

import { getArticleFileSyncChangedLines } from '#lib/article-file-sync-diff-lines'

describe('getArticleFileSyncChangedLines', () => {
  it.each([
    [
      'does not show unchanged trailing lines',
      'a\nb\nc',
      'a\nb',
      [{ kind: 'removed', text: 'c' }],
    ],
    [
      'shows a difference that is only a trailing newline',
      'a',
      'a\n',
      [{ kind: 'added', text: '' }],
    ],
  ])('%s', (_name, original, modified, expected) => {
    expect(getArticleFileSyncChangedLines(original, modified)).toEqual(expected)
  })
})
