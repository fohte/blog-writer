const escapedCaptionCharacters = new Set('\\[]*_~<>{}&`')

export function escapeMarkdownImageCaption(value: string): string {
  return value
    .replace(/[\r\n]+/gu, ' ')
    .split('')
    .map((character) =>
      escapedCaptionCharacters.has(character) ? `\\${character}` : character,
    )
    .join('')
}

export function unescapeMarkdownImageCaption(value: string): string {
  let result = ''
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index] ?? ''
    const next = value[index + 1] ?? ''
    const code = next.charCodeAt(0)
    const isAsciiPunctuation =
      (code >= 33 && code <= 47) ||
      (code >= 58 && code <= 64) ||
      (code >= 91 && code <= 96) ||
      (code >= 123 && code <= 126)
    if (character === '\\' && isAsciiPunctuation) {
      result += next
      index += 1
    } else result += character
  }
  return result
}
