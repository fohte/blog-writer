import type { Article } from '#lib/sync-client'

export type ArticleSortOrder = 'edited' | 'created'

const lastEditedAt = ({ updatedAt, createdAt }: Article) =>
  updatedAt ?? createdAt

/**
 * Splits the search matches into title matches and the remaining body matches.
 * Every article is a title match when the query is blank.
 */
export function selectArticles(
  articles: Article[],
  query: string,
  sortOrder: ArticleSortOrder,
  matchesBody: (id: string, normalizedQuery: string) => boolean,
): { titleMatches: Article[]; bodyMatches: Article[] } {
  const normalizedQuery = query.trim().toLocaleLowerCase()
  const titleMatches: Article[] = []
  const bodyMatches: Article[] = []
  const sorted = articles.toSorted(
    sortOrder === 'created'
      ? (a, b) => a.createdAt - b.createdAt
      : (a, b) => lastEditedAt(b) - lastEditedAt(a),
  )
  for (const article of sorted) {
    if (article.title.toLocaleLowerCase().includes(normalizedQuery)) {
      titleMatches.push(article)
    } else if (matchesBody(article.id, normalizedQuery)) {
      bodyMatches.push(article)
    }
  }
  return { titleMatches, bodyMatches }
}
