export type SuggestionNavigation = {
  current: number
  total: number
  onNext: () => void
  onPrevious: () => void
}

export type ArticleProposalField = {
  original: string
  replacement: string
}

export type ArticleProposalSelection = {
  title: boolean
  slug: boolean
  onTitleChange: (selected: boolean) => void
  onSlugChange: (selected: boolean) => void
}

export type ArticleMetadataProposalView = {
  id: string
  title?: ArticleProposalField | undefined
  slug?: ArticleProposalField | undefined
  note: string
  open: boolean
  presentation: 'inline' | 'sheet'
  navigation?: SuggestionNavigation | undefined
  target: string
  staleOriginal?: string | undefined
  staleOriginals?: Partial<Record<'title' | 'slug', string>> | undefined
  selection?: ArticleProposalSelection | undefined
  acceptDisabled?: boolean | undefined
  acceptLabel?: string | undefined
  tabAcceptEnabled?: boolean | undefined
  onOpen: () => void
  onAccept: () => void
  onReject: () => void
}
