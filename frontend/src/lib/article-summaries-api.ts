import { errAsync, okAsync, ResultAsync } from 'neverthrow'

import type { components } from '#lib/api/schema.gen.d.ts'
import { isRecord } from '#lib/guards'

export type ArticleCounts = components['schemas']['ArticleCounts']

function isArticleCounts(value: unknown): value is ArticleCounts {
  return (
    isRecord(value) &&
    typeof value['id'] === 'string' &&
    typeof value['memo_count'] === 'number' &&
    typeof value['body_is_empty'] === 'boolean' &&
    typeof value['proposal_count'] === 'number' &&
    typeof value['slug_only_proposal_count'] === 'number'
  )
}

export function getArticleSummaries(fetcher: typeof fetch) {
  return ResultAsync.fromPromise(
    fetcher('/api/articles/summaries').then(async (response) => ({
      ok: response.ok,
      status: response.status,
      body: (await response.json()) as unknown,
    })),
    (cause) => new Error('Reading article summaries failed', { cause }),
  ).andThen(({ ok, status, body }) => {
    const articles = isRecord(body) ? body['articles'] : undefined
    return ok && Array.isArray(articles) && articles.every(isArticleCounts)
      ? okAsync(articles)
      : errAsync(
          new Error(
            `Reading article summaries failed with HTTP ${String(status)}`,
          ),
        )
  })
}
