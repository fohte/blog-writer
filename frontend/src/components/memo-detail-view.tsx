import { Button } from '@fohte/ui/button'
import { Input } from '@fohte/ui/input'
import { useEffect, useMemo } from 'react'
import * as Y from 'yjs'

import type { Memo } from '#article/index'
import { MarkdownEditor } from '#components/markdown-editor'
import { createMoveHistory } from '#outline/index'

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
        isMobile ? 'fixed inset-0 z-50 h-dvh' : ''
      }`}
    >
      <header
        className={`flex h-10 shrink-0 items-center border-b border-border px-3.5 text-xs ${
          isMobile ? 'h-13 px-2 text-sm' : ''
        }`}
      >
        <Button
          className={`font-normal ${
            isMobile ? 'h-11 px-2.5 text-sm' : 'h-full px-2'
          }`}
          onClick={onBack}
          type="button"
          variant="ghost"
        >
          {isMobile ? '‹ メモ' : '‹ 一覧'}
        </Button>
        <span className="flex-1" />
        {isLegacy ? null : (
          <Button
            className={`font-normal text-muted-foreground ${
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
            className="h-11 px-3 font-normal"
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
          className={`flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4.5 py-4 ${
            isMobile ? 'text-base' : 'text-sm'
          } leading-7`}
        >
          <p className="m-0 border border-border bg-card px-3 py-2 text-sm text-muted-foreground">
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
          className={`flex min-h-0 flex-1 flex-col gap-3 overflow-hidden px-4.5 py-4 ${
            isMobile ? 'text-base' : 'text-sm'
          }`}
        >
          <Input
            aria-label="メモのタイトル"
            className={`h-auto shrink-0 rounded-none border-0 bg-transparent px-0 py-0 text-lg font-bold shadow-none focus-visible:ring-0 ${
              isMobile ? 'text-xl' : ''
            }`}
            onChange={(event) => {
              onTitleChange(event.currentTarget.value)
            }}
            placeholder="タイトル"
            value={memo.title}
          />
          <div className="min-h-0 flex-1 overflow-y-auto">
            {historyState && memo.content ? (
              <MarkdownEditor
                ariaLabel="メモの本文"
                className="h-full"
                enableEvidence={false}
                history={historyState.history}
                text={memo.content}
              />
            ) : null}
          </div>
        </div>
      )}
    </section>
  )
}
