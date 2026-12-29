import { useEffect, useRef, useState } from 'react'
import * as Y from 'yjs'

import type { Finding, Source } from '#article/index'
import {
  addSource,
  deleteSource,
  getBody,
  listEvidence,
  listFindings,
  listSources,
  observeEvidence,
  observeSources,
  updateSource,
} from '#article/index'
import type { SourceDetailBodyState } from '#components/source-detail-view'
import {
  type PendingSource,
  type SourceEvidence,
  SourcePanelView,
} from '#components/source-panel-view'
import { useOnline } from '#hooks/use-online'
import { useSourcesSeenAt } from '#hooks/use-sources-seen-at'
import {
  deleteSourceBody,
  failedFetchStatus,
  getSourceBody,
} from '#lib/source-api'
import { getSourceHost, isSourceOpenable } from '#research/source-format'
import type { SourceInput } from '#research/source-ingestion'
import { importSource } from '#research/source-ingestion'

type SourcePanelProps = {
  articleId: string
  doc: Y.Doc
  visible: boolean
  isMobile: boolean
  onDetailOpenChange?: ((open: boolean) => void) | undefined
  onCloseMobilePanel: () => void
}

type SourceBodyLoadState = {
  articleId: string
  doc: Y.Doc
  sourceId: string
  state: SourceDetailBodyState
}

type LoadedSourceBodyKey = {
  articleId: string
  doc: Y.Doc
  sourceId: string
}

type SourceSnapshot = {
  sources: Source[]
  findings: Finding[]
  evidence: SourceEvidence[]
}

function getSourceEvidence(doc: Y.Doc): SourceEvidence[] {
  return listEvidence(doc).map(({ sourceId, verdict, edited }) => ({
    sourceId,
    needsReview: edited || verdict !== 'supported',
    edited,
  }))
}

function isSameEvidence(left: SourceEvidence[], right: SourceEvidence[]) {
  return (
    left.length === right.length &&
    left.every(
      (item, index) =>
        item.sourceId === right[index]?.sourceId &&
        item.needsReview === right[index].needsReview &&
        item.edited === right[index].edited,
    )
  )
}

function getSnapshot(doc: Y.Doc): SourceSnapshot {
  return {
    sources: listSources(doc),
    findings: listFindings(doc),
    evidence: getSourceEvidence(doc),
  }
}

function extractUrls(text: string): string[] {
  return [...text.matchAll(/https?:\/\/[^\s<>()[\]{}]+/gi)].map(([url]) =>
    url.replace(/[.,;!?]+$/, ''),
  )
}

function urlLabel(url: string): string {
  return getSourceHost(url) ?? url
}

function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLInputElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  )
}

export function SourcePanel({
  articleId,
  doc,
  visible,
  isMobile,
  onDetailOpenChange,
  onCloseMobilePanel,
}: SourcePanelProps) {
  const online = useOnline()
  const seenAt = useSourcesSeenAt(articleId, visible)
  const [snapshot, setSnapshot] = useState(() => getSnapshot(doc))
  const [pending, setPending] = useState<PendingSource[]>([])
  const [selectedSourceId, setSelectedSourceId] = useState<string | null>(null)
  const [bodyLoadState, setBodyLoadState] = useState<SourceBodyLoadState>()
  const loadedBodyKey = useRef<LoadedSourceBodyKey | undefined>(undefined)
  const [bodyRetry, setBodyRetry] = useState(0)
  const [pasteTargetId, setPasteTargetId] = useState<string | null>(null)
  const [pastedBody, setPastedBody] = useState('')
  const [error, setError] = useState<string>()
  const requests = useRef(new Map<string, AbortController>())
  const selectedSource = snapshot.sources.find(
    (source) => source.id === selectedSourceId,
  )

  useEffect(() => {
    const refresh = () => {
      setSnapshot(getSnapshot(doc))
    }
    refresh()
    const body = getBody(doc)
    const unobserveSources = observeSources(doc, refresh)
    // A separate listener: both observers watch the sources map, and yjs drops every registration of a listener on its first unobserve.
    const unobserveEvidence = observeEvidence(doc, () => {
      refresh()
    })
    // Editing a checked sentence turns its evidence into "edited after check".
    // Body edits arrive per keystroke, so keep the state when the counts stay the same.
    const refreshEvidence = () => {
      const evidence = getSourceEvidence(doc)
      setSnapshot((current) =>
        isSameEvidence(current.evidence, evidence)
          ? current
          : { ...current, evidence },
      )
    }
    body.observe(refreshEvidence)
    return () => {
      unobserveSources()
      unobserveEvidence()
      body.unobserve(refreshEvidence)
    }
  }, [doc])

  useEffect(
    () => () => {
      for (const controller of requests.current.values()) controller.abort()
      requests.current.clear()
    },
    [],
  )

  useEffect(() => {
    if (
      selectedSourceId !== null &&
      !isSourceOpenable(selectedSource?.status ?? '')
    ) {
      setSelectedSourceId(null)
    }
  }, [selectedSource, selectedSourceId])

  useEffect(() => {
    onDetailOpenChange?.(
      selectedSourceId !== null &&
        isSourceOpenable(selectedSource?.status ?? ''),
    )
  }, [onDetailOpenChange, selectedSource?.status, selectedSourceId])

  useEffect(() => () => onDetailOpenChange?.(false), [onDetailOpenChange])

  useEffect(() => {
    if (
      selectedSourceId === null ||
      !isSourceOpenable(selectedSource?.status ?? '')
    ) {
      loadedBodyKey.current = undefined
      setBodyLoadState(undefined)
      return
    }
    const loadedKey = loadedBodyKey.current
    if (
      loadedKey?.articleId === articleId &&
      loadedKey.doc === doc &&
      loadedKey.sourceId === selectedSourceId
    ) {
      return
    }
    if (!online) {
      setBodyLoadState({
        articleId,
        doc,
        sourceId: selectedSourceId,
        state: { kind: 'offline' },
      })
      return
    }

    const controller = new AbortController()
    let active = true
    setBodyLoadState({
      articleId,
      doc,
      sourceId: selectedSourceId,
      state: { kind: 'loading' },
    })
    void getSourceBody(
      fetch,
      articleId,
      selectedSourceId,
      controller.signal,
    ).match(
      (body) => {
        if (active && !controller.signal.aborted) {
          loadedBodyKey.current = {
            articleId,
            doc,
            sourceId: selectedSourceId,
          }
          setBodyLoadState({
            articleId,
            doc,
            sourceId: selectedSourceId,
            state: { kind: 'loaded', body },
          })
        }
      },
      (loadError) => {
        if (active && !controller.signal.aborted) {
          loadedBodyKey.current = undefined
          console.warn('Source body request failed', loadError)
          setBodyLoadState({
            articleId,
            doc,
            sourceId: selectedSourceId,
            state: { kind: 'error' },
          })
        }
      },
    )
    return () => {
      active = false
      controller.abort()
    }
  }, [
    articleId,
    bodyRetry,
    doc,
    online,
    selectedSource?.status,
    selectedSourceId,
  ])

  const beginImport = (
    id: string,
    label: string,
    input: SourceInput,
    fallback: Pick<Source, 'kind' | 'title' | 'url' | 'fileName'>,
    existingSource?: Source,
  ) => {
    const controller = new AbortController()
    requests.current.set(id, controller)
    setError(undefined)
    setPending((current) => [...current, { id, label }])
    const persistSource = (fields: Omit<Source, 'id' | 'addedAt'>) => {
      const saved = existingSource
        ? updateSource(doc, id, fields)
        : addSource(doc, { id, ...fields })
      saved.match(
        () => undefined,
        () => {
          setError('資料を保存できませんでした。')
        },
      )
    }
    void importSource(fetch, articleId, id, input, controller.signal)
      .match(
        (imported) => {
          if (controller.signal.aborted) return
          const sourceFields = {
            ...imported,
            kind: existingSource?.kind ?? imported.kind,
            url: imported.url ?? existingSource?.url ?? null,
            fileName: imported.fileName ?? existingSource?.fileName ?? null,
            checkedAt: new Date().toISOString(),
            status: 'ready' as const,
            summary: existingSource?.summary ?? '',
            publishedAt:
              imported.publishedAt ?? existingSource?.publishedAt ?? null,
          }
          doc.transact(() => {
            persistSource(sourceFields)
          })
          setPastedBody('')
          setPasteTargetId(null)
        },
        (importError) => {
          if (controller.signal.aborted) return
          setError(importError.message)
          if (!existingSource) {
            doc.transact(() => {
              persistSource({
                ...fallback,
                checkedAt: null,
                status: failedFetchStatus(importError),
                summary: '',
                publishedAt: null,
              })
            })
          }
        },
      )
      .finally(() => {
        requests.current.delete(id)
        setPending((current) => current.filter((item) => item.id !== id))
      })
  }

  const addUrl = (url: string) => {
    const id = crypto.randomUUID()
    const title = urlLabel(url)
    beginImport(
      id,
      title,
      { kind: 'url', url },
      { kind: 'url', title, url, fileName: null },
    )
  }

  const addFile = (file: File) => {
    const id = crypto.randomUUID()
    const title = file.name.replace(/\.[^.]+$/, '') || file.name
    beginImport(
      id,
      file.name,
      { kind: 'file', file },
      { kind: 'file', title, url: null, fileName: file.name },
    )
  }

  const addUrlsFromText = (text: string) => {
    const urls = extractUrls(text)
    if (urls.length === 0) {
      setError('URL を読み取れませんでした。')
      return false
    }
    urls.forEach(addUrl)
    return true
  }

  const handleTransfer = (transfer: DataTransfer) => {
    const files = [...transfer.files]
    const urls = extractUrls(
      transfer.getData('text/uri-list') || transfer.getData('text/plain'),
    )
    if (files.length === 0 && urls.length === 0) return false
    files.forEach(addFile)
    urls.forEach(addUrl)
    return true
  }

  return (
    <SourcePanelView
      bodyState={
        bodyLoadState?.articleId === articleId &&
        bodyLoadState.doc === doc &&
        bodyLoadState.sourceId === selectedSourceId
          ? bodyLoadState.state
          : online
            ? { kind: 'loading' }
            : { kind: 'offline' }
      }
      error={error}
      evidence={snapshot.evidence}
      findings={snapshot.findings}
      isMobile={isMobile}
      onAddFile={addFile}
      onAddUrl={addUrlsFromText}
      onDeleteSource={(id) => {
        void deleteSourceBody(fetch, articleId, id).match(
          () => {
            const deleted = deleteSource(doc, id)
            if (deleted.isErr()) {
              setError('資料を削除できませんでした。')
              return
            }
            if (selectedSourceId === id) setSelectedSourceId(null)
          },
          (deleteError) => {
            setError(deleteError.message)
          },
        )
      }}
      onDragOver={(event) => {
        if (isEditableTarget(event.target)) return
        if (event.dataTransfer.types.length > 0) event.preventDefault()
      }}
      onDrop={(event) => {
        if (isEditableTarget(event.target)) return
        if (handleTransfer(event.dataTransfer)) {
          event.preventDefault()
          setSelectedSourceId(null)
        }
      }}
      onPaste={(event) => {
        if (isEditableTarget(event.target)) return
        if (handleTransfer(event.clipboardData)) {
          event.preventDefault()
          setSelectedSourceId(null)
        }
      }}
      onPastedBodyChange={setPastedBody}
      onPasteTarget={(id) => {
        setPasteTargetId(id)
        setPastedBody('')
      }}
      onSavePastedBody={(source) => {
        const body = pastedBody.trim()
        if (body.length === 0) return
        beginImport(
          source.id,
          source.title,
          { kind: 'pasted', title: source.title, body, url: source.url },
          source,
          source,
        )
      }}
      onBackToSources={() => {
        loadedBodyKey.current = undefined
        setBodyLoadState(undefined)
        setSelectedSourceId(null)
      }}
      onClosePanel={() => {
        loadedBodyKey.current = undefined
        setBodyLoadState(undefined)
        setSelectedSourceId(null)
        onCloseMobilePanel()
      }}
      onSelectSource={(id) => {
        setError(undefined)
        setSelectedSourceId(id)
      }}
      onRetryBody={() => {
        setBodyRetry((current) => current + 1)
      }}
      pasteTargetId={pasteTargetId}
      pastedBody={pastedBody}
      pending={pending}
      selectedSourceId={selectedSourceId}
      seenAt={seenAt}
      sources={snapshot.sources}
    />
  )
}
