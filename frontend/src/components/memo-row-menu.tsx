import { Button } from '@fohte/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@fohte/ui/popover'
import { useState } from 'react'

type MemoRowMenuProps = {
  text: string
  defaultOpen?: boolean | undefined
  canMoveUp: boolean
  canMoveDown: boolean
  onMove: (direction: 'up' | 'down') => void
  onDelete: () => void
}

export function MemoRowMenu({
  text,
  defaultOpen = false,
  canMoveUp,
  canMoveDown,
  onMove,
  onDelete,
}: MemoRowMenuProps) {
  const [open, setOpen] = useState(defaultOpen)
  const items = [
    {
      label: '上へ',
      disabled: !canMoveUp,
      closeOnSelect: false,
      onSelect: () => {
        onMove('up')
      },
    },
    {
      label: '下へ',
      disabled: !canMoveDown,
      closeOnSelect: false,
      onSelect: () => {
        onMove('down')
      },
    },
    {
      label: '削除',
      disabled: false,
      closeOnSelect: true,
      onSelect: onDelete,
    },
  ]

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger
        aria-label={`メモ「${text}」の操作`}
        className="flex h-6 w-6 shrink-0 items-center justify-center text-muted-foreground-strong hover:bg-accent pointer-coarse:h-11 pointer-coarse:w-11"
        type="button"
      >
        ⋯
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="flex w-30 flex-col gap-0.5 p-1 pointer-coarse:w-40"
        role="menu"
      >
        {items.map(({ closeOnSelect, disabled, label, onSelect }) => (
          <Button
            className="h-9 w-full justify-start px-2.5 text-sm pointer-coarse:h-11"
            disabled={disabled}
            key={label}
            onClick={() => {
              if (closeOnSelect) setOpen(false)
              onSelect()
            }}
            role="menuitem"
            type="button"
            variant="ghost"
          >
            {label}
          </Button>
        ))}
      </PopoverContent>
    </Popover>
  )
}
