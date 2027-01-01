import {
  splitArticleContent,
  stripLeadingNewlines,
} from '#article/article-content-parts'
import {
  type ArticlePublishImportBodyComparison,
  compareArticlePublishBodies,
} from '#article/article-publish-import/body'
import {
  commentsOnlyValue,
  fieldValueData,
  getImportDecision,
  makeFieldChange,
  mapEntries,
  mergeFrontmatter,
  renderedComparisonValues,
  renderedValue,
  sameValue,
  topLevelFieldLabel,
  trailingDocumentCommentKey,
  withFieldValueData,
} from '#article/article-publish-import/frontmatter'
import type {
  ArticlePublishImportChange,
  ArticlePublishImportComparison,
} from '#article/article-publish-import/types'

export type {
  ArticlePublishImportChange,
  ArticlePublishImportChoice,
  ArticlePublishImportComparison,
  ArticlePublishImportContent,
} from '#article/article-publish-import/types'

type ContentParts = { frontmatter: string; body: string }

type ImportInput = {
  baselineContent: string | undefined
  bodyContent: string
  githubContent: string
  format: 'markdown' | 'mdx'
  fields: { key: string; label: string }[]
  title: string
  titleIsTemplate: boolean
}

function importParts(content: string): ContentParts {
  const parts = splitArticleContent(content)
  return {
    frontmatter: parts.frontmatter ?? '',
    body: stripLeadingNewlines(parts.body),
  }
}

function compareFrontmatter({
  bodyFrontmatter,
  baselineFrontmatter,
  fields,
  githubFrontmatter,
  title,
  titleIsTemplate,
}: {
  bodyFrontmatter: string
  baselineFrontmatter: string | undefined
  fields: { key: string; label: string }[]
  githubFrontmatter: string
  title: string
  titleIsTemplate: boolean
}) {
  const bodyEntries = mapEntries(bodyFrontmatter)
  const githubEntries = mapEntries(githubFrontmatter)
  const baselineEntries =
    baselineFrontmatter === undefined
      ? undefined
      : mapEntries(baselineFrontmatter)
  const changes: ArticlePublishImportChange[] = []
  const bodyChanges: ArticlePublishImportChange[] = []
  const hasBaseline = baselineFrontmatter !== undefined

  if (
    bodyEntries === undefined ||
    githubEntries === undefined ||
    (hasBaseline && baselineEntries === undefined)
  ) {
    const change = makeFieldChange(
      'frontmatter:*',
      'YAML',
      'frontmatter',
      githubFrontmatter,
      bodyFrontmatter,
      baselineFrontmatter,
      hasBaseline,
    )
    if (change !== undefined) changes.push(change)
    if (hasBaseline && !sameValue(bodyFrontmatter, baselineFrontmatter)) {
      bodyChanges.push({
        id: 'body:frontmatter:*',
        label: 'YAML',
        kind: 'frontmatter',
        githubValue: renderedValue(baselineFrontmatter),
        bodyValue: bodyFrontmatter,
        conflict: change?.conflict ?? false,
      })
    }
    return { changes, bodyChanges }
  }

  const keys = new Set([
    ...bodyEntries.keys(),
    ...githubEntries.keys(),
    ...(baselineEntries?.keys() ?? []),
  ])
  for (const key of keys) {
    const githubValue = githubEntries.get(key)
    const bodyValue = bodyEntries.get(key)
    const baselineValue = baselineEntries?.get(key)
    const comparableGithubValue =
      key === 'date' ? commentsOnlyValue(githubValue) : githubValue
    const comparableBodyValue =
      key === 'date' ? commentsOnlyValue(bodyValue) : bodyValue
    const comparableBaselineValue =
      key === 'date' ? commentsOnlyValue(baselineValue) : baselineValue
    if (key === trailingDocumentCommentKey) {
      const change = makeFieldChange(
        'frontmatter:document-comment',
        'YAML',
        'frontmatter',
        comparableGithubValue,
        comparableBodyValue,
        comparableBaselineValue,
        hasBaseline,
      )
      if (change !== undefined) changes.push(change)
      const decision = getImportDecision(
        comparableGithubValue,
        comparableBodyValue,
        comparableBaselineValue,
        hasBaseline,
      )
      if (
        decision.bodyChanged &&
        !sameValue(comparableGithubValue, comparableBodyValue)
      ) {
        bodyChanges.push({
          id: 'body:frontmatter:document-comment',
          label: 'YAML',
          kind: 'frontmatter',
          githubValue: renderedValue(comparableBaselineValue),
          bodyValue: renderedValue(comparableBodyValue),
          conflict: decision.conflict,
        })
      }
      continue
    }
    if (titleIsTemplate && key === 'title') {
      const githubData = fieldValueData(githubValue)
      const githubTitle = typeof githubData === 'string' ? githubData : ''
      const bodyValueWithTitle = withFieldValueData(bodyValue, title)
      const baselineData = fieldValueData(baselineValue)
      const baselineTitle = typeof baselineData === 'string' ? baselineData : ''
      const githubValueWithTitle = withFieldValueData(githubValue, githubTitle)
      const baselineValueWithTitle = withFieldValueData(
        baselineValue,
        baselineTitle,
      )
      const decision = getImportDecision(
        githubValueWithTitle,
        bodyValueWithTitle,
        baselineValueWithTitle,
        hasBaseline,
      )
      if (
        decision.githubChanged &&
        !sameValue(githubValueWithTitle, bodyValueWithTitle)
      ) {
        changes.push({
          id: 'title',
          label: 'タイトル',
          kind: 'title',
          githubValue: renderedValue(githubValueWithTitle),
          bodyValue: renderedValue(bodyValueWithTitle),
          conflict: decision.conflict,
        })
      }
      if (
        decision.bodyChanged &&
        !sameValue(githubValueWithTitle, bodyValueWithTitle)
      ) {
        bodyChanges.push({
          id: 'body:title',
          label: 'タイトル',
          kind: 'title',
          githubValue: renderedValue(baselineValueWithTitle),
          bodyValue: renderedValue(bodyValueWithTitle),
          conflict: decision.conflict,
        })
      }
      continue
    }

    const change = makeFieldChange(
      `frontmatter:${key}`,
      topLevelFieldLabel(key, fields),
      'frontmatter',
      comparableGithubValue,
      comparableBodyValue,
      comparableBaselineValue,
      hasBaseline,
    )
    if (change !== undefined) changes.push(change)
    const decision = getImportDecision(
      comparableGithubValue,
      comparableBodyValue,
      comparableBaselineValue,
      hasBaseline,
    )
    if (
      decision.bodyChanged &&
      !sameValue(comparableGithubValue, comparableBodyValue)
    ) {
      const [renderedBaselineValue, renderedBodyValue] =
        renderedComparisonValues(comparableBaselineValue, comparableBodyValue)
      bodyChanges.push({
        id: `body:frontmatter:${key}`,
        label: topLevelFieldLabel(key, fields),
        kind: 'frontmatter',
        githubValue: renderedBaselineValue,
        bodyValue: renderedBodyValue,
        conflict: decision.conflict,
      })
    }
  }
  return { changes, bodyChanges }
}

export function compareArticlePublishImportWithBody(
  input: ImportInput,
  bodyComparison: ArticlePublishImportBodyComparison,
): ArticlePublishImportComparison {
  const bodyParts = importParts(input.bodyContent)
  const githubParts = importParts(input.githubContent)
  const baselineParts =
    input.baselineContent === undefined
      ? undefined
      : importParts(input.baselineContent)
  const frontmatter = compareFrontmatter({
    bodyFrontmatter: bodyParts.frontmatter,
    baselineFrontmatter: baselineParts?.frontmatter,
    fields: input.fields,
    githubFrontmatter: githubParts.frontmatter,
    title: input.title,
    titleIsTemplate: input.titleIsTemplate,
  })
  const changes = [...frontmatter.changes, ...bodyComparison.changes]
  const bodyChanges = [
    ...frontmatter.bodyChanges,
    ...bodyComparison.bodyChanges,
  ]
  const unresolvedCount = changes.filter((change) => change.conflict).length
  return {
    changes,
    hasGithubChanges: changes.length > 0,
    bodyChanges,
    hasBodyChanges: bodyChanges.length > 0,
    canImport: unresolvedCount === 0,
    unresolvedCount,
    buildImport: (choices) => {
      if (
        changes.some(
          (change) => change.conflict && choices[change.id] === undefined,
        )
      )
        return undefined
      const mergedFrontmatter = mergeFrontmatter(
        githubParts.frontmatter,
        bodyParts.frontmatter,
        baselineParts?.frontmatter,
        input.titleIsTemplate,
        choices,
      )
      if (mergedFrontmatter === undefined) return undefined
      return {
        frontmatter: mergedFrontmatter.frontmatter,
        body: bodyComparison.buildBody(choices),
        title: mergedFrontmatter.title,
      }
    },
  }
}

export async function compareArticlePublishImport(
  input: ImportInput,
): Promise<ArticlePublishImportComparison> {
  const bodyParts = importParts(input.bodyContent)
  const githubParts = importParts(input.githubContent)
  const baselineParts =
    input.baselineContent === undefined
      ? undefined
      : importParts(input.baselineContent)
  const bodyComparison = await compareArticlePublishBodies({
    baselineBody: baselineParts?.body,
    body: bodyParts.body,
    format: input.format,
    githubBody: githubParts.body,
  })
  return compareArticlePublishImportWithBody(input, bodyComparison)
}
