import { Button } from '@fohte/ui/button'
import { useEffect, useState } from 'react'
import type * as Y from 'yjs'

import { getBody } from '#article/body'
import {
  listUnapplicableProposals,
  observeProposals,
  setProposalStatus,
  type UnapplicableProposal,
} from '#article/proposals'

export function UnapplicableProposalsNotice({ doc }: { doc: Y.Doc }) {
  const [proposals, setProposals] = useState<UnapplicableProposal[]>(() =>
    listUnapplicableProposals(doc),
  )

  useEffect(() => {
    const update = () => {
      setProposals(listUnapplicableProposals(doc))
    }
    const unobserve = observeProposals(doc, update)
    const body = getBody(doc)
    body.observe(update)
    update()
    return () => {
      unobserve()
      body.unobserve(update)
    }
  }, [doc])

  if (proposals.length === 0) return null

  return (
    <section
      aria-label="適用できない提案"
      className="flex flex-col gap-2 border border-dashed border-muted-foreground px-3 py-2.5"
      role="status"
    >
      <p className="text-sm leading-relaxed">
        適用できない提案が {proposals.length} 件あります。
      </p>
      <ul className="flex flex-col gap-2">
        {proposals.map(({ id, note }) => (
          <li className="flex items-center justify-between gap-3" key={id}>
            <p className="min-w-0 text-xs leading-relaxed text-muted-foreground">
              {note.length > 0 ? note : '理由はありません。'}
            </p>
            <Button
              aria-label={`提案を破棄: ${note}`}
              onClick={() => {
                setProposalStatus(doc, id, 'rejected')
              }}
              size="sm"
              type="button"
              variant="outline"
            >
              破棄
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
}
