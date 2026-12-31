import { syntaxTree } from '@codemirror/language'
import { Transaction } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'

import {
  createMarkdownImageCaption,
  updateMarkdownImageCaption,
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

const bodyClickPositionByView = new WeakMap<EditorView, number>()
type CaptionDraft = {
  caption: string
  direction: 'forward' | 'backward' | 'none'
  end: number
  start: number
}

const captionDraftByView = new WeakMap<EditorView, Map<string, CaptionDraft>>()

function rememberCaptionDraft(
  view: EditorView,
  id: string,
  caption: string,
  input?: HTMLTextAreaElement,
) {
  const drafts = captionDraftByView.get(view) ?? new Map<string, CaptionDraft>()
  const previous = drafts.get(id)
  drafts.set(id, {
    caption,
    direction: input?.selectionDirection ?? previous?.direction ?? 'none',
    end: input?.selectionEnd ?? previous?.end ?? caption.length,
    start: input?.selectionStart ?? previous?.start ?? caption.length,
  })
  captionDraftByView.set(view, drafts)
}

export function rememberMarkdownImageCaptionBodyClick(
  view: EditorView,
  event: MouseEvent,
) {
  if (!view.state.field(markdownImageCaptionStateField)) return
  const position = view.posAtCoords({ x: event.clientX, y: event.clientY })
  if (position !== null) bodyClickPositionByView.set(view, position)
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

function imageBySourceAndOccurrence(
  view: EditorView,
  source: string,
  occurrence: number,
): MarkdownImageData | null {
  let currentOccurrence = 0
  const cursor = syntaxTree(view.state).cursor()
  while (cursor.next()) {
    if (cursor.name !== 'Image') continue
    const image = markdownImageData(view.state.doc, cursor.node)
    if (!image || image.src !== source) continue
    if (currentOccurrence === occurrence) return image
    currentOccurrence += 1
  }
  return null
}

function updateCaption(view: EditorView, id: string, value: string) {
  const active = view.state.field(markdownImageCaptionStateField)
  if (active?.id !== id) return
  const image = currentImage(view, active.range.from)
  if (!image) return
  const escaped = escapeMarkdownImageCaption(value)
  if (view.state.doc.sliceString(image.altFrom, image.altTo) === escaped) return
  const captionInput =
    document.activeElement instanceof HTMLTextAreaElement
      ? document.activeElement
      : null
  rememberCaptionDraft(view, id, value, captionInput ?? undefined)
  const figure = captionInput?.closest('figure')
  view.dispatch({
    annotations: Transaction.userEvent.of('input.type'),
    changes: { from: image.altFrom, insert: escaped, to: image.altTo },
  })
  if (figure) {
    updateMarkdownImagePreview(figure, {
      alt: value,
      source: view.state.doc.lineAt(image.from).text,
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
) {
  const active = view.state.field(markdownImageCaptionStateField)
  if (active?.id !== id) return
  const image = currentImage(view, active.range.from)
  if (!image) {
    view.dispatch({
      effects: markdownImageCaptionEffect.of({ action: 'close', id }),
    })
    captionDraftByView.get(view)?.delete(id)
    return
  }
  const changes =
    cancel &&
    view.state.doc.sliceString(image.altFrom, image.altTo) !== active.initialAlt
      ? {
          from: image.altFrom,
          insert: active.initialAlt,
          to: image.altTo,
        }
      : undefined
  const bodyClickPosition = bodyClickPositionByView.get(view)
  bodyClickPositionByView.delete(view)
  const input =
    document.activeElement instanceof HTMLTextAreaElement
      ? document.activeElement
      : null
  const changeDelta = changes
    ? changes.insert.length - (changes.to - changes.from)
    : 0
  const lineTo = image.lineTo + changeDelta
  const nextLine =
    lineTo < view.state.doc.length + changeDelta ? lineTo + 1 : lineTo
  view.dispatch({
    ...(changes ? { changes } : {}),
    effects: markdownImageCaptionEffect.of({ action: 'close', id }),
    selection: {
      anchor: preserveSelection
        ? (bodyClickPosition ?? view.state.selection.main.head)
        : nextLine,
    },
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
  const active = view.state.field(markdownImageCaptionStateField)
  const current =
    (active?.id === id ? currentImage(view, active.range.from) : null) ??
    imageBySourceAndOccurrence(view, image.src, occurrence) ??
    image
  const selected = selectionTouches(view.state, current.from, current.lineTo)
  const input = document.activeElement
  rememberCaptionDraft(
    view,
    id,
    unescapeMarkdownImageCaption(current.alt),
    input instanceof HTMLTextAreaElement ? input : undefined,
  )
  view.dispatch({
    effects: markdownImageCaptionEffect.of({
      action: 'open',
      id,
      initialAlt: current.alt,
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
  const image = active ? currentImage(view, active.range.from) : null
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
  if (image) input.value = unescapeMarkdownImageCaption(image.alt)
  input.focus({ preventScroll: true })
  input.setSelectionRange(
    Math.min(selection.start, input.value.length),
    Math.min(selection.end, input.value.length),
    selection.direction,
  )
  if (image) rememberCaptionDraft(view, active?.id ?? '', input.value, input)
}

function captionProps(
  view: EditorView,
  image: MarkdownImageData,
  id: string,
  occurrence: number,
) {
  const active = view.state.field(markdownImageCaptionStateField)
  return {
    caption: unescapeMarkdownImageCaption(image.alt),
    editing: active?.id === id,
    onCancel: () => {
      finishCaption(view, id, true)
    },
    onChange: (value: string) => {
      updateCaption(view, id, value)
    },
    onFinish: (returnFocus?: boolean, preserveSelection?: boolean) => {
      finishCaption(view, id, false, returnFocus, preserveSelection)
    },
    onFocus: () => {
      focusCaption(view, image, id, occurrence)
    },
    onHistory: (action: 'redo' | 'undo') => {
      history(view, action)
    },
  }
}

export function createMarkdownImageCaptionWidget(
  image: MarkdownImageData,
  id: string,
  occurrence: number,
  editing: boolean,
) {
  return createBlockWidget(
    (view) => {
      const figure = createMarkdownImagePreview({
        alt: unescapeMarkdownImageCaption(image.alt),
        source: image.source,
        src: image.src,
        withCaption: true,
      })
      const initialProps = captionProps(view, image, id, occurrence)
      const draft = captionDraftByView.get(view)?.get(id)
      const props = draft
        ? { ...initialProps, caption: draft.caption }
        : initialProps
      const caption = createMarkdownImageCaption(props)
      figure.append(caption)
      const selection = captionDraftByView.get(view)?.get(id)
      const input = caption.querySelector<HTMLTextAreaElement>('textarea')
      if (selection && input) {
        input.setSelectionRange(
          Math.min(selection.start, input.value.length),
          Math.min(selection.end, input.value.length),
          selection.direction,
        )
        captionDraftByView.get(view)?.delete(id)
      }
      if (props.editing) {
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
          rememberCaptionDraft(view, id, input.value, input)
        } else {
          if (active?.id !== id) captionDraftByView.get(view)?.delete(id)
        }
        const current =
          (active?.id === id ? currentImage(view, active.range.from) : null) ??
          imageBySourceAndOccurrence(view, image.src, occurrence)
        if (current)
          updateMarkdownImagePreview(figure, {
            alt: unescapeMarkdownImageCaption(current.alt),
            source: current.source,
            src: current.src,
          })
        const caption = figure.querySelector<HTMLElement>('figcaption')
        if (!caption) return
        const initialProps = captionProps(
          view,
          current ?? image,
          id,
          occurrence,
        )
        const draft = captionDraftByView.get(view)?.get(id)
        const props = draft
          ? { ...initialProps, caption: draft.caption }
          : initialProps
        updateMarkdownImageCaption(caption, props)
      },
    },
  )
}
