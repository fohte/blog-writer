import { StateEffect, StateField, type Transaction } from '@codemirror/state'

import { parseMdxComponentTag } from '#editor/mdx-card-link-attributes'

export type CardLinkSourceRange = Readonly<{ from: number; to: number }>

export type ActiveCardLinkEditor = Readonly<{
  id: string
  range: CardLinkSourceRange
}>

type CardLinkEditorEffect =
  | Readonly<{ action: 'close'; id?: string }>
  | Readonly<{ action: 'open'; range: CardLinkSourceRange }>

export const cardLinkEditorEffect = StateEffect.define<CardLinkEditorEffect>({
  map(effect, changes) {
    return effect.action === 'open'
      ? {
          action: 'open',
          range: {
            from: changes.mapPos(effect.range.from, 1),
            to: changes.mapPos(effect.range.to, -1),
          },
        }
      : effect
  },
})

let nextCardLinkEditorId = 0

function mappedCardLinkRange(
  range: CardLinkSourceRange,
  transaction: Transaction,
): CardLinkSourceRange | null {
  const fromAfterInserted = transaction.changes.mapPos(range.from, 1)
  const toBeforeInserted = transaction.changes.mapPos(range.to, -1)
  if (fromAfterInserted === toBeforeInserted) return null

  if (fromAfterInserted > toBeforeInserted) {
    return {
      from: transaction.changes.mapPos(range.from, -1),
      to: transaction.changes.mapPos(range.to, 1),
    }
  }

  return { from: fromAfterInserted, to: toBeforeInserted }
}

function rangeStillHasCardLink(
  range: CardLinkSourceRange,
  transaction: Transaction,
): boolean {
  if (range.from < 0 || range.to > transaction.state.doc.length) return false
  const tag = parseMdxComponentTag(
    transaction.state.doc.sliceString(range.from, range.to),
  )
  return tag?.name === 'CardLink' && tag.selfClosing && !tag.closing
}

export const cardLinkEditorStateField =
  StateField.define<ActiveCardLinkEditor | null>({
    create: () => null,
    update(active, transaction) {
      let current = active
      for (const effect of transaction.effects) {
        if (!effect.is(cardLinkEditorEffect)) continue
        if (effect.value.action === 'open') {
          if (rangeStillHasCardLink(effect.value.range, transaction))
            current = {
              id: `card-link-editor-${String(++nextCardLinkEditorId)}`,
              range: effect.value.range,
            }
          else current = null
        } else if (
          effect.value.id === undefined ||
          effect.value.id === current?.id
        ) {
          current = null
        }
      }

      if (!transaction.docChanged || current === null) return current

      const range = mappedCardLinkRange(current.range, transaction)
      return range && rangeStillHasCardLink(range, transaction)
        ? { ...current, range }
        : null
    },
  })
