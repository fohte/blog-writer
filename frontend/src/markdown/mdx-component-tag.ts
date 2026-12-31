export type MdxComponentAttribute = Readonly<{
  name: string
  removeFrom: number
  value: string
  valueFrom: number
  valueTo: number
}>

export type MdxComponentTag = Readonly<{
  attributes: ReadonlyMap<string, MdxComponentAttribute>
  closing: boolean
  end: number
  name: string
  selfClosing: boolean
  start: number
  slash: number | null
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

export function parseQuotedAttributes(
  source: string,
  from: number,
  to: number,
  normalizeName: (name: string) => string = (name) => name,
  attributeNamePattern = /^[A-Za-z][A-Za-z0-9:_-]*/u,
): Map<string, MdxComponentAttribute> | null {
  const attributes = new Map<string, MdxComponentAttribute>()
  let position = from
  while (position < to) {
    const whitespaceStart = position
    while (position < to && /\s/u.test(source[position] ?? '')) position += 1
    if (position === to) break

    const attributeStart = position
    const attributeName = attributeNamePattern.exec(
      source.slice(position, to),
    )?.[0]
    if (attributeName === undefined) return null
    position += attributeName.length
    while (position < to && /\s/u.test(source[position] ?? '')) position += 1
    if (source[position] !== '=') return null
    position += 1
    while (position < to && /\s/u.test(source[position] ?? '')) position += 1

    const quote = source[position]
    if (quote !== '"' && quote !== "'") return null
    position += 1
    const valueFrom = position
    while (position < to && source[position] !== quote) position += 1
    if (position === to) return null

    const key = normalizeName(attributeName)
    if (attributes.has(key)) return null
    const valueTo = position
    attributes.set(key, {
      name: attributeName,
      removeFrom: whitespaceStart,
      value: source.slice(valueFrom, valueTo),
      valueFrom,
      valueTo,
    })
    position += 1
    if (position <= attributeStart) return null
  }
  return attributes
}

export function componentTagEnd(source: string): number | null {
  if (!/^<\/?[A-Z][A-Za-z0-9]*(?=$|\s|\/?>)/u.test(source)) return null

  let quote: '"' | "'" | null = null
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index]
    if (quote !== null) {
      if (character === quote) quote = null
    } else if (character === '"' || character === "'") {
      quote = character
    } else if (character === '>') {
      return index
    }
  }
  return null
}

export function isStandaloneComponentTag(source: string): boolean {
  const end = componentTagEnd(source)
  return end !== null && source.slice(end + 1).trim().length === 0
}

export function parseMdxComponentTag(source: string): MdxComponentTag | null {
  const start = source.search(/\S/u)
  if (start < 0) return null
  const end = componentTagEnd(source.slice(start))
  if (end === null) return null
  const absoluteEnd = start + end
  if (source.slice(absoluteEnd + 1).trim().length > 0) return null

  const match = /^<(\/)?([A-Z][A-Za-z0-9]*)/u.exec(source.slice(start))
  if (!match) return null
  const closing = match[1] === '/'
  const name = match[2] ?? ''
  const nameEnd = start + match[0].length
  let slash: number | null = null
  if (!closing) {
    let candidate = absoluteEnd - 1
    while (candidate >= nameEnd && /\s/u.test(source[candidate] ?? ''))
      candidate -= 1
    if (source[candidate] === '/') slash = candidate
  }
  const selfClosing = slash !== null
  if (closing) {
    return source.slice(nameEnd, absoluteEnd).trim().length === 0
      ? {
          attributes: new Map(),
          closing,
          end: absoluteEnd + 1,
          name,
          selfClosing: false,
          start,
          slash: null,
        }
      : null
  }

  const attributesEnd = slash ?? absoluteEnd
  const attributes = parseQuotedAttributes(source, nameEnd, attributesEnd)
  if (!attributes) return null

  return {
    attributes,
    closing,
    end: absoluteEnd + 1,
    name,
    selfClosing,
    start,
    slash,
  }
}
