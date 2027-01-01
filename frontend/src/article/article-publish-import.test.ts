import { describe, expect, it } from 'vitest'

import {
  splitArticleContent,
  stripLeadingNewlines,
} from '#article/article-content-parts'
import { compareArticlePublish } from '#article/article-publish-content'
import {
  type ArticlePublishImportChoice,
  compareArticlePublishImportWithBody,
} from '#article/article-publish-import'
import { compareArticlePublishBodies } from '#article/article-publish-import/body'
import { createArticleFrontmatter } from '#article/export'

const fields = [{ key: 'summary', label: '概要' }]

function articleContent(frontmatter: string, body = 'A fictional paragraph.') {
  return `---\n${frontmatter}\n---\n\n${body}`
}

async function compareArticlePublishImport(
  input: Parameters<typeof compareArticlePublishImportWithBody>[0],
) {
  const bodyParts = splitArticleContent(input.bodyContent)
  const githubParts = splitArticleContent(input.githubContent)
  const baselineParts =
    input.baselineContent === undefined
      ? undefined
      : splitArticleContent(input.baselineContent)
  const bodyComparison = await compareArticlePublishBodies({
    baselineBody:
      baselineParts === undefined
        ? undefined
        : stripLeadingNewlines(baselineParts.body),
    body: stripLeadingNewlines(bodyParts.body),
    format: input.format,
    githubBody: stripLeadingNewlines(githubParts.body),
  })
  return compareArticlePublishImportWithBody(input, bodyComparison)
}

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

function titleConflictImportState(
  comparison: Awaited<ReturnType<typeof compareArticlePublishImport>>,
) {
  const imported = comparison.buildImport({ title: 'body' })
  return [
    comparison.changes,
    comparison.bodyChanges,
    comparison.canImport,
    imported,
    imported === undefined
      ? undefined
      : createArticleFrontmatter(
          imported.frontmatter,
          'A fictional body title',
          Date.UTC(2037, 4, 8, 12),
        ),
  ] as const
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

  it.each([
    {
      name: 'a leading comment separated by a blank line',
      baselineFrontmatter: 'summary: A fictional summary',
      bodyFrontmatter: 'summary: A fictional summary',
      githubFrontmatter:
        '# A fictional document note\n\nsummary: A fictional summary',
      titleIsTemplate: false,
      changes: [
        {
          id: 'frontmatter:summary',
          label: '概要',
          kind: 'frontmatter',
          githubValue: 'A fictional summary\n# A fictional document note',
          bodyValue: 'A fictional summary',
          conflict: false,
        },
      ],
      importedFrontmatter:
        '# A fictional document note\n\nsummary: A fictional summary',
    },
    {
      name: 'a title inline comment',
      baselineFrontmatter: 'title: "A fictional title"',
      bodyFrontmatter: 'title: "A fictional title"',
      githubFrontmatter: 'title: "A fictional title" # A fictional title note',
      titleIsTemplate: true,
      changes: [
        {
          id: 'title',
          label: 'タイトル',
          kind: 'title',
          githubValue: 'A fictional title\n# A fictional title note',
          bodyValue: 'A fictional title',
          conflict: false,
        },
      ],
      importedFrontmatter: 'title: {{ title }} # A fictional title note',
    },
    {
      name: 'a comment before the date field',
      baselineFrontmatter: 'date: "2037-05-08"',
      bodyFrontmatter: 'date: "2037-05-08"',
      githubFrontmatter: '# A fictional date note\ndate: "2037-05-08"',
      titleIsTemplate: false,
      changes: [
        {
          id: 'frontmatter:date',
          label: 'date',
          kind: 'frontmatter',
          githubValue: '# A fictional date note',
          bodyValue: undefined,
          conflict: false,
        },
      ],
      importedFrontmatter: '# A fictional date note\ndate: "2037-05-08"',
    },
  ])(
    'reports $name as a GitHub edit',
    async ({
      baselineFrontmatter,
      bodyFrontmatter,
      githubFrontmatter,
      titleIsTemplate,
      changes,
      importedFrontmatter,
    }) => {
      const comparison = await compareArticlePublishImport({
        baselineContent: articleContent(baselineFrontmatter),
        bodyContent: articleContent(bodyFrontmatter),
        githubContent: articleContent(githubFrontmatter),
        format: 'markdown',
        fields,
        title: 'A fictional title',
        titleIsTemplate,
      })

      expect(comparisonState(comparison)).toEqual({
        changes,
        hasGithubChanges: true,
        hasBodyChanges: false,
        bodyChanges: [],
        canImport: true,
        unresolvedCount: 0,
        imports: [
          {
            frontmatter: importedFrontmatter,
            body: 'A fictional paragraph.',
            title: titleIsTemplate ? 'A fictional title' : undefined,
          },
        ],
      })
    },
  )

  it('ignores a date value change when its comments are unchanged', async () => {
    const baselineFrontmatter = 'date: "2037-05-06"'
    const bodyFrontmatter = 'date: "2037-05-07"'
    const githubFrontmatter = 'date: "2037-05-08"'
    const comparison = await compareArticlePublishImport({
      baselineContent: articleContent(baselineFrontmatter),
      bodyContent: articleContent(bodyFrontmatter),
      githubContent: articleContent(githubFrontmatter),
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
          frontmatter: githubFrontmatter,
          body: 'A fictional paragraph.',
          title: undefined,
        },
      ],
    })
  })

  it('does not show a shared GitHub date comment as an article-side change', async () => {
    const baselineFrontmatter = [
      'date: 2037-05-08',
      'summary: A shared summary',
    ].join('\n')
    const githubFrontmatter = [
      'date: 2037-05-08 # A fictional remote date note',
      'summary: A shared summary',
    ].join('\n')
    const comparison = await compareArticlePublishImport({
      baselineContent: articleContent(
        baselineFrontmatter,
        'A shared paragraph.',
      ),
      bodyContent: articleContent(githubFrontmatter, 'A shared paragraph.'),
      githubContent: articleContent(
        githubFrontmatter,
        'A GitHub-edited paragraph.',
      ),
      format: 'markdown',
      fields,
      title: 'A fictional title',
      titleIsTemplate: false,
    })

    expect(comparisonState(comparison)).toEqual({
      changes: [
        {
          id: 'body:0',
          label: '本文',
          kind: 'body',
          githubValue: 'A GitHub-edited paragraph.',
          bodyValue: 'A shared paragraph.',
          conflict: false,
        },
      ],
      hasGithubChanges: true,
      hasBodyChanges: false,
      bodyChanges: [],
      canImport: true,
      unresolvedCount: 0,
      imports: [
        {
          frontmatter: githubFrontmatter,
          body: 'A GitHub-edited paragraph.',
          title: undefined,
        },
      ],
    })
  })

  it('does not show a changed title when both sides have the same title', async () => {
    const baselineFrontmatter = 'title: "An earlier fictional title"'
    const currentFrontmatter = 'title: "A fictional title"'
    const comparison = await compareArticlePublishImport({
      baselineContent: articleContent(baselineFrontmatter),
      bodyContent: articleContent(currentFrontmatter),
      githubContent: articleContent(currentFrontmatter),
      format: 'markdown',
      fields,
      title: 'A fictional title',
      titleIsTemplate: true,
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
          frontmatter: 'title: {{ title }}',
          body: 'A fictional paragraph.',
          title: 'A fictional title',
        },
      ],
    })
  })

  it('does not show a shared view date change as an article-side change', async () => {
    const dateLine = 'date: 2037-05-08 # A fictional date note'
    const viewData = compareArticlePublish({
      body: 'A shared paragraph.',
      frontmatter: `title: A fictional title\n${dateLine}`,
      pathTemplate: 'posts/{date}-{slug}.md',
      response: {
        path: 'posts/2037-05-08-fictional-title.md',
        content: articleContent(
          `title: A fictional title\n${dateLine}`,
          'A shared paragraph.',
        ),
      },
      slug: 'fictional-title',
    })
    const githubContent = articleContent(
      `title: A fictional title\n${dateLine}`,
      'A shared paragraph.',
    )
    const comparison = await compareArticlePublishImport({
      baselineContent: articleContent(
        'title: A fictional title\ndate: 2037-05-06',
        'A shared paragraph.',
      ),
      bodyContent: viewData.content ?? '',
      githubContent,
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
          frontmatter: `title: A fictional title\n${dateLine}`,
          body: 'A shared paragraph.',
          title: undefined,
        },
      ],
    })
  })

  it('labels a conflicting trailing document comment as YAML', async () => {
    const baselineFrontmatter = 'summary: A shared summary\n# A shared note'
    const githubFrontmatter = 'summary: A shared summary\n# A GitHub note'
    const bodyFrontmatter = 'summary: A shared summary\n# An article note'
    const comparison = await compareArticlePublishImport({
      baselineContent: articleContent(baselineFrontmatter),
      bodyContent: articleContent(bodyFrontmatter),
      githubContent: articleContent(githubFrontmatter),
      format: 'markdown',
      fields,
      title: 'A fictional title',
      titleIsTemplate: false,
    })

    expect(
      comparisonState(comparison, [
        {},
        { 'frontmatter:document-comment': 'body' },
      ]),
    ).toEqual({
      changes: [
        {
          id: 'frontmatter:document-comment',
          label: 'YAML',
          kind: 'frontmatter',
          githubValue: '# A GitHub note',
          bodyValue: '# An article note',
          conflict: true,
        },
      ],
      hasGithubChanges: true,
      hasBodyChanges: true,
      bodyChanges: [
        {
          id: 'body:frontmatter:document-comment',
          label: 'YAML',
          kind: 'frontmatter',
          githubValue: '# A shared note',
          bodyValue: '# An article note',
          conflict: true,
        },
      ],
      canImport: false,
      unresolvedCount: 1,
      imports: [
        undefined,
        {
          frontmatter: 'summary: A shared summary\n# An article note',
          body: 'A fictional paragraph.',
          title: undefined,
        },
      ],
    })
  })

  it('keeps the shared trailing note after deleting the final field and importing the GitHub body', async () => {
    const frontmatter =
      'summary: A shared summary\nexcerpt: A shared excerpt\n# A shared note'
    const bodyFrontmatter = 'summary: A shared summary\n# A shared note'
    const githubBody = 'A GitHub-edited paragraph.'
    const comparison = await compareArticlePublishImport({
      baselineContent: articleContent(frontmatter, 'A shared paragraph.'),
      bodyContent: articleContent(bodyFrontmatter, 'A shared paragraph.'),
      githubContent: articleContent(frontmatter, githubBody),
      format: 'markdown',
      fields,
      title: 'A fictional title',
      titleIsTemplate: false,
    })

    expect(comparisonState(comparison)).toEqual({
      changes: [
        {
          id: 'body:0',
          label: '本文',
          kind: 'body',
          githubValue: githubBody,
          bodyValue: 'A shared paragraph.',
          conflict: false,
        },
      ],
      hasGithubChanges: true,
      hasBodyChanges: true,
      bodyChanges: [
        {
          id: 'body:frontmatter:excerpt',
          label: 'excerpt',
          kind: 'frontmatter',
          githubValue: 'A shared excerpt',
          bodyValue: undefined,
          conflict: false,
        },
      ],
      canImport: true,
      unresolvedCount: 0,
      imports: [
        {
          frontmatter: 'summary: A shared summary\n# A shared note',
          body: githubBody,
          title: undefined,
        },
      ],
    })
  })

  it('shows raw YAML spelling when distinct values render the same', async () => {
    const baselineFrontmatter = ['draft: "true"', 'published: "true"'].join(
      '\n',
    )
    const bodyFrontmatter = ['draft: "true"', 'published: true'].join('\n')
    const githubFrontmatter = ['draft: true', 'published: "false"'].join('\n')
    const comparison = await compareArticlePublishImport({
      baselineContent: articleContent(baselineFrontmatter),
      bodyContent: articleContent(bodyFrontmatter),
      githubContent: articleContent(githubFrontmatter),
      format: 'markdown',
      fields,
      title: 'A fictional title',
      titleIsTemplate: false,
    })

    expect(comparisonState(comparison)).toEqual({
      changes: [
        {
          id: 'frontmatter:draft',
          label: 'draft',
          kind: 'frontmatter',
          githubValue: 'true',
          bodyValue: '"true"',
          conflict: false,
        },
        {
          id: 'frontmatter:published',
          label: 'published',
          kind: 'frontmatter',
          githubValue: 'false',
          bodyValue: 'true',
          conflict: true,
        },
      ],
      hasGithubChanges: true,
      hasBodyChanges: true,
      bodyChanges: [
        {
          id: 'body:frontmatter:published',
          label: 'published',
          kind: 'frontmatter',
          githubValue: '"true"',
          bodyValue: 'true',
          conflict: true,
        },
      ],
      canImport: false,
      unresolvedCount: 1,
      imports: [undefined],
    })
  })

  it('keeps the GitHub date value when importing the article date comment', async () => {
    const comparison = await compareArticlePublishImport({
      baselineContent: articleContent('date: "2037-05-06" # A shared note'),
      bodyContent: articleContent('date: "2037-05-07" # A local note'),
      githubContent: articleContent('date: "2037-05-08" # A remote note'),
      format: 'markdown',
      fields,
      title: 'A fictional title',
      titleIsTemplate: false,
    })

    expect(
      comparisonState(comparison, [{}, { 'frontmatter:date': 'body' }]),
    ).toEqual({
      changes: [
        {
          id: 'frontmatter:date',
          label: 'date',
          kind: 'frontmatter',
          githubValue: '# A remote note',
          bodyValue: '# A local note',
          conflict: true,
        },
      ],
      hasGithubChanges: true,
      hasBodyChanges: true,
      bodyChanges: [
        {
          id: 'body:frontmatter:date',
          label: 'date',
          kind: 'frontmatter',
          githubValue: '# A shared note',
          bodyValue: '# A local note',
          conflict: true,
        },
      ],
      canImport: false,
      unresolvedCount: 1,
      imports: [
        undefined,
        {
          frontmatter: 'date: "2037-05-08" # A local note',
          body: 'A fictional paragraph.',
          title: undefined,
        },
      ],
    })
  })

  it('keeps the following GitHub field separated when importing a final date comment', async () => {
    const comparison = await compareArticlePublishImport({
      baselineContent: articleContent(
        'date: "2037-05-06" # A shared note\nsummary: A shared summary',
      ),
      bodyContent: articleContent(
        'summary: A shared summary\ndate: "2037-05-07" # A local note',
      ),
      githubContent: articleContent(
        'date: "2037-05-08" # A remote note\nsummary: A shared summary',
      ),
      format: 'markdown',
      fields,
      title: 'A fictional title',
      titleIsTemplate: false,
    })

    expect(comparison.buildImport({ 'frontmatter:date': 'body' })).toEqual({
      frontmatter:
        'date: "2037-05-08" # A local note\nsummary: A shared summary',
      body: 'A fictional paragraph.',
      title: undefined,
    })
  })

  it('keeps the selected body title comment in a title-template conflict', async () => {
    const comparison = await compareArticlePublishImport({
      baselineContent: articleContent(
        'title: "An earlier title" # A shared note',
      ),
      bodyContent: articleContent(
        'title: "A fictional body title" # A body note',
      ),
      githubContent: articleContent(
        'title: "A fictional GitHub title" # A GitHub note',
      ),
      format: 'markdown',
      fields,
      title: 'A fictional body title',
      titleIsTemplate: true,
    })
    expect(titleConflictImportState(comparison)).toEqual([
      [
        {
          id: 'title',
          label: 'タイトル',
          kind: 'title',
          githubValue: 'A fictional GitHub title\n# A GitHub note',
          bodyValue: 'A fictional body title\n# A body note',
          conflict: true,
        },
      ],
      [
        {
          id: 'body:title',
          label: 'タイトル',
          kind: 'title',
          githubValue: 'An earlier title\n# A shared note',
          bodyValue: 'A fictional body title\n# A body note',
          conflict: true,
        },
      ],
      false,
      {
        frontmatter: 'title: {{ title }} # A body note',
        body: 'A fictional paragraph.',
        title: undefined,
      },
      'title: "A fictional body title" # A body note',
    ])
  })

  it('shows a comment added to a frontmatter list item', async () => {
    const baselineFrontmatter = 'tags:\n  - shared-tag'
    const githubFrontmatter = 'tags:\n  - shared-tag # A fictional item note'
    const comparison = await compareArticlePublishImport({
      baselineContent: articleContent(baselineFrontmatter),
      bodyContent: articleContent(baselineFrontmatter),
      githubContent: articleContent(githubFrontmatter),
      format: 'markdown',
      fields,
      title: 'A fictional title',
      titleIsTemplate: false,
    })

    expect(comparisonState(comparison)).toEqual({
      changes: [
        {
          id: 'frontmatter:tags',
          label: 'tags',
          kind: 'frontmatter',
          githubValue: '[\n  "shared-tag"\n]\n# A fictional item note',
          bodyValue: '[\n  "shared-tag"\n]',
          conflict: false,
        },
      ],
      hasGithubChanges: true,
      hasBodyChanges: false,
      bodyChanges: [],
      canImport: true,
      unresolvedCount: 0,
      imports: [
        {
          frontmatter: githubFrontmatter,
          body: 'A fictional paragraph.',
          title: undefined,
        },
      ],
    })
  })

  it.each([
    {
      name: 'a flow-style top-level map',
      baselineFrontmatter: '{summary: "A shared summary"}',
      bodyFrontmatter: '{summary: "A local summary"}',
      githubFrontmatter: '{summary: "A remote summary"}',
    },
    {
      name: 'a YAML anchor and alias',
      baselineFrontmatter:
        'summary: &shared "A shared summary"\ndetails: *shared',
      bodyFrontmatter: 'summary: &local "A local summary"\ndetails: *local',
      githubFrontmatter:
        'summary: &remote "A remote summary"\ndetails: *remote',
    },
  ])(
    'treats $name as one selectable YAML change',
    async ({ baselineFrontmatter, bodyFrontmatter, githubFrontmatter }) => {
      const comparison = await compareArticlePublishImport({
        baselineContent: articleContent(baselineFrontmatter),
        bodyContent: articleContent(bodyFrontmatter),
        githubContent: articleContent(githubFrontmatter),
        format: 'markdown',
        fields,
        title: 'A fictional title',
        titleIsTemplate: false,
      })

      expect(
        comparisonState(comparison, [{}, { 'frontmatter:*': 'body' }]),
      ).toEqual({
        changes: [
          {
            id: 'frontmatter:*',
            label: 'YAML',
            kind: 'frontmatter',
            githubValue: githubFrontmatter,
            bodyValue: bodyFrontmatter,
            conflict: true,
          },
        ],
        hasGithubChanges: true,
        hasBodyChanges: true,
        bodyChanges: [
          {
            id: 'body:frontmatter:*',
            label: 'YAML',
            kind: 'frontmatter',
            githubValue: baselineFrontmatter,
            bodyValue: bodyFrontmatter,
            conflict: true,
          },
        ],
        canImport: false,
        unresolvedCount: 1,
        imports: [
          undefined,
          {
            frontmatter: bodyFrontmatter,
            body: 'A fictional paragraph.',
            title: undefined,
          },
        ],
      })
    },
  )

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
