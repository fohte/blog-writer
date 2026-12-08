import type { Meta, StoryObj } from '@storybook/react-vite'
import { useEffect, useMemo } from 'react'
import * as Y from 'yjs'

import { setBody } from '#article/body'
import { UnapplicableProposalsNotice } from '#components/unapplicable-proposals-notice'

function createDoc(proposalCount: number, emptyNote: boolean) {
  const doc = new Y.Doc()
  const body = 'The opening is different. The closing is different.'
  setBody(doc, body)
  const ranges = [
    { from: body.indexOf('opening'), original: 'beginning' },
    { from: body.indexOf('closing'), original: 'ending' },
  ]
  for (const [index, range] of ranges.slice(0, proposalCount).entries()) {
    const proposal = new Y.Map<unknown>()
    proposal.set(
      'from',
      Y.relativePositionToJSON(
        Y.createRelativePositionFromTypeIndex(
          doc.getText('body'),
          range.from,
          1,
        ),
      ),
    )
    proposal.set(
      'to',
      Y.relativePositionToJSON(
        Y.createRelativePositionFromTypeIndex(
          doc.getText('body'),
          range.from + range.original.length,
          -1,
        ),
      ),
    )
    proposal.set('original', range.original)
    proposal.set('replacement', 'A revised phrase')
    proposal.set(
      'note',
      emptyNote
        ? ''
        : index === 0
          ? 'The paragraph now uses a different opening.'
          : 'The closing sentence has changed.',
    )
    proposal.set('status', 'pending')
    proposal.set('createdAt', '2026-12-01T00:00:00.000Z')
    doc
      .getMap<Y.Map<unknown>>('proposals')
      .set(`proposal-${String(index + 1)}`, proposal)
  }
  return doc
}

function NoticePreview({
  emptyNote,
  proposalCount,
}: {
  emptyNote: boolean
  proposalCount: number
}) {
  const doc = useMemo(
    () => createDoc(proposalCount, emptyNote),
    [emptyNote, proposalCount],
  )
  useEffect(() => {
    return () => {
      doc.destroy()
    }
  }, [doc])
  return <UnapplicableProposalsNotice doc={doc} />
}

const meta = {
  title: 'Components/UnapplicableProposalsNotice',
  render: (args) => (
    <NoticePreview
      emptyNote={args.emptyNote}
      proposalCount={args.proposalCount}
    />
  ),
} satisfies Meta<{ emptyNote: boolean; proposalCount: number }>

export default meta
type Story = StoryObj<typeof meta>

export const OneProposal: Story = {
  name: 'one changed proposal can be discarded from the notice.',
  args: { emptyNote: false, proposalCount: 1 },
}

export const SeveralProposals: Story = {
  name: 'the notice counts each changed proposal and offers a separate discard action.',
  args: { emptyNote: false, proposalCount: 2 },
}

export const MissingReason: Story = {
  name: 'the notice explains when a changed proposal has no reason.',
  args: { emptyNote: true, proposalCount: 1 },
}
