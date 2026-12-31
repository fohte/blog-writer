import type { ReactNode } from 'react'

import { AppHeader } from '#components/app-header'
import { MobileEditorHeader } from '#components/mobile-editor-header'
import { MobilePanelHeader } from '#components/mobile-panel-header'
import { SyncStatus } from '#components/sync-status'
import type { SyncState } from '#lib/sync-client'

type ArticleEditorHeaderProps = {
  mobile: boolean
  /** Replaces the article header on mobile while a panel covers the article. */
  mobilePanel?:
    { title: string; closeLabel: string; onClose: () => void } | undefined
  title: string
  syncStatus?: SyncState | undefined
  onBack: () => void
  actions?: ReactNode
}

export function ArticleEditorHeader({
  mobile,
  mobilePanel,
  title,
  syncStatus,
  onBack,
  actions,
}: ArticleEditorHeaderProps) {
  const status = syncStatus ? <SyncStatus state={syncStatus} /> : undefined

  if (mobile && mobilePanel) return <MobilePanelHeader {...mobilePanel} />
  if (mobile)
    return (
      <MobileEditorHeader
        actions={actions}
        onBack={onBack}
        status={status}
        title={title}
      />
    )
  return (
    <AppHeader
      actions={actions}
      articleTitle={title}
      compact
      onHome={onBack}
      status={status}
    />
  )
}
