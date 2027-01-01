import type { EditorView } from '@codemirror/view'

import { markdownImageCaptionStateField } from '#editor/markdown-image-caption-state'

export const bodyMouseDownCleanupByView = new WeakMap<EditorView, () => void>()

export function rememberMarkdownImageCaptionBodyMouseDown(
  view: EditorView,
  finishCaption: (view: EditorView, id: string) => void,
) {
  const active = view.state.field(markdownImageCaptionStateField)
  if (!active) return
  bodyMouseDownCleanupByView.get(view)?.()

  const ownerDocument = view.dom.ownerDocument
  const ownerWindow = ownerDocument.defaultView
  let completionFrame: number | undefined
  const finishAfterRelease = () => {
    if (completionFrame !== undefined) return
    completionFrame = requestAnimationFrame(() => {
      if (bodyMouseDownCleanupByView.get(view) !== cleanup) return
      bodyMouseDownCleanupByView.delete(view)
      cleanup()
      finishCaption(view, active.id)
    })
  }
  const cleanup = () => {
    ownerDocument.removeEventListener('mouseup', finishAfterRelease)
    ownerWindow?.removeEventListener('blur', finishAfterRelease)
    if (completionFrame !== undefined) cancelAnimationFrame(completionFrame)
  }
  bodyMouseDownCleanupByView.set(view, cleanup)
  ownerDocument.addEventListener('mouseup', finishAfterRelease, { once: true })
  ownerWindow?.addEventListener('blur', finishAfterRelease, { once: true })
}
