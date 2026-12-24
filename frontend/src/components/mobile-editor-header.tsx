import { Button } from '@fohte/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@fohte/ui/popover'
import type { ReactNode } from 'react'
import { useState } from 'react'

interface MobileEditorMenuItem {
  label: string
  /** Proposals waiting behind this item, also flagged on the menu button. */
  proposalCount?: number
  onSelect: () => void
}

type MobileEditorHeaderProps = {
  title: string
  status?: ReactNode
  menuItems: MobileEditorMenuItem[]
  defaultMenuOpen?: boolean
  onBack: () => void
}

export function MobileEditorHeader({
  title,
  status,
  menuItems,
  defaultMenuOpen = false,
  onBack,
}: MobileEditorHeaderProps) {
  const [menuOpen, setMenuOpen] = useState(defaultMenuOpen)
  const flagged = menuItems.find(({ proposalCount = 0 }) => proposalCount > 0)

  return (
    <header className="flex h-13 shrink-0 items-center gap-2 border-b border-border px-2">
      <button
        aria-label="記事一覧"
        className="flex size-11 items-center justify-center text-xl"
        onClick={onBack}
        type="button"
      >
        ‹
      </button>
      <span className="min-w-0 flex-1 truncate text-sm font-bold">{title}</span>
      {status}
      <Popover onOpenChange={setMenuOpen} open={menuOpen}>
        <PopoverTrigger
          aria-label={
            flagged
              ? `その他 (${flagged.label}の提案 ${String(flagged.proposalCount)} 件)`
              : 'その他'
          }
          className="relative size-11 text-lg text-muted-foreground-strong"
          type="button"
        >
          ⋯
          {flagged ? (
            <span className="absolute top-1 right-0.5 min-w-4 bg-tint-green-foreground text-center font-mono text-xs leading-4 text-background">
              {flagged.proposalCount}
            </span>
          ) : null}
        </PopoverTrigger>
        <PopoverContent
          align="end"
          className="flex min-w-36 flex-col gap-1 p-1"
          role="menu"
        >
          {menuItems.map(({ label, proposalCount = 0, onSelect }) => (
            <Button
              className="h-11 w-full justify-start font-sans text-sm"
              key={label}
              onClick={() => {
                setMenuOpen(false)
                onSelect()
              }}
              role="menuitem"
              type="button"
              variant="ghost"
            >
              {label}
              {proposalCount > 0 ? (
                <span className="ms-auto font-mono text-xs text-tint-green-foreground">
                  提案 {proposalCount}
                </span>
              ) : null}
            </Button>
          ))}
        </PopoverContent>
      </Popover>
    </header>
  )
}
