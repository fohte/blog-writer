import { Button } from '@fohte/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@fohte/ui/popover'
import { useRef, useState } from 'react'
import type * as Y from 'yjs'

import { readBody } from '#article/body'
import {
  downloadArticleFile,
  exportArticleBody,
  type ExportFormat,
  getArticleExportFilename,
} from '#article/export'
import type { ArticleFileSyncStatus } from '#lib/file-sync-api'

type ArticleEditorActionsMenuProps = {
  articleId: string
  articleTitle: string
  doc: Y.Doc
  mobile: boolean
  fileSyncEnabled: boolean
  fileSyncConfigurationError?: string | undefined
  syncFilePath?: string | undefined
  syncFileStatus: ArticleFileSyncStatus
  publishAvailable: boolean
  publicationStatus?: 'running' | 'failed' | undefined
  onOpenFileSyncDialog: () => void
  onOpenPublish: () => void
  defaultOpen?: boolean | undefined
  initialError?: string | undefined
}

function describeFileSync(
  status: ArticleFileSyncStatus,
  path: string | undefined,
  configurationError: string | undefined,
) {
  if (configurationError !== undefined)
    return '! 同期設定を読み込めませんでした'
  if (status === 'unset') return '未設定'
  if (status === 'synced') return `✓ ${path ?? ''}`
  return `! 外部で変更あり · ${path ?? ''}`
}

function describeHeaderFileSync(
  status: ArticleFileSyncStatus,
  path: string | undefined,
  configurationError: string | undefined,
) {
  if (configurationError !== undefined) return '読み込めません'
  if (status === 'unset') return '未設定'
  if (status === 'synced') return `✓ ${path ?? ''}`
  return '外部で変更あり'
}

export function ArticleEditorActionsMenu({
  articleId,
  articleTitle,
  doc,
  mobile,
  fileSyncEnabled,
  fileSyncConfigurationError,
  syncFilePath,
  syncFileStatus,
  publishAvailable,
  publicationStatus,
  onOpenFileSyncDialog,
  onOpenPublish,
  defaultOpen = false,
  initialError,
}: ArticleEditorActionsMenuProps) {
  const [open, setOpen] = useState(defaultOpen)
  const [error, setError] = useState(initialError)
  const conversionAttempt = useRef(0)
  const fileSyncAvailable =
    fileSyncEnabled || fileSyncConfigurationError !== undefined
  const fileSyncDetail = describeFileSync(
    syncFileStatus,
    syncFilePath,
    fileSyncConfigurationError,
  )
  const headerFileSyncDetail = describeHeaderFileSync(
    syncFileStatus,
    syncFilePath,
    fileSyncConfigurationError,
  )

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      conversionAttempt.current += 1
      setError(undefined)
    }
    setOpen(nextOpen)
  }

  async function save(format: ExportFormat) {
    conversionAttempt.current += 1
    const attempt = conversionAttempt.current
    setError(undefined)
    const result = await exportArticleBody(readBody(doc), format).match(
      (contents) => {
        if (attempt !== conversionAttempt.current) return false
        downloadArticleFile(
          getArticleExportFilename(articleTitle, articleId, format),
          contents,
        )
        return true
      },
      (exportError) => {
        if (attempt === conversionAttempt.current) setError(exportError.message)
        return false
      },
    )
    if (result && attempt === conversionAttempt.current) setOpen(false)
  }

  const publishButton = publishAvailable ? (
    <Button
      className={
        mobile
          ? 'h-11 shrink-0 rounded-none px-1.5 font-sans text-sm font-bold'
          : 'article-actions-menu-publish-desktop h-8 shrink-0 rounded-none border-foreground px-3.5 py-1.5 font-sans font-bold'
      }
      onClick={onOpenPublish}
      aria-label={
        publicationStatus === 'running'
          ? '公開中'
          : publicationStatus === 'failed'
            ? '公開に失敗'
            : undefined
      }
      size={mobile ? 'default' : 'sm'}
      type="button"
      variant={mobile ? 'ghost' : 'outline'}
    >
      {publicationStatus === 'running' ? (
        <>
          <span aria-hidden="true" className="font-mono font-normal">
            ◐
          </span>{' '}
          {mobile ? '公開' : '公開中'}
        </>
      ) : publicationStatus === 'failed' ? (
        <>
          <span aria-hidden="true" className="font-mono text-destructive">
            !
          </span>{' '}
          {mobile ? '公開' : '公開に失敗'}
        </>
      ) : (
        '公開'
      )}
    </Button>
  ) : null

  return (
    <div className={`flex shrink-0 items-center ${mobile ? 'gap-1' : 'gap-4'}`}>
      {!mobile &&
      fileSyncAvailable &&
      (syncFileStatus !== 'unset' ||
        fileSyncConfigurationError !== undefined) ? (
        <span className="inline-flex min-w-0 items-center gap-2 whitespace-nowrap text-xs text-muted-foreground-strong">
          <span className="shrink-0">ファイル</span>{' '}
          {fileSyncConfigurationError !== undefined ||
          syncFileStatus === 'external_changed' ? (
            <span className="min-w-0 truncate text-foreground">
              <span className="font-mono text-destructive">!</span>{' '}
              {headerFileSyncDetail}
            </span>
          ) : (
            <span className="min-w-0 max-w-80 truncate font-mono text-muted-foreground-strong">
              {headerFileSyncDetail}
            </span>
          )}
        </span>
      ) : null}
      <div className={`flex items-center ${mobile ? 'gap-1' : 'gap-2'}`}>
        {mobile ? publishButton : null}
        <Popover onOpenChange={handleOpenChange} open={open}>
          <PopoverTrigger
            aria-label="記事の操作"
            className={
              mobile
                ? 'flex h-11 w-10 items-center justify-center text-base'
                : 'article-actions-menu-desktop-label flex size-8 items-center justify-center border border-muted-foreground-strong'
            }
            type="button"
          >
            ⋯
          </PopoverTrigger>
          <PopoverContent
            align="end"
            className="flex w-72 flex-col gap-1 border border-muted-foreground-strong bg-popover p-1"
            role="menu"
          >
            <Button
              className={`w-full justify-start rounded-none font-normal font-sans ${mobile ? 'min-h-11 article-actions-menu-mobile-label' : 'article-actions-menu-desktop-label'}`}
              onClick={() => {
                void save('markdown')
              }}
              role="menuitem"
              type="button"
              variant="ghost"
            >
              Markdown で保存
            </Button>
            <Button
              className={`w-full justify-start rounded-none font-normal font-sans ${mobile ? 'min-h-11 article-actions-menu-mobile-label' : 'article-actions-menu-desktop-label'}`}
              onClick={() => {
                void save('mdx')
              }}
              role="menuitem"
              type="button"
              variant="ghost"
            >
              MDX で保存
            </Button>
            {error !== undefined && error.length > 0 ? (
              <p
                aria-live="assertive"
                className="article-actions-menu-error px-2.5 pb-1 text-xs text-foreground font-sans"
                role="alert"
              >
                <span className="font-mono text-destructive">!</span> {error}
              </p>
            ) : null}
            {fileSyncAvailable ? (
              <>
                <div className="my-1 border-t border-border" />
                <Button
                  className={`h-auto w-full justify-start rounded-none font-normal font-sans disabled:opacity-100 ${mobile ? 'min-h-11 article-actions-menu-mobile-label' : 'article-actions-menu-desktop-label'}`}
                  disabled={fileSyncConfigurationError !== undefined}
                  onClick={() => {
                    handleOpenChange(false)
                    onOpenFileSyncDialog()
                  }}
                  role="menuitem"
                  type="button"
                  variant="ghost"
                >
                  <span className="flex min-w-0 flex-col items-start gap-0.5">
                    <span
                      className={
                        fileSyncConfigurationError !== undefined
                          ? 'text-muted-foreground'
                          : undefined
                      }
                    >
                      本文ファイルへの自動同期…
                    </span>
                    <span className="article-actions-menu-detail break-all font-mono font-normal text-muted-foreground-strong">
                      {fileSyncConfigurationError !== undefined ||
                      syncFileStatus === 'external_changed' ? (
                        <>
                          <span className="text-destructive">!</span>{' '}
                          {fileSyncConfigurationError !== undefined
                            ? '同期設定を読み込めませんでした'
                            : `外部で変更あり · ${syncFilePath ?? ''}`}
                        </>
                      ) : (
                        fileSyncDetail
                      )}
                    </span>
                  </span>
                </Button>
              </>
            ) : null}
          </PopoverContent>
        </Popover>
        {!mobile ? publishButton : null}
      </div>
    </div>
  )
}
