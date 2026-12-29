import { Result } from 'neverthrow'
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'

const defaultWidth = 480
const minWidth = 340
const minContentWidth = 480
const outlineWidth = 264
const storageKey = 'blog-writer.article-editor.side-column-width'

const ignore = () => undefined

function subscribeToViewport(listener: () => void) {
  window.addEventListener('resize', listener)
  return () => {
    window.removeEventListener('resize', listener)
  }
}

function getViewportWidth() {
  return window.innerWidth
}

function getServerViewportWidth() {
  return 0
}

function readSavedWidth() {
  const savedWidth = Result.fromThrowable(() =>
    window.localStorage.getItem(storageKey),
  )().unwrapOr(null)
  if (savedWidth === null) return defaultWidth

  const width = Number(savedWidth)
  return Number.isFinite(width)
    ? Math.max(minWidth, Math.round(width))
    : defaultWidth
}

function rememberWidth(width: number) {
  Result.fromThrowable(() => {
    window.localStorage.setItem(storageKey, String(width))
  })().match(ignore, ignore)
}

type ResizeHandleState = 'idle' | 'hovered' | 'focused' | 'dragging'

type ResizeHandleProps = {
  state: ResizeHandleState
  value: number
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
      aria-valuemin={minWidth}
      aria-valuenow={value}
      className="absolute inset-y-0 left-0 z-10 flex -translate-x-1/2 touch-none cursor-col-resize select-none items-center justify-center outline-none"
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
        className="absolute inset-y-0 left-1/2 -translate-x-1/2"
        style={{
          backgroundColor: highlighted ? '#fafafa' : 'transparent',
          width: 3,
        }}
      />
      {state === 'dragging' ? (
        <svg
          aria-hidden="true"
          className="relative"
          fill="none"
          height="26"
          style={{ height: 26, width: 26 }}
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

type ResizableSideColumnProps = {
  children: ReactNode
  disabled?: boolean
  outlineMode: boolean
}

export function ResizableSideColumn({
  children,
  disabled = false,
  outlineMode,
}: ResizableSideColumnProps) {
  const viewportWidth = useSyncExternalStore(
    subscribeToViewport,
    getViewportWidth,
    getServerViewportWidth,
  )
  const maxWidth = Math.max(
    minWidth,
    viewportWidth - (outlineMode ? 0 : outlineWidth) - minContentWidth,
  )
  const [preferredWidth, setPreferredWidth] = useState(readSavedWidth)
  const width = Math.min(preferredWidth, maxWidth)
  const isDesktop = !disabled && viewportWidth >= 1024
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [dragging, setDragging] = useState(false)
  const drag = useRef<{
    pointerId: number
    startX: number
    startWidth: number
  } | null>(null)

  const saveWidth = (nextWidth: number) => {
    const boundedWidth = Math.min(
      maxWidth,
      Math.max(minWidth, Math.round(nextWidth)),
    )
    setPreferredWidth(boundedWidth)
    rememberWidth(boundedWidth)
  }
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      saveWidth(width + 16)
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      saveWidth(width - 16)
    }
  }
  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    drag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: width,
    }
    Result.fromThrowable(() => {
      event.currentTarget.setPointerCapture(event.pointerId)
    })().match(ignore, ignore)
    setDragging(true)
  }
  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const currentDrag = drag.current
    if (!currentDrag || currentDrag.pointerId !== event.pointerId) return
    saveWidth(currentDrag.startWidth + currentDrag.startX - event.clientX)
  }
  const stopDragging = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return
    drag.current = null
    setDragging(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId)
  }
  const handleDoubleClick = () => {
    setPreferredWidth(defaultWidth)
    rememberWidth(defaultWidth)
  }
  const state: ResizeHandleState = dragging
    ? 'dragging'
    : focused
      ? 'focused'
      : hovered
        ? 'hovered'
        : 'idle'

  return (
    <div
      className="relative min-w-0"
      style={isDesktop ? { width, flexShrink: 0 } : undefined}
    >
      {children}
      {isDesktop ? (
        <ColumnResizeHandle
          max={maxWidth}
          onBlur={() => {
            setFocused(false)
          }}
          onDoubleClick={handleDoubleClick}
          onFocus={() => {
            setFocused(true)
          }}
          onKeyDown={handleKeyDown}
          onPointerCancel={stopDragging}
          onPointerDown={handlePointerDown}
          onPointerEnter={() => {
            setHovered(true)
          }}
          onPointerLeave={() => {
            setHovered(false)
          }}
          onPointerMove={handlePointerMove}
          onPointerUp={stopDragging}
          state={state}
          value={width}
        />
      ) : null}
    </div>
  )
}
