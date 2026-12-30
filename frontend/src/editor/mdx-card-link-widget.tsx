import { type EditorState, Transaction } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { MdxCardLinkEditor } from '#components/mdx-card-link-editor'
import { MdxCardLinkEditorTrigger } from '#components/mdx-card-link-editor-trigger'
import type { MdxCardLinkPreviewProps } from '#components/mdx-card-link-preview'
import { MdxCardLinkPreviewView } from '#components/mdx-card-link-preview-view'
import { createBlockWidget } from '#editor/block-widget'
import { markdownEditorHistory } from '#editor/markdown-editor-history'
import {
  type CardLinkAttributeName,
  decodeMdxAttributeValue,
  updateMdxComponentAttribute,
} from '#editor/mdx-card-link-attributes'
import {
  type ActiveCardLinkEditor,
  cardLinkEditorEffect,
  cardLinkEditorStateField,
  type CardLinkSourceRange,
} from '#editor/mdx-card-link-editor-state'
import type { OgpFetcher, OgpResponse } from '#lib/ogp-api'
import { parseMdxComponentTag } from '#markdown/mdx-component-tag'

type CardLinkWidgetOptions = Readonly<{
  activeEditor?: ActiveCardLinkEditor
  fetchOgp: OgpFetcher | undefined
  href: string
  sourceRange: CardLinkSourceRange
  state: EditorState
}>

type CardLinkRenderState = {
  acquisition: MdxCardLinkPreviewProps['acquisition']
  host: HTMLElement
  ogp: OgpResponse | undefined
  requestId: number
  requestedHref: string | undefined
  props?: CardLinkWidgetOptions
  root: Root
}

const cardLinkRenderStates = new WeakMap<HTMLElement, CardLinkRenderState>()

function manualValues(source: string): MdxCardLinkPreviewProps['manual'] {
  const tag = parseMdxComponentTag(source)
  if (!tag) return undefined
  const titleValue = tag.attributes.get('title')?.value
  const descriptionValue = tag.attributes.get('description')?.value
  const imageValue = tag.attributes.get('image')?.value
  const title =
    titleValue === undefined ? undefined : decodeMdxAttributeValue(titleValue)
  const description =
    descriptionValue === undefined
      ? undefined
      : decodeMdxAttributeValue(descriptionValue)
  const image =
    imageValue === undefined ? undefined : decodeMdxAttributeValue(imageValue)
  return {
    ...(title !== undefined && title.length > 0 ? { title } : {}),
    ...(description !== undefined && description.length > 0
      ? { description }
      : {}),
    ...(image !== undefined && image.length > 0 ? { image } : {}),
  }
}

function activeEditor(view: EditorView, id: string) {
  const active = view.state.field(cardLinkEditorStateField, false)
  return active?.id === id ? active : null
}

function updateAttribute(
  view: EditorView,
  id: string,
  field: CardLinkAttributeName,
  value: string,
) {
  const target = activeEditor(view, id)
  if (!target) return
  const source = view.state.doc.sliceString(target.range.from, target.range.to)
  const edit = updateMdxComponentAttribute(source, field, value)
  if (!edit) return

  view.dispatch({
    annotations: Transaction.userEvent.of('input.type'),
    changes: {
      from: target.range.from + edit.from,
      insert: edit.insert,
      to: target.range.from + edit.to,
    },
  })
}

function closeEditor(view: EditorView, id: string) {
  const active = activeEditor(view, id)
  if (!active) return
  view.dispatch({
    effects: cardLinkEditorEffect.of({ action: 'close', id }),
    selection: { anchor: active.range.to },
  })
  view.focus()
}

function openEditor(view: EditorView, range: CardLinkSourceRange) {
  view.dispatch({
    effects: cardLinkEditorEffect.of({ action: 'open', range }),
    scrollIntoView: true,
    selection: { anchor: range.from, head: range.to },
  })
}

function consumeInitialFocus(view: EditorView, id: string) {
  if (activeEditor(view, id)?.focusPending !== true) return
  view.dispatch({
    effects: cardLinkEditorEffect.of({ action: 'focus-consumed', id }),
  })
}

function onHistory(view: EditorView, action: 'redo' | 'undo') {
  const input = document.activeElement
  const selection =
    input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement
      ? {
          direction: input.selectionDirection,
          end: input.selectionEnd,
          start: input.selectionStart,
        }
      : undefined
  const history = view.state.facet(markdownEditorHistory)
  if (history)
    history[action](view).match(
      () => true,
      () => true,
    )
  if (
    !(input instanceof HTMLInputElement) &&
    !(input instanceof HTMLTextAreaElement)
  )
    return

  input.focus({ preventScroll: true })
  if (selection && selection.start !== null && selection.end !== null)
    input.setSelectionRange(
      selection.start,
      selection.end,
      selection.direction ?? undefined,
    )
}

function renderContent(
  view: EditorView,
  state: CardLinkRenderState,
  options: CardLinkWidgetOptions,
) {
  const range = options.activeEditor?.range ?? options.sourceRange
  const source = view.state.doc.sliceString(range.from, range.to)
  const manual = manualValues(source)
  const ogp = state.ogp

  if (options.activeEditor) {
    state.root.render(
      createElement(MdxCardLinkEditor, {
        acquisition: state.acquisition,
        focusPending:
          activeEditor(view, options.activeEditor.id)?.focusPending === true,
        href: options.href,
        manual,
        ogp,
        onChange: (field, value) => {
          updateAttribute(view, options.activeEditor?.id ?? '', field, value)
        },
        onClose: () => {
          closeEditor(view, options.activeEditor?.id ?? '')
        },
        onFocusConsumed: () => {
          consumeInitialFocus(view, options.activeEditor?.id ?? '')
        },
        onHistory: (action) => {
          onHistory(view, action)
        },
      }),
    )
    return
  }

  state.root.render(
    createElement(MdxCardLinkPreviewView, {
      acquisition: state.acquisition,
      href: options.href,
      manual,
      ogp,
      onSpecify: () => {
        const current = state.props
        if (current) openEditor(view, current.sourceRange)
      },
    }),
  )
}

function startCardLinkFetch(
  view: EditorView,
  state: CardLinkRenderState,
  options: CardLinkWidgetOptions,
) {
  const fetchOgp = options.fetchOgp
  if (!fetchOgp) {
    if (state.requestedHref !== undefined) state.requestId += 1
    state.requestedHref = undefined
    state.acquisition = undefined
    state.ogp = undefined
    return
  }
  if (state.requestedHref === options.href) return

  state.requestId += 1
  const requestId = state.requestId
  const href = options.href
  state.requestedHref = href
  state.acquisition = 'loading'
  state.ogp = undefined

  void fetchOgp(href).match(
    (ogp) => {
      if (state.requestId !== requestId || state.requestedHref !== href) return
      state.acquisition = ogp.available ? 'success' : 'unavailable'
      state.ogp = ogp.available ? ogp : undefined
      const current = state.props
      if (current && state.host.isConnected) renderContent(view, state, current)
    },
    () => {
      if (state.requestId !== requestId || state.requestedHref !== href) return
      state.acquisition = 'error'
      const current = state.props
      if (current && state.host.isConnected) renderContent(view, state, current)
    },
  )
}

function renderCardLinkWidget(
  host: HTMLElement,
  view: EditorView,
  options: CardLinkWidgetOptions,
) {
  let state = cardLinkRenderStates.get(host)
  if (!state) {
    state = {
      acquisition: undefined,
      host,
      ogp: undefined,
      requestId: 0,
      requestedHref: undefined,
      root: createRoot(host),
    }
    cardLinkRenderStates.set(host, state)
  }
  state.props = options
  startCardLinkFetch(view, state, options)
  renderContent(view, state, options)
}

function updateCardLinkWidgetOptions(
  host: HTMLElement,
  options: CardLinkWidgetOptions,
) {
  const state = cardLinkRenderStates.get(host)
  if (state) state.props = options
}

function destroyCardLinkWidget(host: HTMLElement) {
  const state = cardLinkRenderStates.get(host)
  cardLinkRenderStates.delete(host)
  if (state)
    queueMicrotask(() => {
      state.root.unmount()
    })
}

export function createMdxCardLinkWidget(options: CardLinkWidgetOptions) {
  const { activeEditor, sourceRange, state } = options
  const source = state.doc.sliceString(sourceRange.from, sourceRange.to)
  const identity = activeEditor?.id ?? `mdx:card-link-preview:${source}`
  return createBlockWidget(
    (view) => {
      const host = document.createElement('div')
      host.className = 'contents'
      renderCardLinkWidget(host, view, options)
      return host
    },
    identity,
    {
      attachDecorators: activeEditor === undefined,
      contentKey: activeEditor === undefined ? undefined : source,
      destroyPreview: destroyCardLinkWidget,
      sourceFrom: sourceRange.from,
      sourceRange,
      state,
      updatePreview: (host: HTMLElement, view: EditorView) => {
        if (activeEditor) renderCardLinkWidget(host, view, options)
        else updateCardLinkWidgetOptions(host, options)
      },
    },
  )
}

export function createMdxCardLinkEditorTrigger(
  state: EditorState,
  sourceRange: CardLinkSourceRange,
) {
  const id = `mdx:card-link-editor-trigger:${String(sourceRange.from)}`
  return createBlockWidget(
    (view) => {
      const host = document.createElement('div')
      host.className = 'contents'
      const root = createRoot(host)
      root.render(
        createElement(MdxCardLinkEditorTrigger, {
          onOpen: () => {
            openEditor(view, sourceRange)
          },
        }),
      )
      cardLinkTriggerRoots.set(host, root)
      return host
    },
    id,
    {
      attachDecorators: false,
      destroyPreview: (host) => {
        const root = cardLinkTriggerRoots.get(host)
        if (root)
          queueMicrotask(() => {
            root.unmount()
          })
        cardLinkTriggerRoots.delete(host)
      },
      sourceFrom: sourceRange.from,
      sourceRange,
      state,
    },
  )
}

const cardLinkTriggerRoots = new WeakMap<HTMLElement, Root>()
