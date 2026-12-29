import { TabsList, TabsPanel, TabsTab } from '@fohte/ui/tabs'
import type { ReactNode } from 'react'

import type { ArticleEditorPanel } from '#components/article-editor-types'
import { ResizableSideColumn } from '#components/resizable-side-column'

type ArticleEditorSidePanelTab = {
  value: ArticleEditorPanel
  label: string
  count?: number
}

type ArticleEditorSidePanelProps = {
  isMobile: boolean
  writingOutline: boolean
  sourceDetailVisible: boolean
  panels: readonly ArticleEditorSidePanelTab[]
  memoContent: ReactNode
  premiseContent: ReactNode
  sourcesContent?: ReactNode
}

export function ArticleEditorSidePanel({
  isMobile,
  writingOutline,
  sourceDetailVisible,
  panels,
  memoContent,
  premiseContent,
  sourcesContent,
}: ArticleEditorSidePanelProps) {
  return (
    <ResizableSideColumn disabled={isMobile} outlineMode={writingOutline}>
      <aside
        className={
          isMobile
            ? 'w-full'
            : `flex w-full flex-1 flex-col border-t border-border lg:min-h-0 ${sourceDetailVisible ? 'lg:overflow-hidden' : 'lg:overflow-y-auto'} lg:border-t-0 lg:border-l`
        }
      >
        {isMobile ? null : (
          <TabsList aria-label="表示する欄">
            {panels.map(({ value, label, count = 0 }) => (
              <TabsTab key={value} value={value}>
                {label}
                {count > 0 ? (
                  <span className="font-mono text-xs text-muted-foreground">
                    {' '}
                    {count}
                  </span>
                ) : null}
              </TabsTab>
            ))}
          </TabsList>
        )}
        <TabsPanel
          render={
            isMobile ? undefined : (
              <div className="flex min-h-0 flex-1 flex-col" />
            )
          }
          keepMounted
          value="memo"
        >
          <div className="flex min-h-0 flex-1 flex-col">{memoContent}</div>
        </TabsPanel>
        <TabsPanel value="premise">
          <div className={isMobile ? 'p-4' : 'p-3.5'}>{premiseContent}</div>
        </TabsPanel>
        {panels.some(({ value }) => value === 'sources') ? (
          <TabsPanel
            render={
              !isMobile && sourceDetailVisible ? (
                <div className="flex min-h-0 flex-1 flex-col" />
              ) : undefined
            }
            keepMounted
            value="sources"
          >
            <div
              className={
                !isMobile && sourceDetailVisible
                  ? 'flex min-h-0 flex-1 flex-col'
                  : undefined
              }
            >
              {sourcesContent}
            </div>
          </TabsPanel>
        ) : null}
      </aside>
    </ResizableSideColumn>
  )
}
