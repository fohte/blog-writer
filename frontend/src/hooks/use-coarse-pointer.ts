import { createMediaQueryHook } from '#hooks/use-media-query'

const coarsePointerQuery = '(pointer: coarse)'

export const useCoarsePointer = createMediaQueryHook(coarsePointerQuery)
