import { useEffect, useRef, useState } from 'react'
import type * as Y from 'yjs'

import {
  acceptPremiseProposal,
  getPremise,
  listPremiseProposals,
  observeFieldProposals,
  rejectPremiseProposal,
  setPremise,
} from '#article/index'
import {
  type PremiseDiscussion,
  PremisePanelView,
} from '#components/premise-panel-view'
import { keepFocusedFieldInPlace } from '#lib/keep-focused-field-in-place'

type ArticlePremisePanelProps = {
  doc: Y.Doc
  discussion?: PremiseDiscussion | undefined
}

function readPanel(doc: Y.Doc) {
  return { premise: getPremise(doc), proposals: listPremiseProposals(doc) }
}

export function ArticlePremisePanel({
  doc,
  discussion,
}: ArticlePremisePanelProps) {
  // One state, so that a field and its cards always render together.
  const [{ premise, proposals }, setPanel] = useState(() => readPanel(doc))
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const stopObserving = observeFieldProposals(doc, () => {
      const next = readPanel(doc)
      keepFocusedFieldInPlace(rootRef.current, () => {
        setPanel(next)
      })
    })
    setPanel(readPanel(doc))
    return stopObserving
  }, [doc])

  return (
    <div ref={rootRef}>
      <PremisePanelView
        discussion={discussion}
        onValueChange={(field, value) => {
          setPremise(doc, field, value.length > 0 ? value : null)
        }}
        received={{
          proposals,
          onAccept: (id) => {
            acceptPremiseProposal(doc, id)
          },
          onReject: (id) => {
            rejectPremiseProposal(doc, id)
          },
        }}
        values={{
          audience: premise.audience ?? '',
          purpose: premise.purpose ?? '',
          claim: premise.claim ?? '',
        }}
      />
    </div>
  )
}
