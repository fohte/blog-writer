import {
  MapMode,
  StateEffect,
  StateField,
  type Transaction,
} from '@codemirror/state'

type MarkdownImageCaptionRange = Readonly<{ from: number; to: number }>

export type ActiveMarkdownImageCaption = Readonly<{
  altRange: MarkdownImageCaptionRange
  id: string
  initialAlt: string
  range: MarkdownImageCaptionRange
}>

export function hasMarkdownImageCaptionTarget(
  active: ActiveMarkdownImageCaption | null,
): active is ActiveMarkdownImageCaption {
  return active !== null && active.range.to > active.range.from
}

type MarkdownImageCaptionEffect =
  | Readonly<{
      action: 'close'
      id: string
    }>
  | Readonly<{
      action: 'open'
      altRange: MarkdownImageCaptionRange
      id: string
      initialAlt: string
      range: MarkdownImageCaptionRange
    }>

export const markdownImageCaptionEffect =
  StateEffect.define<MarkdownImageCaptionEffect>({
    map(effect, changes) {
      return effect.action === 'open'
        ? {
            ...effect,
            altRange: {
              from: changes.mapPos(effect.altRange.from, -1),
              to: changes.mapPos(effect.altRange.to, 1),
            },
            range: {
              from: changes.mapPos(effect.range.from, 1),
              to: changes.mapPos(effect.range.to, 1),
            },
          }
        : effect
    },
  })

function mapActiveCaption(
  active: ActiveMarkdownImageCaption,
  transaction: Transaction,
): ActiveMarkdownImageCaption {
  const rangeFrom = transaction.changes.mapPos(active.range.from, 1)
  const rangeWasDeleted =
    transaction.changes.mapPos(active.range.from, 1, MapMode.TrackAfter) ===
    null
  return {
    ...active,
    altRange: {
      from: transaction.changes.mapPos(active.altRange.from, -1),
      to: transaction.changes.mapPos(active.altRange.to, 1),
    },
    range: {
      from: rangeFrom,
      to: rangeWasDeleted
        ? rangeFrom
        : transaction.changes.mapPos(active.range.to, 1),
    },
  }
}

export const markdownImageCaptionStateField =
  StateField.define<ActiveMarkdownImageCaption | null>({
    create: () => null,
    update(active, transaction) {
      let current = active
      if (transaction.docChanged && current)
        current = mapActiveCaption(current, transaction)
      for (const effect of transaction.effects) {
        if (!effect.is(markdownImageCaptionEffect)) continue
        if (effect.value.action === 'open') current = effect.value
        else if (current?.id === effect.value.id) current = null
      }
      return current
    },
  })
