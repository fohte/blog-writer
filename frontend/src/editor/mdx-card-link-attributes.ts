import {
  type MdxComponentAttribute,
  parseMdxComponentTag,
} from '#markdown/mdx-component-tag'

export type CardLinkAttributeName = 'description' | 'image' | 'title'

export type AttributeEdit = Readonly<{
  from: number
  insert: string
  to: number
}>

export function decodeMdxAttributeValue(value: string): string {
  return value
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
}

export function encodeMdxAttributeValue(value: string): string {
  return value
    .replace(/[\r\n]+/gu, ' ')
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

export function updateMdxComponentAttribute(
  source: string,
  name: CardLinkAttributeName,
  value: string,
): AttributeEdit | null {
  const tag = parseMdxComponentTag(source)
  if (!tag || tag.name !== 'CardLink' || tag.closing || !tag.selfClosing)
    return null

  const attribute: MdxComponentAttribute | undefined = tag.attributes.get(name)
  if (value.length === 0) {
    return attribute
      ? { from: attribute.removeFrom, insert: '', to: attribute.valueTo + 1 }
      : null
  }

  const encoded = encodeMdxAttributeValue(value)
  if (attribute) {
    return source.slice(attribute.valueFrom, attribute.valueTo) === encoded
      ? null
      : { from: attribute.valueFrom, insert: encoded, to: attribute.valueTo }
  }

  if (tag.slash === null) return null
  const slashLineStart = source.lastIndexOf('\n', tag.slash - 1) + 1
  const slashLinePrefix = source.slice(slashLineStart, tag.slash)
  const previousAttributeLine = source
    .slice(0, slashLineStart)
    .split('\n')
    .reverse()
    .find((line) => line.trim().length > 0)
  if (slashLineStart > 0 && slashLinePrefix.trim().length === 0) {
    const indentation = previousAttributeLine?.match(/^\s*/u)?.[0] ?? ''
    return {
      from: tag.slash,
      insert: `${slashLinePrefix.length > 0 ? '' : indentation}${name}="${encoded}"\n${slashLinePrefix}`,
      to: tag.slash,
    }
  }

  const separator = /\s/u.test(source[tag.slash - 1] ?? '') ? '' : ' '
  const trailingSpace = separator.length === 0 ? ' ' : ''
  return {
    from: tag.slash,
    insert: `${separator}${name}="${encoded}"${trailingSpace}`,
    to: tag.slash,
  }
}
