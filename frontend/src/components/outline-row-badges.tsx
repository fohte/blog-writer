export type OutlineRowBadgesProps = {
  moveConflictCount: number
}

export function OutlineRowBadges({ moveConflictCount }: OutlineRowBadgesProps) {
  return (
    <>
      {moveConflictCount > 0 ? (
        <span
          className="font-mono text-xs text-primary"
          title="移動前の場所に残った文"
        >
          重なり {moveConflictCount}
        </span>
      ) : null}
    </>
  )
}
