import { useEffect, useState } from 'react'
import type * as Y from 'yjs'

import { countBodyCharacters, getBody } from '#article/index'
import { EditorStatusBar } from '#components/editor-status-bar'
import type { SyncState } from '#lib/sync-client'

type EditorStatusBarContainerProps = {
  doc: Y.Doc | undefined
  syncStatus: SyncState | undefined
  syncedAt: number | undefined
}

export function EditorStatusBarContainer({
  doc,
  syncStatus,
  syncedAt,
}: EditorStatusBarContainerProps) {
  const [characterCount, setCharacterCount] = useState<number>()
  useEffect(() => {
    if (!doc) return
    const body = getBody(doc)
    // shortcut: recounts the whole body on every edit, about 4 ms at 50,000 characters; count incrementally if articles grow far beyond that.
    const update = () => {
      setCharacterCount(countBodyCharacters(body.toJSON()))
    }
    update()
    body.observe(update)
    return () => {
      body.unobserve(update)
    }
  }, [doc])

  return (
    <EditorStatusBar
      characterCount={characterCount}
      syncStatus={syncStatus}
      syncedAt={syncedAt}
    />
  )
}
