import { isMap, isScalar, parseDocument, stringify } from 'yaml'

import { nodeRange } from '#article/article-publish-import/frontmatter/source-edit'

export function replaceTitleTemplate(
  frontmatter: string,
  titleIsTemplate: boolean,
): string {
  if (!titleIsTemplate) return frontmatter
  const document = parseDocument(frontmatter)
  if (document.errors.length === 0 && isMap(document.contents)) {
    if (document.contents.flow === true) {
      const titleExists = document.contents.items.some(
        (item) => isScalar(item.key) && item.key.value === 'title',
      )
      if (titleExists) {
        const contents: unknown = document.toJSON()
        if (
          typeof contents === 'object' &&
          contents !== null &&
          !Array.isArray(contents)
        ) {
          const fields = Object.entries(contents).filter(
            ([key]) => key !== 'title',
          )
          const remainder =
            fields.length === 0
              ? ''
              : `\n${stringify(Object.fromEntries(fields)).trimEnd()}`
          return `title: {{ title }}${remainder}`
        }
      }
    }
    const pair = document.contents.items.find(
      (item) => isScalar(item.key) && item.key.value === 'title',
    )
    const keyRange = nodeRange(pair?.key)
    const valueRange = nodeRange(pair?.value)
    if (keyRange !== undefined) {
      const lineEndOffset = frontmatter.indexOf('\n', keyRange[1])
      const colon = frontmatter.indexOf(':', keyRange[1])
      if (colon !== -1 && (lineEndOffset === -1 || colon < lineEndOffset)) {
        const replaceStart = colon + 1
        if (valueRange !== undefined) {
          const rawValue = frontmatter.slice(replaceStart, valueRange[1])
          const suffix = frontmatter.slice(valueRange[1])
          const lineEnding = rawValue.match(/\r?\n$/u)?.[0]
          const replacement = ` {{ title }}${
            lineEnding !== undefined && !suffix.startsWith('\n')
              ? lineEnding
              : ''
          }`
          return `${frontmatter.slice(0, replaceStart)}${replacement}${suffix}`
        }

        const lineEnd =
          lineEndOffset === -1 ? frontmatter.length : lineEndOffset
        const lineTail = frontmatter.slice(replaceStart, lineEnd)
        const comment = /[ \t]*(#.*)$/u.exec(lineTail)?.[0] ?? ''
        return `${frontmatter.slice(0, replaceStart)} {{ title }}${comment}${frontmatter.slice(lineEnd)}`
      }
    }
  }
  return frontmatter.replace(
    /^(title:[ \t]*)([^\r\n]*?)([ \t]*(?:#.*)?)$/m,
    '$1{{ title }}$3',
  )
}

export function finishFrontmatter(
  frontmatter: string,
  titleIsTemplate: boolean,
  githubFrontmatter: string,
) {
  const outputLineEndings = /(?:\r?\n)+$/u.exec(frontmatter)?.[0] ?? ''
  const githubLineEndings = /(?:\r?\n)+$/u.exec(githubFrontmatter)?.[0] ?? ''
  const outputLineEndingCount = outputLineEndings.match(/\r?\n/gu)?.length ?? 0
  const githubLineEndingCount = githubLineEndings.match(/\r?\n/gu)?.length ?? 0
  const keptLineEndings =
    outputLineEndings
      .match(/\r?\n/gu)
      ?.slice(0, githubLineEndingCount)
      .join('') ?? ''
  const content = frontmatter.slice(
    0,
    frontmatter.length - outputLineEndings.length,
  )
  const trailingLineEndings =
    outputLineEndingCount > githubLineEndingCount
      ? keptLineEndings
      : outputLineEndings
  return replaceTitleTemplate(
    `${content}${trailingLineEndings}`,
    titleIsTemplate,
  )
}

export function titleFromFrontmatter(frontmatter: string): string | undefined {
  const document = parseDocument(frontmatter)
  if (document.errors.length > 0 || !isMap(document.contents)) return undefined
  const contents: unknown = document.toJSON()
  if (
    typeof contents !== 'object' ||
    contents === null ||
    Array.isArray(contents)
  )
    return undefined
  const value: unknown = Reflect.get(contents, 'title')
  return typeof value === 'string' ? value : undefined
}
