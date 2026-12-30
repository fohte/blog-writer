import { describe, expect, it } from 'vitest'

import { componentTagEnd } from '#markdown/mdx-component-tag'

describe('MDX component tag boundaries', () => {
  it.each([
    { expected: null, source: '<HTTPS://docs.example.test/guide>' },
    { expected: null, source: '<Widget.Name />' },
    { expected: 9, source: '<CardLink>' },
  ])(
    'recognizes only component name boundaries in $source',
    ({ expected, source }) => {
      expect(componentTagEnd(source)).toEqual(expected)
    },
  )
})
