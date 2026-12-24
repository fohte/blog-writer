import { flushSync } from 'react-dom'

function findScroller(element: Element): Element {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflowY } = window.getComputedStyle(node)
    if (overflowY === 'auto' || overflowY === 'scroll') return node
  }
  return document.documentElement
}

/**
 * Applies `update` and scrolls so that the textarea being written in stays
 * where it is on screen, even when content above it grows.
 * May leave a `min-height` on `root` to make room for that scroll.
 */
export function keepFocusedFieldInPlace(
  root: HTMLElement | null,
  update: () => void,
) {
  const field = document.activeElement
  if (
    !(field instanceof HTMLTextAreaElement) ||
    root?.contains(field) !== true
  ) {
    update()
    return
  }
  const top = field.getBoundingClientRect().top
  flushSync(update)
  // Scroll anchoring may already have compensated, in which case this is 0.
  const shift = field.getBoundingClientRect().top - top
  if (shift === 0) return
  const scroller = findScroller(root)
  const target = scroller.scrollTop + shift
  scroller.scrollTop = target
  // shortcut: content removed above an unscrolled panel still moves the field up, pad above it if that happens in practice.
  if (target - scroller.scrollTop < 1) return
  // Too little content to scroll that far, so add room below it.
  root.style.minHeight = `${String(target + scroller.clientHeight)}px`
  scroller.scrollTop = target
}
