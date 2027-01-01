import type { Extension } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import type { Result } from 'neverthrow'
import type { ReactNode } from 'react'
import type * as Y from 'yjs'

import type {
  ArticlePublicationViewStatus,
  PublicationFailure,
} from '#article/article-publication'
import type { ArticleOpeningState } from '#components/article-opening'
import type { ExportDestination } from '#lib/article-export-api'
import type { ArticleFileSyncStatus } from '#lib/file-sync-api'
import type { OgpFetcher } from '#lib/ogp-api'
import type { SyncState } from '#lib/sync-client'
import type { MoveHistory } from '#outline/index'

export type ArticleEditorPanel = 'memo' | 'outline' | 'body' | 'sources'
type ArticleEditorLayout = 'responsive' | 'mobile' | 'desktop'
export type ArticleEditorContext = {
  articleId: string
  doc: Y.Doc
  history: MoveHistory
  view: EditorView | null
  replaceBody: (value: string) => Result<void, EditorNotReadyError>
  sourcesVisible: boolean
  isMobile: boolean
  onSourceDetailOpenChange?: ((open: boolean) => void) | undefined
  closePanel: () => void
  openFileSyncDialog: () => void
  closeFileSyncDialog: () => void
}
export type ArticlePublishContext = ArticleEditorContext & {
  syncStatus: SyncState | undefined
  onBack: () => void
}
export type ArticleEditorNoticeContext = ArticleEditorContext & {
  syncStatus: SyncState | undefined
  /** Where the notice renders. Null until the editor has mounted it. */
  slot: HTMLElement | null
  onOpenPublish: () => void
}
type ArticleFileSyncIntegration = {
  enabled: boolean
  configurationError: string | undefined
  dialog: (context: ArticleEditorContext) => ReactNode
}
type ArticlePublishIntegration = {
  active: boolean
  available: boolean
  screen: (context: ArticlePublishContext) => ReactNode
  /** Rendered only while the publish screen is closed. */
  notice?: ((context: ArticleEditorNoticeContext) => ReactNode) | undefined
  onOpen: () => void
  onClose: () => void
}
type ArticleInfoIntegration = {
  state: 'loading' | 'disabled' | 'loaded' | 'error'
  destinations: ExportDestination[]
  onOpenPublish: () => void
  onRetryDestinations: () => void
}
export class EditorNotReadyError extends Error {
  constructor() {
    super('The article editor is not ready')
    this.name = 'EditorNotReadyError'
  }
}

export interface ArticleEditorViewProps {
  articleId: string
  title: string
  published?: boolean | undefined
  slugLocked?: boolean | undefined
  publicationStatus?: ArticlePublicationViewStatus
  publicationFailure?: PublicationFailure | undefined
  doc?: Y.Doc | undefined
  status?: { kind: 'loading' } | { kind: 'error'; message: string } | undefined
  /** Replaces the title and body while the content is not on this device. Pass no `doc` with it. */
  opening?: { state: ArticleOpeningState; onRetry: () => void } | undefined
  layout?: ArticleEditorLayout
  initialPanel?: ArticleEditorPanel
  initialOutlineMode?: boolean
  /** Keeps extension instances stable by calling the factory once per article document. */
  editorExtensions?:
    ((context: { doc: Y.Doc; history: MoveHistory }) => Extension[]) | undefined
  fetchOgp?: OgpFetcher | undefined
  /** Renders above every panel so the writer notices it whichever panel is open. */
  articleNotice?: ((context: ArticleEditorContext) => ReactNode) | undefined
  fileSync?: ArticleFileSyncIntegration | undefined
  syncFilePath?: string | undefined
  syncFileStatus?: ArticleFileSyncStatus | undefined
  publish?: ArticlePublishIntegration | undefined
  belowSlug?: ReactNode | undefined
  sourcesPanel?:
    ReactNode | ((context: ArticleEditorContext) => ReactNode) | undefined
  onViewChange?: ((view: EditorView | null) => void) | undefined
  syncStatus?: SyncState | undefined
  syncedAt?: number | undefined
  syncError?: string | undefined
  requiresAuthentication?: boolean | undefined
  onLoginAgain?: (() => void) | undefined
  /** Returns false when the title could not be saved. */
  onTitleChange: (title: string) => boolean
  slug?: string | undefined
  /** Returns false when the slug could not be saved. */
  onSlugChange: (slug: string | undefined) => boolean
  onBack: () => void
}

export type ArticleEditorIntegrationProps = Pick<
  ArticleEditorViewProps,
  | 'editorExtensions'
  | 'fileSync'
  | 'publish'
  | 'articleNotice'
  | 'onViewChange'
  | 'sourcesPanel'
> & {
  articleInfo?: ArticleInfoIntegration | undefined
}
