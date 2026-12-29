import { Button } from '@fohte/ui/button'
import { Input } from '@fohte/ui/input'
import { useEffect, useMemo } from 'react'
import * as Y from 'yjs'

import type { Memo } from '#article/index'
import { MarkdownEditor } from '#components/markdown-editor'
import { createMoveHistory } from '#outline/index'

const memoEditorStyles = `
.memo-detail-editor .cm-editor { font-size: 14px; }
.memo-detail-editor .cm-content { padding: 0; }
.memo-detail-editor .cm-scroller { line-height: 1.8; }
.memo-detail-editor-phone .cm-editor { font-size: 16px; }
`

type MemoDetailViewProps = {
  memo: Memo
  isMobile: boolean
  error?: string | undefined
  onBack: () => void
  onClose: () => void
  onDelete: () => void
  onTitleChange: (title: string) => void
}

export function MemoDetailView({
  memo,
  isMobile,
  error,
  onBack,
  onClose,
  onDelete,
  onTitleChange,
}: MemoDetailViewProps) {
  const historyState = useMemo(() => {
    if (memo.content === undefined) return undefined
    // createMoveHistory writes block-move metadata into the document it receives.
    const historyDocument = new Y.Doc()
    return {
      document: historyDocument,
      history: createMoveHistory(historyDocument),
    }
  }, [memo.content])

  useEffect(
    () => () => {
      historyState?.history.destroy()
      historyState?.document.destroy()
    },
    [historyState],
  )

  const isLegacy = memo.content === undefined

  return (
    <section
      aria-label="メモの詳細"
      className={`flex min-h-0 flex-1 flex-col bg-background ${
        isMobile ? 'fixed inset-0 z-50' : ''
      }`}
    >
      <style>{memoEditorStyles}</style>
      <header
        className={`flex shrink-0 items-center border-b border-border ${
          isMobile ? 'h-13 px-2 text-sm' : 'h-10 px-3.5 text-xs'
        }`}
      >
        <Button
          className={`font-sans font-normal ${
            isMobile ? 'h-11 px-2.5' : 'h-full px-2'
          }`}
          onClick={onBack}
          type="button"
          variant="ghost"
          style={isMobile ? { fontSize: '15px' } : undefined}
        >
          {isMobile ? '‹ メモ' : '‹ 一覧'}
        </Button>
        <span className="flex-1" />
        {isLegacy ? null : (
          <Button
            className={`font-sans font-normal text-muted-foreground ${
              isMobile ? 'h-11 px-3' : 'h-full px-2'
            }`}
            onClick={onDelete}
            type="button"
            variant="ghost"
          >
            削除
          </Button>
        )}
        {isMobile ? (
          <Button
            className="h-11 px-3 font-sans font-normal"
            onClick={onClose}
            type="button"
            variant="ghost"
          >
            閉じる
          </Button>
        ) : null}
      </header>

      {error === undefined ? null : (
        <p className="mx-4.5 mt-3 text-sm text-destructive" role="alert">
          {error}
        </p>
      )}

      {isLegacy ? (
        <div
          className={`flex min-h-0 flex-1 flex-col overflow-y-auto px-4.5 ${
            isMobile ? 'gap-4 py-4 text-base' : 'gap-3.5 pt-3.5 pb-6 text-sm'
          }`}
          style={{ lineHeight: 1.8 }}
        >
          <p
            className={`m-0 border border-border bg-card px-3 py-2.5 text-muted-foreground ${
              isMobile ? 'text-sm' : ''
            }`}
            style={{ fontSize: isMobile ? '14px' : '13px', lineHeight: 1.7 }}
          >
            このメモはまだ編集できません。同期が終わると、編集できるようになります。
          </p>
          <p
            aria-label="メモの本文"
            className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]"
          >
            {memo.legacyText}
          </p>
        </div>
      ) : (
        <div
          className={`flex min-h-0 flex-1 flex-col gap-3 overflow-hidden px-4.5 pt-4 ${
            isMobile ? 'pb-4 text-base' : 'pb-6 text-sm'
          }`}
        >
          <Input
            aria-label="メモのタイトル"
            className={`h-auto shrink-0 rounded-none border-0 bg-transparent px-0 py-0 text-lg leading-normal font-bold shadow-none focus-visible:ring-0 md:text-lg dark:bg-transparent ${
              isMobile ? 'text-xl' : ''
            }`}
            onChange={(event) => {
              onTitleChange(event.currentTarget.value)
            }}
            placeholder="タイトル"
            value={memo.title}
          />
          <div className="relative min-h-0 flex-1 overflow-hidden">
            {historyState && memo.content ? (
              <MarkdownEditor
                ariaLabel="メモの本文"
                className={`h-full memo-detail-editor ${
                  isMobile ? 'memo-detail-editor-phone' : ''
                }`}
                enableEvidence={false}
                history={historyState.history}
                text={memo.content}
              />
            ) : null}
            {memo.content?.length === 0 ? (
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute top-0 left-0 text-muted-foreground ${
                  isMobile ? 'text-base' : 'text-sm'
                }`}
                style={{ lineHeight: 1.8 }}
              >
                本文 (Markdown)
              </span>
            ) : null}
          </div>
        </div>
      )}
    </section>
  )
}
