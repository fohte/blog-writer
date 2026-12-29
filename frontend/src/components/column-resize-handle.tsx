import type {
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from 'react'

export type ResizeHandleState = 'idle' | 'hovered' | 'focused' | 'dragging'

type ResizeHandleProps = {
  state: ResizeHandleState
  value: number
  min: number
  max: number
  onBlur: () => void
  onDoubleClick: () => void
  onFocus: () => void
  onKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => void
  onPointerCancel: (event: ReactPointerEvent<HTMLDivElement>) => void
  onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void
  onPointerEnter: () => void
  onPointerLeave: () => void
  onPointerMove: (event: ReactPointerEvent<HTMLDivElement>) => void
  onPointerUp: (event: ReactPointerEvent<HTMLDivElement>) => void
}

export function ColumnResizeHandle({
  state,
  value,
  min,
  max,
  onBlur,
  onDoubleClick,
  onFocus,
  onKeyDown,
  onPointerCancel,
  onPointerDown,
  onPointerEnter,
  onPointerLeave,
  onPointerMove,
  onPointerUp,
}: ResizeHandleProps) {
  const highlighted = state !== 'idle'

  return (
    <div
      aria-label="列の幅"
      aria-orientation="vertical"
      aria-valuemax={max}
      aria-valuemin={min}
      aria-valuenow={value}
      className="absolute inset-y-0 z-10 touch-none cursor-col-resize select-none outline-none"
      onBlur={onBlur}
      onDoubleClick={onDoubleClick}
      onFocus={onFocus}
      onKeyDown={onKeyDown}
      onPointerCancel={onPointerCancel}
      onPointerDown={onPointerDown}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      role="separator"
      style={{
        backgroundColor: highlighted ? '#fafafa' : 'transparent',
        left: -1,
        width: 3,
      }}
      tabIndex={0}
    />
  )
}
