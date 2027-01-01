import { compile } from '@mdx-js/mdx'
import { format as formatWithPrettier } from 'prettier'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  createArticleFrontmatter,
  createArticleFrontmatterForPublish,
  exportArticleBody,
  getArticleExportFilename,
  getArticleExportTargetState,
  prependArticleFrontmatter,
} from '#article/export'

const articleBody = [
  '# Title <T>',
  '',
  'Literal {x}, 1<2, and <https://example.test>.',
  '',
  '`Inline <T> {x}` stays unchanged.',
  '',
  '~~struck~~',
  '',
  '- [x] done',
  '',
  '| Value | Other |',
  '| --- | --- |',
  '| Array<T> | plain |',
  '',
  'Promise<string>, Map<K, V>, Array<T>, Array <T>, f(<T>), <b>, <KbdFoo>, and <br>.',
  'Text before <!-- inline --> after.',
  '<link-card href="/docs">Documentation</link-card> and <source-list>Sources</source-list>.',
  '',
  '<CardLink href="https://example.test/?a=1&b=2">link</CardLink>, <Kbd data-key="a&b">Cmd <T> {x}</Kbd>, <SpeakerDeck id="a&b" />, and <ImageGrid data-name="a&b" />.',
  '',
  '    const value = 1',
  '    return value',
  '',
  '```ts',
  'const value = { item: 1 < 2 }',
  '```',
  '',
  '<!-- note */ stays safe -->',
  '',
  '<br>',
  '<hr>',
  '<img alt="a>b" src="sample.png">',
  '',
  '<details>',
  '<summary>More information</summary>',
  'Unclosed tags remain raw JSX.',
].join('\n')

afterEach(() => {
  vi.doUnmock('remark')
  vi.unstubAllEnvs()
})

async function exportAndFormatFrontmatter(frontmatter: string) {
  const content = prependArticleFrontmatter(frontmatter, 'Article body')
  const frontmatterStart = '---\n'.length
  const exportedFrontmatter = content.slice(
    frontmatterStart,
    content.indexOf('\n---', frontmatterStart),
  )
  const formattedFrontmatter = await formatWithPrettier(exportedFrontmatter, {
    parser: 'yaml',
    trailingComma: 'all',
    semi: false,
    singleQuote: true,
    proseWrap: 'preserve',
  })

  return { content, formattedFrontmatter }
}

describe('exportArticleBody', () => {
  it('returns Markdown without changing the article body', async () => {
    const result = await exportArticleBody(articleBody, 'markdown').match(
      (value) => value,
      () => undefined,
    )

    expect(result).toEqual(articleBody)
  })

  it('converts Markdown to MDX while preserving GFM and editor components', async () => {
    const result = await exportArticleBody(articleBody, 'mdx').match(
      (value) => value,
      () => undefined,
    )

    expect(result).toEqual(
      [
        '# Title \\<T>',
        '',
        'Literal \\{x}, 1\\<2, and [https://example.test](https://example.test).',
        '',
        '`Inline <T> {x}` stays unchanged.',
        '',
        '~~struck~~',
        '',
        '- [x] done',
        '',
        '| Value     | Other |',
        '| --------- | ----- |',
        '| Array\\<T> | plain |',
        '',
        'Promise\\<string>, Map\\<K, V>, Array\\<T>, Array \\<T>, f(\\<T>), \\<b>, \\<KbdFoo>, and <br />.',
        'Text before {/* inline */} after.',
        '<link-card href="/docs">Documentation</link-card> and <source-list>Sources</source-list>.',
        '',
        '<CardLink href="https://example.test/?a=1&b=2">link</CardLink>, <Kbd data-key="a&b">Cmd \\<T> \\{x}</Kbd>, <SpeakerDeck id="a&b" />, and <ImageGrid data-name="a&b" />.',
        '',
        '```',
        'const value = 1',
        'return value',
        '```',
        '',
        '```ts',
        'const value = { item: 1 < 2 }',
        '```',
        '',
        '{/* note *\\/ stays safe */}',
        '',
        '<br />',
        '<hr />',
        '<img alt="a>b" src="sample.png" />',
        '',
        '<details>',
        '<summary>More information</summary>',
        'Unclosed tags remain raw JSX.',
        '',
      ].join('\n'),
    )
  })

  it.each([
    {
      name: 'an autolink',
      source:
        'https://example.test を見る {/* TODO: https://example.test/b */}',
      expected:
        '[https://example.test](https://example.test) を見る {/* TODO: https://example.test/b */}\n',
    },
    {
      name: 'emphasis',
      source: 'Text {/* TODO: *emphasis* */}',
      expected: 'Text {/* TODO: *emphasis* */}\n',
    },
  ])(
    'restores a comment before parsing when it contains $name',
    async ({ source, expected }) => {
      const result = await exportArticleBody(source, 'mdx', {
        restoreMdxComments: true,
      }).match(
        (value) => value,
        () => undefined,
      )

      expect(result).toEqual(expected)
    },
  )

  it('does not restore comments inside inline or fenced code', async () => {
    const source = [
      'Inline `{/* inline */}` remains code.',
      '',
      '```md',
      '{/* fenced */}',
      '```',
    ].join('\n')
    const restoredResult = await exportArticleBody(source, 'mdx', {
      restoreMdxComments: true,
    }).match(
      (value) => value,
      () => undefined,
    )

    expect(restoredResult).toEqual(
      'Inline `{/* inline */}` remains code.\n\n```md\n{/* fenced */}\n```\n',
    )
  })

  it('produces MDX accepted by the MDX compiler', async () => {
    const source = [
      '# Title <T>',
      '',
      'Text {x}, 1<2, Promise<string>, Array<T>, Array <T>, f(<T>), and <b>.',
      'Text before <!-- inline --> after.',
      '<link-card href="/docs">Documentation</link-card> and <source-list>Sources</source-list>.',
      '',
      '<CardLink href="https://example.test/?a=1&b=2">link</CardLink> <Kbd data-key="a&b">Cmd <T> {x}</Kbd> <SpeakerDeck id="a&b" /> <ImageGrid data-name="a&b" />',
      '',
      '    const value = { item: 1 < 2 }',
      '    return value',
      '',
      '<details><summary>More information</summary><br></details>',
      '<img alt="a>b" src="sample.png">',
    ].join('\n')
    const result = await exportArticleBody(source, 'mdx').match(
      async (value) => ({
        state: 'success' as const,
        messages: (await compile(value)).messages,
      }),
      (error) => ({ state: 'error' as const, message: error.message }),
    )

    expect(result).toEqual({ state: 'success', messages: [] })
  })

  it('returns a wrapped error when the MDX processor fails', async () => {
    vi.doMock('remark', () => ({
      remark: () => {
        throw new Error('parser failed')
      },
    }))

    const result = await exportArticleBody('article body', 'mdx').match(
      (value) => value,
      (error) => error.message,
    )

    expect(result).toEqual('MDX 形式に変換できませんでした。')
  })
})

describe('article frontmatter', () => {
  it('quotes template values and prefixes the exported body', () => {
    const frontmatter = createArticleFrontmatter(
      'title: {{ title }}\ndate: {{ date }}',
      'A title: with punctuation',
      Date.UTC(2026, 0, 15, 12),
    )

    expect(prependArticleFrontmatter(frontmatter, 'Article body')).toEqual(
      "---\ntitle: 'A title: with punctuation'\ndate: '2026-01-15'\n---\n\nArticle body",
    )
  })

  it('replaces only unquoted whole values on top-level keys', () => {
    const frontmatter = createArticleFrontmatter(
      [
        'title: {{ title }}',
        '  nested: {{ title }} # current title',
        '- {{ title }}',
        'quoted: "literal {{ title }}"',
        'partial: before {{ title }} after',
        'date: {{ date }} # publish date',
        'quotedDate: "{{ date }}"',
        '- title: {{ title }}',
        '- "note: {{ title }} # x"',
        'topics:',
        '- foo',
        'afterListTitle: {{ title }}',
        'afterListDate: {{ date }}',
      ].join('\n'),
      'A title with $&',
      Date.UTC(2026, 0, 15, 12),
    )

    expect(frontmatter).toEqual(
      [
        'title: "A title with $&"',
        '  nested: {{ title }} # current title',
        '- {{ title }}',
        'quoted: "literal {{ title }}"',
        'partial: before {{ title }} after',
        'date: {{ date }} # publish date',
        'quotedDate: "{{ date }}"',
        '- title: {{ title }}',
        '- "note: {{ title }} # x"',
        'topics:',
        '- foo',
        'afterListTitle: "A title with $&"',
        'afterListDate: "2026-01-15"',
      ].join('\n'),
    )
  })

  it('retains the title template while saving the formatted date', () => {
    const frontmatter = createArticleFrontmatterForPublish(
      [
        'title: {{ title }}',
        'date: {{ date }}',
        'metadata:',
        '  date: {{ date }}',
        'quotedDate: "{{ date }}"',
        'commentedDate: {{ date }} # note',
      ].join('\n'),
      Date.UTC(2026, 0, 15, 12),
    )

    expect(frontmatter).toEqual(
      [
        'title: {{ title }}',
        'date: "2026-01-15"',
        'metadata:',
        '  date: {{ date }}',
        'quotedDate: "{{ date }}"',
        'commentedDate: {{ date }} # note',
      ].join('\n'),
    )
  })

  it('escapes title replacement characters and formats the local date', () => {
    vi.stubEnv('TZ', 'Pacific/Auckland')

    const frontmatter = createArticleFrontmatter(
      'title: {{ title }}\ndate: {{ date }}',
      ['Cost $& more: "quoted"', 'second line'].join('\n'),
      Date.UTC(2026, 0, 15, 12),
    )

    expect(frontmatter).toEqual(
      String.raw`title: "Cost $& more: \"quoted\"\nsecond line"
date: "2026-01-16"`,
    )
  })

  it.each([
    {
      name: 'plain strings',
      frontmatter: 'title: "Title: with # punctuation"\ndate: "2031-04-07"',
      expected: "title: 'Title: with # punctuation'\ndate: '2031-04-07'",
    },
    {
      name: 'both quote types',
      frontmatter: String.raw`title: "A \"quoted\" title with 'apostrophes'"`,
      expected: `title: 'A "quoted" title with ''apostrophes'''`,
    },
    {
      name: 'only single quotes',
      frontmatter: `title: "A 'quoted' title"`,
      expected: `title: "A 'quoted' title"`,
    },
    {
      name: 'other escapes',
      frontmatter: String.raw`title: "C:\\drafts\\post\ncontinued"`,
      expected: String.raw`title: "C:\\drafts\\post\ncontinued"`,
    },
    {
      name: 'a trailing comment',
      frontmatter: 'title: "Title" # note',
      expected: "title: 'Title' # note",
    },
    {
      name: 'block scalar bodies',
      frontmatter: [
        'summary: >-',
        '  author: "a fictional writer"',
        'examples:',
        '  - |',
        '    key: "literal text"',
        'title: "Actual title"',
      ].join('\n'),
      expected: [
        'summary: >-',
        '  author: "a fictional writer"',
        'examples:',
        '  - |',
        '    key: "literal text"',
        "title: 'Actual title'",
      ].join('\n'),
    },
    {
      name: 'multiline single-quoted value',
      frontmatter: [
        "summary: 'first",
        '  note: "x"',
        "  last'",
        'title: "Fictional title"',
      ].join('\n'),
      expected: [
        "summary: 'first",
        '  note: "x"',
        "  last'",
        "title: 'Fictional title'",
      ].join('\n'),
    },
  ])(
    'matches Prettier output for $name without changing frontmatter values',
    async ({ frontmatter, expected }) => {
      const result = await exportAndFormatFrontmatter(frontmatter)

      expect(result).toEqual({
        content: `---\n${expected}\n---\n\nArticle body`,
        formattedFrontmatter: `${expected}\n`,
      })
    },
  )

  it('normalizes default template values before export', () => {
    const frontmatter = createArticleFrontmatter(
      'title: {{ title }}\ndate: {{ date }}',
      `A "quoted" title with 'apostrophes'`,
      Date.UTC(2031, 3, 7, 12),
    )

    expect(prependArticleFrontmatter(frontmatter, 'Article body')).toEqual(
      `---\ntitle: 'A "quoted" title with ''apostrophes'''\ndate: '2031-04-07'\n---\n\nArticle body`,
    )
  })

  it('preserves a quoted top-level list item while normalizing frontmatter', () => {
    expect(
      prependArticleFrontmatter(
        'links:\n- url: "https://fictional.example/path"',
        'Article body',
      ),
    ).toEqual(
      '---\nlinks:\n- url: "https://fictional.example/path"\n---\n\nArticle body',
    )
  })

  it('replaces a title template without dropping its inline comment', () => {
    expect(
      createArticleFrontmatter(
        'title: {{ title }} # A fictional editorial note\ndate: {{ date }}',
        'A fictional title',
        Date.UTC(2037, 4, 8, 12),
      ),
    ).toEqual(
      'title: "A fictional title" # A fictional editorial note\ndate: "2037-05-08"',
    )
  })
})

describe('getArticleExportTargetState', () => {
  it.each([
    [
      'an unset slug and missing date',
      'posts/{date}-{slug}.md',
      '',
      '',
      {
        target: undefined,
        slugIssue: 'unset',
        dateIssue: 'missing',
      },
    ],
    [
      'an invalid slug',
      'posts/{slug}.md',
      'sample post',
      '',
      {
        target: undefined,
        slugIssue: 'invalid',
        dateIssue: undefined,
      },
    ],
    [
      'a missing frontmatter date',
      'posts/{date}-{slug}.md',
      'sample-post',
      '',
      {
        target: undefined,
        slugIssue: undefined,
        dateIssue: 'missing',
      },
    ],
    [
      'a date-prefixed slug with no frontmatter date',
      'posts/{date}-{slug}.md',
      '2031-04-07-sample-post',
      '',
      {
        target: {
          date: '2031-04-07',
          slug: 'sample-post',
          path: 'posts/2031-04-07-sample-post.md',
        },
        slugIssue: undefined,
        dateIssue: undefined,
      },
    ],
    [
      'a date-free path with no frontmatter date',
      'posts/{slug}.md',
      'sample-post',
      '',
      {
        target: {
          slug: 'sample-post',
          path: 'posts/sample-post.md',
        },
        slugIssue: undefined,
        dateIssue: undefined,
      },
    ],
  ] as const)(
    'reports the target and issues for %s',
    (_label, pathTemplate, slug, frontmatter, expected) => {
      expect(
        getArticleExportTargetState(pathTemplate, slug, frontmatter),
      ).toEqual(expected)
    },
  )
})

describe('getArticleExportFilename', () => {
  it.each([
    {
      title: 'Sample article',
      articleId: 'sample-id',
      format: 'markdown',
      expected: 'Sample article.md',
    },
    {
      title: 'A / sample: title?',
      articleId: 'sample-id',
      format: 'mdx',
      expected: 'A _ sample_ title_.mdx',
    },
    {
      title: '',
      articleId: 'sample-id',
      format: 'markdown',
      expected: 'sample-id.md',
    },
    {
      title: 'Untitled article',
      articleId: 'sample-id',
      format: 'mdx',
      expected: 'sample-id.mdx',
    },
  ] as const)(
    'uses a safe filename for $title',
    ({ title, articleId, format, expected }) => {
      expect(getArticleExportFilename(title, articleId, format)).toEqual(
        expected,
      )
    },
  )
})
