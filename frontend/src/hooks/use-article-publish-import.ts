import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as Y from 'yjs'

import {
  type ArticlePublishImportChoice,
  compareArticlePublishImport,
} from '#article/article-publish-import'
import { diff } from '#editor/text-diff'
import type { Article, SyncClientApi } from '#lib/sync-client'

const importOrigin = { type: 'article-publish-import' }

type UndoState = {
  manager: Y.UndoManager
  title: string
  frontmatter: string | undefined
  expectedTitle: string
  expectedFrontmatter: string
}

export function useArticlePublishImport({
  article,
  bodyContent,
  client,
  destinationId,
  doc,
  fields,
  format,
  frontmatterTemplate,
  githubContent,
  pullRequestUrl,
}: {
  article: Article
  bodyContent: string | undefined
  client: SyncClientApi
  destinationId: string | undefined
  doc: Y.Doc
  fields: { key: string; label: string }[]
  format: 'markdown' | 'mdx' | undefined
  frontmatterTemplate: string
  githubContent: string | null | undefined
  pullRequestUrl: string | null
}) {
  const key =
    destinationId === undefined
      ? undefined
      : JSON.stringify([destinationId, pullRequestUrl])
  const baselineContent =
    key === undefined
      ? undefined
      : doc.getMap<string>('lastSharedArticles').get(key)
  const isReady =
    destinationId !== undefined &&
    format !== undefined &&
    bodyContent !== undefined &&
    githubContent != null
  const [comparisonState, setComparisonState] = useState<{
    signature: string
    value: Awaited<ReturnType<typeof compareArticlePublishImport>>
  }>()
  const [choices, setChoices] = useState<
    Record<string, ArticlePublishImportChoice | undefined>
  >({})
  const [expandedIds, setExpandedIds] = useState<string[]>([])
  const [imported, setImported] = useState(false)
  const [undoState, setUndoState] = useState<UndoState>()
  const undoStateRef = useRef<UndoState | undefined>(undefined)
  const expectedSettingsObservedRef = useRef(false)
  const undoingRef = useRef(false)
  const [error, setError] = useState<string>()
  const signature = useMemo(
    () =>
      JSON.stringify([
        baselineContent,
        bodyContent,
        githubContent,
        format,
        article.title,
        frontmatterTemplate,
      ]),
    [
      article.title,
      baselineContent,
      bodyContent,
      format,
      frontmatterTemplate,
      githubContent,
    ],
  )
  const comparison =
    comparisonState?.signature === signature ? comparisonState.value : undefined

  const clearUndo = useCallback(() => {
    const state = undoStateRef.current
    if (state === undefined) return
    undoStateRef.current = undefined
    expectedSettingsObservedRef.current = false
    state.manager.destroy()
    setUndoState(undefined)
  }, [])

  useEffect(() => {
    if (!isReady) return
    let cancelled = false
    setComparisonState(undefined)
    setChoices({})
    void compareArticlePublishImport({
      baselineContent,
      bodyContent,
      githubContent,
      format,
      fields,
      title: article.title,
      titleIsTemplate: /^title:[ \t]*\{\{ title \}\}/m.test(
        frontmatterTemplate,
      ),
    }).then((value) => {
      if (!cancelled) setComparisonState({ signature, value })
    })
    return () => {
      cancelled = true
    }
  }, [
    article.title,
    baselineContent,
    bodyContent,
    fields,
    format,
    frontmatterTemplate,
    githubContent,
    isReady,
    signature,
  ])

  useEffect(() => {
    const body = doc.getText('body')
    const invalidate = (_event: Y.YTextEvent, transaction: Y.Transaction) => {
      if (
        undoStateRef.current !== undefined &&
        !undoingRef.current &&
        transaction.origin !== importOrigin
      ) {
        clearUndo()
      }
    }
    body.observe(invalidate)
    return () => {
      body.unobserve(invalidate)
      clearUndo()
    }
  }, [clearUndo, doc])

  useEffect(() => {
    const state = undoStateRef.current
    if (state === undefined) return
    if (
      article.title === state.expectedTitle &&
      article.exportFrontmatter === state.expectedFrontmatter
    ) {
      expectedSettingsObservedRef.current = true
      return
    }
    if (expectedSettingsObservedRef.current) clearUndo()
  }, [article.exportFrontmatter, article.title, clearUndo])

  const choose = useCallback(
    (id: string, choice: ArticlePublishImportChoice) => {
      setChoices((current) => ({ ...current, [id]: choice }))
    },
    [],
  )
  const toggleExpanded = useCallback((id: string) => {
    setExpandedIds((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id],
    )
  }, [])

  const apply = useCallback(() => {
    if (
      comparison === undefined ||
      bodyContent === undefined ||
      githubContent == null ||
      key === undefined
    )
      return false
    const importedContent = comparison.buildImport(choices)
    if (importedContent === undefined) return false
    const { frontmatter, body: nextBody, title: nextTitle } = importedContent
    const previousTitle = article.title
    const previousFrontmatter = article.exportFrontmatter
    const settings = client.updateArticleExportSettings(article.id, {
      exportFrontmatter: frontmatter,
    })
    if (settings.isErr()) {
      setError(settings.error.message)
      return false
    }
    if (nextTitle !== undefined && nextTitle !== previousTitle) {
      const titleResult = client.updateArticleTitle(article.id, nextTitle)
      if (titleResult.isErr()) {
        client
          .updateArticleExportSettings(article.id, {
            exportFrontmatter: previousFrontmatter,
          })
          .match(
            () => undefined,
            () => undefined,
          )
        setError(titleResult.error.message)
        return false
      }
    }

    const body = doc.getText('body')
    const records = doc.getMap<string>('lastSharedArticles')
    const manager = new Y.UndoManager([body, records], {
      captureTimeout: 0,
      trackedOrigins: new Set([importOrigin]),
    })
    const undo: UndoState = {
      manager,
      title: previousTitle,
      frontmatter: previousFrontmatter,
      expectedTitle: nextTitle ?? previousTitle,
      expectedFrontmatter: frontmatter,
    }
    expectedSettingsObservedRef.current = false
    undoStateRef.current = undo
    const changes = diff(body.toJSON(), nextBody)
    doc.transact(() => {
      for (const change of [...changes].reverse()) {
        body.delete(change.from, change.to - change.from)
        if (change.insert !== '') body.insert(change.from, change.insert)
      }
      records.set(key, githubContent)
    }, importOrigin)
    setUndoState(undo)
    setImported(true)
    setError(undefined)
    return true
  }, [
    article.exportFrontmatter,
    article.id,
    article.title,
    bodyContent,
    client,
    comparison,
    doc,
    frontmatterTemplate,
    githubContent,
    key,
    choices,
  ])

  const undo = useCallback(() => {
    const state = undoStateRef.current
    if (state === undefined) return
    undoingRef.current = true
    state.manager.undo()
    const titleResult = client.updateArticleTitle(article.id, state.title)
    const settingsResult = client.updateArticleExportSettings(article.id, {
      exportFrontmatter: state.frontmatter,
    })
    titleResult.match(
      () => undefined,
      (updateError) => {
        setError(updateError.message)
      },
    )
    settingsResult.match(
      () => undefined,
      (updateError) => {
        setError(updateError.message)
      },
    )
    undoStateRef.current = undefined
    expectedSettingsObservedRef.current = false
    state.manager.destroy()
    undoingRef.current = false
    setUndoState(undefined)
    setImported(false)
    setChoices({})
  }, [article.id, client])

  const canImport =
    comparison !== undefined &&
    comparison.changes.every(
      (change) => !change.conflict || choices[change.id] !== undefined,
    )
  return {
    changes: comparison?.changes ?? [],
    bodyChanges: comparison?.bodyChanges ?? [],
    hasGithubChanges: comparison?.hasGithubChanges ?? false,
    hasBodyChanges: comparison?.hasBodyChanges ?? false,
    checking: isReady && comparison === undefined,
    imported,
    undoAvailable: undoState !== undefined,
    error,
    choices,
    expandedIds,
    canImport,
    choose,
    toggleExpanded,
    apply,
    undo,
    clearUndo,
  }
}
