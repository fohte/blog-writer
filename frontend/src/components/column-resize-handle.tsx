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
      className="pointer-events-none absolute inset-y-0 left-0 z-10 flex select-none items-center justify-center outline-none"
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
      style={{ width: 26 }}
      tabIndex={0}
    >
      <span
        aria-hidden="true"
        className="pointer-events-auto absolute inset-x-0 bottom-0 top-9 touch-none cursor-col-resize"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0"
        style={{
          backgroundColor: highlighted ? '#fafafa' : 'transparent',
          transform: 'translateX(-50%)',
          width: 3,
        }}
      />
      {state === 'dragging' ? (
        <svg
          aria-hidden="true"
          className="relative"
          fill="none"
          height="26"
          style={{
            height: 26,
            pointerEvents: 'none',
            transform: 'translateX(-50%)',
            width: 26,
          }}
          viewBox="0 0 26 26"
          width="26"
        >
          <path
            d="M7 13h12m-12 0 4-4m-4 4 4 4m8-4-4-4m4 4-4 4"
            stroke="#111111"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="5"
          />
          <path
            d="M7 13h12m-12 0 4-4m-4 4 4 4m8-4-4-4m4 4-4 4"
            stroke="#fafafa"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2"
          />
        </svg>
      ) : null}
    </div>
  )
}
