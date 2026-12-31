import { forceParsing } from '@codemirror/language'
import type { Extension } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { act, createRef, type RefObject } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, vi } from 'vitest'
import * as Y from 'yjs'

import { getBody } from '#article/body'
import type { ArticleImageUploader } from '#editor/image-upload'
import { MarkdownEditor, type MarkdownEditorHandle } from '#editor/index'
import type { OgpFetcher } from '#lib/ogp-api'
import {
  createMoveHistory,
  createOutlineEditorExtension,
  type MoveHistory,
} from '#outline/index'

interface MountedMarkdownEditor {
  body: Y.Text
  content: HTMLElement | null
  doc: Y.Doc
  editor: RefObject<MarkdownEditorHandle | null>
  history: MoveHistory
  host: HTMLDivElement
  updateExtensions: (extensions: Extension[]) => void
}

type MarkdownEditorMountOptions = {
  className?: string
  initialSelection?: { anchor: number; head?: number }
  uploadArticleImage?: ArticleImageUploader
  fetchOgp?: OgpFetcher
  enableBlockMovement?: boolean
  forceParseOnMount?: boolean
  prepareDoc?: (doc: Y.Doc) => void
  parent?: HTMLElement
}

export type EvidenceFixture = {
  id: string
  from: number
  to: number
  claim: string
  sourceId: string | null
  quote: string
  verdict: 'supported' | 'insufficient' | 'outdated' | 'contradicted'
  checkedAt: string
}

const cleanups: (() => void)[] = []

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})

afterEach(() => {
  for (const cleanup of cleanups) cleanup()
  cleanups.length = 0
  vi.unstubAllGlobals()
})

export function mountMarkdownEditor(
  value: string,
  extensions: Extension[] = [],
  extensionFactory?: (doc: Y.Doc) => Extension[],
  options: MarkdownEditorMountOptions = {},
): MountedMarkdownEditor {
  const host = document.createElement('div')
  const parent = options.parent ?? document.body
  parent.append(host)
  const root: Root = createRoot(host)
  const doc = new Y.Doc()
  const body = getBody(doc)
  body.insert(0, value)
  options.prepareDoc?.(doc)
  const editor = createRef<MarkdownEditorHandle>()
  const history = createMoveHistory(doc)
  const mountedView: { current: EditorView | null } = { current: null }
  const mountedExtensions = [
    ...extensions,
    ...(extensionFactory?.(doc) ?? []),
    ...(options.enableBlockMovement === true
      ? [createOutlineEditorExtension(history)]
      : []),
  ]

  act(() => {
    root.render(
      <MarkdownEditor
        extensions={mountedExtensions}
        {...(options.className !== undefined
          ? { className: options.className }
          : {})}
        {...(options.initialSelection !== undefined
          ? { initialSelection: options.initialSelection }
          : {})}
        {...(options.uploadArticleImage !== undefined
          ? { uploadArticleImage: options.uploadArticleImage }
          : {})}
        {...(options.fetchOgp !== undefined
          ? { fetchOgp: options.fetchOgp }
          : {})}
        history={history}
        onViewChange={(view) => {
          mountedView.current = view
        }}
        ref={editor}
        text={body}
      />,
    )
  })

  cleanups.push(() => {
    act(() => {
      root.unmount()
    })
    history.destroy()
    doc.destroy()
    host.remove()
  })

  const view = mountedView.current
  if (view === null) {
    throw new Error('MarkdownEditor did not provide an EditorView')
  }
  if (options.forceParseOnMount !== false) {
    // Tests read the initial DOM synchronously, so finish parsing before returning.
    act(() => {
      forceParsing(view, view.state.doc.length, Infinity)
    })
  }

  return {
    body,
    content: host.querySelector<HTMLElement>('.cm-content'),
    doc,
    editor,
    history,
    host,
    updateExtensions: (extensions) => {
      act(() => {
        root.render(
          <MarkdownEditor
            extensions={extensions}
            {...(options.className !== undefined
              ? { className: options.className }
              : {})}
            {...(options.initialSelection !== undefined
              ? { initialSelection: options.initialSelection }
              : {})}
            {...(options.uploadArticleImage !== undefined
              ? { uploadArticleImage: options.uploadArticleImage }
              : {})}
            {...(options.fetchOgp !== undefined
              ? { fetchOgp: options.fetchOgp }
              : {})}
            history={history}
            ref={editor}
            text={body}
          />,
        )
      })
    },
  }
}

export function seedEvidence(doc: Y.Doc, evidence: EvidenceFixture): void {
  const body = getBody(doc)
  const data = new Y.Map<unknown>()
  data.set(
    'from',
    Y.relativePositionToJSON(
      Y.createRelativePositionFromTypeIndex(body, evidence.from, 1),
    ),
  )
  data.set(
    'to',
    Y.relativePositionToJSON(
      Y.createRelativePositionFromTypeIndex(body, evidence.to, -1),
    ),
  )
  data.set('claim', evidence.claim)
  data.set('sourceId', evidence.sourceId)
  data.set('quote', evidence.quote)
  data.set('verdict', evidence.verdict)
  data.set('checkedAt', evidence.checkedAt)
  doc.getMap<Y.Map<unknown>>('evidence').set(evidence.id, data)
}
