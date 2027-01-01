import type {
  ArticlePublishImportChange,
  ArticlePublishImportChoice,
} from '#article/article-publish-import'
import { ArticlePublishDiffView } from '#components/article-publish-diff-view'
import { ArticlePublishImportNotice } from '#components/article-publish-import-notice'
import type { ExportDestination } from '#lib/article-export-api'
import type { ArticleFileSyncChangedLine } from '#lib/article-file-sync-diff-lines'

type Props = {
  showImport: boolean
  isDifferent: boolean
  lines: ArticleFileSyncChangedLine[]
  changes: ArticlePublishImportChange[]
  bodyChanges: ArticlePublishImportChange[]
  choices: Record<string, ArticlePublishImportChoice | undefined>
  bodyChanged: boolean
  imported: boolean
  undoAvailable: boolean
  canImport: boolean
  checking: boolean
  skipAction: 'create' | 'update'
  canSkip: boolean
  expandedIds: string[]
  pull?: { number: number; url: string } | undefined
  publishedArticle: boolean
  contentOpen?: boolean | undefined
  onContentOpenChange?: ((open: boolean) => void) | undefined
  frontmatterFields: Pick<
    ExportDestination['frontmatter_fields'][number],
    'key' | 'type'
  >[]
  onChoose: (id: string, choice: ArticlePublishImportChoice) => void
  onImport: () => void
  onSkip: () => void
  onUndo: () => void
  onToggleExpanded: (id: string) => void
}

export function ArticlePublishFeedback({
  showImport,
  isDifferent,
  lines,
  changes,
  bodyChanges,
  choices,
  bodyChanged,
  imported,
  undoAvailable,
  canImport,
  checking,
  skipAction,
  canSkip,
  expandedIds,
  pull,
  publishedArticle,
  contentOpen,
  onContentOpenChange,
  frontmatterFields,
  onChoose,
  onImport,
  onSkip,
  onUndo,
  onToggleExpanded,
}: Props) {
  if (showImport) {
    return (
      <div className="flex flex-col gap-5">
        <ArticlePublishImportNotice
          bodyChanged={bodyChanged}
          bodyChanges={bodyChanges}
          canImport={canImport}
          canSkip={canSkip}
          checking={checking}
          changes={changes}
          choices={choices}
          contentOpen={contentOpen}
          expandedIds={expandedIds}
          frontmatterFields={frontmatterFields}
          imported={imported}
          onChoose={onChoose}
          onContentOpenChange={onContentOpenChange}
          onImport={onImport}
          onSkip={onSkip}
          onToggleExpanded={onToggleExpanded}
          onUndo={onUndo}
          publishedArticle={publishedArticle}
          pull={pull}
          showSkipWarning={!imported}
          skipAction={skipAction}
          undoAvailable={undoAvailable}
        />
        {imported && isDifferent && lines.length > 0 ? (
          <ArticlePublishDiffView lines={lines} />
        ) : null}
      </div>
    )
  }
  return isDifferent && lines.length > 0 ? (
    <ArticlePublishDiffView lines={lines} />
  ) : null
}
