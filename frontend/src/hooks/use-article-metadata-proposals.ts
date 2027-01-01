import { EditorView } from '@codemirror/view'
import { useEffect, useMemo, useRef, useState } from 'react'
import type * as Y from 'yjs'

import { listPendingArticleMetadataProposals } from '#article/metadata-proposals'
import {
  observeSlugProposals,
  settleSlugProposal,
} from '#article/slug-proposals'
import {
  observeTitleProposals,
  settleTitleProposal,
} from '#article/title-proposals'
import type { ArticleMetadataProposalView } from '#components/article-proposal-types'
import {
  enterBodySuggestions,
  leadingSuggestions,
  type SuggestionDirection,
  suggestionStops,
} from '#editor/suggestion-layer-navigation'

type SelectionState = {
  id: string
  title: boolean
  slug: boolean
}

export function useArticleMetadataProposals({
  doc,
  title,
  slug,
  published = false,
  slugLocked = false,
  view,
  presentation,
  onTitleChange,
  onSlugChange,
}: {
  doc: Y.Doc | undefined
  title: string
  slug: string | undefined
  published?: boolean | undefined
  slugLocked?: boolean | undefined
  view: EditorView | null
  presentation: ArticleMetadataProposalView['presentation']
  /** Returns false when the title could not be saved. */
  onTitleChange: (title: string) => boolean
  /** Returns false when the slug could not be saved. */
  onSlugChange: (slug: string | undefined) => boolean
}) {
  const [revision, setRevision] = useState(0)
  const [openId, setOpenId] = useState<string>()
  const [selection, setSelection] = useState<SelectionState>()
  const [bodyCount, setBodyCount] = useState(0)

  useEffect(() => {
    if (!doc) return
    const update = () => {
      setRevision((current) => current + 1)
    }
    const unobserveTitle = observeTitleProposals(doc, update)
    const unobserveSlug = observeSlugProposals(doc, update)
    update()
    return () => {
      unobserveTitle()
      unobserveSlug()
    }
  }, [doc])

  const proposals = useMemo(
    () =>
      doc === undefined
        ? []
        : listPendingArticleMetadataProposals(doc, title, slug, slugLocked),
    [doc, revision, slug, slugLocked, title],
  )
  const openIndex = proposals.findIndex(({ id }) => id === openId)
  const open = proposals[openIndex]
  if (openId !== undefined && !open) {
    setOpenId(undefined)
    setSelection(undefined)
  }

  const openProposal = (id: string) => {
    const proposal = proposals.find((item) => item.id === id)
    if (!proposal) return
    setOpenId(id)
    if (proposal.title !== undefined && proposal.slug !== undefined) {
      setSelection({ id, title: true, slug: true })
    } else setSelection(undefined)
  }

  const proposalState = useRef({ openProposal, proposals })
  useEffect(() => {
    proposalState.current = { openProposal, proposals }
  }, [openProposal, proposals])

  const step = (direction: SuggestionDirection) => {
    const adjacent = proposals[openIndex + (direction === 'next' ? 1 : -1)]
    if (adjacent) openProposal(adjacent.id)
    else if (view && enterBodySuggestions(view, direction)) {
      setOpenId(undefined)
      setSelection(undefined)
    } else {
      const boundary = direction === 'next' ? proposals[0] : proposals.at(-1)
      if (boundary) openProposal(boundary.id)
    }
  }

  const onNextSuggestion = (): boolean => {
    if (proposals.length === 0)
      return view !== null && enterBodySuggestions(view, 'next')
    const first = proposals[0]
    if (!first) return false
    openProposal(first.id)
    return true
  }

  const firstSlugOnly = proposals.find(
    ({ title: itemTitle, slug: itemSlug }) =>
      itemTitle === undefined && itemSlug !== undefined,
  )
  const onNextSlugSuggestion = (): boolean => {
    if (firstSlugOnly) {
      openProposal(firstSlugOnly.id)
      return true
    }
    return onNextSuggestion()
  }

  const bodyListener = useMemo(
    () =>
      EditorView.updateListener.of((update) => {
        setBodyCount(update.state.facet(suggestionStops).length)
        if (
          update.selectionSet ||
          (update.focusChanged && update.view.hasFocus)
        ) {
          setOpenId(undefined)
          setSelection(undefined)
        }
      }),
    [],
  )
  const total = proposals.length + bodyCount
  const firstTitle = proposals.find(
    ({ title: itemTitle }) => itemTitle !== undefined,
  )

  const toView = (
    item: (typeof proposals)[number],
  ): ArticleMetadataProposalView => {
    const isOpen = item.id === openId
    const isPair = item.title !== undefined && item.slug !== undefined
    const selected =
      isPair && selection?.id === item.id
        ? selection
        : {
            id: item.id,
            title: item.title !== undefined,
            slug: item.slug !== undefined,
          }
    const rewrittenOriginals = {
      ...(item.title && title !== item.title.original
        ? { title: item.title.original }
        : {}),
      ...(item.slug && (slug ?? '') !== item.slug.original
        ? { slug: item.slug.original }
        : {}),
    }
    const stale =
      (selected.title && rewrittenOriginals.title !== undefined) ||
      (selected.slug && rewrittenOriginals.slug !== undefined)
    const anySelected = selected.title || selected.slug
    const target = isPair
      ? 'タイトルと slug'
      : item.title
        ? item.title.original === '' && title === ''
          ? 'タイトルを付ける (新規)'
          : 'タイトルを置き換え'
        : item.slug?.original === '' && (slug ?? '') === ''
          ? 'slug を付ける (新規)'
          : 'slug を置き換え'

    return {
      id: item.id,
      ...(item.title
        ? {
            title: {
              original: item.title.original,
              replacement: item.title.replacement,
            },
          }
        : {}),
      ...(item.slug
        ? {
            slug: {
              original: item.slug.original,
              replacement: item.slug.replacement,
            },
          }
        : {}),
      note: item.note,
      open: isOpen,
      presentation,
      ...(total > 1
        ? {
            navigation: {
              current:
                openIndex >= 0 && isOpen
                  ? openIndex + 1
                  : proposals.indexOf(item) + 1,
              total,
              onNext: () => {
                step('next')
              },
              onPrevious: () => {
                step('previous')
              },
            },
          }
        : {}),
      target,
      ...(!stale
        ? {}
        : isPair
          ? { staleOriginals: rewrittenOriginals }
          : {
              staleOriginal:
                rewrittenOriginals.title ?? rewrittenOriginals.slug,
            }),
      ...(isPair
        ? {
            selection: {
              title: selected.title,
              slug: selected.slug,
              onTitleChange: (value: boolean) => {
                setSelection((current) => ({
                  id: item.id,
                  title: value,
                  slug: current?.id === item.id ? current.slug : true,
                }))
              },
              onSlugChange: (value: boolean) => {
                setSelection((current) => ({
                  id: item.id,
                  title: current?.id === item.id ? current.title : true,
                  slug: value,
                }))
              },
            },
            acceptDisabled: !anySelected,
            acceptLabel: stale
              ? '今の値を置き換える'
              : selected.title && selected.slug
                ? '両方を採用'
                : selected.title
                  ? 'タイトルだけ採用'
                  : selected.slug
                    ? 'slug だけ採用'
                    : '採用',
            tabAcceptEnabled: !stale && anySelected,
          }
        : {}),
      onOpen: () => {
        openProposal(item.id)
      },
      onAccept: () => {
        let titleDecision: 'accepted' | 'rejected' | undefined
        let slugDecision: 'accepted' | 'rejected' | undefined
        if (item.title) {
          if (!selected.title) titleDecision = 'rejected'
          else if (onTitleChange(item.title.replacement))
            titleDecision = 'accepted'
        }
        if (item.slug) {
          if (!selected.slug) slugDecision = 'rejected'
          else if (onSlugChange(item.slug.replacement || undefined))
            slugDecision = 'accepted'
        }
        if (doc && titleDecision)
          settleTitleProposal(doc, item.id, titleDecision)
        if (doc && slugDecision) settleSlugProposal(doc, item.id, slugDecision)
        else if (doc && published && item.title && titleDecision !== undefined)
          settleSlugProposal(doc, item.id, 'rejected')
        if (titleDecision !== undefined || slugDecision !== undefined) {
          setOpenId(undefined)
          setSelection(undefined)
        }
      },
      onReject: () => {
        if (doc && item.title) settleTitleProposal(doc, item.id, 'rejected')
        if (doc && (item.slug || (published && item.title)))
          settleSlugProposal(doc, item.id, 'rejected')
        const adjacent = proposals[openIndex + 1] ?? proposals[openIndex - 1]
        if (adjacent) openProposal(adjacent.id)
        else {
          setOpenId(undefined)
          setSelection(undefined)
        }
      },
    }
  }

  const titleItem = open?.title !== undefined ? open : firstTitle
  const slugItem =
    open?.slug !== undefined
      ? open
      : firstTitle?.slug !== undefined
        ? firstTitle
        : firstSlugOnly
  const titleProposal = titleItem ? toView(titleItem) : undefined
  const slugProposal = slugItem ? toView(slugItem) : undefined
  const slugMarkerProposal =
    open?.slug !== undefined
      ? undefined
      : firstSlugOnly
        ? toView(firstSlugOnly)
        : undefined
  const proposalCount = proposals.length
  const isOpen = openId !== undefined
  const firstProposalId = proposals[0]?.id
  const lastProposalId = proposals.at(-1)?.id
  const editorExtension = useMemo(
    () => [
      bodyListener,
      leadingSuggestions.of({
        count: proposalCount,
        open: isOpen,
        enter: (direction) => {
          const item =
            direction === 'next'
              ? proposalState.current.proposals[0]
              : proposalState.current.proposals.at(-1)
          if (item) proposalState.current.openProposal(item.id)
        },
      }),
    ],
    [bodyListener, firstProposalId, isOpen, lastProposalId, proposalCount],
  )

  return {
    titleProposal,
    slugProposal,
    slugMarkerProposal,
    onNextSuggestion,
    onNextSlugSuggestion,
    editorExtension,
  }
}
