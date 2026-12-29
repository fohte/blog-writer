import { List } from '@fohte/ui/list'
import { Fragment, useCallback, useMemo, useState } from 'react'

import type { MoveBlockInput } from '#article/index'
import { flattenHeadingTreeWithDepth } from '#article/index'
import type { Heading } from '#article/types'
import {
  OutlineDropGap,
  type OutlineGapDropTarget,
} from '#components/outline-drop-gap'
import type { OutlineHeadingEditing } from '#components/outline-heading-input'
import { OutlineRow } from '#components/outline-row'
import type { OutlineDropTarget } from '#components/outline-view-utils'

export interface OutlineViewProps {
  headings: Heading[]
  bodyLength: number
  activeFrom?: number
  /** The row being edited from the keyboard, identified by the heading's `from`. */
  editing?: (OutlineHeadingEditing & { from: number }) | undefined
  openMenuFrom?: number
  dropTarget?: OutlineDropTarget
  error?: string
  /** Adopted memo counts keyed by the heading's `from`. */
  memoCounts?: Readonly<Record<number, number>> | undefined
  /** Leftover move conflict counts keyed by the heading's `from`. */
  moveConflictCounts?: Readonly<Record<number, number>> | undefined
  onAdoptMemo?: ((memoId: string, markerIndex: number) => void) | undefined
  onInsertMemo?: (memoId: string, beforeFrom?: number) => void
  onSelect: (from: number) => void
  onMove: (input: MoveBlockInput) => void
}

export function OutlineView({
  headings,
  bodyLength,
  activeFrom,
  editing,
  openMenuFrom,
  dropTarget,
  error,
  memoCounts,
  moveConflictCounts,
  onAdoptMemo,
  onInsertMemo,
  onSelect,
  onMove,
}: OutlineViewProps) {
  const flattened = useMemo(
    () => flattenHeadingTreeWithDepth(headings),
    [headings],
  )
  const [localGapDropTarget, setLocalGapDropTarget] =
    useState<OutlineDropTarget>()
  const gapDropTarget =
    dropTarget?.kind === 'memo-heading' ||
    dropTarget?.kind === 'memo-gap' ||
    dropTarget?.kind === 'block-gap'
      ? dropTarget
      : localGapDropTarget
  const handleGapDragChange = useCallback(
    (target: OutlineGapDropTarget | undefined) => {
      setLocalGapDropTarget(
        target === undefined
          ? undefined
          : {
              kind: target.kind === 'memo' ? 'memo-gap' : 'block-gap',
              ...(target.beforeFrom === undefined
                ? {}
                : { beforeFrom: target.beforeFrom }),
            },
      )
    },
    [],
  )
  const isGapActive = (beforeFrom?: number) =>
    (gapDropTarget?.kind === 'memo-gap' ||
      gapDropTarget?.kind === 'block-gap') &&
    gapDropTarget.beforeFrom === beforeFrom

  return (
    <section
      aria-label="Article outline"
      className="flex min-w-0 flex-col gap-2"
    >
      <h2 className="flex justify-between px-2 text-xs font-bold tracking-wide text-muted-foreground">
        構成
      </h2>
      {error !== undefined && error.length > 0 ? (
        <p className="px-2 text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      {flattened.length === 0 ? (
        <>
          <p className="px-2 text-sm text-muted-foreground">
            本文に見出しを書くと、ここに並びます。
          </p>
          <OutlineDropGap
            active={isGapActive()}
            bodyLength={bodyLength}
            onDragChange={handleGapDragChange}
            onInsertMemo={onInsertMemo}
            onMove={onMove}
          />
        </>
      ) : (
        <List aria-label="Headings" role="listbox">
          {flattened.map(({ heading, depth }) => (
            <Fragment key={`heading-${String(heading.from)}`}>
              <OutlineDropGap
                active={isGapActive(heading.from)}
                beforeFrom={heading.from}
                bodyLength={bodyLength}
                onDragChange={handleGapDragChange}
                onInsertMemo={onInsertMemo}
                onMove={onMove}
              />
              <OutlineRow
                active={heading.from === activeFrom}
                allHeadings={flattened}
                bodyLength={bodyLength}
                depth={depth}
                dropTarget={
                  dropTarget?.kind === 'move' ? dropTarget : gapDropTarget
                }
                editing={editing?.from === heading.from ? editing : undefined}
                heading={heading}
                memoCount={memoCounts?.[heading.from] ?? 0}
                moveConflictCount={moveConflictCounts?.[heading.from] ?? 0}
                onAdoptMemo={onAdoptMemo}
                onMemoDropTargetChange={setLocalGapDropTarget}
                onMove={onMove}
                onSelect={() => {
                  onSelect(heading.from)
                }}
                openMenu={openMenuFrom === heading.from}
              />
            </Fragment>
          ))}
          <OutlineDropGap
            active={isGapActive()}
            bodyLength={bodyLength}
            onDragChange={handleGapDragChange}
            onInsertMemo={onInsertMemo}
            onMove={onMove}
          />
        </List>
      )}
    </section>
  )
}
