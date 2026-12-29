import { useState } from 'react'
import * as Y from 'yjs'

import { MemoPanelView } from '#components/memo-panel-view'
import { useMobileViewport } from '#hooks/use-mobile-viewport'
import { useMemos } from '#memos/use-memos'

type MemoPanelProps = {
  doc: Y.Doc
}

export function MemoPanel({ doc }: MemoPanelProps) {
  const isMobile = useMobileViewport()
  const { memos, add, move, dismiss, restore } = useMemos(doc)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string>()
  const [deletedExpanded, setDeletedExpanded] = useState(false)

  const apply = (operation: () => string | undefined) => {
    const nextError = operation()
    setError(nextError)
    return nextError === undefined
  }

  return (
    <MemoPanelView
      deletedExpanded={deletedExpanded}
      draft={draft}
      error={error}
      isMobile={isMobile}
      memos={memos}
      onAddMemo={() => {
        if (apply(() => add(draft))) setDraft('')
      }}
      onDeleteMemo={(id) => {
        apply(() => dismiss(id))
      }}
      onDeletedExpandedChange={setDeletedExpanded}
      onDraftChange={setDraft}
      onMoveMemo={(id, direction) => {
        apply(() => move(id, direction))
      }}
      onRestoreMemo={(id) => {
        apply(() => restore(id))
      }}
    />
  )
}
