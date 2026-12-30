import { Facet } from '@codemirror/state'

import type { MoveHistory } from '#outline/move-history'

export const markdownEditorHistory = Facet.define<
  MoveHistory,
  MoveHistory | undefined
>({
  combine: (values) => values.at(-1),
})
