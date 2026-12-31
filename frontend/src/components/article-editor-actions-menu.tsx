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
          : 'shrink-0 rounded-none font-sans font-bold'
      }
      onClick={onOpenPublish}
      size={mobile ? 'default' : 'sm'}
      type="button"
      variant={mobile ? 'ghost' : 'outline'}
    >
      公開
    </Button>
  ) : null

  return (
    <div className={`flex shrink-0 items-center ${mobile ? 'gap-1' : 'gap-4'}`}>
      {!mobile &&
      fileSyncAvailable &&
      (syncFileStatus !== 'unset' ||
        fileSyncConfigurationError !== undefined) ? (
        <span className="hidden whitespace-nowrap text-xs text-muted-foreground-strong lg:inline">
          ファイル{' '}
          <span className="font-mono">
            {fileSyncConfigurationError !== undefined ||
            syncFileStatus === 'external_changed' ? (
              <>
                <span className="text-destructive">!</span>{' '}
                {headerFileSyncDetail}
              </>
            ) : (
              headerFileSyncDetail
            )}
          </span>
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
                : 'article-actions-menu-desktop-label flex size-8 items-center justify-center border border-border'
            }
            type="button"
          >
            ⋯
          </PopoverTrigger>
          <PopoverContent
            align="end"
            className="flex w-72 flex-col gap-1 p-1"
            role="menu"
          >
            <Button
              className={`w-full justify-start rounded-none font-sans ${mobile ? 'min-h-11 article-actions-menu-mobile-label' : 'article-actions-menu-desktop-label'}`}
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
              className={`w-full justify-start rounded-none font-sans ${mobile ? 'min-h-11 article-actions-menu-mobile-label' : 'article-actions-menu-desktop-label'}`}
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
                className="px-2.5 pb-1 text-xs leading-relaxed text-destructive"
                role="alert"
              >
                <span className="font-mono">!</span> {error}
              </p>
            ) : null}
            {fileSyncAvailable ? (
              <>
                <div className="my-1 border-t border-border" />
                <Button
                  className={`h-auto w-full justify-start rounded-none font-sans ${mobile ? 'min-h-11 article-actions-menu-mobile-label' : 'article-actions-menu-desktop-label'}`}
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
                    <span>本文ファイルへの自動同期…</span>
                    <span
                      className={`article-actions-menu-detail break-all font-normal ${fileSyncConfigurationError !== undefined || syncFileStatus === 'external_changed' ? 'text-destructive' : 'text-muted-foreground-strong'}`}
                    >
                      {fileSyncDetail}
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
