import { Button } from '@fohte/ui/button'
import { Input } from '@fohte/ui/input'
import { Kbd } from '@fohte/ui/kbd'
import { List } from '@fohte/ui/list'

import type { Memo } from '#article/index'
import { MemoRowMenu } from '#components/memo-row-menu'
import { writeMemoKeyLabel } from '#lib/key-labels'

const memoExcerptMaxLength = 160
const memoAccessibleLabelMaxLength = 32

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

function truncateText(text: string, maxLength: number): string {
  let result = ''
  let length = 0
  for (const character of text) {
    if (length === maxLength) return `${result}…`
    result += character
    length += 1
  }
  return result
}

function memoExcerpt(memo: Memo): string {
  return truncateText(memo.contentText, memoExcerptMaxLength)
}

function isTwoLineMemoRow(memo: Memo, excerpt: string): boolean {
  return memo.title.length > 0 && excerpt.length > 0
}

function memoRowHeightClass(isMobile: boolean, isTwoLineRow: boolean): string {
  if (!isMobile) return ''
  return isTwoLineRow ? 'min-h-16' : 'min-h-13'
}

function MemoRowText({ memo, isMobile }: { memo: Memo; isMobile: boolean }) {
  const excerpt = memoExcerpt(memo)
  const textClass =
    'block min-w-0 max-w-full overflow-hidden text-ellipsis whitespace-nowrap'

  if (memo.title.length === 0)
    return (
      <span
        className={`${textClass} text-muted-foreground-strong`}
        data-memo-excerpt
      >
        {excerpt}
      </span>
    )

  return (
    <>
      <span className={`${textClass} self-stretch font-bold`} data-memo-title>
        {memo.title}
      </span>
      {excerpt.length === 0 ? null : (
        <span
          className={`${textClass} self-stretch text-muted-foreground-strong`}
          style={{ fontSize: isMobile ? '13px' : '12px' }}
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
  const rowTextStyle = {
    fontSize: isMobile ? '15px' : '14px',
    lineHeight: 1.6,
  }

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
          className={
            isMobile ? 'sr-only' : 'text-xs text-muted-foreground-strong'
          }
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
            className={`pt-2 pb-4 text-sm text-muted-foreground-strong lg:pb-1 ${horizontalInset}`}
            data-empty-memos
          >
            メモはありません。
          </p>
        ) : (
          <div className={isMobile ? '' : 'px-1.5'} style={rowTextStyle}>
            <List aria-label="メモ一覧">
              {activeMemos.map((memo, index) => {
                const excerpt = memoExcerpt(memo)
                const isTwoLineRow = isTwoLineMemoRow(memo, excerpt)
                const menuLabel = truncateText(
                  memo.title || excerpt,
                  memoAccessibleLabelMaxLength,
                )

                return (
                  <div
                    className={`flex ${memoRowHeightClass(isMobile, isTwoLineRow)} items-center border-b border-border ${
                      isMobile ? 'gap-2.5 pl-4.5 pr-2' : 'gap-2 px-2 py-2'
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
                      className={`flex min-w-0 flex-1 flex-col justify-center overflow-hidden text-left ${
                        isMobile ? 'min-h-13' : ''
                      }`}
                      data-memo-open
                      onClick={() => {
                        onOpenMemo(memo.id)
                      }}
                      type="button"
                    >
                      <MemoRowText isMobile={isMobile} memo={memo} />
                    </button>
                    {memo.content === undefined ? null : (
                      <div
                        className={
                          !isMobile && isTwoLineRow ? 'self-start' : ''
                        }
                      >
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
                      </div>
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
              className={`justify-start gap-2 border-0 font-sans text-muted-foreground-strong aria-expanded:bg-transparent aria-expanded:text-muted-foreground-strong ${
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
                  {deletedMemos.map((memo) => {
                    const excerpt = memoExcerpt(memo)
                    const isTwoLineRow = isTwoLineMemoRow(memo, excerpt)

                    return (
                      <div
                        className={`flex ${memoRowHeightClass(isMobile, isTwoLineRow)} items-center border-t border-border text-muted-foreground-strong ${
                          isMobile ? 'gap-2.5 pl-4.5 pr-2' : 'gap-2 px-2 py-2'
                        }`}
                        style={rowTextStyle}
                        data-memo-id={memo.id}
                        key={memo.id}
                        role="listitem"
                      >
                        <span
                          className="flex min-w-0 flex-1 flex-col overflow-hidden"
                          data-memo-row-label
                        >
                          <MemoRowText isMobile={isMobile} memo={memo} />
                        </span>
                        <Button
                          className={`${
                            isMobile ? 'h-11' : 'h-auto'
                          } rounded-none border-border px-2.5 py-0.5 font-sans font-normal text-foreground`}
                          onClick={() => {
                            onRestoreMemo(memo.id)
                          }}
                          style={{ fontSize: '12px' }}
                          type="button"
                          variant="outline"
                        >
                          戻す
                        </Button>
                      </div>
                    )
                  })}
                </List>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  )
}
