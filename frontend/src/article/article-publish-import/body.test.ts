import { describe, expect, it } from 'vitest'

import { compareArticlePublishBodies } from '#article/article-publish-import/body'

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
