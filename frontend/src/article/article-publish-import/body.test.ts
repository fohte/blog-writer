import { describe, expect, it } from 'vitest'

import { compareArticlePublishBodies } from '#article/article-publish-import/body'

function blocks(values: string[]): string {
  return values.join('\n\n')
}

describe('compareArticlePublishBodies', () => {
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

    expect(comparison.buildBody({})).toBe(
      blocks([
        'A remote inserted block.',
        'A fictional first block.',
        'An article edited block.',
        'A fictional third block.',
      ]),
    )
    expect(comparison.changes.map(({ conflict }) => conflict)).toEqual([
      false,
      false,
    ])
    expect(
      comparison.changes.map(({ githubValue, bodyValue }) => [
        githubValue,
        bodyValue,
      ]),
    ).toEqual([
      ['A remote inserted block.', ''],
      ['消しました', 'A fictional fourth block.'],
    ])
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

    expect(comparison.buildBody({})).toBe(
      blocks([
        'A fictional first block.',
        'An article edited block.',
        'A fictional third block.',
        'A remote appended block.',
      ]),
    )
    expect(comparison.changes.map(({ conflict }) => conflict)).toEqual([false])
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

    expect(comparison.buildBody({})).toBe(
      blocks([
        'An article edited block.',
        'A fictional third block.',
        'A fictional first block.',
      ]),
    )
    expect(comparison.changes.map(({ conflict }) => conflict)).toEqual([
      false,
      false,
    ])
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

    expect(comparison.changes).toEqual([
      {
        id: 'body:0',
        label: '本文',
        kind: 'body',
        githubValue: 'A remote edited block.',
        bodyValue: 'An article edited block.',
        conflict: true,
      },
    ])
    expect(comparison.bodyChanges).toEqual([
      {
        id: 'body:content:0',
        label: '本文',
        kind: 'body',
        githubValue: 'A fictional second block.',
        bodyValue: 'An article edited block.',
        conflict: true,
      },
    ])
    expect(comparison.buildBody({})).toBe(
      blocks([
        'A fictional first block.',
        'A remote edited block.',
        'A fictional third block.',
      ]),
    )
    expect(comparison.buildBody({ 'body:0': 'body' })).toBe(
      blocks([
        'A fictional first block.',
        'An article edited block.',
        'A fictional third block.',
      ]),
    )
    expect(comparison.buildBody({ 'body:0': 'github' })).toBe(
      blocks([
        'A fictional first block.',
        'A remote edited block.',
        'A fictional third block.',
      ]),
    )
  })
})
