import { useEffect, useState } from 'react'
import * as Y from 'yjs'

import { MemoDetailView } from '#components/memo-detail-view'
import { MemoPanelView } from '#components/memo-panel-view'
import { MEMO_WRITE_REQUEST_EVENT } from '#hooks/use-write-memo'
import { useMemos } from '#memos/use-memos'

type MemoPanelProps = {
  doc: Y.Doc
  isMobile: boolean
  onClose: () => void
}

export function MemoPanel({ doc, isMobile, onClose }: MemoPanelProps) {
  const { memos, add, move, dismiss, restore, updateTitle } = useMemos(doc)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string>()
  const [deletedExpanded, setDeletedExpanded] = useState(false)
  const [selectedMemoId, setSelectedMemoId] = useState<string>()
  const selectedMemo = memos.find((memo) => memo.id === selectedMemoId)

  useEffect(() => {
    const returnToMemoList = () => {
      setSelectedMemoId(undefined)
    }
    window.addEventListener(MEMO_WRITE_REQUEST_EVENT, returnToMemoList)
    return () => {
      window.removeEventListener(MEMO_WRITE_REQUEST_EVENT, returnToMemoList)
    }
  }, [])

  const apply = (operation: () => string | undefined) => {
    const nextError = operation()
    setError(nextError)
    return nextError === undefined
  }

  useEffect(() => {
    if (
      selectedMemoId !== undefined &&
      (selectedMemo === undefined || selectedMemo.state.kind === 'dismissed')
    )
      setSelectedMemoId(undefined)
  }, [selectedMemo, selectedMemoId])

  if (selectedMemo && selectedMemo.state.kind === 'unorganized')
    return (
      <MemoDetailView
        error={error}
        isMobile={isMobile}
        memo={selectedMemo}
        onBack={() => {
          setSelectedMemoId(undefined)
        }}
        onClose={onClose}
        onDelete={() => {
          if (apply(() => dismiss(selectedMemo.id)))
            setSelectedMemoId(undefined)
        }}
        onTitleChange={(title) => {
          apply(() => updateTitle(selectedMemo.id, title))
        }}
      />
    )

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
      onOpenMemo={setSelectedMemoId}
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
