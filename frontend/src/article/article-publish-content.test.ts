import { describe, expect, it } from 'vitest'

import {
  compareArticlePublish,
  formatArticleFileUpdatedAt,
  getArticlePublishTargetState,
} from '#article/article-publish-content'
import { exportArticleBody } from '#article/export'
import { preserveDestinationBodySpelling } from '#article/preserve-destination-spelling'

describe('getArticlePublishTargetState', () => {
  it.each([
    {
      name: 'keeps the remote date when a path date exists',
      input: {
        frontmatter: 'title: Entry\ndate: 2029-02-03',
        path: 'posts/2031-01-02-entry.md',
        pathTemplate: 'posts/{date}-{slug}.md',
        remoteContent: '---\ntitle: Old title\ndate: 2032-04-09\n---\n\nBody',
        slug: '2032-04-09-entry',
      },
      expected: {
        pathDate: '2031-01-02',
        targetFrontmatter: 'title: Entry\ndate: 2032-04-09',
        targetState: {
          target: {
            date: '2031-01-02',
            slug: 'entry',
            path: 'posts/2031-01-02-entry.md',
          },
          slugIssue: undefined,
          dateIssue: undefined,
        },
      },
    },
    {
      name: 'appends the remote date when local frontmatter has no date',
      input: {
        frontmatter: 'title: Entry',
        path: 'posts/2030-07-11-entry.md',
        pathTemplate: 'posts/{date}-{slug}.md',
        remoteContent:
          '---\ntitle: Old title\ndate: 2030-07-11T09:30:00+09:00\n---\n\nBody',
        slug: 'entry',
      },
      expected: {
        pathDate: '2030-07-11',
        targetFrontmatter: 'title: Entry\ndate: 2030-07-11T09:30:00+09:00',
        targetState: {
          target: {
            date: '2030-07-11',
            slug: 'entry',
            path: 'posts/2030-07-11-entry.md',
          },
          slugIssue: undefined,
          dateIssue: undefined,
        },
      },
    },
    {
      name: 'preserves the remote time and timezone when a path date exists',
      input: {
        frontmatter: 'title: Entry\ndate: 2032-04-09',
        path: 'posts/2030-07-11-entry.md',
        pathTemplate: 'posts/{date}-{slug}.md',
        remoteContent:
          '---\ntitle: Old title\ndate: 2030-07-11T09:30:00+09:00\n---\n\nBody',
        slug: '2032-04-09-entry',
      },
      expected: {
        pathDate: '2030-07-11',
        targetFrontmatter: 'title: Entry\ndate: 2030-07-11T09:30:00+09:00',
        targetState: {
          target: {
            date: '2030-07-11',
            slug: 'entry',
            path: 'posts/2030-07-11-entry.md',
          },
          slugIssue: undefined,
          dateIssue: undefined,
        },
      },
    },
    {
      name: 'uses the path date when the remote article has no date',
      input: {
        frontmatter: 'title: Entry\ndate: 2032-04-09',
        path: 'posts/2031-01-02-entry.md',
        pathTemplate: 'posts/{date}-{slug}.md',
        remoteContent: '---\ntitle: Old title\n---\n\nBody',
        slug: '2032-04-09-entry',
      },
      expected: {
        pathDate: '2031-01-02',
        targetFrontmatter: 'title: Entry\ndate: 2031-01-02',
        targetState: {
          target: {
            date: '2031-01-02',
            slug: 'entry',
            path: 'posts/2031-01-02-entry.md',
          },
          slugIssue: undefined,
          dateIssue: undefined,
        },
      },
    },
    {
      name: 'keeps the local frontmatter when there is no remote article',
      input: {
        frontmatter: 'title: Entry',
        path: null,
        pathTemplate: 'posts/{slug}.md',
        remoteContent: null,
        slug: 'entry',
      },
      expected: {
        pathDate: undefined,
        targetFrontmatter: 'title: Entry',
        targetState: {
          target: {
            slug: 'entry',
            path: 'posts/entry.md',
          },
          slugIssue: undefined,
          dateIssue: undefined,
        },
      },
    },
  ])('$name', ({ input, expected }) => {
    expect(getArticlePublishTargetState(input)).toEqual(expected)
  })
})

describe('compareArticlePublish', () => {
  it.each([
    {
      name: 'detects a path change',
      input: {
        body: 'Body',
        format: 'markdown' as const,
        frontmatter: 'date: 2031-01-02',
        pathTemplate: 'posts/{slug}.md',
        response: {
          path: 'posts/old-entry.md',
          content: '---\ndate: 2031-01-02\n---\n\nBody',
        },
        slug: 'new-entry',
      },
      expected: {
        pathDate: undefined,
        targetFrontmatter: 'date: 2031-01-02',
        targetState: {
          target: { slug: 'new-entry', path: 'posts/new-entry.md' },
          slugIssue: undefined,
          dateIssue: undefined,
        },
        content: '---\ndate: 2031-01-02\n---\n\nBody',
        hasChanges: true,
      },
    },
    {
      name: 'matches when path and content are unchanged',
      input: {
        body: 'Body',
        format: 'markdown' as const,
        frontmatter: 'date: 2031-01-02',
        pathTemplate: 'posts/{slug}.md',
        response: {
          path: 'posts/entry.md',
          content: '---\ndate: 2031-01-02\n---\n\nBody',
        },
        slug: 'entry',
      },
      expected: {
        pathDate: undefined,
        targetFrontmatter: 'date: 2031-01-02',
        targetState: {
          target: { slug: 'entry', path: 'posts/entry.md' },
          slugIssue: undefined,
          dateIssue: undefined,
        },
        content: '---\ndate: 2031-01-02\n---\n\nBody',
        hasChanges: false,
      },
    },
    {
      name: 'detects a content change',
      input: {
        body: 'Edited body',
        format: 'markdown' as const,
        frontmatter: 'date: 2031-01-02',
        pathTemplate: 'posts/{slug}.md',
        response: {
          path: 'posts/entry.md',
          content: '---\ndate: 2031-01-02\n---\n\nBody',
        },
        slug: 'entry',
      },
      expected: {
        pathDate: undefined,
        targetFrontmatter: 'date: 2031-01-02',
        targetState: {
          target: { slug: 'entry', path: 'posts/entry.md' },
          slugIssue: undefined,
          dateIssue: undefined,
        },
        content: '---\ndate: 2031-01-02\n---\n\nEdited body',
        hasChanges: true,
      },
    },
    {
      name: 'keeps the remote date when local frontmatter has no date',
      input: {
        body: 'Body',
        format: 'markdown' as const,
        frontmatter: 'title: Entry',
        pathTemplate: 'posts/{date}-{slug}.md',
        response: {
          path: 'posts/2031-01-02-entry.md',
          content: '---\ntitle: Entry\ndate: 2031-01-02\n---\n\nBody',
        },
        slug: 'entry',
      },
      expected: {
        pathDate: '2031-01-02',
        targetFrontmatter: 'title: Entry\ndate: 2031-01-02',
        targetState: {
          target: {
            date: '2031-01-02',
            slug: 'entry',
            path: 'posts/2031-01-02-entry.md',
          },
          slugIssue: undefined,
          dateIssue: undefined,
        },
        content: '---\ntitle: Entry\ndate: 2031-01-02\n---\n\nBody',
        hasChanges: false,
      },
    },
    {
      name: 'preserves the remote date quote in the exported content',
      input: {
        body: 'Body',
        format: 'markdown' as const,
        frontmatter: 'title: Entry\ndate: 2029-02-03',
        pathTemplate: 'posts/{date}-{slug}.md',
        response: {
          path: 'posts/2031-01-02-entry.md',
          content: '---\ntitle: Remote title\ndate: "2031-01-02"\n---\n\nBody',
        },
        slug: 'entry',
      },
      expected: {
        pathDate: '2031-01-02',
        targetFrontmatter: 'title: Entry\ndate: "2031-01-02"',
        targetState: {
          target: {
            date: '2031-01-02',
            slug: 'entry',
            path: 'posts/2031-01-02-entry.md',
          },
          slugIssue: undefined,
          dateIssue: undefined,
        },
        content: '---\ntitle: Entry\ndate: "2031-01-02"\n---\n\nBody',
        hasChanges: true,
      },
    },
    {
      name: 'keeps Markdown body text when the destination has a final newline',
      input: {
        body: 'A paragraph without a final newline',
        format: 'markdown' as const,
        frontmatter: 'title: "Example title"',
        pathTemplate: 'posts/{slug}.md',
        response: {
          path: 'posts/example.md',
          content:
            "---\ntitle: 'Example title'\n---\n\nA paragraph without a final newline\n",
        },
        slug: 'example',
      },
      expected: {
        pathDate: undefined,
        targetFrontmatter: 'title: "Example title"',
        targetState: {
          target: { slug: 'example', path: 'posts/example.md' },
          slugIssue: undefined,
          dateIssue: undefined,
        },
        content:
          "---\ntitle: 'Example title'\n---\n\nA paragraph without a final newline",
        hasChanges: true,
      },
    },
    {
      name: 'keeps a valid destination scalar spelling after a block scalar',
      input: {
        body: 'Body',
        format: 'markdown' as const,
        frontmatter: 'description: |-\n  hello\ntags: example',
        pathTemplate: 'posts/{slug}.md',
        response: {
          path: 'posts/example.md',
          content: '---\ndescription: hello\ntags: example\n---\n\nBody',
        },
        slug: 'example',
      },
      expected: {
        pathDate: undefined,
        targetFrontmatter: 'description: |-\n  hello\ntags: example',
        targetState: {
          target: { slug: 'example', path: 'posts/example.md' },
          slugIssue: undefined,
          dateIssue: undefined,
        },
        content: '---\ndescription: hello\ntags: example\n---\n\nBody',
        hasChanges: false,
      },
    },
    {
      name: 'does not add an empty line after a preserved block scalar',
      input: {
        body: 'Body',
        format: 'markdown' as const,
        frontmatter: 'd: "x\\ny\\n"\ntitle: "a"',
        pathTemplate: 'posts/{slug}.md',
        response: {
          path: 'posts/example.md',
          content: '---\nd: |\n  x\n  y\ntitle: a\n---\n\nBody',
        },
        slug: 'example',
      },
      expected: {
        pathDate: undefined,
        targetFrontmatter: 'd: "x\\ny\\n"\ntitle: "a"',
        targetState: {
          target: { slug: 'example', path: 'posts/example.md' },
          slugIssue: undefined,
          dateIssue: undefined,
        },
        content: '---\nd: |\n  x\n  y\ntitle: a\n---\n\nBody',
        hasChanges: false,
      },
    },
    {
      name: 'uses exported frontmatter when scalar YAML values differ by type',
      input: {
        body: 'Body',
        format: 'markdown' as const,
        frontmatter: 'title: "Example title"\ncount: "2"',
        pathTemplate: 'posts/{slug}.md',
        response: {
          path: 'posts/example.md',
          content: "---\ntitle: 'Example title'\ncount: 2\n---\n\nBody",
        },
        slug: 'example',
      },
      expected: {
        pathDate: undefined,
        targetFrontmatter: 'title: "Example title"\ncount: "2"',
        targetState: {
          target: { slug: 'example', path: 'posts/example.md' },
          slugIssue: undefined,
          dateIssue: undefined,
        },
        content: "---\ntitle: 'Example title'\ncount: '2'\n---\n\nBody",
        hasChanges: true,
      },
    },
    {
      name: 'keeps Markdown indentation changes',
      input: {
        body: 'Intro\n\n    npm test',
        format: 'markdown' as const,
        frontmatter: 'title: Example',
        pathTemplate: 'posts/{slug}.md',
        response: {
          path: 'posts/example.md',
          content: '---\ntitle: Example\n---\n\nIntro\n\nnpm test',
        },
        slug: 'example',
      },
      expected: {
        pathDate: undefined,
        targetFrontmatter: 'title: Example',
        targetState: {
          target: { slug: 'example', path: 'posts/example.md' },
          slugIssue: undefined,
          dateIssue: undefined,
        },
        content: '---\ntitle: Example\n---\n\nIntro\n\n    npm test',
        hasChanges: true,
      },
    },
    {
      name: 'keeps Markdown block spacing changes',
      input: {
        body: 'Intro\n\n\nnpm test',
        format: 'markdown' as const,
        frontmatter: 'title: Example',
        pathTemplate: 'posts/{slug}.md',
        response: {
          path: 'posts/example.md',
          content: '---\ntitle: Example\n---\n\nIntro\n\nnpm test',
        },
        slug: 'example',
      },
      expected: {
        pathDate: undefined,
        targetFrontmatter: 'title: Example',
        targetState: {
          target: { slug: 'example', path: 'posts/example.md' },
          slugIssue: undefined,
          dateIssue: undefined,
        },
        content: '---\ntitle: Example\n---\n\nIntro\n\n\nnpm test',
        hasChanges: true,
      },
    },
    {
      name: 'keeps the existing frontmatter export when destination YAML is invalid',
      input: {
        body: 'Body',
        format: 'markdown' as const,
        frontmatter: 'title: Example',
        pathTemplate: 'posts/{slug}.md',
        response: {
          path: 'posts/example.md',
          content: '---\ntitle: [invalid\n---\n\nBody',
        },
        slug: 'example',
      },
      expected: {
        pathDate: undefined,
        targetFrontmatter: 'title: Example',
        targetState: {
          target: { slug: 'example', path: 'posts/example.md' },
          slugIssue: undefined,
          dateIssue: undefined,
        },
        content: '---\ntitle: Example\n---\n\nBody',
        hasChanges: true,
      },
    },
  ])('$name', ({ input, expected }) => {
    expect(compareArticlePublish(input)).toEqual(expected)
  })

  it('keeps destination spelling for unchanged MDX blocks and scalar frontmatter values', async () => {
    const body = [
      'https://example.test/path?a=1&b=2',
      '',
      '![sample](https://example.test/image.png?a=1&b=2)',
      '',
      '| 項目 | 値 |',
      '| --- | --- |',
      '| 内容 | 例 |',
      '',
      'Line one  ',
      'line two with <!-- inline note --> and `<!-- code note -->`.',
      '',
      '```md',
      '{/* code note */}',
      '```',
    ].join('\n')
    const remoteContent = [
      '---',
      "title: 'Example title'",
      'count: 2.0',
      'enabled: TRUE',
      '---',
      '',
      'https://example.test/path?a=1&b=2',
      '',
      '![sample](https://example.test/image.png?a=1&b=2)',
      '',
      '| 項目 | 値 |',
      '| --- | --- |',
      '| 内容 | 例 |',
      '',
      'Line one  ',
      'line two with {/* inline note */} and `<!-- code note -->`.',
      '',
      '```md',
      '{/* code note */}',
      '```',
      '',
    ].join('\n')
    const input = {
      body: await exportArticleBody(body, 'mdx').match(
        (value) => value,
        () => '',
      ),
      format: 'mdx' as const,
      frontmatter: 'title: "Example title"\ncount: 2\nenabled: true',
      pathTemplate: 'posts/{slug}.mdx',
      response: { path: 'posts/example.md', content: remoteContent },
      slug: 'example',
    }
    const bodySpelling = await preserveDestinationBodySpelling(
      `\n${input.body}`,
      remoteContent,
      'mdx',
    )

    expect(compareArticlePublish({ ...input, bodySpelling })).toEqual({
      pathDate: undefined,
      targetFrontmatter: 'title: "Example title"\ncount: 2\nenabled: true',
      targetState: {
        target: { slug: 'example', path: 'posts/example.mdx' },
        slugIssue: undefined,
        dateIssue: undefined,
      },
      content: remoteContent,
      hasChanges: true,
    })
  })

  it.each([
    {
      name: 'preserves unchanged blocks around an edited block',
      sourceBody: '# First\n\nNew middle\n\n## Last',
      remoteContent:
        '---\ntitle: Example\n---\n\nFirst\n=====\n\nOld middle\n\nLast\n-----\n',
      expected: {
        pathDate: undefined,
        targetFrontmatter: 'title: Example',
        targetState: {
          target: { slug: 'example', path: 'posts/example.mdx' },
          slugIssue: undefined,
          dateIssue: undefined,
        },
        content:
          '---\ntitle: Example\n---\n\nFirst\n=====\n\nNew middle\n\nLast\n-----\n',
        hasChanges: true,
      },
    },
    {
      name: 'preserves block spelling when blocks are reordered',
      sourceBody: '# Second\n\n# First',
      remoteContent:
        '---\ntitle: Example\n---\n\nFirst\n=====\n\nSecond\n=====\n',
      expected: {
        pathDate: undefined,
        targetFrontmatter: 'title: Example',
        targetState: {
          target: { slug: 'example', path: 'posts/example.mdx' },
          slugIssue: undefined,
          dateIssue: undefined,
        },
        content: '---\ntitle: Example\n---\n\nSecond\n=====\n\nFirst\n=====\n',
        hasChanges: true,
      },
    },
    {
      name: 'preserves both destination spellings for duplicate blocks',
      sourceBody: '# Repeat\n\n# Repeat',
      remoteContent: '---\ntitle: Example\n---\n\nRepeat\n=====\n\n# Repeat\n',
      expected: {
        pathDate: undefined,
        targetFrontmatter: 'title: Example',
        targetState: {
          target: { slug: 'example', path: 'posts/example.mdx' },
          slugIssue: undefined,
          dateIssue: undefined,
        },
        content: '---\ntitle: Example\n---\n\nRepeat\n=====\n\n# Repeat\n',
        hasChanges: false,
      },
    },
  ])('$name', async ({ sourceBody, remoteContent, expected }) => {
    const body = await exportArticleBody(sourceBody, 'mdx').match(
      (value) => value,
      () => '',
    )
    const bodySpelling = await preserveDestinationBodySpelling(
      `\n${body}`,
      remoteContent,
      'mdx',
    )

    expect(
      compareArticlePublish({
        body,
        bodySpelling,
        format: 'mdx',
        frontmatter: 'title: Example',
        pathTemplate: 'posts/{slug}.mdx',
        response: { path: 'posts/example.mdx', content: remoteContent },
        slug: 'example',
      }),
    ).toEqual(expected)
  })

  it.each([
    {
      name: 'preserves an unchanged URL block after adding a paragraph',
      sourceBody:
        'Intro\n\nNew paragraph\n\nhttps://example.test/path\n\nOutro',
      remoteBody: 'Intro\n\nhttps://example.test/path\n\nOutro',
      expectedBody:
        'Intro\n\nNew paragraph\n\nhttps://example.test/path\n\nOutro',
    },
    {
      name: 'preserves an unchanged URL block after deleting a paragraph',
      sourceBody: 'Intro\n\nhttps://example.test/path\n\nOutro',
      remoteBody:
        'Intro\n\nhttps://example.test/path\n\nDeleted paragraph\n\nOutro',
      expectedBody: 'Intro\n\nhttps://example.test/path\n\nOutro',
    },
    {
      name: 'preserves an unchanged URL block when paragraphs are reordered',
      sourceBody: 'Outro\n\nhttps://example.test/path\n\nIntro',
      remoteBody: 'Intro\n\nhttps://example.test/path\n\nOutro',
      expectedBody: 'Outro\n\nhttps://example.test/path\n\nIntro\n',
    },
    {
      name: 'handles deleting every paragraph',
      sourceBody: '',
      remoteBody: 'https://example.test/path',
      expectedBody: '',
    },
  ])('$name', async ({ sourceBody, remoteBody, expectedBody }) => {
    const body = await exportArticleBody(sourceBody, 'mdx').match(
      (value) => value,
      () => '',
    )
    const remoteContent = `---\ntitle: Example\n---\n\n${remoteBody}`
    const bodySpelling = await preserveDestinationBodySpelling(
      `\n${body}`,
      remoteContent,
      'mdx',
    )

    expect(
      compareArticlePublish({
        body,
        bodySpelling,
        format: 'mdx',
        frontmatter: 'title: Example',
        pathTemplate: 'posts/{slug}.mdx',
        response: { path: 'posts/example.mdx', content: remoteContent },
        slug: 'example',
      }),
    ).toEqual({
      pathDate: undefined,
      targetFrontmatter: 'title: Example',
      targetState: {
        target: { slug: 'example', path: 'posts/example.mdx' },
        slugIssue: undefined,
        dateIssue: undefined,
      },
      content: `---\ntitle: Example\n---\n\n${expectedBody}`,
      hasChanges: true,
    })
  })
})

describe('formatArticleFileUpdatedAt', () => {
  it.each([
    [
      new Date(2032, 3, 9, 14, 16).toISOString(),
      new Date(2032, 3, 9, 16, 2).getTime(),
      '14:16',
    ],
    [
      new Date(2032, 3, 8, 14, 16).toISOString(),
      new Date(2032, 3, 9, 16, 2).getTime(),
      '2032-04-08 14:16',
    ],
    [null, new Date(2032, 3, 9, 16, 2).getTime(), undefined],
  ])('formats file update times in local time', (updatedAt, now, expected) => {
    expect(formatArticleFileUpdatedAt(updatedAt, now)).toEqual(expected)
  })
})
