import { syntaxTree } from '@codemirror/language'
import { type EditorState, Transaction } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'

import {
  createMarkdownImageCaption,
  updateMarkdownImageCaption,
} from '#components/markdown-image-caption'
import { createMarkdownImagePreview } from '#components/markdown-image-preview'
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

export function markdownImageCaptionIdentity(
  state: EditorState,
  target: MarkdownImageData,
): string {
  let occurrence = 0
  const cursor = syntaxTree(state).cursor()
  while (cursor.next()) {
    if (cursor.name !== 'Image') continue
    const image = markdownImageData(state.doc, cursor.node)
    if (image && image.from < target.from && image.source === target.source)
      occurrence += 1
  }
  return `image-caption:${target.source}:${String(occurrence)}`
}

function updateCaption(view: EditorView, id: string, value: string) {
  const active = view.state.field(markdownImageCaptionStateField)
  if (active?.id !== id) return
  const image = currentImage(view, active.range.from)
  if (!image) return
  const escaped = escapeMarkdownImageCaption(value)
  if (view.state.doc.sliceString(image.altFrom, image.altTo) === escaped) return
  view.dispatch({
    annotations: Transaction.userEvent.of('input.type'),
    changes: { from: image.altFrom, insert: escaped, to: image.altTo },
  })
}

function finishCaption(
  view: EditorView,
  id: string,
  cancel: boolean,
  returnFocus = false,
) {
  const active = view.state.field(markdownImageCaptionStateField)
  if (active?.id !== id) return
  const image = currentImage(view, active.range.from)
  if (!image) {
    view.dispatch({
      effects: markdownImageCaptionEffect.of({ action: 'close', id }),
    })
    return
  }
  const changes = cancel
    ? {
        from: image.altFrom,
        insert: escapeMarkdownImageCaption(active.initialCaption),
        to: image.altTo,
      }
    : undefined
  const input =
    document.activeElement instanceof HTMLTextAreaElement
      ? document.activeElement
      : null
  const nextLine =
    image.lineTo < view.state.doc.length
      ? view.state.doc.lineAt(image.lineTo + 1).from
      : image.lineTo
  view.dispatch({
    ...(changes ? { changes } : {}),
    effects: markdownImageCaptionEffect.of({ action: 'close', id }),
    selection: { anchor: nextLine },
    scrollIntoView: cancel,
  })
  if (cancel && input) input.value = active.initialCaption
  if (cancel || returnFocus) view.focus()
}

function focusCaption(view: EditorView, image: MarkdownImageData, id: string) {
  const selected = selectionTouches(view.state, image.from, image.lineTo)
  view.dispatch({
    effects: markdownImageCaptionEffect.of({
      action: 'open',
      id,
      initialCaption: unescapeMarkdownImageCaption(image.alt),
      range: { from: image.from, to: image.lineTo },
    }),
    ...(selected ? {} : { selection: { anchor: image.lineTo } }),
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
  const currentInput = view.dom.querySelector<HTMLTextAreaElement>(
    '.cm-markdown-block-widget textarea',
  )
  if (!currentInput) return
  if (image) currentInput.value = unescapeMarkdownImageCaption(image.alt)
  currentInput.focus({ preventScroll: true })
  currentInput.setSelectionRange(
    Math.min(selection.start, currentInput.value.length),
    Math.min(selection.end, currentInput.value.length),
    selection.direction,
  )
}

function captionProps(view: EditorView, image: MarkdownImageData, id: string) {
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
    onFinish: (returnFocus?: boolean) => {
      finishCaption(view, id, false, returnFocus)
    },
    onFocus: () => {
      focusCaption(view, image, id)
    },
    onHistory: (action: 'redo' | 'undo') => {
      history(view, action)
    },
  }
}

export function createMarkdownImageCaptionWidget(
  image: MarkdownImageData,
  id: string,
) {
  return createBlockWidget(
    (view) => {
      const figure = createMarkdownImagePreview({
        alt: unescapeMarkdownImageCaption(image.alt),
        source: image.source,
        src: image.src,
        withCaption: true,
      })
      const caption = createMarkdownImageCaption(captionProps(view, image, id))
      figure.append(caption)
      return figure
    },
    id,
    {
      sourceRange: { from: image.from, to: image.lineTo },
      stableIdentity: true,
      updatePreview: (figure, view) => {
        const current = currentImage(view, image.from)
        if (!current) return
        const caption = figure.querySelector<HTMLElement>('figcaption')
        if (caption)
          updateMarkdownImageCaption(caption, captionProps(view, current, id))
      },
    },
  )
}
