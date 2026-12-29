import { createMediaQueryHook } from '#hooks/use-media-query'

const mobileQuery = '(max-width: 767px)'
export const DESKTOP_VIEWPORT_QUERY = '(min-width: 64rem)'

export const useMobileViewport = createMediaQueryHook(mobileQuery)
export const useDesktopViewport = createMediaQueryHook(DESKTOP_VIEWPORT_QUERY)
