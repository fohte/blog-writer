import { defaultKeymap } from '@codemirror/commands'
import { markdown } from '@codemirror/lang-markdown'
import { syntaxHighlighting } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { Compartment, EditorState, type Extension } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react'
import { yCollab } from 'y-codemirror.next'
import * as Y from 'yjs'

import { getBody } from '#article/body'
import {
  listEvidence,
  observeEvidence,
  removeEvidence,
} from '#article/evidence'
import { listSources } from '#article/sources'
import { ClaimEvidenceCard } from '#components/claim-evidence-card'
import { MarkdownEditorImageUploadError } from '#components/markdown-editor-image-upload-error'
import { evidenceDecorations } from '#editor/evidence-decorations'
import {
  type ArticleImageUploader,
  imageUploadExtension,
} from '#editor/image-upload'
import {
  blockWidgetOgpFetcher,
  markdownBlockWidgets,
} from '#editor/markdown-block-widgets'
import { markdownDecorations } from '#editor/markdown-decorations'
import { markdownEditorHistory } from '#editor/markdown-editor-history'
import { replaceBody } from '#editor/replace-body'
import { editorTheme, markdownHighlightStyle } from '#editor/theme'
import { createOgpFetcherCache, type OgpFetcher } from '#lib/ogp-api'
import { markdownExtensions } from '#markdown/parser'
import type { MoveHistory } from '#outline/move-history'

export interface MarkdownEditorHandle {
  replaceBody(value: string): void
}

export interface MarkdownEditorProps {
  text: Y.Text
  extensions?: Extension[]
  initialSelection?: { anchor: number; head?: number }
  ariaLabel?: string
  className?: string
  enableEvidence?: boolean
  uploadArticleImage?: ArticleImageUploader
  fetchOgp?: OgpFetcher | undefined
  history: MoveHistory
  onViewChange?: (view: EditorView | null) => void
}

const noExtensions: Extension[] = []

function runHistoryStep(history: MoveHistory, step: 'undo' | 'redo') {
  return (view: EditorView) =>
    history[step](view).match(
      () => true,
      () => true,
    )
}

export const MarkdownEditor = forwardRef<
  MarkdownEditorHandle,
  MarkdownEditorProps
>(function MarkdownEditor(
  {
    text,
    extensions = noExtensions,
    initialSelection,
    ariaLabel = 'Article body',
    className,
    enableEvidence = true,
    uploadArticleImage,
    fetchOgp,
    history,
    onViewChange,
  },
  ref,
) {
  const [imageUploadError, setImageUploadError] = useState<string>()
  const [activeEvidenceId, setActiveEvidenceId] = useState<string>()
  const [evidenceVersion, setEvidenceVersion] = useState(0)
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const extensionsCompartment = useRef(new Compartment()).current
  const evidenceExtensionsCompartment = useRef(new Compartment()).current
  const initialSelectionAtMount = useRef(initialSelection).current
  const uploadArticleImageRef = useRef(uploadArticleImage)
  uploadArticleImageRef.current = uploadArticleImage
  const fetchOgpRef = useRef(fetchOgp)
  fetchOgpRef.current = fetchOgp
  const cachedOgpFetcherRef = useRef<OgpFetcher | null>(null)
  if (cachedOgpFetcherRef.current === null) {
    cachedOgpFetcherRef.current = createOgpFetcherCache(
      () => fetchOgpRef.current,
    )
  }
  const onViewChangeRef = useRef(onViewChange)
  const openEvidence = useCallback((id: string) => {
    setActiveEvidenceId((current) => (current === id ? undefined : id))
  }, [])
  const evidenceExtensions = useMemo(
    () => [
      ...(enableEvidence && text.doc !== null
        ? [evidenceDecorations(text.doc, openEvidence)]
        : []),
    ],
    [enableEvidence, openEvidence, text],
  )
  const initialEvidenceExtensions = useRef(evidenceExtensions).current
  const initialCustomExtensions = useRef(extensions).current
  const appliedEvidenceExtensions = useRef(initialEvidenceExtensions)
  const appliedCustomExtensions = useRef(initialCustomExtensions)

  useEffect(() => {
    onViewChangeRef.current = onViewChange
  }, [onViewChange])

  useImperativeHandle(
    ref,
    () => ({
      replaceBody(value) {
        const view = viewRef.current
        if (view) replaceBody(view, value)
      },
    }),
    [],
  )

  useEffect(() => {
    if (activeEvidenceId === undefined) return
    const closeEvidence = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setActiveEvidenceId(undefined)
    }
    window.addEventListener('keydown', closeEvidence)
    return () => {
      window.removeEventListener('keydown', closeEvidence)
    }
  }, [activeEvidenceId])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: text.toJSON(),
        ...(initialSelectionAtMount
          ? { selection: initialSelectionAtMount }
          : {}),
        extensions: [
          markdown({
            extensions: markdownExtensions,
            codeLanguages: languages,
          }),
          syntaxHighlighting(markdownHighlightStyle),
          markdownDecorations,
          markdownBlockWidgets,
          markdownEditorHistory.of(history),
          blockWidgetOgpFetcher.of(
            fetchOgp === undefined
              ? undefined
              : (cachedOgpFetcherRef.current ?? undefined),
          ),
          imageUploadExtension(
            () => uploadArticleImageRef.current,
            setImageUploadError,
            () => {
              setImageUploadError(undefined)
            },
          ),
          editorTheme,
          EditorView.lineWrapping,
          history.extension,
          keymap.of([
            {
              key: 'Mod-z',
              run: runHistoryStep(history, 'undo'),
            },
            {
              key: 'Mod-Shift-z',
              run: runHistoryStep(history, 'redo'),
            },
            {
              key: 'Mod-y',
              run: runHistoryStep(history, 'redo'),
            },
            ...defaultKeymap,
          ]),
          EditorView.contentAttributes.of({
            'aria-label': ariaLabel,
            'aria-multiline': 'true',
            role: 'textbox',
            spellcheck: 'false',
          }),
          yCollab(text, null, { undoManager: false }),
          evidenceExtensionsCompartment.of(initialEvidenceExtensions),
          extensionsCompartment.of(initialCustomExtensions),
        ],
      }),
    })

    viewRef.current = view
    onViewChangeRef.current?.(view)

    return () => {
      view.destroy()
      onViewChangeRef.current?.(null)
      viewRef.current = null
    }
  }, [
    ariaLabel,
    evidenceExtensionsCompartment,
    extensionsCompartment,
    history,
    initialCustomExtensions,
    initialEvidenceExtensions,
    text,
  ])

  useEffect(() => {
    if (appliedEvidenceExtensions.current === evidenceExtensions) return
    appliedEvidenceExtensions.current = evidenceExtensions
    const view = viewRef.current
    if (view) {
      view.dispatch({
        effects: evidenceExtensionsCompartment.reconfigure(evidenceExtensions),
      })
    }
  }, [evidenceExtensions, evidenceExtensionsCompartment])

  useEffect(() => {
    if (appliedCustomExtensions.current === extensions) return
    appliedCustomExtensions.current = extensions
    const view = viewRef.current
    if (view) {
      view.dispatch({ effects: extensionsCompartment.reconfigure(extensions) })
    }
  }, [extensions, extensionsCompartment])

  useEffect(() => {
    const doc = text.doc
    if (!doc) return
    let observing = true
    const refresh = () => {
      if (!observing || activeEvidenceId === undefined) return
      requestAnimationFrame(() => {
        if (observing) setEvidenceVersion((version) => version + 1)
      })
    }
    const unobserve = observeEvidence(doc, refresh)
    const body = getBody(doc)
    body.observe(refresh)
    return () => {
      observing = false
      unobserve()
      body.unobserve(refresh)
    }
  }, [activeEvidenceId, text])

  const activeEvidence = useMemo(() => {
    if (!text.doc || activeEvidenceId === undefined) return undefined
    const evidence = listEvidence(text.doc).find(
      (item) => item.id === activeEvidenceId,
    )
    if (!evidence) return undefined
    const source =
      evidence.sourceId === null
        ? null
        : listSources(text.doc).find((item) => item.id === evidence.sourceId)
    if (evidence.sourceId !== null && !source) return undefined
    return {
      evidence,
      source: source ?? null,
    }
  }, [activeEvidenceId, evidenceVersion, text])

  return (
    <>
      <div className="relative h-full">
        <div
          className={
            className !== undefined && className.length > 0
              ? className
              : 'h-full'
          }
          ref={hostRef}
        />
        {activeEvidence ? (
          <div className="absolute right-4 top-4 z-20">
            <ClaimEvidenceCard
              source={activeEvidence.source}
              quote={activeEvidence.evidence.quote}
              verdict={activeEvidence.evidence.verdict}
              checkedAt={activeEvidence.evidence.checkedAt}
              edited={activeEvidence.evidence.edited}
              onRemove={() => {
                if (!text.doc) return
                removeEvidence(text.doc, activeEvidence.evidence.id)
                setActiveEvidenceId(undefined)
              }}
            />
          </div>
        ) : null}
      </div>
      {imageUploadError !== undefined ? (
        <MarkdownEditorImageUploadError message={imageUploadError} />
      ) : null}
    </>
  )
})
