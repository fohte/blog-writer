import { ResultAsync } from 'neverthrow'

import type { SourceKind } from '#article/types'
import {
  fetchSourceUrl,
  saveSourceBody,
  uploadSourceFile,
} from '#lib/source-api'

type SourceMetadata = {
  kind: SourceKind
  title: string
  url: string | null
  fileName: string | null
  publishedAt?: string | null
}

export type SourceInput =
  | { kind: 'url'; url: string }
  | { kind: 'file'; file: File }
  | { kind: 'pasted'; title: string; body: string; url: string | null }

export function importSource(
  fetcher: typeof fetch,
  articleId: string,
  sourceId: string,
  input: SourceInput,
  signal: AbortSignal,
): ResultAsync<SourceMetadata, Error> {
  if (input.kind === 'url') {
    return fetchSourceUrl(fetcher, articleId, sourceId, input.url, signal).map(
      (response) => ({
        kind: 'url',
        title: response.title,
        url: response.final_url,
        fileName: null,
        publishedAt: response.published_at ?? null,
      }),
    )
  }

  if (input.kind === 'file') {
    return uploadSourceFile(
      fetcher,
      articleId,
      sourceId,
      input.file,
      signal,
    ).map((response) => ({
      kind: 'file',
      title: response.title,
      url: null,
      fileName: response.file_name,
    }))
  }

  return saveSourceBody(fetcher, articleId, sourceId, input.body, signal).map(
    () => ({
      kind: 'pasted',
      title: input.title,
      url: input.url,
      fileName: null,
    }),
  )
}
