import { useEffect, useMemo, useState } from 'react'

import { compareArticlePublish } from '#article/article-publish-content'
import { preserveMdxBodySpelling } from '#article/preserve-destination-spelling'
import type { BodySpellingState } from '#components/article-publish-container-types'
import type { useArticlePublishBody } from '#hooks/use-article-publish-body'
import type { ArticleFileResponse } from '#lib/article-export-api'

export function useArticlePublishComparison({
  bodyExport,
  format,
  frontmatter,
  pathTemplate,
  response,
  slug,
}: {
  bodyExport: ReturnType<typeof useArticlePublishBody>['bodyExport']
  format: 'markdown' | 'mdx' | undefined
  frontmatter: string
  pathTemplate: string
  response: ArticleFileResponse | undefined
  slug: string
}) {
  const [spellingState, setSpellingState] = useState<BodySpellingState>()
  const remoteContent = response?.content
  const hasCurrentSpelling =
    format === 'mdx' &&
    remoteContent != null &&
    bodyExport?.status === 'ready' &&
    spellingState?.body === bodyExport.content &&
    spellingState.remoteContent === remoteContent
  const spellingIsCurrent =
    format !== 'mdx' || remoteContent == null || hasCurrentSpelling
  const bodyIsReady = bodyExport?.status === 'ready' && spellingIsCurrent
  const comparisonInput = useMemo(
    () => ({
      body: bodyIsReady ? bodyExport.content : undefined,
      preservedBody: hasCurrentSpelling ? spellingState.content : undefined,
      frontmatter,
      pathTemplate,
      response,
      slug,
    }),
    [
      bodyExport,
      bodyIsReady,
      frontmatter,
      hasCurrentSpelling,
      pathTemplate,
      response,
      slug,
      spellingState,
    ],
  )
  const comparison = useMemo(
    () => compareArticlePublish(comparisonInput),
    [comparisonInput],
  )

  useEffect(() => {
    if (
      format !== 'mdx' ||
      remoteContent == null ||
      bodyExport?.status !== 'ready'
    ) {
      setSpellingState(undefined)
      return
    }
    let cancelled = false
    const exportedBody = bodyExport.content
    void preserveMdxBodySpelling(exportedBody, remoteContent).then(
      (content) => {
        if (!cancelled)
          setSpellingState({ body: exportedBody, remoteContent, content })
      },
    )
    return () => {
      cancelled = true
    }
  }, [bodyExport, format, remoteContent])

  return {
    bodyExport,
    comparison,
    comparisonBodyIsSettled: bodyExport?.status === 'failed' || bodyIsReady,
    target: comparison.targetState.target,
    targetFrontmatter: comparison.targetFrontmatter,
  }
}
