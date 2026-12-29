import { Result } from 'neverthrow'
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'

import {
  ColumnResizeHandle,
  type ResizeHandleState,
} from '#components/column-resize-handle'
import {
  DESKTOP_VIEWPORT_QUERY,
  useDesktopViewport,
} from '#hooks/use-mobile-viewport'

const defaultWidth = 480
const minWidth = 340
const minContentWidth = 480
export const OUTLINE_COLUMN_WIDTH = 264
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
  const viewportIsDesktop = useDesktopViewport()
  const maxWidth = Math.max(
    minWidth,
    viewportWidth - (outlineMode ? 0 : OUTLINE_COLUMN_WIDTH) - minContentWidth,
  )
  const [preferredWidth, setPreferredWidth] = useState(readSavedWidth)
  const width = Math.min(preferredWidth, maxWidth)
  const isDesktop = !disabled && viewportIsDesktop
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [dragging, setDragging] = useState(false)
  const drag = useRef<{
    pointerId: number
    startX: number
    startWidth: number
    lastWidth: number | null
  } | null>(null)

  const getBoundedWidth = (nextWidth: number) =>
    Math.min(maxWidth, Math.max(minWidth, Math.round(nextWidth)))

  const saveWidth = (nextWidth: number) => {
    const boundedWidth = getBoundedWidth(nextWidth)
    if (boundedWidth === width) return
    setPreferredWidth(boundedWidth)
    rememberWidth(boundedWidth)
  }
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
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
    event.preventDefault()
    event.currentTarget.focus()
    drag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: width,
      lastWidth: null,
    }
    Result.fromThrowable(() => {
      event.currentTarget.setPointerCapture(event.pointerId)
    })().match(ignore, ignore)
    setDragging(true)
  }
  const stopDragging = (event: ReactPointerEvent<HTMLDivElement>) => {
    const currentDrag = drag.current
    if (currentDrag?.pointerId !== event.pointerId) return
    drag.current = null
    setDragging(false)
    if (currentDrag.lastWidth !== null) rememberWidth(currentDrag.lastWidth)
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId)
  }
  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const currentDrag = drag.current
    if (!currentDrag || currentDrag.pointerId !== event.pointerId) return
    if (event.buttons === 0) {
      stopDragging(event)
      return
    }
    const nextWidth = getBoundedWidth(
      currentDrag.startWidth + currentDrag.startX - event.clientX,
    )
    if (nextWidth === width) return
    drag.current = { ...currentDrag, lastWidth: nextWidth }
    setPreferredWidth(nextWidth)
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

  useEffect(() => {
    if (!dragging) return
    document.body.setAttribute('data-column-resizing', 'true')
    return () => {
      document.body.removeAttribute('data-column-resizing')
    }
  }, [dragging])

  useEffect(() => {
    const handleViewportResize = () => {
      if (!disabled && window.matchMedia(DESKTOP_VIEWPORT_QUERY).matches) return
      setHovered(false)
      setFocused(false)
      const currentDrag = drag.current
      if (currentDrag === null) return
      drag.current = null
      setDragging(false)
      if (currentDrag.lastWidth !== null) rememberWidth(currentDrag.lastWidth)
    }
    window.addEventListener('resize', handleViewportResize)
    return () => {
      window.removeEventListener('resize', handleViewportResize)
    }
  }, [disabled])

  return (
    <div
      className="relative flex min-w-0 flex-col lg:min-h-0"
      style={isDesktop ? { width, flexShrink: 0 } : undefined}
    >
      {isDesktop ? (
        <ColumnResizeHandle
          min={minWidth}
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
      {children}
    </div>
  )
}
