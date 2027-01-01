import { isMap, isScalar, parseDocument } from 'yaml'

import type {
  ArticlePublishImportChange,
  ArticlePublishImportChoice,
} from '#article/article-publish-import/types'

export function mapEntries(source: string): Map<string, unknown> | undefined {
  if (source.trim() === '') return new Map()
  const document = parseDocument(source)
  if (document.errors.length > 0 || !isMap(document.contents)) return undefined
  const entries = new Map<string, unknown>()
  for (const pair of document.contents.items) {
    if (!isScalar(pair.key) || typeof pair.key.value !== 'string')
      return undefined
    entries.set(pair.key.value, pair.value?.toJSON())
  }
  return entries
}

function stableString(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableString).join(',')}]`
  if (typeof value === 'object' && value !== null) {
    return `{${Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableString(item)}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

export function sameValue(left: unknown, right: unknown): boolean {
  return stableString(left) === stableString(right)
}

export function renderedValue(value: unknown): string {
  if (value === undefined) return '消しました'
  if (typeof value === 'string') return value
  return JSON.stringify(value, null, 2)
}

export function topLevelFieldLabel(
  key: string,
  fields: { key: string; label: string }[],
): string {
  return fields.find((field) => field.key === key)?.label ?? key
}

export function getImportDecision(
  githubValue: unknown,
  bodyValue: unknown,
  baselineValue: unknown,
  hasBaseline: boolean,
  choice?: ArticlePublishImportChoice,
) {
  const githubChanged = !hasBaseline || !sameValue(githubValue, baselineValue)
  const bodyChanged = hasBaseline && !sameValue(bodyValue, baselineValue)
  const conflict =
    githubChanged && bodyChanged && !sameValue(githubValue, bodyValue)
  const side = conflict
    ? (choice ?? 'github')
    : bodyChanged && !githubChanged
      ? 'body'
      : 'github'
  return { githubChanged, bodyChanged, conflict, side }
}

export function makeFieldChange(
  id: string,
  label: string,
  kind: ArticlePublishImportChange['kind'],
  githubValue: unknown,
  bodyValue: unknown,
  baselineValue: unknown,
  hasBaseline: boolean,
): ArticlePublishImportChange | undefined {
  const decision = getImportDecision(
    githubValue,
    bodyValue,
    baselineValue,
    hasBaseline,
  )
  if (!decision.githubChanged || sameValue(githubValue, bodyValue))
    return undefined
  return {
    id,
    label,
    kind,
    githubValue: renderedValue(githubValue),
    bodyValue: renderedValue(bodyValue),
    conflict: decision.conflict,
  }
}

export function replaceTitleTemplate(
  frontmatter: string,
  titleIsTemplate: boolean,
): string {
  if (!titleIsTemplate) return frontmatter
  const document = parseDocument(frontmatter)
  if (isMap(document.contents)) {
    const pair = document.contents.items.find(
      (item) => isScalar(item.key) && item.key.value === 'title',
    )
    const range = pair?.value?.range
    if (range !== undefined) {
      return `${frontmatter.slice(0, range[0])}{{ title }}${frontmatter.slice(range[1])}`
    }
  }
  return frontmatter.replace(/^([ \t]*title:[ \t]*).*$/m, '$1{{ title }}')
}

export function mergeFrontmatter(
  githubFrontmatter: string,
  bodyFrontmatter: string,
  baselineFrontmatter: string | undefined,
  titleIsTemplate: boolean,
  choices: Record<string, ArticlePublishImportChoice | undefined>,
): { frontmatter: string; title: string | undefined } | undefined {
  const github = mapEntries(githubFrontmatter)
  const body = mapEntries(bodyFrontmatter)
  const baseline =
    baselineFrontmatter === undefined
      ? undefined
      : mapEntries(baselineFrontmatter)
  if (
    github === undefined ||
    body === undefined ||
    (baselineFrontmatter !== undefined && baseline === undefined)
  )
    return undefined

  const keys = new Set([
    ...github.keys(),
    ...body.keys(),
    ...(baseline?.keys() ?? []),
  ])
  const titleKey = titleIsTemplate && keys.has('title') ? 'title' : undefined
  const document = parseDocument(
    githubFrontmatter.trim() === '' ? '{}' : githubFrontmatter,
  )
  if (!isMap(document.contents)) return undefined
  let importedTitle: string | undefined
  let bodySelected = false

  for (const key of keys) {
    if (key === 'date') continue
    const githubValue = github.get(key)
    const bodyValue = body.get(key)
    const baselineValue = baseline?.get(key)
    const choiceId = key === titleKey ? 'title' : `frontmatter:${key}`
    const decision = getImportDecision(
      githubValue,
      bodyValue,
      baselineValue,
      baseline !== undefined,
      choices[choiceId],
    )
    const selected = decision.side === 'body' ? bodyValue : githubValue
    bodySelected ||= decision.side === 'body'
    if (key === titleKey) {
      if (decision.side === 'github' && typeof selected === 'string')
        importedTitle = selected
      continue
    }
    if (selected === undefined) document.delete(key)
    else document.set(key, selected)
  }

  const frontmatter =
    !bodySelected && !choices['title']
      ? githubFrontmatter
      : document.toString().trimEnd()
  return {
    frontmatter: replaceTitleTemplate(frontmatter, titleIsTemplate),
    title: importedTitle,
  }
}
