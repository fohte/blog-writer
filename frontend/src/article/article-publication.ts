import * as Y from 'yjs'

import { isRecord } from '#lib/guards'

export type PublicationFailureKind =
  | 'check_failure'
  | 'unexpected_changes'
  | 'article_changed'
  | 'conflict'
  | 'pull_closed'
  | 'merge_rejected'
  | 'timeout'
  | 'git_hub_connection'

export type PublicationFailure = {
  kind: PublicationFailureKind
  details: string
  paths: string[]
  checks: { name: string; url: string }[]
}

export type ArticlePublication = {
  destination_id: string
  pull_number: number
  pull_url: string
  slug: string
  date_to_apply: string | null
  path: string
  article_paths: string[]
  is_update: boolean
  source_sha: string
  desired_content_sha256: string
  started_at: number
  confirmed_commit: string | null
  status: 'running' | 'failed' | 'published'
  stage: 'reflection' | 'ci_wait' | 'merge'
  checks_done: number
  checks_total: number
  waiting_for_generated_commits: boolean
  failure: PublicationFailure | null
}

const failureKinds: PublicationFailureKind[] = [
  'check_failure',
  'unexpected_changes',
  'article_changed',
  'conflict',
  'pull_closed',
  'merge_rejected',
  'timeout',
  'git_hub_connection',
]

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function isFailure(value: unknown): value is PublicationFailure {
  return (
    isRecord(value) &&
    failureKinds.some((kind) => kind === value['kind']) &&
    typeof value['details'] === 'string' &&
    isStringList(value['paths']) &&
    Array.isArray(value['checks']) &&
    value['checks'].every(
      (check) =>
        isRecord(check) &&
        typeof check['name'] === 'string' &&
        typeof check['url'] === 'string',
    )
  )
}

export function parseArticlePublication(
  value: unknown,
): ArticlePublication | undefined {
  const record = toPlainRecord(value)
  return isArticlePublication(record) ? record : undefined
}

function isArticlePublication(value: unknown): value is ArticlePublication {
  if (!isRecord(value)) return false
  const status = value['status']
  const stage = value['stage']
  const failure = value['failure']
  const invalid = [
    typeof value['destination_id'] !== 'string' ||
      !Number.isSafeInteger(value['pull_number']) ||
      typeof value['pull_url'] !== 'string' ||
      typeof value['slug'] !== 'string' ||
      (typeof value['date_to_apply'] !== 'string' &&
        value['date_to_apply'] !== null) ||
      typeof value['path'] !== 'string' ||
      !isStringList(value['article_paths']) ||
      typeof value['is_update'] !== 'boolean' ||
      typeof value['source_sha'] !== 'string' ||
      typeof value['desired_content_sha256'] !== 'string' ||
      !Number.isSafeInteger(value['started_at']) ||
      (typeof value['confirmed_commit'] !== 'string' &&
        value['confirmed_commit'] !== null) ||
      (status !== 'running' && status !== 'failed' && status !== 'published') ||
      (stage !== 'reflection' && stage !== 'ci_wait' && stage !== 'merge') ||
      !Number.isSafeInteger(value['checks_done']) ||
      !Number.isSafeInteger(value['checks_total']) ||
      typeof value['waiting_for_generated_commits'] !== 'boolean' ||
      (failure !== null && !isFailure(failure)) ||
      (status === 'failed' && failure === null) ||
      (status !== 'failed' && failure !== null) ||
      (value['is_update'] && value['date_to_apply'] !== null) ||
      (!value['is_update'] && typeof value['date_to_apply'] !== 'string'),
  ].some(Boolean)
  return !invalid
}

function toPlainRecord(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(toPlainRecord)
  if (value instanceof Y.Map) return toPlainRecord(value.toJSON())
  if (value instanceof Map) {
    return Object.fromEntries(
      [...value].map(([key, item]) => [key, toPlainRecord(item)]),
    )
  }
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, toPlainRecord(item)]),
    )
  }
  return value
}

export function formatPublicationDate(value: string): string {
  const match =
    /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}):\d{2}(?:\.\d+)?([+-]\d{2}:\d{2})$/.exec(
      value,
    )
  const date = match?.[1]
  const time = match?.[2]
  const offset = match?.[3]
  return date === undefined || time === undefined || offset === undefined
    ? value
    : `${date} ${time} (${offset})`
}

export function publicationDateTime(date: Date): string {
  const offset = -date.getTimezoneOffset()
  const sign = offset < 0 ? '-' : '+'
  const zone = `${sign}${String(Math.floor(Math.abs(offset) / 60)).padStart(2, '0')}:${String(Math.abs(offset) % 60).padStart(2, '0')}`
  const localDate = `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  return `${localDate}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}:${String(date.getSeconds()).padStart(2, '0')}${zone}`
}

export function publicationFailure(
  kind: PublicationFailureKind,
  details = '',
): PublicationFailure {
  return { kind, details, paths: [], checks: [] }
}

export function articlePathTarget(pathTemplate: string, path: string) {
  const [before, after] = pathTemplate.split('{date}')
  if (after === undefined) {
    const prefix = pathTemplate.split('{slug}')[0]
    const suffix = pathTemplate.split('{slug}')[1]
    if (prefix === undefined || suffix === undefined) return undefined
    if (!path.startsWith(prefix) || !path.endsWith(suffix)) return undefined
    return { slug: path.slice(prefix.length, path.length - suffix.length) }
  }
  const slugIndex = after.indexOf('{slug}')
  if (slugIndex < 0 || before === undefined) return undefined
  const prefix = before
  const between = after.slice(0, slugIndex)
  const suffix = after.slice(slugIndex + '{slug}'.length)
  if (!path.startsWith(prefix) || !path.endsWith(suffix)) return undefined
  const remainder = path.slice(prefix.length, path.length - suffix.length)
  const dateMatch = /^(\d{4}-\d{2}-\d{2})/.exec(remainder)
  const date = dateMatch?.[1]
  if (date === undefined || !remainder.startsWith(between, date.length))
    return undefined
  const slug = remainder.slice(date.length + between.length)
  return slug === '' ? undefined : { date, slug }
}

export function articleUrl(
  template: string | null | undefined,
  target: { date?: string; slug: string } | undefined,
) {
  if (template == null || target === undefined) return undefined
  if (template.includes('{date}') && target.date === undefined) return undefined
  const url = template
    .replaceAll('{date}', target.date ?? '')
    .replaceAll('{slug}', target.slug)
  return url.includes('{date}') || url.includes('{slug}') ? undefined : url
}
