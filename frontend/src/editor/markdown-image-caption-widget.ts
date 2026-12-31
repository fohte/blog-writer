import { syntaxTree } from '@codemirror/language'
import { type EditorState, Transaction } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'

import {
  createMarkdownImageCaption,
  updateMarkdownImageCaption,
  updateMarkdownImageCaptionValue,
} from '#components/markdown-image-caption'
import {
  createMarkdownImagePreview,
  updateMarkdownImagePreview,
} from '#components/markdown-image-preview'
import { createBlockWidget } from '#editor/block-widget'
import { selectionTouches } from '#editor/markdown-block-widget-utils'
import { markdownEditorHistory } from '#editor/markdown-editor-history'
import {
  markdownImageCaptionEffect,
  markdownImageCaptionStateField,
} from '#editor/markdown-image-caption-state'
import {
  escapeMarkdownImageCaption,
  unescapeMarkdownImageCaption,
} from '#markdown/image-caption'
import { type MarkdownImageData, markdownImageData } from '#markdown/image-data'

const bodyMouseDownCleanupByView = new WeakMap<EditorView, () => void>()
type CaptionDraft = {
  direction: 'forward' | 'backward' | 'none'
  end: number
  focused: boolean
  start: number
}

const captionDraftByView = new WeakMap<EditorView, Map<string, CaptionDraft>>()

function rememberCaptionDraft(
  view: EditorView,
  id: string,
  input?: HTMLTextAreaElement,
  focused = input ? document.activeElement === input : false,
) {
  const drafts = captionDraftByView.get(view) ?? new Map<string, CaptionDraft>()
  const previous = drafts.get(id)
  drafts.set(id, {
    direction: input?.selectionDirection ?? previous?.direction ?? 'none',
    end: input?.selectionEnd ?? previous?.end ?? 0,
    focused,
    start: input?.selectionStart ?? previous?.start ?? 0,
  })
  captionDraftByView.set(view, drafts)
}

function updateCaptionDraftFocus(
  view: EditorView,
  id: string,
  focused: boolean,
) {
  const drafts = captionDraftByView.get(view)
  const draft = drafts?.get(id)
  if (draft) drafts?.set(id, { ...draft, focused })
}

export function rememberMarkdownImageCaptionBodyMouseDown(view: EditorView) {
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
      if (view.state.field(markdownImageCaptionStateField)?.id === active.id)
        finishCaption(view, active.id, false, false, true)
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

function currentImage(
  view: EditorView,
  from: number,
): MarkdownImageData | null {
  const cursor = syntaxTree(view.state).cursor()
  while (cursor.next()) {
    if (cursor.name !== 'Image' || cursor.from !== from) continue
    return markdownImageData(view.state.doc, cursor.node)
  }
  return null
}

function imageBySrcAndOccurrence(
  view: EditorView,
  src: string,
  occurrence: number,
): MarkdownImageData | null {
  let currentOccurrence = 0
  const cursor = syntaxTree(view.state).cursor()
  while (cursor.next()) {
    if (cursor.name !== 'Image') continue
    const image = markdownImageData(view.state.doc, cursor.node)
    if (!image || image.src !== src) continue
    if (currentOccurrence === occurrence) return image
    currentOccurrence += 1
  }
  return null
}

function currentImageForCaption(
  view: EditorView,
  id: string,
  src: string,
  occurrence: number,
): MarkdownImageData | null {
  const active = view.state.field(markdownImageCaptionStateField)
  return (
    (active?.id === id ? currentImage(view, active.range.from) : null) ??
    imageBySrcAndOccurrence(view, src, occurrence)
  )
}

function currentCaption(view: EditorView, id: string) {
  const active = view.state.field(markdownImageCaptionStateField)
  if (active?.id !== id) return null
  return unescapeMarkdownImageCaption(
    view.state.doc.sliceString(active.altRange.from, active.altRange.to),
  )
}

export function syncMarkdownImageCaptionInput(
  view: EditorView,
  previousState: EditorState,
  changes: Transaction['changes'],
  remapSelection = true,
) {
  const active = view.state.field(markdownImageCaptionStateField)
  if (!active) return
  const caption = currentCaption(view, active.id)
  if (caption === null) return
  const previous = previousState.field(markdownImageCaptionStateField)
  for (const element of view.dom.querySelectorAll<HTMLElement>('figcaption')) {
    if (element.dataset['imageCaptionId'] === active.id) {
      const input = element.querySelector<HTMLTextAreaElement>('textarea')
      const selection =
        input && previous?.id === active.id && remapSelection
          ? {
              end:
                changes.mapPos(previous.altRange.from + input.selectionEnd, 1) -
                active.altRange.from,
              start:
                changes.mapPos(
                  previous.altRange.from + input.selectionStart,
                  input.selectionStart === input.selectionEnd ? 1 : -1,
                ) - active.altRange.from,
            }
          : undefined
      updateMarkdownImageCaptionValue(element, caption, selection)
      return
    }
  }
}

function updateCaption(view: EditorView, id: string, value: string) {
  const active = view.state.field(markdownImageCaptionStateField)
  if (active?.id !== id) return
  const image = currentImage(view, active.range.from)
  const escaped = escapeMarkdownImageCaption(value)
  if (
    view.state.doc.sliceString(active.altRange.from, active.altRange.to) ===
    escaped
  )
    return
  const captionInput =
    document.activeElement instanceof HTMLTextAreaElement
      ? document.activeElement
      : null
  rememberCaptionDraft(view, id, captionInput ?? undefined)
  const figure = captionInput?.closest('figure')
  view.dispatch({
    annotations: Transaction.userEvent.of('input.type'),
    changes: {
      from: active.altRange.from,
      insert: escaped,
      to: active.altRange.to,
    },
  })
  if (figure && image) {
    updateMarkdownImagePreview(figure, {
      alt: value,
      source: view.state.doc.lineAt(active.range.from).text,
      src: image.src,
    })
  }
}

function finishCaption(
  view: EditorView,
  id: string,
  cancel: boolean,
  returnFocus = false,
  preserveSelection = false,
  finishPosition?: (view: EditorView, activeRangeTo: number) => number,
) {
  const active = view.state.field(markdownImageCaptionStateField)
  if (active?.id !== id) return
  const image = currentImage(view, active.range.from)
  const changes =
    cancel &&
    view.state.doc.sliceString(active.altRange.from, active.altRange.to) !==
      active.initialAlt
      ? {
          from: active.altRange.from,
          insert: active.initialAlt,
          to: active.altRange.to,
        }
      : undefined
  bodyMouseDownCleanupByView.get(view)?.()
  bodyMouseDownCleanupByView.delete(view)
  const input =
    document.activeElement instanceof HTMLTextAreaElement
      ? document.activeElement
      : null
  const changeDelta = changes
    ? changes.insert.length - (changes.to - changes.from)
    : 0
  const lineTo = (image?.lineTo ?? active.range.to) + changeDelta
  const nextLine = finishPosition
    ? finishPosition(view, active.range.to) + changeDelta
    : lineTo < view.state.doc.length + changeDelta
      ? lineTo + 1
      : lineTo
  view.dispatch({
    ...(changes ? { changes } : {}),
    effects: markdownImageCaptionEffect.of({ action: 'close', id }),
    ...(!preserveSelection ? { selection: { anchor: nextLine } } : {}),
    scrollIntoView: cancel,
  })
  if (cancel && input)
    input.value = unescapeMarkdownImageCaption(active.initialAlt)
  captionDraftByView.get(view)?.delete(id)
  if (cancel || returnFocus) view.focus()
}

function focusCaption(
  view: EditorView,
  image: MarkdownImageData,
  id: string,
  occurrence: number,
) {
  bodyMouseDownCleanupByView.get(view)?.()
  bodyMouseDownCleanupByView.delete(view)
  const active = view.state.field(markdownImageCaptionStateField)
  const resolved = currentImageForCaption(view, id, image.src, occurrence)
  const input = document.activeElement
  rememberCaptionDraft(
    view,
    id,
    input instanceof HTMLTextAreaElement ? input : undefined,
  )
  if (active?.id === id && resolved === null) return
  const current = resolved ?? image
  const selected = selectionTouches(view.state, current.from, current.lineTo)
  view.dispatch({
    effects: markdownImageCaptionEffect.of({
      action: 'open',
      altRange: { from: current.altFrom, to: current.altTo },
      id,
      initialAlt: active?.id === id ? active.initialAlt : current.alt,
      range: { from: current.nodeFrom, to: current.lineTo },
    }),
    ...(selected ? {} : { selection: { anchor: current.lineTo } }),
    scrollIntoView: !selected,
  })
}

function history(view: EditorView, action: 'redo' | 'undo') {
  const input = document.activeElement
  if (!(input instanceof HTMLTextAreaElement)) return
  const selection = {
    direction: input.selectionDirection,
    end: input.selectionEnd,
    start: input.selectionStart,
  }
  const undo = view.state.facet(markdownEditorHistory)
  if (undo)
    undo[action](view).match(
      () => true,
      () => true,
    )
  const active = view.state.field(markdownImageCaptionStateField)
  if (!input.isConnected) {
    if (active) {
      view.dispatch({
        effects: markdownImageCaptionEffect.of({
          action: 'close',
          id: active.id,
        }),
      })
      captionDraftByView.get(view)?.delete(active.id)
    }
    view.focus()
    return
  }
  const caption = active ? currentCaption(view, active.id) : null
  if (caption !== null) input.value = caption
  input.focus({ preventScroll: true })
  input.setSelectionRange(
    Math.min(selection.start, input.value.length),
    Math.min(selection.end, input.value.length),
    selection.direction,
  )
  if (active) rememberCaptionDraft(view, active.id, input)
}

function captionProps(
  view: EditorView,
  image: MarkdownImageData,
  id: string,
  occurrence: number,
  finishPosition?: (view: EditorView, activeRangeTo: number) => number,
) {
  const active = view.state.field(markdownImageCaptionStateField)
  return {
    caption:
      currentCaption(view, id) ?? unescapeMarkdownImageCaption(image.alt),
    editing: active?.id === id,
    onCancel: () => {
      finishCaption(view, id, true, false, false, finishPosition)
    },
    onChange: (value: string) => {
      updateCaption(view, id, value)
    },
    onBlur: (input: HTMLTextAreaElement) => {
      rememberCaptionDraft(view, id, input, true)
      return bodyMouseDownCleanupByView.has(view)
    },
    onDetached: () => {
      const active = view.state.field(markdownImageCaptionStateField)
      if (active?.id !== id) return
      const captionIsMounted = [
        ...view.dom.querySelectorAll<HTMLElement>('figcaption'),
      ].some((element) => element.dataset['imageCaptionId'] === id)
      if (!captionIsMounted && syntaxTree(view.state).length >= active.range.to)
        finishCaption(view, id, false, true)
    },
    onFinish: (returnFocus?: boolean, preserveSelection?: boolean) => {
      finishCaption(
        view,
        id,
        false,
        returnFocus,
        preserveSelection,
        finishPosition,
      )
    },
    onFocus: () => {
      focusCaption(view, image, id, occurrence)
    },
    onHistory: (action: 'redo' | 'undo') => {
      history(view, action)
    },
  }
}

function captionPropsWithDraft(
  view: EditorView,
  image: MarkdownImageData,
  id: string,
  occurrence: number,
  finishPosition?: (view: EditorView, activeRangeTo: number) => number,
) {
  return {
    draft: captionDraftByView.get(view)?.get(id),
    props: captionProps(view, image, id, occurrence, finishPosition),
  }
}

export function createMarkdownImageCaptionWidget(
  image: MarkdownImageData,
  id: string,
  occurrence: number,
  editing: boolean,
  finishPosition?: (view: EditorView, activeRangeTo: number) => number,
) {
  return createBlockWidget(
    (view) => {
      const current = currentImageForCaption(view, id, image.src, occurrence)
      const initialImage = current ?? image
      const figure = createMarkdownImagePreview({
        alt: unescapeMarkdownImageCaption(initialImage.alt),
        source: initialImage.source,
        src: initialImage.src,
        withCaption: true,
      })
      const { draft, props } = captionPropsWithDraft(
        view,
        initialImage,
        id,
        occurrence,
        finishPosition,
      )
      const caption = createMarkdownImageCaption(props)
      caption.dataset['imageCaptionId'] = id
      figure.append(caption)
      const input = caption.querySelector<HTMLTextAreaElement>('textarea')
      if (draft && input) {
        input.setSelectionRange(
          Math.min(draft.start, input.value.length),
          Math.min(draft.end, input.value.length),
          draft.direction,
        )
        captionDraftByView.get(view)?.delete(id)
      }
      if (props.editing && draft?.focused === true) {
        requestAnimationFrame(() => {
          if (
            input !== null &&
            input.isConnected &&
            view.state.field(markdownImageCaptionStateField)?.id === id
          )
            input.focus({ preventScroll: true })
        })
      }
      return figure
    },
    id,
    {
      sourceRange: { from: image.from, to: image.lineTo },
      stableIdentity: true,
      contentKey: `${image.source}:${editing ? 'editing' : 'idle'}`,
      updatePreview: (figure, view) => {
        const active = view.state.field(markdownImageCaptionStateField)
        const input = figure.querySelector<HTMLTextAreaElement>(
          'figcaption textarea',
        )
        if (input && document.activeElement === input) {
          rememberCaptionDraft(view, id, input)
        } else {
          if (active?.id === id) updateCaptionDraftFocus(view, id, false)
          else captionDraftByView.get(view)?.delete(id)
        }
        const current = currentImageForCaption(view, id, image.src, occurrence)
        if (current)
          updateMarkdownImagePreview(figure, {
            alt: unescapeMarkdownImageCaption(current.alt),
            source: current.source,
            src: current.src,
          })
        const caption = figure.querySelector<HTMLElement>('figcaption')
        if (!caption) return
        const { props } = captionPropsWithDraft(
          view,
          current ?? image,
          id,
          occurrence,
          finishPosition,
        )
        updateMarkdownImageCaption(caption, props)
      },
    },
  )
}
