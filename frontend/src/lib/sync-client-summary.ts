import type * as Y from 'yjs'

import { readBody } from '#article/body'
import { DEFAULT_ARTICLE_TITLE } from '#article/constants'
import { listMemos } from '#article/memos'
import { listPendingArticleMetadataProposals } from '#article/metadata-proposals'
import { listPendingProposalSuggestions } from '#article/proposals'
import { withoutOverlaps } from '#editor/suggestion-layer-range'
import type { ArticleSummary } from '#lib/sync-client'

export const summarizeArticle = (
  doc: Y.Doc,
  indexEntry: Y.Map<unknown> | undefined,
  slugLocked: boolean,
): ArticleSummary => {
  const title = indexEntry?.get('title')
  const slug = indexEntry?.get('exportSlug')
  return {
    proposalCount:
      listPendingArticleMetadataProposals(
        doc,
        typeof title === 'string' ? title : DEFAULT_ARTICLE_TITLE,
        typeof slug === 'string' ? slug : undefined,
        slugLocked,
      ).length + withoutOverlaps(listPendingProposalSuggestions(doc)).length,
    memoCount: listMemos(doc).filter(({ state }) => state.kind !== 'dismissed')
      .length,
    bodyIsEmpty: readBody(doc).trim().length === 0,
  }
}
