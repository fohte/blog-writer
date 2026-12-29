import { errAsync, okAsync, ResultAsync } from 'neverthrow'

import type { SourceStatus } from '#article/index'
import type { components } from '#lib/api/schema.gen.d.ts'
import { isRecord } from '#lib/guards'

type FetchSourceBodyResponse = components['schemas']['FetchSourceBodyResponse']
type SourceBodyResponse = components['schemas']['SourceBodyResponse']
type ImportFileResponse = components['schemas']['ImportFileResponse']

class SourceLoginRequiredError extends Error {
  constructor() {
    super('ログインが必要なページのため、資料ページを取得できませんでした。')
    this.name = 'SourceLoginRequiredError'
  }
}

/** The status to store for a source whose page could not be fetched. */
export function failedFetchStatus(error: Error): SourceStatus {
  return error instanceof SourceLoginRequiredError
    ? 'loginRequired'
    : 'unavailable'
}

function isStringRecord(
  value: unknown,
  keys: string[],
): value is Record<string, string> {
  return isRecord(value) && keys.every((key) => typeof value[key] === 'string')
}

function responseJson<T>(
  response: Response,
  isExpected: (value: unknown) => value is T,
  label: string,
): ResultAsync<T, Error> {
  if (!response.ok) {
    return errAsync(new Error(`${label}: HTTP ${response.status.toString()}`))
  }
  return ResultAsync.fromPromise(
    response.json() as Promise<unknown>,
    (cause) => new Error(`${label}: failed to read response`, { cause }),
  ).andThen((value) =>
    isExpected(value)
      ? okAsync(value)
      : errAsync(new Error(`${label}: invalid response`)),
  )
}

const isFetchResponse = (value: unknown): value is FetchSourceBodyResponse =>
  isRecord(value) &&
  (value['published_at'] === undefined ||
    value['published_at'] === null ||
    typeof value['published_at'] === 'string') &&
  isStringRecord(value, ['source_id', 'title', 'final_url'])

const isImportFileResponse = (value: unknown): value is ImportFileResponse =>
  isStringRecord(value, ['source_id', 'title', 'file_name'])

const isSourceBodyResponse = (value: unknown): value is SourceBodyResponse =>
  isStringRecord(value, ['article_id', 'body', 'source_id'])

function sourceBodyUrl(articleId: string, sourceId: string): string {
  return `/api/articles/${encodeURIComponent(articleId)}/source-bodies/${encodeURIComponent(sourceId)}`
}

export function getSourceBody(
  fetcher: typeof fetch,
  articleId: string,
  sourceId: string,
  signal: AbortSignal,
): ResultAsync<string, Error> {
  return ResultAsync.fromPromise(
    fetcher(sourceBodyUrl(articleId, sourceId), { signal }),
    (cause) => new Error('資料本文を読み込めませんでした。', { cause }),
  )
    .andThen((response) =>
      responseJson(
        response,
        isSourceBodyResponse,
        '資料本文を読み込めませんでした',
      ),
    )
    .map(({ body }) => body)
}

export function fetchSourceUrl(
  fetcher: typeof fetch,
  articleId: string,
  sourceId: string,
  url: string,
  signal: AbortSignal,
): ResultAsync<FetchSourceBodyResponse, Error> {
  return ResultAsync.fromPromise(
    fetcher(`${sourceBodyUrl(articleId, sourceId)}/url`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url }),
      signal,
    }),
    (cause) => new Error('資料ページを取得できませんでした。', { cause }),
  ).andThen((response) =>
    response.status === 424
      ? errAsync(new SourceLoginRequiredError())
      : responseJson(
          response,
          isFetchResponse,
          '資料ページを取得できませんでした',
        ),
  )
}

export function uploadSourceFile(
  fetcher: typeof fetch,
  articleId: string,
  sourceId: string,
  file: File,
  signal: AbortSignal,
): ResultAsync<ImportFileResponse, Error> {
  const form = new FormData()
  form.append('file', file, file.name)
  return ResultAsync.fromPromise(
    fetcher(`${sourceBodyUrl(articleId, sourceId)}/file`, {
      method: 'POST',
      body: form,
      signal,
    }),
    (cause) => new Error('資料ファイルを取り込めませんでした。', { cause }),
  ).andThen((response) =>
    responseJson(
      response,
      isImportFileResponse,
      '資料ファイルを取り込めませんでした',
    ),
  )
}

export function saveSourceBody(
  fetcher: typeof fetch,
  articleId: string,
  sourceId: string,
  body: string,
  signal: AbortSignal,
): ResultAsync<void, Error> {
  return ResultAsync.fromPromise(
    fetcher(sourceBodyUrl(articleId, sourceId), {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ body }),
      signal,
    }),
    (cause) => new Error('資料本文を保存できませんでした。', { cause }),
  ).andThen((response) =>
    response.ok
      ? okAsync(undefined)
      : errAsync(
          new Error(
            `資料本文を保存できませんでした: HTTP ${response.status.toString()}`,
          ),
        ),
  )
}

export function deleteSourceBody(
  fetcher: typeof fetch,
  articleId: string,
  sourceId: string,
): ResultAsync<void, Error> {
  return ResultAsync.fromPromise(
    fetcher(sourceBodyUrl(articleId, sourceId), { method: 'DELETE' }),
    (cause) => new Error('資料本文を削除できませんでした。', { cause }),
  ).andThen((response) =>
    response.ok || response.status === 404
      ? okAsync(undefined)
      : errAsync(
          new Error(
            `資料本文を削除できませんでした: HTTP ${response.status.toString()}`,
          ),
        ),
  )
}
