import { errAsync, okAsync, ResultAsync } from 'neverthrow'

import type { components } from '#lib/api/schema.gen.d.ts'
import { isRecord } from '#lib/guards'

export type ExportDestination = components['schemas']['DestinationResponse']
export type ArticlePull = components['schemas']['ArticlePull']
export type ArticleFileResponse = components['schemas']['ArticleFileResponse']
export type ArticlePreview = components['schemas']['ArticlePreview']
export type FrontmatterFieldImageListResponse =
  components['schemas']['FrontmatterFieldImageListResponse']

export class ExportApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    options?: ErrorOptions,
    readonly reason?: string,
  ) {
    super(message, options)
    this.name = 'ExportApiError'
  }
}

export class ExportConflictError extends ExportApiError {
  constructor(options?: ErrorOptions) {
    super('公開先のファイルが変更されています。', 409, options)
    this.name = 'ExportConflictError'
  }
}

function isFrontmatterField(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value['key'] === 'string' &&
    typeof value['label'] === 'string' &&
    (value['type'] === 'text' ||
      value['type'] === 'list' ||
      value['type'] === 'image')
  )
}

function isDestinationList(
  value: unknown,
): value is components['schemas']['DestinationListResponse'] {
  return (
    isRecord(value) &&
    Array.isArray(value['destinations']) &&
    value['destinations'].every(
      (destination) =>
        isRecord(destination) &&
        typeof destination['id'] === 'string' &&
        typeof destination['repository'] === 'string' &&
        typeof destination['base_branch'] === 'string' &&
        typeof destination['path_template'] === 'string' &&
        Array.isArray(destination['frontmatter_fields']) &&
        destination['frontmatter_fields'].every(isFrontmatterField) &&
        (destination['format'] === 'markdown' ||
          destination['format'] === 'mdx') &&
        typeof destination['frontmatter_template'] === 'string',
    )
  )
}

function isArticlePullList(
  value: unknown,
): value is components['schemas']['ArticlePullListResponse'] {
  return (
    isRecord(value) &&
    Array.isArray(value['pulls']) &&
    value['pulls'].every(
      (pull) =>
        isRecord(pull) &&
        typeof pull['article_id'] === 'string' &&
        typeof pull['number'] === 'number' &&
        (pull['state'] === 'open' ||
          pull['state'] === 'closed' ||
          pull['state'] === 'merged') &&
        typeof pull['url'] === 'string' &&
        typeof pull['published'] === 'boolean',
    )
  )
}

function isPublishedArticle(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value['path'] === 'string' &&
    (typeof value['date'] === 'string' || value['date'] === null)
  )
}

function isArticleFile(value: unknown): value is ArticleFileResponse {
  return (
    isRecord(value) &&
    (typeof value['path'] === 'string' || value['path'] === null) &&
    (typeof value['content'] === 'string' || value['content'] === null) &&
    (typeof value['sha'] === 'string' || value['sha'] === null) &&
    (value['published'] === null || isPublishedArticle(value['published'])) &&
    (typeof value['updated_at'] === 'string' || value['updated_at'] === null) &&
    (value['pull_request'] === null ||
      (isRecord(value['pull_request']) &&
        typeof value['pull_request']['number'] === 'number' &&
        typeof value['pull_request']['url'] === 'string' &&
        (value['pull_request']['state'] === 'open' ||
          value['pull_request']['state'] === 'merged')))
  )
}

function isArticlePreview(value: unknown): value is ArticlePreview {
  return (
    isRecord(value) &&
    (value['status'] === 'building' ||
      (value['status'] === 'failed' &&
        (typeof value['log_url'] === 'string' || value['log_url'] === null)) ||
      (value['status'] === 'ready' && typeof value['url'] === 'string'))
  )
}

function isFrontmatterFieldImageList(
  value: unknown,
): value is FrontmatterFieldImageListResponse {
  return (
    isRecord(value) &&
    typeof value['directory'] === 'string' &&
    Array.isArray(value['images']) &&
    value['images'].every(
      (image) =>
        isRecord(image) &&
        typeof image['name'] === 'string' &&
        typeof image['url'] === 'string',
    )
  )
}

function isPublishResponse(
  value: unknown,
): value is components['schemas']['PublishArticleResponse'] {
  return isRecord(value) && typeof value['url'] === 'string'
}

function parseResponse<T>(
  response: Response,
  isExpected: (value: unknown) => value is T,
  label: string,
): ResultAsync<T, Error> {
  return ResultAsync.fromPromise(
    response.json() as Promise<unknown>,
    (cause) =>
      response.status === 409
        ? new ExportConflictError({ cause })
        : new ExportApiError(
            `${label}: 応答を読み取れませんでした。`,
            response.status,
            { cause },
          ),
  ).andThen((value) => {
    if (!response.ok) {
      const message =
        isRecord(value) && typeof value['error'] === 'string'
          ? value['error']
          : `HTTP ${String(response.status)}`
      if (response.status === 409) {
        return errAsync(new ExportConflictError())
      }
      return errAsync(
        new ExportApiError(`${label}: ${message}`, response.status),
      )
    }
    return isExpected(value)
      ? okAsync(value)
      : errAsync(new Error(`${label}: 応答の形式が正しくありません。`))
  })
}

export function request<T>(
  fetcher: typeof fetch,
  url: string,
  init: RequestInit,
  isExpected: (value: unknown) => value is T,
  label: string,
): ResultAsync<T, Error> {
  return ResultAsync.fromPromise(
    fetcher(url, init),
    (cause) => new Error(`${label}: 接続できませんでした。`, { cause }),
  ).andThen((response) => parseResponse(response, isExpected, label))
}

export function getExportDestinations(fetcher: typeof fetch) {
  return request(
    fetcher,
    '/api/export/destinations',
    {},
    isDestinationList,
    '公開先を読み込めませんでした',
  )
}

export function getFrontmatterFieldImages(
  fetcher: typeof fetch,
  destinationId: string,
  key: string,
) {
  return request(
    fetcher,
    `/api/export/${encodeURIComponent(destinationId)}/frontmatter-fields/${encodeURIComponent(key)}/images`,
    {},
    isFrontmatterFieldImageList,
    '画像を読み込めませんでした',
  )
}

export function getArticlePulls(fetcher: typeof fetch, destinationId: string) {
  return request(
    fetcher,
    `/api/export/${encodeURIComponent(destinationId)}/pulls`,
    {},
    isArticlePullList,
    'PR の状態を読み込めませんでした',
  )
}

export function formatArticlePull({ number, state }: ArticlePull) {
  return `PR #${String(number)} ${state}`
}

export function getExportArticleFile(
  fetcher: typeof fetch,
  destinationId: string,
  articleId: string,
  slug: string,
  date?: string,
) {
  const query = new URLSearchParams({
    slug,
    ...(date === undefined ? {} : { date }),
  })
  return request(
    fetcher,
    `/api/export/${encodeURIComponent(destinationId)}/articles/${encodeURIComponent(articleId)}?${query}`,
    {},
    isArticleFile,
    '公開先のファイルを読み込めませんでした',
  )
}

export function getExportArticlePreview(
  fetcher: typeof fetch,
  destinationId: string,
  articleId: string,
  slug: string,
  date?: string,
) {
  const query = new URLSearchParams({
    slug,
    ...(date === undefined ? {} : { date }),
  })
  return request(
    fetcher,
    `/api/export/${encodeURIComponent(destinationId)}/articles/${encodeURIComponent(articleId)}/preview?${query}`,
    {},
    (value): value is components['schemas']['ArticlePreviewResponse'] =>
      isRecord(value) &&
      (value['preview'] === null || isArticlePreview(value['preview'])),
    'preview を読み込めませんでした',
  )
}

export function publishArticle(
  fetcher: typeof fetch,
  destinationId: string,
  articleId: string,
  payload: {
    date?: string
    slug: string
    content: string
    sha: string | null
  },
) {
  return request(
    fetcher,
    `/api/export/${encodeURIComponent(destinationId)}/articles/${encodeURIComponent(articleId)}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    },
    isPublishResponse,
    'PR を作成できませんでした',
  )
}

export function startArticlePublication(
  fetcher: typeof fetch,
  destinationId: string,
  articleId: string,
  payload: { slug: string; published_at: string; sha: string },
) {
  return ResultAsync.fromPromise(
    fetcher(
      `/api/export/${encodeURIComponent(destinationId)}/articles/${encodeURIComponent(articleId)}/publication`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      },
    ),
    (cause) => new ExportApiError('公開を開始できませんでした。', 0, { cause }),
  ).andThen((response) => {
    if (response.status === 202) return okAsync(undefined)
    return ResultAsync.fromPromise(
      response.json() as Promise<unknown>,
      (cause) =>
        new ExportApiError('公開を開始できませんでした。', response.status, {
          cause,
        }),
    ).andThen((value) => {
      const message =
        isRecord(value) && typeof value['error'] === 'string'
          ? value['error']
          : `HTTP ${String(response.status)}`
      return errAsync(
        response.status === 409
          ? new ExportConflictError()
          : new ExportApiError(
              `公開を開始できませんでした: ${message}`,
              response.status,
              undefined,
              message,
            ),
      )
    })
  })
}
