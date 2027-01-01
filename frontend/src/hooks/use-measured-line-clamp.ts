import type { RefObject } from 'react'
import { useLayoutEffect, useState } from 'react'

export function useMeasuredLineClamp(
  elementRef: RefObject<HTMLElement | null>,
  value: string,
  expanded: boolean,
  enabled: boolean,
) {
  const [remainingLines, setRemainingLines] = useState(0)

  useLayoutEffect(() => {
    const element = elementRef.current
    if (element === null || expanded || !enabled) return
    const measure = () => {
      const computed = window.getComputedStyle(element)
      const visibleHeight = element.getBoundingClientRect().height
      const clone = element.cloneNode(true)
      if (!(clone instanceof HTMLElement)) return
      clone.classList.remove('line-clamp-6')
      clone.style.position = 'fixed'
      clone.style.visibility = 'hidden'
      clone.style.pointerEvents = 'none'
      clone.style.top = '-10000px'
      clone.style.left = '0'
      clone.style.display = 'block'
      clone.style.width = `${String(element.getBoundingClientRect().width)}px`
      clone.style.height = 'auto'
      clone.style.maxHeight = 'none'
      clone.style.overflow = 'visible'
      clone.style.setProperty('-webkit-line-clamp', 'none')
      clone.style.setProperty('-webkit-box-orient', 'initial')
      for (const property of [
        'font-family',
        'font-size',
        'font-style',
        'font-weight',
        'letter-spacing',
        'line-height',
        'overflow-wrap',
        'text-indent',
        'white-space',
        'word-break',
        'word-spacing',
      ]) {
        clone.style.setProperty(property, computed.getPropertyValue(property))
      }
      document.body.append(clone)
      const fullHeight = clone.getBoundingClientRect().height
      clone.remove()
      const hiddenHeight = fullHeight - visibleHeight
      const lineHeight = Number.parseFloat(computed.lineHeight)
      const fallbackLineHeight = visibleHeight / 6
      const effectiveLineHeight =
        lineHeight > 0 ? lineHeight : fallbackLineHeight
      const hiddenLines =
        effectiveLineHeight > 0
          ? Math.ceil(Math.max(0, hiddenHeight) / effectiveLineHeight)
          : 0
      setRemainingLines((current) =>
        current === hiddenLines ? current : hiddenLines,
      )
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => {
      observer.disconnect()
    }
  }, [elementRef, enabled, expanded, value])

  return remainingLines
}
