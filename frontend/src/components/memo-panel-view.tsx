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
  onOpenMemo: (id: string) => void
  onMoveMemo: (id: string, direction: 'up' | 'down') => void
  onDeleteMemo: (id: string) => void
  onRestoreMemo: (id: string) => void
  onDeletedExpandedChange: (expanded: boolean) => void
}

function memoExcerpt(memo: Memo): string {
  return memo.content?.toJSON() ?? memo.legacyText ?? ''
}

function MemoRowText({ memo }: { memo: Memo }) {
  const excerpt = memoExcerpt(memo)
  const textClass =
    'block min-w-0 max-w-full overflow-hidden text-ellipsis whitespace-nowrap'

  if (memo.title.length === 0)
    return (
      <span className={`${textClass} text-muted-foreground`} data-memo-excerpt>
        {excerpt}
      </span>
    )

  return (
    <>
      <span className={`${textClass} font-semibold`} data-memo-title>
        {memo.title}
      </span>
      {excerpt.length === 0 ? null : (
        <span
          className={`${textClass} text-xs text-muted-foreground`}
          data-memo-excerpt
        >
          {excerpt}
        </span>
      )}
    </>
  )
}

export function MemoPanelView({
  memos,
  draft,
  isMobile,
  error,
  deletedExpanded,
  onDraftChange,
  onAddMemo,
  onOpenMemo,
  onMoveMemo,
  onDeleteMemo,
  onRestoreMemo,
  onDeletedExpandedChange,
}: MemoPanelViewProps) {
  const activeMemos = memos.filter((memo) => memo.state.kind === 'unorganized')
  const deletedMemos = memos.filter((memo) => memo.state.kind === 'dismissed')
  const horizontalInset = isMobile ? 'px-4.5' : 'px-3.5'
  const rowHeight = isMobile ? 'h-16' : 'h-14'

  return (
    <section aria-label="メモ" className="flex flex-1 flex-col">
      <form
        className={`flex flex-col gap-1.5 ${horizontalInset} ${
          isMobile ? 'py-3' : 'pt-3.5 pb-2.5'
        }`}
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

      {error === undefined ? null : (
        <p className={`${horizontalInset} mt-4 mb-4`} role="alert">
          {error}
        </p>
      )}

      <div className="flex flex-col">
        {activeMemos.length === 0 ? (
          <p
            className={`pt-2 pb-4 text-sm text-muted-foreground lg:pb-1 ${horizontalInset}`}
            data-empty-memos
          >
            メモはありません。
          </p>
        ) : (
          <div className={isMobile ? '' : 'px-1.5'}>
            <List aria-label="メモ一覧">
              {activeMemos.map((memo, index) => {
                const excerpt = memoExcerpt(memo)
                const menuLabel = memo.title || excerpt

                return (
                  <div
                    className={`flex ${rowHeight} items-center border-b border-border ${
                      isMobile ? 'gap-2.5 pl-4.5 pr-2' : 'gap-2 px-2'
                    }`}
                    data-memo-id={memo.id}
                    key={memo.id}
                    role="listitem"
                  >
                    <button
                      aria-label={
                        menuLabel.length > 0
                          ? `メモを開く: ${menuLabel}`
                          : 'メモを開く'
                      }
                      className="flex h-full min-w-0 flex-1 flex-col items-start justify-center overflow-hidden text-left"
                      data-memo-open
                      onClick={() => {
                        onOpenMemo(memo.id)
                      }}
                      type="button"
                    >
                      <MemoRowText memo={memo} />
                    </button>
                    {memo.content === undefined ? null : (
                      <MemoRowMenu
                        canMoveDown={index < activeMemos.length - 1}
                        canMoveUp={index > 0}
                        onDelete={() => {
                          onDeleteMemo(memo.id)
                        }}
                        onMove={(direction) => {
                          onMoveMemo(memo.id, direction)
                        }}
                        text={menuLabel}
                      />
                    )}
                  </div>
                )
              })}
            </List>
          </div>
        )}

        {deletedMemos.length > 0 ? (
          <div>
            <Button
              aria-expanded={deletedExpanded}
              className={`justify-start gap-2 border-0 text-muted-foreground aria-expanded:bg-transparent ${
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
              <div className={isMobile ? '' : 'px-1.5'}>
                <List aria-label="削除したメモ一覧">
                  {deletedMemos.map((memo) => (
                    <div
                      className={`flex ${rowHeight} items-center border-t border-border text-muted-foreground ${
                        isMobile ? 'gap-2.5 pl-4.5 pr-2' : 'gap-2 px-2'
                      }`}
                      data-memo-id={memo.id}
                      key={memo.id}
                      role="listitem"
                    >
                      <span
                        className="flex min-w-0 flex-1 flex-col overflow-hidden"
                        data-memo-row-label
                      >
                        <MemoRowText memo={memo} />
                      </span>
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
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  )
}
