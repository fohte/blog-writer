import { isMap, isScalar, parseDocument } from 'yaml'

import { exportArticleBody } from '#article/export'
import { markdownParser } from '#markdown/parser'

export type ArticlePublishImportChoice = 'github' | 'body'

export type ArticlePublishImportChange = {
  id: string
  label: string
  kind: 'title' | 'frontmatter' | 'body'
  githubValue: string
  bodyValue: string
  conflict: boolean
}

type Block = {
  from: number
  to: number
  contentFrom: number
  contentTo: number
}

type ContentParts = { frontmatter: string; body: string }

function splitArticleContent(content: string): ContentParts {
  const match =
    /^---[ \t]*\r?\n([\s\S]*?)(\r?\n)?(^---[ \t]*)(?:\r?\n|$)/m.exec(content)
  if (match === null || match.index !== 0) {
    return { frontmatter: '', body: content }
  }
  const body = content.slice(match[0].length)
  return {
    frontmatter: match[1] ?? '',
    body: body.replace(/^(?:\r?\n)+/, ''),
  }
}

function blocks(source: string): Block[] {
  const result: Block[] = []
  let previousTo = 0
  let node = markdownParser.parse(source).topNode.firstChild
  while (node !== null) {
    result.push({
      from: previousTo,
      to: node.to,
      contentFrom: node.from,
      contentTo: node.to,
    })
    previousTo = node.to
    node = node.nextSibling
  }
  if (result.length > 0) {
    const last = result.at(-1)
    if (last !== undefined) last.to = source.length
  }
  return result
}

function bodyWithMarkdownComments(source: string): string {
  const codeRanges: Array<{ from: number; to: number }> = []
  const visit = (node: ReturnType<typeof markdownParser.parse>['topNode']) => {
    if (node.type.name === 'FencedCode' || node.type.name === 'InlineCode') {
      codeRanges.push({ from: node.from, to: node.to })
    }
    let child = node.firstChild
    while (child !== null) {
      visit(child)
      child = child.nextSibling
    }
  }
  visit(markdownParser.parse(source).topNode)
  let output = ''
  let previousEnd = 0
  for (const match of source.matchAll(/\{\/\*([\s\S]*?)\*\/\}/g)) {
    const from = match.index
    const to = from + match[0].length
    const insideCode = codeRanges.some(
      (range) => range.from <= from && to <= range.to,
    )
    output += source.slice(previousEnd, from)
    output += insideCode ? match[0] : `<!--${match[1] ?? ''}-->`
    previousEnd = to
  }
  return previousEnd === 0 ? source : `${output}${source.slice(previousEnd)}`
}

async function normalizeBody(body: string, format: 'markdown' | 'mdx') {
  if (format === 'markdown') return body
  return exportArticleBody(body, 'mdx', { restoreMdxComments: true }).match(
    (value) => value,
    () => body,
  )
}

function mapEntries(source: string): Map<string, unknown> | undefined {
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

function sameValue(left: unknown, right: unknown) {
  return stableString(left) === stableString(right)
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

function topLevelFieldLabel(
  key: string,
  fields: { key: string; label: string }[],
) {
  return fields.find((field) => field.key === key)?.label ?? key
}

function singleChange(
  id: string,
  label: string,
  kind: ArticlePublishImportChange['kind'],
  githubValue: string,
  bodyValue: string,
  baseline: string | undefined,
  hasBaseline: boolean,
): ArticlePublishImportChange | undefined {
  const githubChanged = !hasBaseline || githubValue !== baseline
  const bodyChanged = hasBaseline && bodyValue !== baseline
  if (!githubChanged || githubValue === bodyValue) return undefined
  return {
    id,
    label,
    kind,
    githubValue,
    bodyValue,
    conflict: bodyChanged,
  }
}

function renderedValue(value: unknown): string {
  if (value === undefined) return '消しました'
  if (typeof value === 'string') return value
  return JSON.stringify(value, null, 2)
}

function replaceTitleTemplate(frontmatter: string, titleIsTemplate: boolean) {
  if (!titleIsTemplate) return frontmatter
  const document = parseDocument(frontmatter)
  if (!isMap(document.contents)) return frontmatter
  const pair = document.contents.items.find(
    (item) => isScalar(item.key) && item.key.value === 'title',
  )
  const range = pair?.value?.range
  if (range === undefined) return frontmatter
  return `${frontmatter.slice(0, range[0])}{{ title }}${frontmatter.slice(range[1])}`
}

function mergeFrontmatter(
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
  const document = parseDocument(githubFrontmatter)
  if (!isMap(document.contents)) return undefined
  let importedTitle: string | undefined
  let bodySelected = false

  for (const key of keys) {
    if (key === 'date') continue
    const githubValue = github.get(key)
    const bodyValue = body.get(key)
    const baselineValue = baseline?.get(key)
    const githubChanged =
      baseline === undefined || !sameValue(githubValue, baselineValue)
    const bodyChanged =
      baseline !== undefined && !sameValue(bodyValue, baselineValue)
    const choiceId = key === titleKey ? 'title' : `frontmatter:${key}`
    const chooseBody =
      bodyChanged &&
      (!githubChanged ||
        sameValue(githubValue, bodyValue) ||
        choices[choiceId] === 'body')
    const selected = chooseBody ? bodyValue : githubValue
    bodySelected ||= chooseBody
    if (key === titleKey) {
      if (!chooseBody && typeof selected === 'string') importedTitle = selected
      continue
    }
    if (selected === undefined) document.delete(key)
    else document.set(key, selected)
  }

  return {
    frontmatter:
      !bodySelected && !choices['title']
        ? replaceTitleTemplate(githubFrontmatter, titleIsTemplate)
        : replaceTitleTemplate(document.toString().trimEnd(), titleIsTemplate),
    title: importedTitle,
  }
}

export type ArticlePublishImportComparison = {
  changes: ArticlePublishImportChange[]
  hasGithubChanges: boolean
  hasBodyChanges: boolean
  canImport: boolean
  content?: string
  title?: string
  unresolvedCount: number
}

export async function compareArticlePublishImport({
  baselineContent,
  bodyContent,
  githubContent,
  format,
  fields,
  title,
  titleIsTemplate,
}: {
  baselineContent: string | undefined
  bodyContent: string
  githubContent: string
  format: 'markdown' | 'mdx'
  fields: { key: string; label: string }[]
  title: string
  titleIsTemplate: boolean
}) {
  const bodyParts = splitArticleContent(bodyContent)
  const githubParts = splitArticleContent(githubContent)
  const baselineParts =
    baselineContent === undefined
      ? undefined
      : splitArticleContent(baselineContent)
  const bodyFrontmatter = mapEntries(bodyParts.frontmatter)
  const githubFrontmatter = mapEntries(githubParts.frontmatter)
  const baselineFrontmatter =
    baselineParts && mapEntries(baselineParts.frontmatter)
  const changes: ArticlePublishImportChange[] = []
  const bodyChanges: ArticlePublishImportChange[] = []
  if (
    bodyFrontmatter !== undefined &&
    githubFrontmatter !== undefined &&
    (baselineParts === undefined || baselineFrontmatter !== undefined)
  ) {
    const keys = new Set([
      ...bodyFrontmatter.keys(),
      ...githubFrontmatter.keys(),
      ...(baselineFrontmatter?.keys() ?? []),
    ])
    for (const key of keys) {
      if (key === 'date') continue
      if (titleIsTemplate && key === 'title') {
        const githubValue = githubFrontmatter.get(key)
        const bodyValue = title
        const baselineValue = baselineFrontmatter?.get(key)
        const githubTitle = typeof githubValue === 'string' ? githubValue : ''
        const baselineTitle =
          typeof baselineValue === 'string' ? baselineValue : ''
        const change = singleChange(
          'title',
          'タイトル',
          'title',
          githubTitle,
          bodyValue,
          baselineParts === undefined ? undefined : baselineTitle,
          baselineParts !== undefined,
        )
        if (change !== undefined) changes.push(change)
        if (baselineParts !== undefined && bodyValue !== baselineTitle) {
          bodyChanges.push({
            id: 'body:title',
            label: 'タイトル',
            kind: 'title',
            githubValue: baselineTitle,
            bodyValue,
            conflict: change?.conflict ?? false,
          })
        }
        continue
      }
      const githubValue = githubFrontmatter.get(key)
      const bodyValue = bodyFrontmatter.get(key)
      const baselineValue = baselineFrontmatter?.get(key)
      const baseline = JSON.stringify(baselineValue)
      const change = singleChange(
        `frontmatter:${key}`,
        topLevelFieldLabel(key, fields),
        'frontmatter',
        JSON.stringify(githubValue),
        JSON.stringify(bodyValue),
        baseline,
        baselineParts !== undefined,
      )
      if (change !== undefined) {
        changes.push({
          ...change,
          githubValue: renderedValue(githubValue),
          bodyValue: renderedValue(bodyValue),
        })
      }
      if (baselineParts !== undefined && !sameValue(bodyValue, baselineValue)) {
        bodyChanges.push({
          id: `body:frontmatter:${key}`,
          label: topLevelFieldLabel(key, fields),
          kind: 'frontmatter',
          githubValue: renderedValue(baselineValue),
          bodyValue: renderedValue(bodyValue),
          conflict: change?.conflict ?? false,
        })
      }
    }
  } else if (githubParts.frontmatter !== bodyParts.frontmatter) {
    changes.push({
      id: 'frontmatter:*',
      label: 'YAML',
      kind: 'frontmatter',
      githubValue: githubParts.frontmatter,
      bodyValue: bodyParts.frontmatter,
      conflict:
        baselineParts !== undefined &&
        baselineParts.frontmatter !== bodyParts.frontmatter,
    })
    if (
      baselineParts !== undefined &&
      baselineParts.frontmatter !== bodyParts.frontmatter
    ) {
      bodyChanges.push({
        id: 'body:frontmatter:*',
        label: 'YAML',
        kind: 'frontmatter',
        githubValue: baselineParts.frontmatter,
        bodyValue: bodyParts.frontmatter,
        conflict: true,
      })
    }
  }

  const [normalizedBody, normalizedGithubBody, normalizedBaselineBody] =
    await Promise.all([
      normalizeBody(bodyParts.body, format),
      normalizeBody(githubParts.body, format),
      baselineParts === undefined
        ? undefined
        : normalizeBody(baselineParts.body, format),
    ])
  const bodyBlocks = blocks(normalizedBody)
  const githubBlocks = blocks(normalizedGithubBody)
  const baselineBlocks =
    normalizedBaselineBody === undefined
      ? undefined
      : blocks(normalizedBaselineBody)
  const rawBodyBlocks = blocks(bodyParts.body)
  const rawGithubBlocks = blocks(githubParts.body)
  const rawBaselineBlocks =
    baselineParts === undefined ? undefined : blocks(baselineParts.body)
  const blockCountsMatch =
    bodyBlocks.length === githubBlocks.length &&
    (baselineBlocks === undefined ||
      baselineBlocks.length === bodyBlocks.length) &&
    rawBodyBlocks.length === rawGithubBlocks.length &&
    (rawBaselineBlocks === undefined ||
      rawBaselineBlocks.length === rawBodyBlocks.length)

  const bodyUnitCount = blockCountsMatch ? bodyBlocks.length : 1
  for (let index = 0; index < bodyUnitCount; index += 1) {
    const normalizedValue = (
      source: string,
      list: Block[],
      blockIndex: number,
    ) => {
      if (!blockCountsMatch) return source
      const block = list[blockIndex]
      return block === undefined
        ? ''
        : source.slice(block.contentFrom, block.contentTo)
    }
    const githubValue = normalizedValue(
      normalizedGithubBody,
      githubBlocks,
      index,
    )
    const bodyValue = normalizedValue(normalizedBody, bodyBlocks, index)
    const baselineValue =
      normalizedBaselineBody === undefined
        ? undefined
        : normalizedValue(normalizedBaselineBody, baselineBlocks ?? [], index)
    const githubChanged =
      baselineValue === undefined || githubValue !== baselineValue
    const bodyChanged =
      baselineValue !== undefined && bodyValue !== baselineValue
    if (baselineParts !== undefined && bodyValue !== baselineValue) {
      bodyChanges.push({
        id: `body:content:${String(index)}`,
        label: '本文',
        kind: 'body',
        githubValue: renderedValue(baselineValue),
        bodyValue: renderedValue(bodyValue),
        conflict: bodyChanged,
      })
    }
    if (!githubChanged || githubValue === bodyValue) continue
    changes.push({
      id: `body:${String(index)}`,
      label: '本文',
      kind: 'body',
      githubValue: renderedValue(githubValue),
      bodyValue: renderedValue(bodyValue),
      conflict: bodyChanged,
    })
  }

  const unresolvedCount = changes.filter((change) => change.conflict).length
  return {
    changes,
    hasGithubChanges: changes.length > 0,
    bodyChanges,
    hasBodyChanges: bodyChanges.length > 0,
    canImport: unresolvedCount === 0,
    unresolvedCount,
    buildImport: (
      selected: Record<string, ArticlePublishImportChoice | undefined>,
    ) => {
      if (
        changes.some(
          (change) => change.conflict && selected[change.id] === undefined,
        )
      )
        return undefined
      const mergedFrontmatter = mergeFrontmatter(
        githubParts.frontmatter,
        bodyParts.frontmatter,
        baselineParts?.frontmatter,
        titleIsTemplate,
        selected,
      )
      if (mergedFrontmatter === undefined) return undefined
      const outputBlocks: string[] = []
      const useWholeBody = !blockCountsMatch
      if (useWholeBody) {
        const bodyChoice = selected['body:0']
        outputBlocks.push(
          bodyChoice === 'body' ? bodyParts.body : githubParts.body,
        )
      } else {
        for (let index = 0; index < bodyBlocks.length; index += 1) {
          const id = `body:${String(index)}`
          const conflict = changes.some(
            (change) => change.id === id && change.conflict,
          )
          const githubChanged =
            baselineBlocks !== undefined &&
            normalizedGithubBody.slice(
              githubBlocks[index]?.contentFrom ?? 0,
              githubBlocks[index]?.contentTo ?? 0,
            ) !==
              normalizedBaselineBody?.slice(
                baselineBlocks[index]?.contentFrom ?? 0,
                baselineBlocks[index]?.contentTo ?? 0,
              )
          const bodyChanged =
            baselineBlocks !== undefined &&
            normalizedBody.slice(
              bodyBlocks[index]?.contentFrom ?? 0,
              bodyBlocks[index]?.contentTo ?? 0,
            ) !==
              normalizedBaselineBody?.slice(
                baselineBlocks[index]?.contentFrom ?? 0,
                baselineBlocks[index]?.contentTo ?? 0,
              )
          const useBody =
            (conflict && selected[id] === 'body') ||
            (!conflict && bodyChanged && !githubChanged)
          const selectedBlocks = useBody ? rawBodyBlocks : rawGithubBlocks
          const block = selectedBlocks[index]
          const source = useBody ? bodyParts.body : githubParts.body
          outputBlocks.push(
            block === undefined ? '' : source.slice(block.from, block.to),
          )
        }
      }
      const outputBody = outputBlocks.join('')
      return {
        frontmatter: mergedFrontmatter.frontmatter,
        body:
          format === 'mdx' ? bodyWithMarkdownComments(outputBody) : outputBody,
        title: mergedFrontmatter.title,
      }
    },
  }
}
