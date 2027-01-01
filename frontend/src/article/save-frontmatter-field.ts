import { err, ok, type Result } from 'neverthrow'

import {
  type FrontmatterFieldValue,
  updateFrontmatterField,
} from '#article/frontmatter-fields'
import type { ExportDestination } from '#lib/article-export-api'
import type { SyncClientApi } from '#lib/sync-client'

type Field = ExportDestination['frontmatter_fields'][number]
type Client = Pick<
  SyncClientApi,
  'listArticles' | 'updateArticleExportSettings'
>

export function saveFrontmatterField(
  client: Client,
  articleId: string,
  destination: ExportDestination,
  field: Field,
  value: FrontmatterFieldValue,
): Result<'saved' | 'unchanged', Error> {
  const currentArticle = client
    .listArticles()
    .find(({ id }) => id === articleId)
  if (currentArticle === undefined)
    return err(new Error('記事を読み込めません。'))
  if (
    currentArticle.exportDestinationId !== undefined &&
    currentArticle.exportDestinationId !== destination.id
  )
    return err(new Error('記事の公開先が変更されました。'))

  const source =
    currentArticle.exportFrontmatter ?? destination.frontmatter_template
  const updated = updateFrontmatterField(source, field, value)
  if (updated.isErr()) return err(updated.error)
  if (updated.value === source) return ok('unchanged')

  return client
    .updateArticleExportSettings(currentArticle.id, {
      ...(currentArticle.exportDestinationId === undefined
        ? { exportDestinationId: destination.id }
        : {}),
      exportFrontmatter: updated.value,
    })
    .map(() => 'saved')
}
