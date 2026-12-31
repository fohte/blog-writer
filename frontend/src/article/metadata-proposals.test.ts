import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'

import { listPendingArticleMetadataProposals } from '#article/metadata-proposals'
import {
  listPendingSlugProposals,
  settleSlugProposal,
} from '#article/slug-proposals'

function writeProposal(
  doc: Y.Doc,
  mapName: 'titleProposals' | 'slugProposals',
  id: string,
  fields: Record<string, unknown>,
) {
  doc.getMap(mapName).set(id, new Y.Map(Object.entries(fields)))
}

const pending = {
  status: 'pending',
  note: 'A reason.',
  createdAt: '2026-12-01T00:00:00.000Z',
}

describe('article metadata proposals', () => {
  it('groups paired proposals before slug-only proposals and hides unchanged values', () => {
    const doc = new Y.Doc()
    writeProposal(doc, 'titleProposals', 'pair', {
      ...pending,
      original: 'Old title',
      replacement: 'New title',
    })
    writeProposal(doc, 'slugProposals', 'pair', {
      ...pending,
      original: '',
      replacement: 'new-slug',
    })
    writeProposal(doc, 'titleProposals', 'title-only', {
      ...pending,
      createdAt: '2026-12-02T00:00:00.000Z',
      original: 'Old title',
      replacement: 'Other title',
    })
    writeProposal(doc, 'slugProposals', 'slug-only', {
      ...pending,
      createdAt: '2026-12-03T00:00:00.000Z',
      original: '',
      replacement: 'other-slug',
    })
    writeProposal(doc, 'titleProposals', 'same-title', {
      ...pending,
      original: 'Old title',
      replacement: 'Current title',
    })
    writeProposal(doc, 'slugProposals', 'same-slug', {
      ...pending,
      original: '',
      replacement: 'current-slug',
    })

    expect(
      listPendingArticleMetadataProposals(doc, 'Current title', 'current-slug'),
    ).toEqual([
      {
        id: 'title-only',
        note: 'A reason.',
        title: {
          id: 'title-only',
          original: 'Old title',
          replacement: 'Other title',
          note: 'A reason.',
        },
      },
      {
        id: 'pair',
        note: 'A reason.',
        title: {
          id: 'pair',
          original: 'Old title',
          replacement: 'New title',
          note: 'A reason.',
        },
        slug: {
          id: 'pair',
          original: '',
          replacement: 'new-slug',
          note: 'A reason.',
        },
      },
      {
        id: 'slug-only',
        note: 'A reason.',
        slug: {
          id: 'slug-only',
          original: '',
          replacement: 'other-slug',
          note: 'A reason.',
        },
      },
    ])
  })

  it('shows paired title proposals without their slug and excludes slug-only proposals for published articles', () => {
    const doc = new Y.Doc()
    writeProposal(doc, 'titleProposals', 'paired', {
      ...pending,
      original: 'Old title',
      replacement: 'New title',
    })
    writeProposal(doc, 'slugProposals', 'paired', {
      ...pending,
      original: 'old-slug',
      replacement: 'new-slug',
    })
    writeProposal(doc, 'slugProposals', 'slug-only', {
      ...pending,
      original: 'old-slug',
      replacement: 'other-slug',
    })

    expect(
      listPendingArticleMetadataProposals(doc, 'Old title', 'old-slug', true),
    ).toEqual([
      {
        id: 'paired',
        note: 'A reason.',
        title: {
          id: 'paired',
          original: 'Old title',
          replacement: 'New title',
          note: 'A reason.',
        },
      },
    ])
  })

  it.each([
    {
      name: 'keeps the slug when the paired title was already accepted',
      titleStatus: 'accepted',
      slugStatus: 'pending',
      title: 'Old title',
      slug: 'old-slug',
      expected: [
        {
          id: 'pair',
          note: 'A reason.',
          slug: {
            id: 'pair',
            original: 'old-slug',
            replacement: 'new-slug',
            note: 'A reason.',
          },
        },
      ],
    },
    {
      name: 'keeps the title when the paired slug was already rejected',
      titleStatus: 'pending',
      slugStatus: 'rejected',
      title: 'Old title',
      slug: 'old-slug',
      expected: [
        {
          id: 'pair',
          note: 'A reason.',
          title: {
            id: 'pair',
            original: 'Old title',
            replacement: 'New title',
            note: 'A reason.',
          },
        },
      ],
    },
    {
      name: 'keeps the slug when the paired title matches the current value',
      titleStatus: 'pending',
      slugStatus: 'pending',
      title: 'New title',
      slug: 'old-slug',
      expected: [
        {
          id: 'pair',
          note: 'A reason.',
          slug: {
            id: 'pair',
            original: 'old-slug',
            replacement: 'new-slug',
            note: 'A reason.',
          },
        },
      ],
    },
    {
      name: 'keeps the title when the paired slug matches the current value',
      titleStatus: 'pending',
      slugStatus: 'pending',
      title: 'Old title',
      slug: 'new-slug',
      expected: [
        {
          id: 'pair',
          note: 'A reason.',
          title: {
            id: 'pair',
            original: 'Old title',
            replacement: 'New title',
            note: 'A reason.',
          },
        },
      ],
    },
  ])('$name', ({ titleStatus, slugStatus, title, slug, expected }) => {
    const doc = new Y.Doc()
    writeProposal(doc, 'titleProposals', 'pair', {
      ...pending,
      status: titleStatus,
      original: 'Old title',
      replacement: 'New title',
    })
    writeProposal(doc, 'slugProposals', 'pair', {
      ...pending,
      status: slugStatus,
      original: 'old-slug',
      replacement: 'new-slug',
    })

    expect(listPendingArticleMetadataProposals(doc, title, slug)).toEqual(
      expected,
    )
  })

  it.each([
    {
      name: 'accepting one rejects the other pending slugs',
      status: 'accepted' as const,
      expected: { older: 'rejected', newer: 'accepted' },
    },
    {
      name: 'rejecting one leaves the other pending',
      status: 'rejected' as const,
      expected: { older: 'pending', newer: 'rejected' },
    },
  ])('$name', ({ status, expected }) => {
    const doc = new Y.Doc()
    for (const id of ['older', 'newer']) {
      writeProposal(doc, 'slugProposals', id, {
        ...pending,
        original: '',
        replacement: `${id}-slug`,
      })
    }

    settleSlugProposal(doc, 'newer', status)

    expect(
      Object.fromEntries(
        [...doc.getMap<Y.Map<unknown>>('slugProposals')].map(([id, data]) => [
          id,
          data.get('status'),
        ]),
      ),
    ).toEqual(expected)
  })

  it('lists only well-formed pending slugs newest first', () => {
    const doc = new Y.Doc()
    writeProposal(doc, 'slugProposals', 'older', {
      ...pending,
      original: '',
      replacement: 'older-slug',
    })
    writeProposal(doc, 'slugProposals', 'newer', {
      ...pending,
      createdAt: '2026-12-02T00:00:00.000Z',
      original: '',
      replacement: 'newer-slug',
    })
    writeProposal(doc, 'slugProposals', 'bad-original', {
      ...pending,
      original: undefined,
      replacement: 'bad-original-slug',
    })
    writeProposal(doc, 'slugProposals', 'bad-date', {
      ...pending,
      createdAt: 'December 3, 2026',
      original: '',
      replacement: 'bad-date-slug',
    })
    writeProposal(doc, 'slugProposals', 'settled', {
      ...pending,
      status: 'accepted',
      original: '',
      replacement: 'settled-slug',
    })

    expect(listPendingSlugProposals(doc)).toEqual([
      {
        id: 'newer',
        original: '',
        replacement: 'newer-slug',
        note: 'A reason.',
      },
      {
        id: 'older',
        original: '',
        replacement: 'older-slug',
        note: 'A reason.',
      },
    ])
  })
})
