import { Button } from '@fohte/ui/button'
import type { MouseEvent } from 'react'

export function MdxCardLinkEditorTrigger({ onOpen }: { onOpen: () => void }) {
  return (
    <Button
      className="h-11 self-start rounded-none border-border px-3.5 text-sm sm:h-auto sm:border-0 sm:px-0 sm:text-xs sm:underline sm:underline-offset-4"
      onClick={(event: MouseEvent<HTMLButtonElement>) => {
        event.stopPropagation()
        onOpen()
      }}
      size="sm"
      type="button"
      variant="outline"
    >
      タイトル・説明文・画像を指定
    </Button>
  )
}
