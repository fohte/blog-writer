import { useEffect, useRef, useState } from 'react'
import type * as Y from 'yjs'

import { readBody } from '#article/body'
import {
  createArticleFrontmatter,
  createArticleFrontmatterForPublish,
  exportArticleBody,
  prependArticleFrontmatter,
  resolveArticleExportTarget,
} from '#article/export'
import { ArticlePublishView } from '#components/article-publish-view'
import type { ArticlePulls } from '#hooks/use-article-pulls'
import {
  ExportConflictError,
  type ExportDestination,
  getExportArticleFile,
  publishArticle,
} from '#lib/article-export-api'
import { countDiffLines } from '#lib/count-diff-lines'
import type { Article, SyncClientApi } from '#lib/sync-client'

type ArticlePublishContainerProps = {
  article: Article
  articlePulls: ArticlePulls
  doc: Y.Doc
  destinations: ExportDestination[]
  client: SyncClientApi
}

type PreparedPublish = {
  destinationId: string
  slug: string
  target: { date?: string; slug: string }
  frontmatter: string
  exportFrontmatter: string
  body: string
  content: string
  sha: string | null
  original: string
  added: number
  removed: number
  fetchedAt: number
}

type FrontmatterValues = {
  display: string
  stored: string
}

function publishFingerprint(
  destinationId: string,
  slug: string,
  frontmatter: string,
  exportFrontmatter: string,
  body: string,
) {
  return JSON.stringify([
    destinationId,
    slug,
    frontmatter,
    exportFrontmatter,
    body,
  ])
}

function defaultFrontmatter(destination: ExportDestination, article: Article) {
  const publishedAt = Date.now()
  return {
    display: createArticleFrontmatter(
      destination.frontmatter_template,
      article.title,
      publishedAt,
    ),
    stored: createArticleFrontmatterForPublish(
      destination.frontmatter_template,
      publishedAt,
    ),
  }
}

function savedFrontmatter(
  frontmatter: string,
  title: string,
): FrontmatterValues {
  return {
    display: createArticleFrontmatter(frontmatter, title, Date.now()),
    stored: frontmatter,
  }
}

export function ArticlePublishContainer({
  article,
  articlePulls,
  doc,
  destinations,
  client,
}: ArticlePublishContainerProps) {
  const savedDestinationExists = destinations.some(
    ({ id }) => id === article.exportDestinationId,
  )
  const onlyDestination =
    destinations.length === 1 ? destinations[0] : undefined
  const autoSelectDestination =
    article.exportDestinationId === undefined ? onlyDestination : undefined
  const initialDestination =
    destinations.find(({ id }) => id === article.exportDestinationId) ??
    autoSelectDestination
  const initialDestinationId = initialDestination?.id
  const initialFrontmatter =
    article.exportFrontmatter === undefined
      ? initialDestination === undefined
        ? { display: '', stored: '' }
        : defaultFrontmatter(initialDestination, article)
      : savedFrontmatter(article.exportFrontmatter, article.title)
  const [destinationId, setDestinationId] = useState<string | undefined>(
    initialDestinationId,
  )
  const slug = article.exportSlug ?? ''
  const [frontmatter, setFrontmatter] = useState(initialFrontmatter.display)
  const [exportFrontmatter, setExportFrontmatter] = useState(
    initialFrontmatter.stored,
  )
  const frontmatterPersisted = useRef(article.exportFrontmatter !== undefined)
  const initialSettingsToPersist = useRef(
    autoSelectDestination === undefined
      ? undefined
      : { exportDestinationId: autoSelectDestination.id },
  )
  const [body, setBody] = useState(() => readBody(doc))
  const [prepared, setPrepared] = useState<PreparedPublish>()
  const [busyAction, setBusyAction] = useState<'diff' | 'publish'>()
  const [error, setError] = useState<string>()
  const [publishedUrl, setPublishedUrl] = useState<string>()
  const mounted = useRef(false)
  const requestId = useRef(0)

  const selectedDestination = destinations.find(
    ({ id }) => id === destinationId,
  )
  const selectedDestinationId = selectedDestination?.id
  const destinationUnavailable =
    article.exportDestinationId !== undefined && !savedDestinationExists
  const pull = articlePulls.read(selectedDestinationId, article.id)

  function isCurrentRequest(id: number) {
    return mounted.current && requestId.current === id
  }

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      requestId.current += 1
    }
  }, [])

  useEffect(() => {
    const articleBody = doc.getText('body')
    const updateBody = () => {
      setBody(articleBody.toJSON())
    }
    articleBody.observe(updateBody)
    updateBody()
    return () => {
      articleBody.unobserve(updateBody)
    }
  }, [doc])

  useEffect(() => {
    if (article.exportFrontmatter !== undefined) {
      frontmatterPersisted.current = true
      const saved = savedFrontmatter(article.exportFrontmatter, article.title)
      setFrontmatter(saved.display)
      setExportFrontmatter(saved.stored)
      return
    }
    if (frontmatterPersisted.current || selectedDestination === undefined)
      return
    const generated = defaultFrontmatter(selectedDestination, article)
    setFrontmatter(generated.display)
    setExportFrontmatter(generated.stored)
  }, [article.exportFrontmatter, article.title, selectedDestination])

  useEffect(() => {
    const settings = initialSettingsToPersist.current
    if (settings === undefined) return
    initialSettingsToPersist.current = undefined
    client.updateArticleExportSettings(article.id, settings).match(
      () => {},
      (updateError) => {
        setError(updateError.message)
      },
    )
  }, [article.id, client])

  const currentFingerprint = publishFingerprint(
    selectedDestinationId ?? '',
    slug,
    frontmatter,
    exportFrontmatter,
    body,
  )
  const preparedFingerprint = prepared
    ? publishFingerprint(
        prepared.destinationId,
        prepared.slug,
        prepared.frontmatter,
        prepared.exportFrontmatter,
        prepared.body,
      )
    : undefined

  function updateSettings(next: {
    destinationId?: string
    slug?: string | undefined
    frontmatter?: string
  }): boolean {
    return client
      .updateArticleExportSettings(article.id, {
        ...(next.destinationId === undefined
          ? {}
          : { exportDestinationId: next.destinationId }),
        ...('slug' in next ? { exportSlug: next.slug } : {}),
        ...(next.frontmatter === undefined
          ? {}
          : { exportFrontmatter: next.frontmatter }),
      })
      .match(
        () => true,
        (updateError) => {
          setError(updateError.message)
          return false
        },
      )
  }

  function handleDestinationChange(nextId: string) {
    if (!destinations.some(({ id }) => id === nextId)) return
    setDestinationId(nextId)
    setPrepared(undefined)
    setPublishedUrl(undefined)
    updateSettings({ destinationId: nextId })
  }

  async function loadDiff(preserveError: boolean): Promise<number | undefined> {
    const destination = selectedDestination
    const destinationId = selectedDestinationId
    const target =
      destination === undefined
        ? undefined
        : resolveArticleExportTarget(
            destination.path_template,
            slug,
            frontmatter,
          )
    if (
      destination === undefined ||
      destinationId === undefined ||
      target === undefined
    ) {
      return undefined
    }
    const currentRequestId = requestId.current + 1
    requestId.current = currentRequestId
    setBusyAction('diff')
    if (!preserveError) setError(undefined)
    setPublishedUrl(undefined)
    const exportResult = await exportArticleBody(
      body,
      destination.format,
    ).match(
      (value) => ({ content: value }) as const,
      (exportError) => ({ error: exportError.message }) as const,
    )
    if (!isCurrentRequest(currentRequestId)) return undefined
    if ('error' in exportResult) {
      setError(exportResult.error)
      setBusyAction(undefined)
      return undefined
    }
    const content = prependArticleFrontmatter(frontmatter, exportResult.content)
    const fileResult = await getExportArticleFile(
      fetch,
      destinationId,
      article.id,
      target.slug,
      target.date,
    ).match(
      (value) => ({ file: value }) as const,
      (requestError) => ({ error: requestError.message }) as const,
    )
    if (!isCurrentRequest(currentRequestId)) return undefined
    if ('error' in fileResult) {
      setError(fileResult.error)
      setBusyAction(undefined)
      return undefined
    }
    const original = fileResult.file.content ?? ''
    setPrepared({
      destinationId,
      slug,
      target,
      frontmatter,
      exportFrontmatter,
      body,
      content,
      sha: fileResult.file.sha,
      original,
      ...countDiffLines(original, content),
      fetchedAt: Date.now(),
    })
    setBusyAction(undefined)
    return currentRequestId
  }

  function handleShowDiff() {
    void loadDiff(false)
  }

  async function handlePublish() {
    if (!prepared || preparedFingerprint !== currentFingerprint) return
    const currentRequestId = requestId.current + 1
    requestId.current = currentRequestId
    setBusyAction('publish')
    setError(undefined)
    const frontmatterResult = client.updateArticleExportSettings(article.id, {
      exportFrontmatter: prepared.exportFrontmatter,
    })
    if (frontmatterResult.isErr()) {
      setError(frontmatterResult.error.message)
      setBusyAction(undefined)
      return
    }
    frontmatterPersisted.current = true
    const result = await publishArticle(
      fetch,
      prepared.destinationId,
      article.id,
      {
        ...(prepared.target.date === undefined
          ? {}
          : { date: prepared.target.date }),
        slug: prepared.target.slug,
        content: prepared.content,
        sha: prepared.sha,
      },
    ).match(
      (response) => ({ url: response.url }) as const,
      (requestError) => ({ error: requestError }) as const,
    )
    if (!isCurrentRequest(currentRequestId)) return
    if ('error' in result) {
      setError(result.error.message)
      if (result.error instanceof ExportConflictError) {
        const conflictMessage = result.error.message
        setPrepared(undefined)
        const refreshRequestId = await loadDiff(true)
        if (
          refreshRequestId !== undefined &&
          isCurrentRequest(refreshRequestId)
        ) {
          setError(`${conflictMessage}最新の差分を取り直しました。`)
        }
        return
      }
    } else {
      setPrepared(undefined)
      setPublishedUrl(result.url)
      articlePulls.reload()
    }
    setBusyAction(undefined)
  }

  return (
    <ArticlePublishView
      canPublish={preparedFingerprint === currentFingerprint}
      destinations={destinations}
      destinationUnavailable={
        destinationUnavailable && selectedDestinationId === undefined
      }
      diff={
        prepared === undefined
          ? undefined
          : {
              original: prepared.original,
              modified: prepared.content,
              added: prepared.added,
              removed: prepared.removed,
              fetchedAt: prepared.fetchedAt,
            }
      }
      error={error}
      frontmatter={frontmatter}
      onDestinationChange={handleDestinationChange}
      onFrontmatterChange={(value) => {
        setFrontmatter(value)
        setExportFrontmatter(value)
        frontmatterPersisted.current = true
        updateSettings({ frontmatter: value })
      }}
      onPublish={() => {
        void handlePublish()
      }}
      onShowDiff={handleShowDiff}
      onSlugChange={(value) => {
        const updated = updateSettings({ slug: value })
        if (updated) setPublishedUrl(undefined)
        return updated
      }}
      openPull={pull?.state === 'open' ? pull : undefined}
      publishedUrl={publishedUrl}
      selectedDestinationId={selectedDestinationId}
      slug={slug}
      busyAction={busyAction}
    />
  )
}
