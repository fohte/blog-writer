export type ArticleSourceRange = { from: number; to: number }

export function restoreMdxCommentsInSource(
  body: string,
  codeRanges: ArticleSourceRange[],
): string {
  let restored = ''
  let previousEnd = 0
  for (const match of body.matchAll(/\{\/\*([\s\S]*?)\*\/\}/g)) {
    const from = match.index
    const to = from + match[0].length
    const intersectsCode = codeRanges.some(
      (range) =>
        range.from < to &&
        from < range.to &&
        !(from <= range.from && range.to <= to),
    )
    restored += body.slice(previousEnd, from)
    restored += intersectsCode ? match[0] : `<!--${match[1] ?? ''}-->`
    previousEnd = to
  }
  return previousEnd === 0 ? body : `${restored}${body.slice(previousEnd)}`
}
