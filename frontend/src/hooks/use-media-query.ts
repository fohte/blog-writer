import { useSyncExternalStore } from 'react'

export function createMediaQueryHook(query: string) {
  const subscribe = (listener: () => void) => {
    const media = window.matchMedia(query)
    media.addEventListener('change', listener)
    return () => {
      media.removeEventListener('change', listener)
    }
  }
  const getSnapshot = () => window.matchMedia(query).matches

  return function useMediaQuery() {
    return useSyncExternalStore(subscribe, getSnapshot, () => false)
  }
}
