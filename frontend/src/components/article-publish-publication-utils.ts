import type { ArticlePublication } from '#article/article-publication'
import { formatLocalDate } from '#article/format-local-date'

export type ArticlePublishPublicationTarget = {
  date?: string
  slug: string
}

export function targetForToday(
  pathTemplate: string | undefined,
  slug: string,
): ArticlePublishPublicationTarget | undefined {
  if (pathTemplate === undefined) return undefined
  const date = formatLocalDate(Date.now())
  if (pathTemplate.includes('{date}')) return { date, slug }
  return { slug }
}

export function targetPath(
  pathTemplate: string | undefined,
  target: ArticlePublishPublicationTarget,
) {
  return (pathTemplate ?? '')
    .replaceAll('{date}', target.date ?? '')
    .replaceAll('{slug}', target.slug)
}

export function ciDetail(publication: ArticlePublication | undefined) {
  if (!isWaitingForCi(publication)) return undefined
  const count =
    publication.checks_total > 0
      ? `${String(publication.checks_done)} / ${String(publication.checks_total)} 件`
      : undefined
  return publication.waiting_for_generated_commits
    ? {
        label: 'CI がコミットを足したので、待ち直しています',
        ...(count === undefined ? {} : { count }),
      }
    : {
        label: 'CI の完了を待っています',
        ...(count === undefined ? {} : { count }),
      }
}

export function isWaitingForCi(
  publication: ArticlePublication | undefined,
): publication is ArticlePublication {
  return (
    publication !== undefined &&
    (publication.stage === 'ci_wait' ||
      (publication.is_update && publication.stage === 'reflection'))
  )
}
