import { describe, expect, it } from 'vitest'

import {
  compareArticlePublish,
  formatArticleFileUpdatedAt,
  formatPublishedArticleDate,
  frontmatterWithLockedDateLine,
  getArticlePublishTargetState,
} from '#article/article-publish-content'
import { exportArticleBody } from '#article/export'
import { preserveMdxBodySpelling } from '#article/preserve-destination-spelling'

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

async function compareMdxArticlePublish(
  sourceBody: string,
  remoteContent: string,
  frontmatter = 'title: Example',
  responsePath = 'posts/example.mdx',
) {
  const body = await exportArticleBody(sourceBody, 'mdx').match(
    (value) => value,
    (error) => {
      throw error
    },
  )
  const preservedBody = await preserveMdxBodySpelling(body, remoteContent)
  return compareArticlePublish({
    body,
    preservedBody,
    frontmatter,
    pathTemplate: 'posts/{slug}.mdx',
    response: { path: responsePath, content: remoteContent },
    slug: 'example',
  })
}

describe('compareArticlePublish', () => {
  it.each([
    {
      name: 'detects a path change',
      input: {
        body: 'Body',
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
      name: 'restores the published path and date when the saved metadata and open pull drift',
      input: {
        body: 'Edited body',
        frontmatter: 'title: Entry\ndate: 2034-08-09',
        pathTemplate: 'posts/{date}-{slug}.md',
        response: {
          path: 'posts/2035-09-10-changed-entry.md',
          content: '---\ntitle: Entry\ndate: 2035-09-10\n---\n\nOld body',
          published: {
            path: 'posts/2033-07-08-original-entry.md',
            date: '2033-07-08T11:12:13+09:00',
          },
        },
        slug: 'changed-entry',
      },
      expected: {
        pathDate: '2033-07-08',
        targetFrontmatter: 'title: Entry\ndate: 2033-07-08T11:12:13+09:00',
        targetState: {
          target: {
            date: '2033-07-08',
            slug: 'original-entry',
            path: 'posts/2033-07-08-original-entry.md',
          },
          slugIssue: undefined,
          dateIssue: undefined,
        },
        content:
          '---\ntitle: Entry\ndate: 2033-07-08T11:12:13+09:00\n---\n\nEdited body',
        hasChanges: true,
      },
    },
    {
      name: 'keeps the pull request date line when its value matches the published date',
      input: {
        body: 'Body',
        frontmatter: 'title: Entry\ndate: 2034-08-09',
        pathTemplate: 'posts/{date}-{slug}.md',
        response: {
          path: 'posts/2033-07-08-original-entry.md',
          content:
            '---\ntitle: Entry\ndate: "2033-07-08T11:12:13+09:00"\n---\n\nBody',
          published: {
            path: 'posts/2033-07-08-original-entry.md',
            date: '2033-07-08T11:12:13+09:00',
          },
        },
        slug: 'changed-entry',
      },
      expected: {
        pathDate: '2033-07-08',
        targetFrontmatter: 'title: Entry\ndate: "2033-07-08T11:12:13+09:00"',
        targetState: {
          target: {
            date: '2033-07-08',
            slug: 'original-entry',
            path: 'posts/2033-07-08-original-entry.md',
          },
          slugIssue: undefined,
          dateIssue: undefined,
        },
        content:
          '---\ntitle: Entry\ndate: "2033-07-08T11:12:13+09:00"\n---\n\nBody',
        hasChanges: false,
      },
    },
    {
      name: 'keeps current slug and path behavior when the published path does not match the template',
      input: {
        body: 'Body',
        frontmatter: 'title: Entry\ndate: 2034-08-09',
        pathTemplate: 'posts/{date}-{slug}.md',
        response: {
          path: 'legacy/entry.md',
          content: '---\ntitle: Entry\ndate: 2034-08-09\n---\n\nBody',
          published: {
            path: 'legacy/entry.md',
            date: '2033-07-08',
          },
        },
        slug: 'changed-entry',
      },
      expected: {
        pathDate: undefined,
        targetFrontmatter: 'title: Entry\ndate: 2033-07-08',
        targetState: {
          target: {
            date: '2033-07-08',
            slug: 'changed-entry',
            path: 'posts/2033-07-08-changed-entry.md',
          },
          slugIssue: undefined,
          dateIssue: undefined,
        },
        content: '---\ntitle: Entry\ndate: 2033-07-08\n---\n\nBody',
        hasChanges: true,
      },
    },
    {
      name: 'keeps date handling unchanged when the published article has no date',
      input: {
        body: 'Body',
        frontmatter: 'title: Entry\ndate: 2034-08-09',
        pathTemplate: 'posts/{date}-{slug}.md',
        response: {
          path: 'posts/2034-08-09-changed-entry.md',
          content: '---\ntitle: Entry\ndate: 2034-08-09\n---\n\nBody',
          published: {
            path: 'posts/2033-07-08-original-entry.md',
            date: null,
          },
        },
        slug: 'changed-entry',
      },
      expected: {
        pathDate: '2033-07-08',
        targetFrontmatter: 'title: Entry\ndate: 2034-08-09',
        targetState: {
          target: {
            date: '2033-07-08',
            slug: 'original-entry',
            path: 'posts/2033-07-08-original-entry.md',
          },
          slugIssue: undefined,
          dateIssue: undefined,
        },
        content: '---\ntitle: Entry\ndate: 2034-08-09\n---\n\nBody',
        hasChanges: true,
      },
    },
    {
      name: 'keeps Markdown body text when the destination has a final newline',
      input: {
        body: 'A paragraph without a final newline',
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
    expect(
      await compareMdxArticlePublish(
        body,
        remoteContent,
        'title: "Example title"\ncount: 2\nenabled: true',
        'posts/example.md',
      ),
    ).toEqual({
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
      name: 'when there is no blank line after frontmatter',
      remoteContent: '---\ntitle: Example\n---\nhttps://example.test/path',
      expectedContent: '---\ntitle: Example\n---\nhttps://example.test/path',
      expectedHasChanges: false,
    },
    {
      name: 'when there are two blank lines after frontmatter',
      remoteContent: '---\ntitle: Example\n---\n\n\nhttps://example.test/path',
      expectedContent:
        '---\ntitle: Example\n---\n\n\nhttps://example.test/path',
      expectedHasChanges: false,
    },
    {
      name: 'when the destination has no frontmatter',
      remoteContent: 'https://example.test/path',
      expectedContent: '---\ntitle: Example\n---\n\nhttps://example.test/path',
      expectedHasChanges: true,
    },
  ])(
    'preserves spacing after frontmatter for a matching first block: $name',
    async ({ remoteContent, expectedContent, expectedHasChanges }) => {
      expect(
        await compareMdxArticlePublish(
          'https://example.test/path',
          remoteContent,
        ),
      ).toEqual({
        pathDate: undefined,
        targetFrontmatter: 'title: Example',
        targetState: {
          target: { slug: 'example', path: 'posts/example.mdx' },
          slugIssue: undefined,
          dateIssue: undefined,
        },
        content: expectedContent,
        hasChanges: expectedHasChanges,
      })
    },
  )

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
    expect(await compareMdxArticlePublish(sourceBody, remoteContent)).toEqual(
      expected,
    )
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
    const remoteContent = `---\ntitle: Example\n---\n\n${remoteBody}`

    expect(await compareMdxArticlePublish(sourceBody, remoteContent)).toEqual({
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

describe('frontmatterWithLockedDateLine', () => {
  it('keeps one canonical date line when the input adds another date', () => {
    expect(
      frontmatterWithLockedDateLine(
        'title: Entry\ndate: 2034-08-09\ndate: 2035-09-10',
        'date: 2033-07-08',
      ),
    ).toEqual('title: Entry\ndate: 2033-07-08')
  })
})

describe('formatPublishedArticleDate', () => {
  it.each([
    ['2033-07-08T11:12:13+09:00', '2033-07-08 11:12 (+09:00) に公開しました。'],
    ['2033-07-08T11:12:13Z', '2033-07-08 11:12 (+00:00) に公開しました。'],
    ['2033-07-08', '2033-07-08 に公開しました。'],
    ['custom date', 'custom date に公開しました。'],
  ])('formats %s without changing its time zone', (value, expected) => {
    expect(formatPublishedArticleDate(value)).toEqual(expected)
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
