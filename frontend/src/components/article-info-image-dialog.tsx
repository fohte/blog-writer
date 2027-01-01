import { Button } from '@fohte/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@fohte/ui/dialog'

import type {
  ExportDestination,
  FrontmatterFieldImageListResponse,
} from '#lib/article-export-api'

export type ArticleInfoImageListState =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'loaded'; result: FrontmatterFieldImageListResponse }

function withoutFileExtension(filename: string) {
  const extensionStart = filename.lastIndexOf('.')
  return extensionStart > 0 ? filename.slice(0, extensionStart) : filename
}

type Props = {
  open: boolean
  state: ArticleInfoImageListState | undefined
  destination: ExportDestination
  selectedFilename: string | undefined
  onClose: () => void
  onRetry: () => void
  onSelect: (image: FrontmatterFieldImageListResponse['images'][number]) => void
  onClear: () => void
}

export function ArticleInfoImageDialog({
  open,
  state,
  destination,
  selectedFilename,
  onClose,
  onRetry,
  onSelect,
  onClear,
}: Props) {
  return (
    <Dialog
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose()
      }}
      open={open}
    >
      {open ? (
        <DialogContent
          className="article-info-image-dialog-content gap-3.5 rounded-none border border-muted-foreground-strong bg-popover p-5 sm:max-w-140 max-md:fixed max-md:inset-x-0 max-md:top-auto max-md:bottom-0 max-md:w-full max-md:max-w-none max-md:translate-x-0 max-md:translate-y-0 max-md:border-x-0 max-md:border-b-0"
          showCloseButton={false}
        >
          <div className="flex items-baseline gap-3">
            <DialogTitle className="article-info-image-dialog-title flex-1 text-base">
              画像を選ぶ
            </DialogTitle>
            <Button
              className="h-11 px-3 article-info-text-small text-muted-foreground-strong md:h-8 md:px-2"
              onClick={onClose}
              type="button"
              variant="ghost"
            >
              閉じる
            </Button>
          </div>
          {state?.kind === 'loading' ? (
            <>
              <p className="article-info-dialog-detail text-muted-foreground-strong">
                画像を読み込んでいます…
              </p>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
                {[0, 1, 2].map((item) => (
                  <span
                    className={`article-info-image-dialog-thumbnail block bg-article-info-skeleton ${item === 2 ? 'max-md:hidden' : ''}`}
                    key={item}
                  />
                ))}
              </div>
            </>
          ) : state?.kind === 'error' ? (
            <>
              <p className="article-info-dialog-copy">
                <span className="font-mono text-destructive">!</span>{' '}
                画像を読み込めませんでした。
              </p>
              {selectedFilename !== undefined ? (
                <p className="article-info-dialog-detail text-muted-foreground-strong">
                  選んである画像:{' '}
                  <span className="font-mono text-foreground">
                    {selectedFilename}
                  </span>{' '}
                  (このまま使えます)
                </p>
              ) : null}
              <Button
                className="article-info-retry-mobile self-start justify-self-start md:article-info-retry-desktop"
                onClick={onRetry}
                type="button"
                variant="outline"
              >
                もう一度読み込む
              </Button>
            </>
          ) : state?.kind === 'loaded' && state.result.images.length === 0 ? (
            <>
              <p className="article-info-dialog-copy">画像がまだありません。</p>
              <p className="article-info-dialog-detail text-muted-foreground-strong">
                <span className="font-mono text-foreground">
                  {destination.repository}
                </span>{' '}
                の{' '}
                <span className="font-mono text-foreground">
                  {state.result.directory}
                </span>{' '}
                に足すと、ここに出ます。
              </p>
            </>
          ) : state?.kind === 'loaded' ? (
            <>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
                {state.result.images.map((image) => (
                  <button
                    aria-label={`${image.name}${image.name === selectedFilename ? '、選択中' : ''}`}
                    className="flex min-w-0 flex-col gap-1.5 text-left"
                    key={image.name}
                    onClick={() => {
                      onSelect(image)
                    }}
                    type="button"
                  >
                    <img
                      alt=""
                      className={`article-info-image-dialog-thumbnail w-full border object-cover ${image.name === selectedFilename ? 'border-2 border-foreground' : 'border-border'}`}
                      src={image.url}
                    />
                    <span
                      className={`article-info-text-micro truncate ${image.name === selectedFilename ? 'text-foreground' : 'text-muted-foreground-strong'}`}
                    >
                      {image.name === selectedFilename ? (
                        <span className="font-mono">✓ </span>
                      ) : null}
                      {withoutFileExtension(image.name)}
                    </span>
                  </button>
                ))}
              </div>
            </>
          ) : null}
          {state?.kind === 'loaded' &&
          state.result.images.length > 0 &&
          selectedFilename !== undefined ? (
            <button
              className="article-info-text-small self-start justify-self-start text-muted-foreground-strong underline underline-offset-3"
              onClick={onClear}
              type="button"
            >
              画像を使わない
            </button>
          ) : null}
        </DialogContent>
      ) : null}
    </Dialog>
  )
}
