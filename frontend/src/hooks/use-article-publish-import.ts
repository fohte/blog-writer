import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as Y from 'yjs'

import {
  splitArticleContent,
  stripLeadingNewlines,
} from '#article/article-content-parts'
import {
  type ArticlePublishImportChoice,
  compareArticlePublishImportWithBody,
} from '#article/article-publish-import'
import { compareArticlePublishBodies } from '#article/article-publish-import/body'
import { diff } from '#editor/text-diff'
import type { Article, SyncClientApi } from '#lib/sync-client'

const importOrigin = { type: 'article-publish-import' }

type UndoState = {
  manager: Y.UndoManager
  title: string
  frontmatter: string | undefined
  frontmatterEditorValue: string
  expectedTitle: string
  expectedFrontmatter: string
}

export function useArticlePublishImport({
  article,
  body,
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
  /**
   * Compared instead of the live body, so that typing does not rerun the
   * comparison. `apply` overwrites edits made since, so do not call it once the
   * live body differs.
   */
  body?: string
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
  const bodyParts =
    bodyContent === undefined ? undefined : splitArticleContent(bodyContent)
  const githubParts =
    githubContent == null ? undefined : splitArticleContent(githubContent)
  const baselineParts =
    baselineContent === undefined
      ? undefined
      : splitArticleContent(baselineContent)
  const bodyText =
    bodyContent === undefined
      ? undefined
      : stripLeadingNewlines(body ?? doc.getText('body').toJSON())
  const githubBodyText =
    githubParts === undefined
      ? undefined
      : stripLeadingNewlines(githubParts.body)
  const baselineBodyText =
    baselineParts === undefined
      ? undefined
      : stripLeadingNewlines(baselineParts.body)
  const bodyComparisonInput = useMemo(() => {
    if (
      bodyText === undefined ||
      githubBodyText === undefined ||
      format === undefined
    ) {
      return undefined
    }
    return {
      baselineBody: baselineBodyText,
      body: bodyText,
      format,
      githubBody: githubBodyText,
    }
  }, [baselineBodyText, bodyText, format, githubBodyText])
  const bodyComparisonPromise = useMemo(
    () =>
      bodyComparisonInput === undefined
        ? undefined
        : compareArticlePublishBodies(bodyComparisonInput),
    [bodyComparisonInput],
  )
  const [bodyComparisonState, setBodyComparisonState] = useState<{
    input: NonNullable<typeof bodyComparisonInput>
    value: Awaited<ReturnType<typeof compareArticlePublishBodies>>
  }>()
  const [choices, setChoices] = useState<
    Record<string, ArticlePublishImportChoice | undefined>
  >({})
  const [expandedIds, setExpandedIds] = useState<string[]>([])
  const [importedSource, setImportedSource] = useState<
    { key: string; githubContent: string } | undefined
  >()
  const [undoState, setUndoState] = useState<UndoState>()
  const undoStateRef = useRef<UndoState | undefined>(undefined)
  const expectedSettingsObservedRef = useRef(false)
  const undoingRef = useRef(false)
  const [error, setError] = useState<string>()
  const bodyComparison =
    bodyComparisonState !== undefined &&
    bodyComparisonState.input === bodyComparisonInput
      ? bodyComparisonState.value
      : undefined
  const comparison = useMemo(() => {
    if (
      bodyComparison === undefined ||
      bodyContent === undefined ||
      githubContent == null ||
      format === undefined
    ) {
      return undefined
    }
    return compareArticlePublishImportWithBody(
      {
        baselineContent,
        bodyContent,
        githubContent,
        format,
        fields,
        title: article.title,
        titleIsTemplate: /^title:[ \t]*\{\{ title \}\}/m.test(
          frontmatterTemplate,
        ),
      },
      bodyComparison,
    )
  }, [
    article.title,
    baselineContent,
    bodyComparison,
    bodyContent,
    fields,
    format,
    frontmatterTemplate,
    githubContent,
  ])
  const imported =
    key !== undefined &&
    githubContent !== undefined &&
    githubContent !== null &&
    importedSource?.key === key &&
    importedSource.githubContent === githubContent

  const clearUndo = useCallback(() => {
    const state = undoStateRef.current
    if (state === undefined) return
    undoStateRef.current = undefined
    expectedSettingsObservedRef.current = false
    state.manager.destroy()
    setUndoState(undefined)
  }, [])

  useEffect(() => {
    if (
      importedSource === undefined ||
      (importedSource.key === key &&
        importedSource.githubContent === githubContent)
    ) {
      return
    }
    clearUndo()
    setImportedSource(undefined)
  }, [clearUndo, githubContent, importedSource, key])

  useEffect(() => {
    if (
      bodyComparisonPromise === undefined ||
      bodyComparisonInput === undefined
    ) {
      setBodyComparisonState(undefined)
      return
    }
    let cancelled = false
    setBodyComparisonState(undefined)
    setChoices({})
    void bodyComparisonPromise.then((value) => {
      if (!cancelled)
        setBodyComparisonState({ input: bodyComparisonInput, value })
    })
    return () => {
      cancelled = true
    }
  }, [bodyComparisonInput, bodyComparisonPromise])

  useEffect(() => {
    setChoices((current) => (Object.keys(current).length === 0 ? current : {}))
  }, [
    article.title,
    baselineParts?.frontmatter,
    bodyParts?.frontmatter,
    fields,
    frontmatterTemplate,
    githubParts?.frontmatter,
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
      setError(undefined)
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
    if (importedContent === undefined) {
      setError(
        '公開先の frontmatter を読み取れないため、変更を取り込めません。',
      )
      return false
    }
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
      frontmatterEditorValue: frontmatterTemplate,
      expectedTitle: nextTitle ?? previousTitle,
      expectedFrontmatter: frontmatter,
    }
    expectedSettingsObservedRef.current =
      (nextTitle ?? previousTitle) === previousTitle &&
      frontmatter === previousFrontmatter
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
    setImportedSource({ key, githubContent })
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
    if (state === undefined) return undefined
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
    setImportedSource(undefined)
    setChoices({})
    setError(undefined)
    return {
      frontmatter: state.frontmatter,
      editorFrontmatter: state.frontmatterEditorValue,
    }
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
    hasBaseline: baselineContent !== undefined,
    checking: isReady && bodyComparison === undefined,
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
