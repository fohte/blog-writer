import type { EditorView } from '@codemirror/view'

export type MarkdownImageCaptionDraft = Readonly<{
  direction: 'forward' | 'backward' | 'none'
  end: number
  focused: boolean
  start: number
}>

const draftsByView = new WeakMap<
  EditorView,
  Map<string, MarkdownImageCaptionDraft>
>()

export function rememberMarkdownImageCaptionDraft(
  view: EditorView,
  id: string,
  input?: HTMLTextAreaElement,
  focused = input ? document.activeElement === input : false,
) {
  const drafts =
    draftsByView.get(view) ?? new Map<string, MarkdownImageCaptionDraft>()
  const previous = drafts.get(id)
  drafts.set(id, {
    direction: input?.selectionDirection ?? previous?.direction ?? 'none',
    end: input?.selectionEnd ?? previous?.end ?? 0,
    focused,
    start: input?.selectionStart ?? previous?.start ?? 0,
  })
  draftsByView.set(view, drafts)
}

export function updateMarkdownImageCaptionDraftFocus(
  view: EditorView,
  id: string,
  focused: boolean,
) {
  const drafts = draftsByView.get(view)
  const draft = drafts?.get(id)
  if (draft) drafts?.set(id, { ...draft, focused })
}

export function markdownImageCaptionDraft(view: EditorView, id: string) {
  return draftsByView.get(view)?.get(id)
}

export function forgetMarkdownImageCaptionDraft(view: EditorView, id: string) {
  draftsByView.get(view)?.delete(id)
}
