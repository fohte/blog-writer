import { describe, expect, it } from 'vitest'

import {
  type ArticlePublishImportChoice,
  compareArticlePublishImport,
} from '#article/article-publish-import'

const fields = [{ key: 'summary', label: '概要' }]

function comparisonState(
  comparison: Awaited<ReturnType<typeof compareArticlePublishImport>>,
  choices: Record<string, ArticlePublishImportChoice | undefined>[] = [{}],
) {
  return {
    changes: comparison.changes,
    hasGithubChanges: comparison.hasGithubChanges,
    hasBodyChanges: comparison.hasBodyChanges,
    bodyChanges: comparison.bodyChanges,
    canImport: comparison.canImport,
    unresolvedCount: comparison.unresolvedCount,
    imports: choices.map((choice) => comparison.buildImport(choice)),
  }
}

describe('compareArticlePublishImport', () => {
  it('marks a different edit to one field on both sides as a conflict', async () => {
    const comparison = await compareArticlePublishImport({
      baselineContent: [
        '---',
        'title: "A fictional title"',
        'date: "2037-05-06"',
        'summary: "The earlier summary"',
        '---',
        '',
        'A fictional paragraph.',
      ].join('\n'),
      bodyContent: [
        '---',
        'title: "A fictional title"',
        'date: "2037-05-06"',
        'summary: "The body summary"',
        '---',
        '',
        'A fictional paragraph.',
      ].join('\n'),
      githubContent: [
        '---',
        'title: "A fictional title"',
        'date: "2037-05-06"',
        'summary: "The GitHub summary"',
        '---',
        '',
        'A fictional paragraph.',
      ].join('\n'),
      format: 'markdown',
      fields,
      title: 'A fictional title',
      titleIsTemplate: false,
    })

    expect(
      comparisonState(comparison, [{}, { 'frontmatter:summary': 'github' }]),
    ).toEqual({
      changes: [
        {
          id: 'frontmatter:summary',
          label: '概要',
          kind: 'frontmatter',
          githubValue: 'The GitHub summary',
          bodyValue: 'The body summary',
          conflict: true,
        },
      ],
      hasGithubChanges: true,
      hasBodyChanges: true,
      bodyChanges: [
        {
          id: 'body:frontmatter:summary',
          label: '概要',
          kind: 'frontmatter',
          githubValue: 'The earlier summary',
          bodyValue: 'The body summary',
          conflict: true,
        },
      ],
      canImport: false,
      unresolvedCount: 1,
      imports: [
        undefined,
        {
          frontmatter: [
            'title: "A fictional title"',
            'date: "2037-05-06"',
            'summary: "The GitHub summary"',
          ].join('\n'),
          body: 'A fictional paragraph.',
          title: undefined,
        },
      ],
    })
  })

  it('treats a missing baseline as GitHub changes and leaves a title template intact', async () => {
    const comparison = await compareArticlePublishImport({
      baselineContent: undefined,
      bodyContent: [
        '---',
        'title: "A local fictional title"',
        'date: "2037-05-06"',
        'summary: "An earlier summary"',
        '---',
        '',
        'An earlier paragraph.',
      ].join('\n'),
      githubContent: [
        '---',
        'title: "A remote fictional title"',
        'date: "2037-05-06"',
        'summary: "A remote summary"',
        '---',
        '',
        'A remote paragraph.',
      ].join('\n'),
      format: 'markdown',
      fields,
      title: 'A local fictional title',
      titleIsTemplate: true,
    })

    expect(comparisonState(comparison)).toEqual({
      changes: [
        {
          id: 'title',
          label: 'タイトル',
          kind: 'title',
          githubValue: 'A remote fictional title',
          bodyValue: 'A local fictional title',
          conflict: false,
        },
        {
          id: 'frontmatter:summary',
          label: '概要',
          kind: 'frontmatter',
          githubValue: 'A remote summary',
          bodyValue: 'An earlier summary',
          conflict: false,
        },
        {
          id: 'body:0',
          label: '本文',
          kind: 'body',
          githubValue: 'A remote paragraph.',
          bodyValue: 'An earlier paragraph.',
          conflict: false,
        },
      ],
      hasGithubChanges: true,
      canImport: true,
      hasBodyChanges: false,
      bodyChanges: [],
      unresolvedCount: 0,
      imports: [
        {
          frontmatter: [
            'title: {{ title }}',
            'date: "2037-05-06"',
            'summary: "A remote summary"',
          ].join('\n'),
          body: 'A remote paragraph.',
          title: 'A remote fictional title',
        },
      ],
    })
  })

  it('ignores date and formatting-only differences when both sides match semantically', async () => {
    const comparison = await compareArticlePublishImport({
      baselineContent: [
        '---',
        'title: "A fictional title"',
        'date: "2037-05-06"',
        'summary: "A shared summary"',
        '---',
        '',
        'A paragraph with **bold** text.',
      ].join('\n'),
      bodyContent: [
        '---',
        'title: "A fictional title"',
        'date: "2037-05-07"',
        'summary: A shared summary',
        '---',
        '',
        'A paragraph with **bold** text.',
      ].join('\n'),
      githubContent: [
        '---',
        'title: "A fictional title"',
        'date: "2037-05-08"',
        'summary: "A shared summary"',
        '---',
        '',
        'A paragraph with **bold** text.',
      ].join('\n'),
      format: 'markdown',
      fields,
      title: 'A fictional title',
      titleIsTemplate: false,
    })

    expect(comparisonState(comparison)).toEqual({
      changes: [],
      hasGithubChanges: false,
      hasBodyChanges: false,
      bodyChanges: [],
      canImport: true,
      unresolvedCount: 0,
      imports: [
        {
          frontmatter: [
            'title: "A fictional title"',
            'date: "2037-05-08"',
            'summary: "A shared summary"',
          ].join('\n'),
          body: 'A paragraph with **bold** text.',
          title: undefined,
        },
      ],
    })
  })

  it('imports MDX comments as Markdown comments while keeping code comments intact', async () => {
    const comparison = await compareArticlePublishImport({
      baselineContent: undefined,
      bodyContent: [
        '---',
        'title: "A fictional title"',
        'date: "2037-05-06"',
        '---',
        '',
        'An earlier fictional paragraph.',
      ].join('\n'),
      githubContent: [
        '---',
        'title: "A fictional title"',
        'date: "2037-05-06"',
        '---',
        '',
        'A {/* visible note */} fictional paragraph.',
        '',
        '`{/* code note */}`',
      ].join('\n'),
      format: 'mdx',
      fields,
      title: 'A fictional title',
      titleIsTemplate: false,
    })

    expect(comparison.buildImport({})).toEqual({
      frontmatter: ['title: "A fictional title"', 'date: "2037-05-06"'].join(
        '\n',
      ),
      body: [
        'A <!-- visible note --> fictional paragraph.',
        '',
        '`{/* code note */}`',
      ].join('\n'),
      title: undefined,
    })
  })

  it('keeps a frontmatter field that only changed in the article', async () => {
    const comparison = await compareArticlePublishImport({
      baselineContent: [
        '---',
        'title: "A fictional title"',
        'date: "2037-05-06"',
        '---',
        '',
        'A fictional paragraph.',
      ].join('\n'),
      bodyContent: [
        '---',
        'title: "A fictional title"',
        'date: "2037-05-06"',
        'summary: "An article-only summary"',
        '---',
        '',
        'A fictional paragraph.',
      ].join('\n'),
      githubContent: [
        '---',
        'title: "A fictional title"',
        'date: "2037-05-06"',
        '---',
        '',
        'A fictional paragraph.',
      ].join('\n'),
      format: 'markdown',
      fields,
      title: 'A fictional title',
      titleIsTemplate: false,
    })

    expect(comparisonState(comparison)).toEqual({
      changes: [],
      hasGithubChanges: false,
      hasBodyChanges: true,
      bodyChanges: [
        {
          id: 'body:frontmatter:summary',
          label: '概要',
          kind: 'frontmatter',
          githubValue: undefined,
          bodyValue: 'An article-only summary',
          conflict: false,
        },
      ],
      canImport: true,
      unresolvedCount: 0,
      imports: [
        {
          frontmatter: [
            'title: "A fictional title"',
            'date: "2037-05-06"',
            'summary: "An article-only summary"',
          ].join('\n'),
          body: 'A fictional paragraph.',
          title: undefined,
        },
      ],
    })
  })

  it('keeps an article-only paragraph when GitHub changed only frontmatter', async () => {
    const comparison = await compareArticlePublishImport({
      baselineContent: [
        '---',
        'title: "A fictional title"',
        'summary: "An earlier summary"',
        '---',
        '',
        'A first fictional paragraph.',
        '',
        'A second fictional paragraph.',
      ].join('\n'),
      bodyContent: [
        '---',
        'title: "A fictional title"',
        'summary: "An earlier summary"',
        '---',
        '',
        'A first fictional paragraph.',
        '',
        'A second fictional paragraph.',
        '',
        'An article-only fictional paragraph.',
      ].join('\n'),
      githubContent: [
        '---',
        'title: "A fictional title"',
        'summary: "A GitHub summary"',
        '---',
        '',
        'A first fictional paragraph.',
        '',
        'A second fictional paragraph.',
      ].join('\n'),
      format: 'markdown',
      fields,
      title: 'A fictional title',
      titleIsTemplate: false,
    })

    expect(comparison.buildImport({})).toEqual({
      frontmatter: [
        'title: "A fictional title"',
        'summary: "A GitHub summary"',
      ].join('\n'),
      body: [
        'A first fictional paragraph.',
        '',
        'A second fictional paragraph.',
        '',
        'An article-only fictional paragraph.',
      ].join('\n'),
      title: undefined,
    })
  })

  it('merges separate block edits and uses the chosen side for a block conflict', async () => {
    const comparison = await compareArticlePublishImport({
      baselineContent: [
        '---',
        'title: "A fictional title"',
        '---',
        '',
        'An earlier first paragraph.',
        '',
        'An earlier second paragraph.',
      ].join('\n'),
      bodyContent: [
        '---',
        'title: "A fictional title"',
        '---',
        '',
        'An article first paragraph.',
        '',
        'An earlier second paragraph.',
      ].join('\n'),
      githubContent: [
        '---',
        'title: "A fictional title"',
        '---',
        '',
        'An earlier first paragraph.',
        '',
        'A GitHub second paragraph.',
      ].join('\n'),
      format: 'markdown',
      fields,
      title: 'A fictional title',
      titleIsTemplate: false,
    })

    expect(comparison.buildImport({})).toEqual({
      frontmatter: 'title: "A fictional title"',
      body: [
        'An article first paragraph.',
        '',
        'A GitHub second paragraph.',
      ].join('\n'),
      title: undefined,
    })
  })

  it('requires an explicit side for a conflicting block edit', async () => {
    const comparison = await compareArticlePublishImport({
      baselineContent: [
        '---',
        'title: "A fictional title"',
        '---',
        '',
        'An earlier fictional paragraph.',
      ].join('\n'),
      bodyContent: [
        '---',
        'title: "A fictional title"',
        '---',
        '',
        'An article fictional paragraph.',
      ].join('\n'),
      githubContent: [
        '---',
        'title: "A fictional title"',
        '---',
        '',
        'A GitHub fictional paragraph.',
      ].join('\n'),
      format: 'markdown',
      fields,
      title: 'A fictional title',
      titleIsTemplate: false,
    })

    expect(
      comparisonState(comparison, [
        {},
        { 'body:0': 'body' },
        { 'body:0': 'github' },
      ]),
    ).toEqual({
      changes: [
        {
          id: 'body:0',
          label: '本文',
          kind: 'body',
          githubValue: 'A GitHub fictional paragraph.',
          bodyValue: 'An article fictional paragraph.',
          conflict: true,
        },
      ],
      hasGithubChanges: true,
      hasBodyChanges: true,
      bodyChanges: [
        {
          id: 'body:content:0',
          label: '本文',
          kind: 'body',
          githubValue: 'An earlier fictional paragraph.',
          bodyValue: 'An article fictional paragraph.',
          conflict: true,
        },
      ],
      canImport: false,
      unresolvedCount: 1,
      imports: [
        undefined,
        {
          frontmatter: 'title: "A fictional title"',
          body: 'An article fictional paragraph.',
          title: undefined,
        },
        {
          frontmatter: 'title: "A fictional title"',
          body: 'A GitHub fictional paragraph.',
          title: undefined,
        },
      ],
    })
  })
})
