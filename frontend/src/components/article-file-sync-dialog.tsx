import { Dialog, DialogContent, DialogTitle } from '@fohte/ui/dialog'
import type { ReactNode } from 'react'

type ArticleFileSyncDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  children: ReactNode
}

export function ArticleFileSyncDialog({
  open,
  onOpenChange,
  children,
}: ArticleFileSyncDialogProps) {
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      {open ? (
        <DialogContent
          className="article-file-sync-dialog-content rounded-none border border-muted-foreground-strong bg-surface-strong p-5 sm:max-w-140"
          showCloseButton={false}
        >
          <DialogTitle className="article-file-sync-dialog-title">
            本文ファイルへの自動同期
          </DialogTitle>
          {children}
        </DialogContent>
      ) : null}
    </Dialog>
  )
}
