import { dropTargetForElements } from '@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter'
import { useEffect, useRef } from 'react'

import type { MoveBlockInput } from '#article/index'

export type OutlineGapDropTarget = {
  kind: 'block'
  beforeFrom?: number
}

type OutlineDropGapProps = {
  beforeFrom?: number
  bodyLength: number
  active: boolean
  onDragChange: (target: OutlineGapDropTarget | undefined) => void
  onMove: (input: MoveBlockInput) => void
}

export function OutlineDropGap({
  beforeFrom,
  bodyLength,
  active,
  onDragChange,
  onMove,
}: OutlineDropGapProps) {
  const gapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const element = gapRef.current
    if (!element) return

    const updateDropTarget = ({
      source,
    }: {
      source: { data: Record<string, unknown> }
    }) => {
      if (source.data['kind'] !== 'block') return
      onDragChange({
        kind: 'block',
        ...(beforeFrom === undefined ? {} : { beforeFrom }),
      })
    }
    return dropTargetForElements({
      element,
      canDrop: ({ source }) =>
        source.data['kind'] === 'block' &&
        typeof source.data['from'] === 'number',
      getData: () => ({ kind: 'block-gap-target', beforeFrom }),
      onDragEnter: updateDropTarget,
      onDrag: updateDropTarget,
      onDragLeave: () => {
        onDragChange(undefined)
      },
      onDrop: ({ source }) => {
        onDragChange(undefined)
        const from = source.data['from']
        if (source.data['kind'] === 'block' && typeof from === 'number')
          onMove({ from, destination: beforeFrom ?? bodyLength })
      },
    })
  }, [beforeFrom, bodyLength, onDragChange, onMove])

  return (
    <div
      aria-hidden="true"
      className={`w-full shrink-0 transition-colors ${
        active ? 'border border-dashed border-primary bg-primary/10' : ''
      }`}
      data-outline-gap={beforeFrom ?? 'end'}
      data-outline-drop-target={active ? 'gap' : undefined}
      ref={gapRef}
      style={{ height: '8px' }}
    />
  )
}
