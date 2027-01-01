import type {
  ArticlePublishImportChange,
  ArticlePublishImportChoice,
} from '#article/article-publish-import'
import { ArticlePublishDiffView } from '#components/article-publish-diff-view'
import { ArticlePublishImportNotice } from '#components/article-publish-import-notice'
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
  expandedIds: string[]
  onChoose: (id: string, choice: ArticlePublishImportChoice) => void
  onImport: () => void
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
  expandedIds,
  onChoose,
  onImport,
  onUndo,
  onToggleExpanded,
}: Props) {
  if (showImport) {
    return (
      <ArticlePublishImportNotice
        bodyChanged={bodyChanged}
        bodyChanges={bodyChanges}
        canImport={canImport}
        checking={checking}
        changes={changes}
        choices={choices}
        expandedIds={expandedIds}
        imported={imported}
        onChoose={onChoose}
        onImport={onImport}
        onToggleExpanded={onToggleExpanded}
        onUndo={onUndo}
        showSkipWarning={!imported}
        skipAction={skipAction}
        undoAvailable={undoAvailable}
      />
    )
  }
  return isDifferent && lines.length > 0 ? (
    <ArticlePublishDiffView lines={lines} />
  ) : null
}
