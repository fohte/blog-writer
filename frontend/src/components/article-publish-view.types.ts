import type {
  ArticlePublication,
  PublicationFailure,
} from '#article/article-publication'
import type {
  ArticlePublishImportChange,
  ArticlePublishImportChoice,
} from '#article/article-publish-import'
import type { FrontmatterFieldValue } from '#article/frontmatter-fields'
import type { PublishFrontmatterIssue } from '#article/publish-frontmatter-fields'
import type { ArticlePublishStartRejection } from '#components/article-publish-start-rejection'
import type { ArticlePreviewOgpState } from '#hooks/use-article-preview-ogp'
import type {
  ArticleFileResponse,
  ArticlePreview,
  ExportDestination,
} from '#lib/article-export-api'
import type { ArticleFileSyncChangedLine } from '#lib/article-file-sync-diff-lines'

export type ArticlePublishViewProps = {
  destinations: ExportDestination[]
  selectedDestinationId?: string | undefined
  destinationSelectionOpen?: boolean | undefined
  destinationUnavailable?: boolean | undefined
  slug: string
  publishedSlug?: boolean | undefined
  lockedDateLine?: string | undefined
  frontmatter: string
  templateFrontmatter?: string | undefined
  frontmatterValues: Record<string, FrontmatterFieldValue>
  frontmatterIssue?: PublishFrontmatterIssue | undefined
  targetFrontmatter: string
  response?: ArticleFileResponse | undefined
  publication?: ArticlePublication | undefined
  publicationRequestPending?: boolean | undefined
  publicationRequestSlug?: string | undefined
  publicationRefreshPending?: boolean | undefined
  publicationRequestFailure?: PublicationFailure | undefined
  publicationRequestRejection?: ArticlePublishStartRejection | undefined
  changeLines: ArticleFileSyncChangedLine[]
  hasChanges?: boolean | undefined
  remoteStatus: 'idle' | 'checking' | 'ready' | 'failed'
  initialCheck?: boolean | undefined
  checkError?: string | undefined
  actionBusy?: boolean | undefined
  actionError?: string | undefined
  bodyError?: string | undefined
  canPublish?: boolean | undefined
  importChecking?: boolean | undefined
  importChanges?: ArticlePublishImportChange[] | undefined
  importBodyChanges?: ArticlePublishImportChange[] | undefined
  importChoices?:
    Record<string, ArticlePublishImportChoice | undefined> | undefined
  importBodyChanged?: boolean | undefined
  importCompleted?: boolean | undefined
  importUndoAvailable?: boolean | undefined
  importCanApply?: boolean | undefined
  hasGithubImportChanges?: boolean | undefined
  importExpandedIds?: string[] | undefined
  contentOpen?: boolean | undefined
  preview?: ArticlePreview | undefined
  previewOgpState?: ArticlePreviewOgpState | undefined
  onPreviewOgpRetry: () => void
  onPreviewOgpImageLoad: (imageUrl: string) => void
  onPreviewOgpImageError: (imageUrl: string) => void
  onDestinationChange: (destinationId: string) => void
  onSlugChange: (slug: string | undefined) => boolean
  onFrontmatterChange: (frontmatter: string) => void
  onRetry: () => void
  onContentOpenChange: (open: boolean) => void
  onPublish: () => void
  onStartPublication: () => void
  onImportChoice?:
    ((id: string, choice: ArticlePublishImportChoice) => void) | undefined
  onImport?: (() => void) | undefined
  onImportUndo?: (() => void) | undefined
  onImportToggleExpanded?: ((id: string) => void) | undefined
  onBackToArticle: () => void
}
