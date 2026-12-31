import { StateEffect, StateField, type Transaction } from '@codemirror/state'

export type MarkdownImageCaptionRange = Readonly<{ from: number; to: number }>

export type ActiveMarkdownImageCaption = Readonly<{
  id: string
  initialCaption: string
  range: MarkdownImageCaptionRange
}>

type MarkdownImageCaptionEffect =
  | Readonly<{
      action: 'close'
      id: string
    }>
  | Readonly<{
      action: 'open'
      id: string
      initialCaption: string
      range: MarkdownImageCaptionRange
    }>

export const markdownImageCaptionEffect =
  StateEffect.define<MarkdownImageCaptionEffect>({
    map(effect, changes) {
      return effect.action === 'open'
        ? {
            ...effect,
            range: {
              from: changes.mapPos(effect.range.from, -1),
              to: changes.mapPos(effect.range.to, 1),
            },
          }
        : effect
    },
  })

function mapRange(
  range: MarkdownImageCaptionRange,
  transaction: Transaction,
): MarkdownImageCaptionRange {
  return {
    from: transaction.changes.mapPos(range.from, -1),
    to: transaction.changes.mapPos(range.to, 1),
  }
}

export const markdownImageCaptionStateField =
  StateField.define<ActiveMarkdownImageCaption | null>({
    create: () => null,
    update(active, transaction) {
      let current = active
      if (transaction.docChanged && current)
        current = { ...current, range: mapRange(current.range, transaction) }
      for (const effect of transaction.effects) {
        if (!effect.is(markdownImageCaptionEffect)) continue
        if (effect.value.action === 'open') current = effect.value
        else if (current?.id === effect.value.id) current = null
      }
      return current
    },
  })
