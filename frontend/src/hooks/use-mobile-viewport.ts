import { useSyncExternalStore } from 'react'

const mobileQuery = '(max-width: 767px)'
const desktopQuery = '(min-width: 1024px)'

function subscribe(listener: () => void) {
  const media = window.matchMedia(mobileQuery)
  media.addEventListener('change', listener)
  return () => {
    media.removeEventListener('change', listener)
  }
}

function getSnapshot() {
  return window.matchMedia(mobileQuery).matches
}

function subscribeToDesktop(listener: () => void) {
  const media = window.matchMedia(desktopQuery)
  media.addEventListener('change', listener)
  return () => {
    media.removeEventListener('change', listener)
  }
}

function getDesktopSnapshot() {
  return window.matchMedia(desktopQuery).matches
}

export function useMobileViewport() {
  return useSyncExternalStore(subscribe, getSnapshot, () => false)
}

export function useDesktopViewport() {
  return useSyncExternalStore(
    subscribeToDesktop,
    getDesktopSnapshot,
    () => false,
  )
}
