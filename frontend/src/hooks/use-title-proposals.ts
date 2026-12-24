import { EditorView } from '@codemirror/view'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type * as Y from 'yjs'

import {
  acceptTitleProposal,
  listPendingTitleProposals,
  observeTitleProposals,
  rejectTitleProposal,
  type TitleProposal,
  withoutCurrentTitle,
} from '#article/title-proposals'
import type { ArticleTitleProposal } from '#components/article-title'
import {
  enterBodySuggestions,
  leadingSuggestions,
  type SuggestionDirection,
  suggestionStops,
} from '#editor/suggestion-layer-navigation'

export function useTitleProposals({
  doc,
  title,
  view,
  presentation,
  onTitleChange,
}: {
  doc: Y.Doc | undefined
  title: string
  view: EditorView | null
  presentation: ArticleTitleProposal['presentation']
  /** Returns false when the title could not be saved. */
  onTitleChange: (title: string) => boolean
}) {
  const [pending, setPending] = useState<TitleProposal[]>([])
  const [openId, setOpenId] = useState<string>()
  const [bodyCount, setBodyCount] = useState(0)

  useEffect(() => {
    if (!doc) return
    const update = () => {
      setPending(listPendingTitleProposals(doc))
    }
    const unobserve = observeTitleProposals(doc, update)
    update()
    return () => {
      unobserve()
      setPending([])
    }
  }, [doc])

  const proposals = withoutCurrentTitle(pending, title)
  const openIndex = proposals.findIndex(({ id }) => id === openId)
  const open = proposals[openIndex]
  // Otherwise a suggestion that comes back would replace the title field while it is being typed in.
  if (openId !== undefined && !open) setOpenId(undefined)

  const count = proposals.length
  const firstId = proposals[0]?.id
  const lastId = proposals.at(-1)?.id
  const enter = useCallback(
    (direction: SuggestionDirection) => {
      setOpenId(direction === 'next' ? firstId : lastId)
    },
    [firstId, lastId],
  )

  const bodyListener = useMemo(
    () =>
      EditorView.updateListener.of((update) => {
        setBodyCount(update.state.facet(suggestionStops).length)
        if (
          update.selectionSet ||
          (update.focusChanged && update.view.hasFocus)
        )
          setOpenId(undefined)
      }),
    [],
  )
  const isOpen = open !== undefined
  const editorExtension = useMemo(
    () => [bodyListener, leadingSuggestions.of({ count, open: isOpen, enter })],
    [bodyListener, count, isOpen, enter],
  )

  const step = (direction: SuggestionDirection) => {
    const adjacent = proposals[openIndex + (direction === 'next' ? 1 : -1)]
    if (adjacent) setOpenId(adjacent.id)
    else if (view && enterBodySuggestions(view, direction)) setOpenId(undefined)
    else enter(direction)
  }

  /** Moves on from the title field. Returns false when there is nothing to move to. */
  const onNextSuggestion = (): boolean => {
    if (count === 0) return view !== null && enterBodySuggestions(view, 'next')
    enter('next')
    return true
  }

  const shown = open ?? proposals[0]
  const total = count + bodyCount
  const proposal: ArticleTitleProposal | undefined =
    doc && shown
      ? {
          ...shown,
          open: isOpen,
          presentation,
          navigation:
            total > 1
              ? {
                  current: openIndex + 1,
                  total,
                  onNext: () => {
                    step('next')
                  },
                  onPrevious: () => {
                    step('previous')
                  },
                }
              : undefined,
          onOpen: () => {
            setOpenId(shown.id)
          },
          onAccept: () => {
            if (!onTitleChange(shown.replacement)) return
            acceptTitleProposal(doc, shown.id)
            setOpenId(undefined)
          },
          onReject: () => {
            rejectTitleProposal(doc, shown.id)
            setOpenId(
              (proposals[openIndex + 1] ?? proposals[openIndex - 1])?.id,
            )
          },
        }
      : undefined

  return { proposal, onNextSuggestion, editorExtension }
}
