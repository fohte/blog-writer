import { useCallback, useEffect } from 'react'
import { flushSync } from 'react-dom'

export const MEMO_WRITE_REQUEST_EVENT = 'blog-writer:write-memo'

export function useWriteMemo(setPanel: (panel: 'memo') => void): () => void {
  const writeMemo = useCallback(() => {
    flushSync(() => {
      setPanel('memo')
      window.dispatchEvent(new Event(MEMO_WRITE_REQUEST_EVENT))
    })
    document.getElementById('new-memo')?.focus()
  }, [setPanel])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === 'm'
      ) {
        event.preventDefault()
        writeMemo()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [writeMemo])

  return writeMemo
}
