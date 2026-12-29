import { Button } from '@fohte/ui/button'
import { Input } from '@fohte/ui/input'
import { Kbd } from '@fohte/ui/kbd'
import { List } from '@fohte/ui/list'

import type { Memo } from '#article/index'
import { MemoRowMenu } from '#components/memo-row-menu'
import { writeMemoKeyLabel } from '#lib/key-labels'

type MemoPanelViewProps = {
  memos: Memo[]
  draft: string
  isMobile: boolean
  error?: string | undefined
  deletedExpanded: boolean
  onDraftChange: (value: string) => void
  onAddMemo: () => void
  onMoveMemo: (id: string, direction: 'up' | 'down') => void
  onDeleteMemo: (id: string) => void
  onRestoreMemo: (id: string) => void
  onDeletedExpandedChange: (expanded: boolean) => void
}

export function MemoPanelView({
  memos,
  draft,
  isMobile,
  error,
  deletedExpanded,
  onDraftChange,
  onAddMemo,
  onMoveMemo,
  onDeleteMemo,
  onRestoreMemo,
  onDeletedExpandedChange,
}: MemoPanelViewProps) {
  const activeMemos = memos.filter((memo) => memo.state.kind === 'unorganized')
  const deletedMemos = memos.filter((memo) => memo.state.kind === 'dismissed')

  return (
    <section aria-label="メモ" className="flex flex-1 flex-col gap-4">
      <form
        className="flex flex-col gap-1.5"
        onSubmit={(event) => {
          event.preventDefault()
          if (draft.trim().length > 0) onAddMemo()
        }}
      >
        <label
          className={isMobile ? 'sr-only' : 'text-xs text-muted-foreground'}
          htmlFor="new-memo"
        >
          メモを足す <Kbd className="max-md:hidden">{writeMemoKeyLabel}</Kbd>
        </label>
        <Input
          aria-label="メモを足す"
          className={isMobile ? 'h-11 px-3 text-base' : undefined}
          id="new-memo"
          onChange={(event) => {
            onDraftChange(event.currentTarget.value)
          }}
          placeholder={isMobile ? 'メモを足す' : '思いついたことを書いて Enter'}
          value={draft}
        />
      </form>

      {error === undefined ? null : <p role="alert">{error}</p>}

      <div className="flex flex-col">
        {memos.length === 0 ? (
          <p className="text-sm text-muted-foreground" data-empty-memos>
            メモはありません。
          </p>
        ) : activeMemos.length > 0 ? (
          <List aria-label="メモ一覧">
            {activeMemos.map((memo, index) => (
              <div
                className={`flex gap-2 border-b border-border ${
                  isMobile ? 'min-h-13 items-center py-0' : 'items-start py-2'
                }`}
                data-memo-id={memo.id}
                key={memo.id}
                role="listitem"
              >
                <p
                  className={`min-w-0 flex-1 py-1.5 whitespace-pre-wrap ${
                    isMobile ? 'memo-phone-row-text' : 'text-sm'
                  }`}
                >
                  {memo.text}
                </p>
                <MemoRowMenu
                  canMoveDown={index < activeMemos.length - 1}
                  canMoveUp={index > 0}
                  onDelete={() => {
                    onDeleteMemo(memo.id)
                  }}
                  onMove={(direction) => {
                    onMoveMemo(memo.id, direction)
                  }}
                  text={memo.text}
                />
              </div>
            ))}
          </List>
        ) : null}

        {deletedMemos.length > 0 ? (
          <div>
            <Button
              aria-expanded={deletedExpanded}
              className={`justify-start gap-2 text-muted-foreground ${
                isMobile
                  ? 'h-12 px-4.5 memo-phone-deleted-toggle'
                  : 'h-10 px-3.5 text-xs'
              }`}
              onClick={() => {
                onDeletedExpandedChange(!deletedExpanded)
              }}
              type="button"
              variant="ghost"
            >
              <span aria-hidden="true" className="font-mono">
                {deletedExpanded ? '▾' : '▸'}
              </span>
              削除したメモ{' '}
              <span className="font-mono">{deletedMemos.length}</span>
            </Button>
            {deletedExpanded ? (
              <List aria-label="削除したメモ一覧">
                {deletedMemos.map((memo) => (
                  <div
                    className="flex items-center gap-2 border-t border-border py-2"
                    data-memo-id={memo.id}
                    key={memo.id}
                    role="listitem"
                  >
                    <p className="min-w-0 flex-1 py-1.5 text-sm text-muted-foreground whitespace-pre-wrap">
                      {memo.text}
                    </p>
                    <Button
                      onClick={() => {
                        onRestoreMemo(memo.id)
                      }}
                      size="sm"
                      type="button"
                      variant="outline"
                    >
                      戻す
                    </Button>
                  </div>
                ))}
              </List>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  )
}
