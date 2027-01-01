import { errAsync, okAsync, ResultAsync } from 'neverthrow'

import type { components } from '#lib/api/schema.gen.d.ts'
import { isRecord } from '#lib/guards'

type SearchArticlesResponse = components['schemas']['SearchArticlesResponse']

const isSearchArticlesResponse = (
  value: unknown,
): value is SearchArticlesResponse =>
  isRecord(value) &&
  Array.isArray(value['article_ids']) &&
  value['article_ids'].every((id) => typeof id === 'string')

/** IDs of the articles outside the trash whose title or body contains the query. */
export function searchArticles(
  fetcher: typeof fetch,
  query: string,
  signal: AbortSignal,
): ResultAsync<string[], Error> {
  return ResultAsync.fromPromise(
    fetcher(
      `/api/articles/search?${new URLSearchParams({ query }).toString()}`,
      {
        signal,
      },
    ),
    (cause) => new Error('Article search request failed', { cause }),
  )
    .andThen((response) =>
      response.ok
        ? ResultAsync.fromPromise(
            response.json() as Promise<unknown>,
            (cause) => new Error('Article search response failed', { cause }),
          )
        : errAsync(
            new Error(`Article search: HTTP ${response.status.toString()}`),
          ),
    )
    .andThen((value) =>
      isSearchArticlesResponse(value)
        ? okAsync(value.article_ids)
        : errAsync(new Error('Article search: invalid response')),
    )
}
