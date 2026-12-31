import { syntaxTree } from '@codemirror/language'
import { type EditorState, Transaction } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'

import { updateMarkdownImageCaptionValue } from '#components/markdown-image-caption'
import {
  createMarkdownImageCaptionPreview,
  updateMarkdownImageCaptionPreview,
  updateMarkdownImagePreview,
} from '#components/markdown-image-preview'
import { createBlockWidget } from '#editor/block-widget'
import { selectionTouches } from '#editor/markdown-block-widget-utils'
import { markdownEditorHistory } from '#editor/markdown-editor-history'
import {
  bodyMouseDownCleanupByView,
  rememberMarkdownImageCaptionBodyMouseDown as rememberBodyMouseDown,
} from '#editor/markdown-image-caption-body-mousedown'
import {
  markdownImageCaptionEffect,
  markdownImageCaptionStateField,
} from '#editor/markdown-image-caption-state'
import {
  escapeMarkdownImageCaption,
  unescapeMarkdownImageCaption,
} from '#markdown/image-caption'
import { type MarkdownImageData, markdownImageData } from '#markdown/image-data'

type CaptionDraft = {
  direction: 'forward' | 'backward' | 'none'
  end: number
  focused: boolean
  start: number
}

type CaptionFinishPosition = (
  view: EditorView,
  activeRangeTo: number,
  externalBlur: boolean,
) => number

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
  rememberBodyMouseDown(view, (currentView, id) => {
    finishCaption(currentView, id, false, false, true)
  })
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
  if (active?.id === id)
    return active.range.to > active.range.from
      ? currentImage(view, active.range.from)
      : null
  return imageBySrcAndOccurrence(view, src, occurrence)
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
  if (active?.id !== id || active.range.to <= active.range.from) return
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
    scrollIntoView: false,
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
  finishPosition?: CaptionFinishPosition,
) {
  const active = view.state.field(markdownImageCaptionStateField)
  if (active?.id !== id) return
  const image =
    active.range.to > active.range.from
      ? currentImage(view, active.range.from)
      : null
  const changes =
    cancel &&
    image !== null &&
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
  const externalBlur = !cancel && !returnFocus && !preserveSelection
  const lineTo = (image?.lineTo ?? active.range.to) + changeDelta
  const nextLine = finishPosition
    ? finishPosition(view, active.range.to, externalBlur) + changeDelta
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
    scrollIntoView: false,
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
  finishPosition?: CaptionFinishPosition,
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
      if (!view.dom.isConnected || active?.id !== id) return
      const captionIsMounted = [
        ...view.dom.querySelectorAll<HTMLElement>('figcaption'),
      ].some((element) => element.dataset['imageCaptionId'] === id)
      const imageStillExists =
        active.range.to > active.range.from &&
        currentImage(view, active.range.from) !== null
      if (
        !captionIsMounted &&
        !imageStillExists &&
        syntaxTree(view.state).length >= active.range.to
      ) {
        finishCaption(view, id, false, false, false, finishPosition)
        view.contentDOM.blur()
        // Safari can route the next keystroke through the editor's retained DOM selection.
        view.dom.ownerDocument.getSelection()?.removeAllRanges()
        requestAnimationFrame(() => {
          view.contentDOM.blur()
        })
      }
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
    onSelectionChange: (input: HTMLTextAreaElement) => {
      rememberCaptionDraft(view, id, input)
    },
  }
}

function captionPropsWithDraft(
  view: EditorView,
  image: MarkdownImageData,
  id: string,
  occurrence: number,
  finishPosition?: CaptionFinishPosition,
) {
  return {
    draft: captionDraftByView.get(view)?.get(id),
    props: captionProps(view, image, id, occurrence, finishPosition),
  }
}

export function createMarkdownImageCaptionFigure(
  view: EditorView,
  image: MarkdownImageData,
  id: string,
  occurrence: number,
  finishPosition?: CaptionFinishPosition,
) {
  const { draft, props } = captionPropsWithDraft(
    view,
    image,
    id,
    occurrence,
    finishPosition,
  )
  const figure = createMarkdownImageCaptionPreview({
    alt: unescapeMarkdownImageCaption(image.alt),
    caption: props,
    source: image.source,
    src: image.src,
  })
  const caption = figure.querySelector<HTMLElement>('figcaption')
  const input = caption?.querySelector<HTMLTextAreaElement>('textarea')
  if (caption) caption.dataset['imageCaptionId'] = id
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
        input &&
        input.isConnected &&
        view.state.field(markdownImageCaptionStateField)?.id === id
      )
        input.focus({ preventScroll: true })
    })
  }
  return figure
}

export function updateMarkdownImageCaptionFigure(
  figure: HTMLElement,
  view: EditorView,
  image: MarkdownImageData,
  id: string,
  occurrence: number,
  finishPosition?: CaptionFinishPosition,
) {
  const active = view.state.field(markdownImageCaptionStateField)
  const input = figure.querySelector<HTMLTextAreaElement>('figcaption textarea')
  if (input && document.activeElement === input) {
    rememberCaptionDraft(view, id, input)
  } else if (active?.id === id) {
    updateCaptionDraftFocus(view, id, false)
  } else {
    captionDraftByView.get(view)?.delete(id)
  }
  const { props } = captionPropsWithDraft(
    view,
    image,
    id,
    occurrence,
    finishPosition,
  )
  const caption = figure.querySelector<HTMLElement>('figcaption')
  if (caption) caption.dataset['imageCaptionId'] = id
  updateMarkdownImageCaptionPreview(figure, {
    alt: unescapeMarkdownImageCaption(image.alt),
    caption: props,
    source: image.source,
    src: image.src,
  })
}

export function createMarkdownImageCaptionWidget(
  image: MarkdownImageData,
  id: string,
  occurrence: number,
  editing: boolean,
  finishPosition?: CaptionFinishPosition,
) {
  return createBlockWidget(
    (view) => {
      return createMarkdownImageCaptionFigure(
        view,
        image,
        id,
        occurrence,
        finishPosition,
      )
    },
    id,
    {
      sourceRange: { from: image.from, to: image.lineTo },
      stableIdentity: true,
      contentKey: `${image.source}:${editing ? 'editing' : 'idle'}`,
      updatePreview: (figure, view) => {
        const current = currentImageForCaption(view, id, image.src, occurrence)
        if (current)
          updateMarkdownImageCaptionFigure(
            figure,
            view,
            current,
            id,
            occurrence,
            finishPosition,
          )
      },
    },
  )
}
