import { describe, expect, it } from 'vitest'

import { compareArticlePublishBodies } from '#article/article-publish-import/body'
import { exportArticleBody } from '#article/export'

function blocks(values: string[]): string {
  return values.join('\n\n')
}

function bodyComparisonState(
  comparison: Awaited<ReturnType<typeof compareArticlePublishBodies>>,
  choices: Record<string, 'github' | 'body' | undefined>[] = [{}],
) {
  return {
    bodies: choices.map((choice) => comparison.buildBody(choice)),
    changes: comparison.changes,
    bodyChanges: comparison.bodyChanges,
  }
}

describe('compareArticlePublishBodies', () => {
  it('keeps the article spelling for unchanged MDX blocks', async () => {
    const body = [
      'A retained paragraph with a <br> break and an {x} expression.',
      '',
      '* a fictional list item',
    ].join('\n')
    const githubBody = await exportArticleBody(body, 'mdx').match(
      (value) => value,
      (error) => {
        throw error
      },
    )
    const comparison = await compareArticlePublishBodies({
      baselineBody: body,
      body,
      format: 'mdx',
      githubBody,
    })

    expect(bodyComparisonState(comparison)).toEqual({
      bodies: [body],
      changes: [],
      bodyChanges: [],
    })
  })

  it('keeps the article spelling beside a body-only edit', async () => {
    const paragraph =
      'A fictional paragraph with a <br> break and an {x} expression.'
    const baselineBody = [
      paragraph,
      '',
      'A fictional original paragraph.',
    ].join('\n')
    const body = [paragraph, '', 'An article-edited fictional paragraph.'].join(
      '\n',
    )
    const githubBody = await exportArticleBody(baselineBody, 'mdx').match(
      (value) => value,
      (error) => {
        throw error
      },
    )
    const comparison = await compareArticlePublishBodies({
      baselineBody,
      body,
      format: 'mdx',
      githubBody,
    })

    expect(bodyComparisonState(comparison)).toEqual({
      bodies: [body],
      changes: [],
      bodyChanges: [
        {
          id: 'body:content:0',
          label: '本文',
          kind: 'body',
          githubValue: 'A fictional original paragraph.',
          bodyValue: 'An article-edited fictional paragraph.',
          conflict: false,
        },
      ],
    })
  })

  it('omits an article change when both sides have the same edited blocks', async () => {
    const baselineBody = blocks([
      'A fictional first paragraph.',
      'A fictional second paragraph.',
      'A fictional third paragraph.',
    ])
    const sharedEditBody = blocks([
      'An edited fictional first paragraph.',
      'An edited fictional second paragraph.',
      'A fictional third paragraph.',
    ])
    const comparison = await compareArticlePublishBodies({
      baselineBody,
      body: sharedEditBody,
      format: 'markdown',
      githubBody: sharedEditBody,
    })

    expect(bodyComparisonState(comparison)).toEqual({
      bodies: [sharedEditBody],
      changes: [],
      bodyChanges: [],
    })
  })

  it.each([
    {
      name: 'a GitHub edit precedes an article-retained block',
      baselineBody: blocks([
        'A fictional first paragraph.',
        'A fictional second paragraph.',
      ]),
      body: 'A fictional second paragraph.',
      githubBody: blocks([
        'A GitHub-edited first paragraph.',
        'A fictional second paragraph.',
      ]),
      expectedBody: blocks([
        'A GitHub-edited first paragraph.',
        'A fictional second paragraph.',
      ]),
    },
    {
      name: 'a GitHub replacement keeps its paragraph boundary',
      baselineBody: '## A fictional heading.\nA fictional paragraph.',
      body: '## A fictional heading.\nA fictional paragraph.',
      githubBody: 'A GitHub lead paragraph.\n\nA fictional paragraph.',
      expectedBody: 'A GitHub lead paragraph.\n\nA fictional paragraph.',
    },
    {
      name: 'a body insertion keeps spacing before an unchanged block',
      baselineBody: '## A fictional heading.\nA fictional paragraph.',
      body: [
        '## A fictional heading.',
        '',
        'An article-only paragraph.',
        '',
        'A fictional paragraph.',
      ].join('\n'),
      githubBody: [
        '## A fictional heading.',
        'A fictional paragraph.',
        '',
        'A GitHub-appended paragraph.',
      ].join('\n'),
      expectedBody: [
        '## A fictional heading.',
        '',
        'An article-only paragraph.',
        '',
        'A fictional paragraph.',
        '',
        'A GitHub-appended paragraph.',
      ].join('\n'),
    },
    {
      name: 'a body-only boundary change survives a neighboring GitHub edit',
      baselineBody: [
        '## A fictional heading.',
        'A fictional first paragraph.',
        '',
        'A fictional second paragraph.',
      ].join('\n'),
      body: [
        '## A fictional heading.',
        '',
        'A fictional first paragraph.',
        '',
        'A fictional second paragraph.',
      ].join('\n'),
      githubBody: [
        '## A fictional heading.',
        'A fictional first paragraph.',
        '',
        'A GitHub-edited second paragraph.',
      ].join('\n'),
      expectedBody: [
        '## A fictional heading.',
        '',
        'A fictional first paragraph.',
        '',
        'A GitHub-edited second paragraph.',
      ].join('\n'),
    },
    {
      name: 'an article summary keeps a blank line before a retained list',
      baselineBody: 'A fictional introduction.\n- a fictional list item',
      body: [
        'A fictional introduction.',
        '',
        'An article-only summary.',
        '',
        '- a fictional list item',
      ].join('\n'),
      githubBody: 'A GitHub-edited introduction.\n- a fictional list item',
      expectedBody: [
        'A GitHub-edited introduction.',
        '',
        'An article-only summary.',
        '',
        '- a fictional list item',
      ].join('\n'),
    },
    {
      name: 'an article paragraph keeps a blank line before a retained heading',
      baselineBody: '- a fictional list item\n## A fictional next heading',
      body: [
        '- a fictional list item',
        '',
        'An article-only next paragraph.',
      ].join('\n'),
      githubBody:
        '- a GitHub-edited fictional list item\n## A fictional next heading',
      expectedBody: [
        '- a GitHub-edited fictional list item',
        '',
        'An article-only next paragraph.',
      ].join('\n'),
    },
    {
      name: 'a GitHub-only blank line survives an article list edit',
      baselineBody: '## A fictional heading\n- A fictional item',
      body: '## A fictional heading\n- An edited fictional item',
      githubBody: '## A fictional heading\n\n- A fictional item',
      expectedBody: '## A fictional heading\n\n- An edited fictional item',
    },
    {
      name: 'an article summary stays separate after a rewritten introduction',
      baselineBody: 'A fictional intro.\n- a fictional item',
      githubBody: 'A rewritten fictional intro.\n- a fictional item',
      body: 'A fictional intro.\n\nA fictional summary.',
      expectedBody: 'A rewritten fictional intro.\n\nA fictional summary.',
    },
    {
      name: 'an article paragraph stays separate after a rewritten list',
      baselineBody: '- a fictional item\n## A fictional next heading',
      githubBody: '- a rewritten fictional item\n## A fictional next heading',
      body: '- a fictional item\n\nA fictional next paragraph.',
      expectedBody:
        '- a rewritten fictional item\n\nA fictional next paragraph.',
    },
    {
      name: 'a table stays separate when the article removes its blank line',
      baselineBody: [
        '- a fictional first item',
        '- a fictional second item',
        '',
        '## A fictional heading',
      ].join('\n'),
      githubBody: [
        '- a fictional first item',
        '- a fictional second item',
        '',
        '| A fictional column |',
        '| --- |',
        '| A fictional value |',
      ].join('\n'),
      body: [
        '- a fictional first item',
        '- a fictional second item',
        '## A fictional heading',
      ].join('\n'),
      expectedBody: [
        '- a fictional first item',
        '- a fictional second item',
        '',
        '| A fictional column |',
        '| --- |',
        '| A fictional value |',
      ].join('\n'),
    },
    {
      name: 'a changed paragraph keeps its blank line after a GitHub spacing edit',
      baselineBody: '## A fictional heading\n\nA fictional paragraph.',
      githubBody: '## A fictional heading\nA fictional paragraph.',
      body: '## A fictional heading\n\nA rewritten fictional paragraph.',
      expectedBody:
        '## A fictional heading\n\nA rewritten fictional paragraph.',
    },
    {
      name: 'a GitHub paragraph edit keeps its blank line after an article spacing edit',
      baselineBody: '## A fictional heading\n\nA fictional paragraph.',
      githubBody: '## A fictional heading\n\nA rewritten fictional paragraph.',
      body: '## A fictional heading\nA fictional paragraph.',
      expectedBody:
        '## A fictional heading\n\nA rewritten fictional paragraph.',
    },
    {
      name: 'an article summary stays separate after a GitHub spacing edit',
      baselineBody: [
        'A fictional intro.',
        '',
        '```text',
        'A fictional sample.',
        '```',
      ].join('\n'),
      githubBody: [
        'A fictional intro.',
        '```text',
        'A fictional sample.',
        '```',
      ].join('\n'),
      body: 'A fictional intro.\n\nA fictional summary.',
      expectedBody: 'A fictional intro.\n\nA fictional summary.',
    },
    {
      name: 'an article-only blank line survives a GitHub list edit',
      baselineBody: '## A fictional heading\n- A fictional item',
      body: '## A fictional heading\n\n- A fictional item',
      githubBody: '## A fictional heading\n- A GitHub-edited fictional item',
      expectedBody:
        '## A fictional heading\n\n- A GitHub-edited fictional item',
    },
    {
      name: 'an inserted summary keeps blank lines beside a code fence',
      baselineBody: [
        'A fictional introduction.',
        '',
        '```text',
        'A fictional code sample.',
        '```',
      ].join('\n'),
      body: [
        'A fictional introduction.',
        '',
        'An article-only summary.',
        '',
        '```text',
        'A fictional code sample.',
        '```',
      ].join('\n'),
      githubBody: [
        'A fictional introduction.',
        '```text',
        'A fictional code sample.',
        '```',
      ].join('\n'),
      expectedBody: [
        'A fictional introduction.',
        '',
        'An article-only summary.',
        '',
        '```text',
        'A fictional code sample.',
        '```',
      ].join('\n'),
    },
  ])('keeps source spacing for $name', async (example) => {
    const comparison = await compareArticlePublishBodies({
      baselineBody: example.baselineBody,
      body: example.body,
      format: 'markdown',
      githubBody: example.githubBody,
    })

    expect(comparison.buildBody({})).toEqual(example.expectedBody)
  })

  it('keeps paragraph spacing when independent edits follow a heading', async () => {
    const comparison = await compareArticlePublishBodies({
      baselineBody:
        '## A fictional heading.\nA fictional first paragraph.\n\nA fictional second paragraph.',
      body: '## A fictional heading.\nA fictional first paragraph.\n\nAn article-edited second paragraph.',
      format: 'markdown',
      githubBody:
        '## A fictional heading.\nA GitHub-edited first paragraph.\n\nA fictional second paragraph.',
    })

    expect(bodyComparisonState(comparison)).toEqual({
      bodies: [
        '## A fictional heading.\nA GitHub-edited first paragraph.\n\nAn article-edited second paragraph.',
      ],
      changes: [
        {
          id: 'body:0',
          label: '本文',
          kind: 'body',
          githubValue: 'A GitHub-edited first paragraph.',
          bodyValue: 'A fictional first paragraph.',
          conflict: false,
        },
      ],
      bodyChanges: [
        {
          id: 'body:content:0',
          label: '本文',
          kind: 'body',
          githubValue: 'A fictional second paragraph.',
          bodyValue: 'An article-edited second paragraph.',
          conflict: false,
        },
      ],
    })
  })

  it('merges a remote insertion and deletion with an article edit', async () => {
    const comparison = await compareArticlePublishBodies({
      baselineBody: blocks([
        'A fictional first block.',
        'A fictional second block.',
        'A fictional third block.',
        'A fictional fourth block.',
      ]),
      body: blocks([
        'A fictional first block.',
        'An article edited block.',
        'A fictional third block.',
        'A fictional fourth block.',
      ]),
      format: 'markdown',
      githubBody: blocks([
        'A remote inserted block.',
        'A fictional first block.',
        'A fictional second block.',
        'A fictional third block.',
      ]),
    })

    expect(bodyComparisonState(comparison)).toEqual({
      bodies: [
        blocks([
          'A remote inserted block.',
          'A fictional first block.',
          'An article edited block.',
          'A fictional third block.',
        ]),
      ],
      changes: [
        {
          id: 'body:0',
          label: '本文',
          kind: 'body',
          githubValue: 'A remote inserted block.',
          bodyValue: '',
          conflict: false,
        },
        {
          id: 'body:1',
          label: '本文',
          kind: 'body',
          githubValue: undefined,
          bodyValue: 'A fictional fourth block.',
          conflict: false,
        },
      ],
      bodyChanges: [
        {
          id: 'body:content:0',
          label: '本文',
          kind: 'body',
          githubValue: 'A fictional second block.',
          bodyValue: 'An article edited block.',
          conflict: false,
        },
      ],
    })
  })

  it('merges a remote append with an article edit without duplicating blocks', async () => {
    const comparison = await compareArticlePublishBodies({
      baselineBody: blocks([
        'A fictional first block.',
        'A fictional second block.',
        'A fictional third block.',
      ]),
      body: blocks([
        'A fictional first block.',
        'An article edited block.',
        'A fictional third block.',
      ]),
      format: 'markdown',
      githubBody: blocks([
        'A fictional first block.',
        'A fictional second block.',
        'A fictional third block.',
        'A remote appended block.',
      ]),
    })

    expect(bodyComparisonState(comparison)).toEqual({
      bodies: [
        blocks([
          'A fictional first block.',
          'An article edited block.',
          'A fictional third block.',
          'A remote appended block.',
        ]),
      ],
      changes: [
        {
          id: 'body:0',
          label: '本文',
          kind: 'body',
          githubValue: 'A remote appended block.',
          bodyValue: '',
          conflict: false,
        },
      ],
      bodyChanges: [
        {
          id: 'body:content:0',
          label: '本文',
          kind: 'body',
          githubValue: 'A fictional second block.',
          bodyValue: 'An article edited block.',
          conflict: false,
        },
      ],
    })
  })

  it('keeps a one-sided remote move with an unrelated article edit', async () => {
    const comparison = await compareArticlePublishBodies({
      baselineBody: blocks([
        'A fictional first block.',
        'A fictional second block.',
        'A fictional third block.',
      ]),
      body: blocks([
        'A fictional first block.',
        'An article edited block.',
        'A fictional third block.',
      ]),
      format: 'markdown',
      githubBody: blocks([
        'A fictional second block.',
        'A fictional third block.',
        'A fictional first block.',
      ]),
    })

    expect(bodyComparisonState(comparison)).toEqual({
      bodies: [
        blocks([
          'An article edited block.',
          'A fictional third block.',
          'A fictional first block.',
        ]),
      ],
      changes: [
        {
          id: 'body:0',
          label: '本文',
          kind: 'body',
          githubValue: undefined,
          bodyValue: 'A fictional first block.',
          conflict: false,
        },
        {
          id: 'body:1',
          label: '本文',
          kind: 'body',
          githubValue: 'A fictional first block.',
          bodyValue: '',
          conflict: false,
        },
      ],
      bodyChanges: [
        {
          id: 'body:content:0',
          label: '本文',
          kind: 'body',
          githubValue: 'A fictional second block.',
          bodyValue: 'An article edited block.',
          conflict: false,
        },
      ],
    })
  })

  it('keeps nonadjacent imported blocks separated by an empty line', async () => {
    const baselineBody = '## A fictional heading.\nA fictional paragraph.'
    const body = [
      '## A fictional heading.',
      '',
      'An article-only paragraph.',
      '',
      'A fictional paragraph.',
    ].join('\n')
    const githubBody = [
      '## A fictional heading.',
      'A fictional paragraph.',
      '',
      'A remote appended paragraph.',
    ].join('\n')
    const comparison = await compareArticlePublishBodies({
      baselineBody,
      body,
      format: 'markdown',
      githubBody,
    })

    expect(bodyComparisonState(comparison)).toEqual({
      bodies: [
        [
          '## A fictional heading.',
          '',
          'An article-only paragraph.',
          '',
          'A fictional paragraph.',
          '',
          'A remote appended paragraph.',
        ].join('\n'),
      ],
      changes: [
        {
          id: 'body:0',
          label: '本文',
          kind: 'body',
          githubValue: 'A remote appended paragraph.',
          bodyValue: '',
          conflict: false,
        },
      ],
      bodyChanges: [
        {
          id: 'body:content:0',
          label: '本文',
          kind: 'body',
          githubValue: '',
          bodyValue: 'An article-only paragraph.',
          conflict: false,
        },
      ],
    })
  })

  it('keeps the remote edit when the article changes another block in a run', async () => {
    const baselineBody = blocks([
      'A fictional first block.',
      'A fictional second block.',
      'A fictional third block.',
      'A fictional fourth block.',
    ])
    const body = blocks([
      'A fictional first block.',
      'A fictional second block.',
      'An article-edited third block.',
      'A fictional fourth block.',
    ])
    const githubBody = blocks([
      'A fictional first block.',
      'A remote-edited second block.',
      'A remote-edited third block.',
      'A fictional fourth block.',
    ])
    const comparison = await compareArticlePublishBodies({
      baselineBody,
      body,
      format: 'markdown',
      githubBody,
    })

    expect(
      bodyComparisonState(comparison, [
        {},
        { 'body:1': 'body' },
        { 'body:1': 'github' },
      ]),
    ).toEqual({
      bodies: [
        blocks([
          'A fictional first block.',
          'A remote-edited second block.',
          'A remote-edited third block.',
          'A fictional fourth block.',
        ]),
        blocks([
          'A fictional first block.',
          'A remote-edited second block.',
          'An article-edited third block.',
          'A fictional fourth block.',
        ]),
        blocks([
          'A fictional first block.',
          'A remote-edited second block.',
          'A remote-edited third block.',
          'A fictional fourth block.',
        ]),
      ],
      changes: [
        {
          id: 'body:0',
          label: '本文',
          kind: 'body',
          githubValue: 'A remote-edited second block.',
          bodyValue: 'A fictional second block.',
          conflict: false,
        },
        {
          id: 'body:1',
          label: '本文',
          kind: 'body',
          githubValue: 'A remote-edited third block.',
          bodyValue: 'An article-edited third block.',
          conflict: true,
        },
      ],
      bodyChanges: [
        {
          id: 'body:content:0',
          label: '本文',
          kind: 'body',
          githubValue: 'A fictional third block.',
          bodyValue: 'An article-edited third block.',
          conflict: true,
        },
      ],
    })
  })

  it('keeps an unanchored replacement run together when block positions are ambiguous', async () => {
    const comparison = await compareArticlePublishBodies({
      baselineBody: blocks([
        'A fictional first block.',
        'A fictional second block.',
      ]),
      body: blocks(['A fictional first block.', 'An article-edited block.']),
      format: 'markdown',
      githubBody: blocks(['A remote-edited block.', 'A remote-added block.']),
    })

    expect(
      bodyComparisonState(comparison, [
        {},
        { 'body:0': 'body' },
        { 'body:0': 'github' },
      ]),
    ).toEqual({
      bodies: [
        blocks(['A remote-edited block.', 'A remote-added block.']),
        blocks(['A fictional first block.', 'An article-edited block.']),
        blocks(['A remote-edited block.', 'A remote-added block.']),
      ],
      changes: [
        {
          id: 'body:0',
          label: '本文',
          kind: 'body',
          githubValue: blocks([
            'A remote-edited block.',
            'A remote-added block.',
          ]),
          bodyValue: blocks([
            'A fictional first block.',
            'An article-edited block.',
          ]),
          conflict: true,
        },
      ],
      bodyChanges: [
        {
          id: 'body:content:0',
          label: '本文',
          kind: 'body',
          githubValue: blocks([
            'A fictional first block.',
            'A fictional second block.',
          ]),
          bodyValue: blocks([
            'A fictional first block.',
            'An article-edited block.',
          ]),
          conflict: true,
        },
      ],
    })
  })

  it('requires a choice only when both sides edit the same block differently', async () => {
    const comparison = await compareArticlePublishBodies({
      baselineBody: blocks([
        'A fictional first block.',
        'A fictional second block.',
        'A fictional third block.',
      ]),
      body: blocks([
        'A fictional first block.',
        'An article edited block.',
        'A fictional third block.',
      ]),
      format: 'markdown',
      githubBody: blocks([
        'A fictional first block.',
        'A remote edited block.',
        'A fictional third block.',
      ]),
    })

    expect(
      bodyComparisonState(comparison, [
        {},
        { 'body:0': 'body' },
        { 'body:0': 'github' },
      ]),
    ).toEqual({
      bodies: [
        blocks([
          'A fictional first block.',
          'A remote edited block.',
          'A fictional third block.',
        ]),
        blocks([
          'A fictional first block.',
          'An article edited block.',
          'A fictional third block.',
        ]),
        blocks([
          'A fictional first block.',
          'A remote edited block.',
          'A fictional third block.',
        ]),
      ],
      changes: [
        {
          id: 'body:0',
          label: '本文',
          kind: 'body',
          githubValue: 'A remote edited block.',
          bodyValue: 'An article edited block.',
          conflict: true,
        },
      ],
      bodyChanges: [
        {
          id: 'body:content:0',
          label: '本文',
          kind: 'body',
          githubValue: 'A fictional second block.',
          bodyValue: 'An article edited block.',
          conflict: true,
        },
      ],
    })
  })
})
