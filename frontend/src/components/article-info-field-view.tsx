import { Input } from '@fohte/ui/input'
import { Pencil } from 'lucide-react'
import type { FocusEvent, KeyboardEvent } from 'react'

import type { FrontmatterFieldValue } from '#article/frontmatter-fields'
import type { ExportDestination } from '#lib/article-export-api'

type FrontmatterField = ExportDestination['frontmatter_fields'][number]
export type FrontmatterFieldPreview =
  | { kind: 'loading' | 'missing' | 'error'; filename?: string | undefined }
  | { kind: 'ready'; filename: string; url: string }

type Props = {
  field: FrontmatterField
  repeated: boolean
  value: FrontmatterFieldValue
  editing: boolean
  draft: string
  inputId: string
  preview?: FrontmatterFieldPreview | undefined
  onStartEdit: () => void
  onDraftChange: (value: string) => void
  onTextBlur: () => void
  onTextKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void
  onListBlur: (event: FocusEvent<HTMLInputElement>) => void
  onListKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void
  onRemoveListItem: (item: string) => void
  onOpenImage: () => void
}

export function ArticleInfoFieldView({
  field,
  repeated,
  value,
  editing,
  draft,
  inputId,
  preview,
  onStartEdit,
  onDraftChange,
  onTextBlur,
  onTextKeyDown,
  onListBlur,
  onListKeyDown,
  onRemoveListItem,
  onOpenImage,
}: Props) {
  if (field.type === 'text') {
    const text = typeof value === 'string' ? value : undefined
    return (
      <section>
        {repeated ? (
          <p className="article-info-field-label">{field.label}</p>
        ) : null}
        {editing ? (
          <div>
            <label className="sr-only" htmlFor={inputId}>
              {field.label}
            </label>
            <textarea
              aria-label={field.label}
              className="article-info-textarea block w-full border border-foreground bg-card text-base text-foreground outline-none focus-visible:ring-0"
              id={inputId}
              onBlur={onTextBlur}
              onChange={(event) => {
                onDraftChange(event.currentTarget.value)
              }}
              onKeyDown={onTextKeyDown}
              rows={2}
              value={draft}
            />
            <p className="article-info-text-micro mt-1 text-muted-foreground-strong">
              <span className="hidden md:inline">
                <kbd className="rounded border px-1">⏎</kbd> 決定
                <kbd className="ml-1.5 rounded border px-1">Esc</kbd> 取り消し
              </span>
              <span className="md:hidden">改行で決定</span>
            </p>
          </div>
        ) : text !== undefined && text !== '' ? (
          <button
            className="article-info-field-description block w-full text-left text-muted-foreground-strong"
            onMouseDown={(event) => {
              event.preventDefault()
            }}
            onClick={onStartEdit}
            type="button"
          >
            {text}{' '}
            <Pencil
              aria-hidden
              className="inline size-3 text-muted-foreground"
            />
          </button>
        ) : (
          <button
            className="article-info-text-small text-left text-muted-foreground-strong"
            onMouseDown={(event) => {
              event.preventDefault()
            }}
            onClick={onStartEdit}
            type="button"
          >
            + {field.label}を書く
          </button>
        )}
      </section>
    )
  }

  if (field.type === 'list') {
    const items = Array.isArray(value) ? value : []
    return (
      <section>
        {repeated ? (
          <p className="article-info-field-label">{field.label}</p>
        ) : null}
        <div
          className={`flex flex-wrap items-center gap-1.5 ${editing ? 'article-info-list-editing' : ''}`}
        >
          {items.map((item) =>
            editing ? (
              <span
                className="article-info-field-list-value inline-flex items-center gap-1.5 bg-article-info-tag font-mono leading-none text-foreground"
                key={item}
              >
                {item}
                <button
                  aria-label={`${item} を削除`}
                  className="text-muted-foreground-strong"
                  onClick={() => {
                    onRemoveListItem(item)
                  }}
                  onMouseDown={(event) => {
                    event.preventDefault()
                  }}
                  type="button"
                >
                  ×
                </button>
              </span>
            ) : (
              <button
                aria-label={`${item} を編集`}
                className="article-info-field-list-value inline-flex items-center gap-1.5 bg-article-info-tag font-mono leading-none text-foreground"
                key={item}
                onMouseDown={(event) => {
                  event.preventDefault()
                }}
                onClick={onStartEdit}
                type="button"
              >
                {item}
              </button>
            ),
          )}
          {editing ? (
            <Input
              aria-label={field.label}
              autoComplete="off"
              className="article-info-tag-input border-0 bg-transparent font-mono text-base shadow-none focus-visible:ring-0 dark:bg-transparent"
              onBlur={(event) => {
                if (
                  event.relatedTarget instanceof Node &&
                  event.currentTarget.parentElement?.contains(
                    event.relatedTarget,
                  ) === true
                )
                  return
                onListBlur(event)
              }}
              onChange={(event) => {
                onDraftChange(event.currentTarget.value)
              }}
              onKeyDown={onListKeyDown}
              size={Math.max(4, draft.length)}
              value={draft}
            />
          ) : (
            <button
              className={`article-info-list-add ${items.length === 0 ? 'article-info-list-add-empty' : ''}`}
              onMouseDown={(event) => {
                event.preventDefault()
              }}
              onClick={onStartEdit}
              type="button"
            >
              + {field.label}
            </button>
          )}
        </div>
        {editing ? (
          <p className="article-info-text-micro mt-1 text-muted-foreground-strong">
            <span className="hidden md:inline">
              <kbd className="rounded border px-1">⏎</kbd> 足す
              <kbd className="ml-1.5 rounded border px-1">Esc</kbd> 終わる
            </span>
            <span className="md:hidden">改行で足す</span>
          </p>
        ) : null}
      </section>
    )
  }

  const filename = typeof value === 'string' && value !== '' ? value : undefined
  const hasFilename = filename !== undefined
  const currentPreview = !hasFilename
    ? undefined
    : preview?.filename === filename
      ? preview
      : { kind: 'loading' as const, filename }
  return (
    <section>
      {repeated ? (
        <p className="article-info-field-label">{field.label}</p>
      ) : null}
      <button
        aria-label={
          currentPreview?.kind === 'loading'
            ? '画像を読み込んでいます'
            : hasFilename
              ? '画像を変える'
              : '画像を選ぶ'
        }
        className={`relative flex w-full items-center justify-center border ${hasFilename ? 'border-border bg-card' : 'h-24 border-dashed border-muted-foreground-faint text-muted-foreground-strong'}`}
        onMouseDown={(event) => {
          event.preventDefault()
        }}
        onClick={onOpenImage}
        type="button"
      >
        {hasFilename && currentPreview?.kind === 'ready' ? (
          <>
            <img
              alt={filename}
              className="article-info-image-preview block w-full object-contain"
              src={currentPreview.url}
            />
            <span className="article-info-image-pencil absolute right-2 bottom-2 flex items-center justify-center border bg-background text-foreground">
              <Pencil aria-hidden className="size-3" />
            </span>
          </>
        ) : hasFilename && currentPreview?.kind === 'loading' ? (
          <span className="article-info-image-preview block w-full bg-article-info-skeleton" />
        ) : hasFilename ? (
          <span className="flex h-24 w-full flex-col justify-center gap-1.5 border-border bg-card px-3 text-left text-xs leading-relaxed text-muted-foreground-strong">
            <span className="font-mono text-foreground">{filename}</span>
            {currentPreview?.kind === 'missing' ? (
              <span>
                <span className="font-mono text-destructive">!</span>{' '}
                ブログに見つかりません。
                <br />
                押して選び直してください。
              </span>
            ) : (
              <span>画像を読み込めませんでした。</span>
            )}
          </span>
        ) : (
          <span className="flex flex-col items-center gap-1.5 text-xs">
            <span className="text-lg leading-none">+</span>画像を選ぶ
          </span>
        )}
      </button>
    </section>
  )
}
