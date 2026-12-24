import type { ReactNode } from 'react'

import type { ArticleEditorPanel } from '#components/article-editor-types'

interface ArticleEditorPanelItem {
  value: ArticleEditorPanel
  label: string
  badge?: ReactNode
}

export function listEditorPanels({
  premiseProposalCount,
  hasSources,
  sourceCount,
}: {
  premiseProposalCount: number
  hasSources: boolean
  sourceCount: number
}): ArticleEditorPanelItem[] {
  const panels: ArticleEditorPanelItem[] = [
    { value: 'memo', label: 'メモ' },
    { value: 'outline', label: '構成' },
    { value: 'body', label: '本文' },
    {
      value: 'premise',
      label: '前提',
      badge:
        premiseProposalCount > 0 ? (
          <span className="font-mono text-xs text-tint-green-foreground">
            {' '}
            提案 {premiseProposalCount}
          </span>
        ) : null,
    },
  ]
  if (hasSources) {
    panels.push({
      value: 'sources',
      label: '資料',
      badge:
        sourceCount > 0 ? (
          <span className="font-mono text-xs text-muted-foreground">
            {' '}
            {sourceCount}
          </span>
        ) : null,
    })
  }
  return panels
}
