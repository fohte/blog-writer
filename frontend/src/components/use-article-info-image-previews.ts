import { useCallback, useEffect, useRef, useState } from 'react'

import type { FrontmatterFieldPreview } from '#components/article-info-field-view'
import { getFrontmatterFieldImages } from '#lib/article-export-api'

type ImageTarget = { key: string; filename: string }
type PreviewEntry = {
  destinationId: string
  filename: string
  preview: FrontmatterFieldPreview
}
type ImageListCacheEntry =
  | {
      destinationId: string
      state: 'ready'
      images: Array<{ name: string; url: string }>
    }
  | { destinationId: string; state: 'error' }

function previewFromImageList(
  images: Array<{ name: string; url: string }>,
  filename: string,
): FrontmatterFieldPreview {
  const image = images.find(({ name }) => name === filename)
  return image === undefined
    ? { kind: 'missing', filename }
    : { kind: 'ready', filename: image.name, url: image.url }
}

export function useArticleInfoImagePreviews(
  destinationId: string | undefined,
  targets: ImageTarget[],
) {
  const [entries, setEntries] = useState<Record<string, PreviewEntry>>({})
  const [refreshSequence, setRefreshSequence] = useState(0)
  const entriesRef = useRef(entries)
  const targetsRef = useRef(targets)
  const destinationRef = useRef(destinationId)
  const imageLists = useRef(new Map<string, ImageListCacheEntry>())
  const requestSequence = useRef(0)
  const requests = useRef(new Map<string, { identity: string; id: number }>())

  targetsRef.current = targets
  destinationRef.current = destinationId

  const updateEntry = useCallback(
    (key: string, entry: PreviewEntry | undefined) => {
      const next = { ...entriesRef.current }
      if (entry === undefined) {
        const withoutEntry = Object.fromEntries(
          Object.entries(next).filter(([entryKey]) => entryKey !== key),
        )
        entriesRef.current = withoutEntry
        setEntries(withoutEntry)
        return
      }
      next[key] = entry
      entriesRef.current = next
      setEntries(next)
    },
    [],
  )

  const targetsKey = JSON.stringify(targets)

  useEffect(
    () => () => {
      requests.current.clear()
    },
    [],
  )

  useEffect(() => {
    const activeTargets = targetsRef.current
    const nextEntries = Object.fromEntries(
      Object.entries(entriesRef.current).filter(([key, entry]) => {
        const target = activeTargets.find((item) => item.key === key)
        return (
          target !== undefined &&
          entry.destinationId === destinationId &&
          entry.filename === target.filename
        )
      }),
    )
    entriesRef.current = nextEntries
    setEntries(nextEntries)

    if (destinationId === undefined) {
      requests.current.clear()
      return
    }

    for (const target of activeTargets) {
      const identity = `${destinationId}\u0000${target.key}`
      const existing = entriesRef.current[target.key]
      if (
        existing?.destinationId === destinationId &&
        existing.filename === target.filename &&
        existing.preview.kind === 'ready'
      )
        continue

      const cached = imageLists.current.get(identity)
      if (cached?.state === 'ready') {
        updateEntry(target.key, {
          destinationId,
          filename: target.filename,
          preview: previewFromImageList(cached.images, target.filename),
        })
        continue
      }
      if (cached?.state === 'error') {
        updateEntry(target.key, {
          destinationId,
          filename: target.filename,
          preview: { kind: 'error', filename: target.filename },
        })
        continue
      }

      const currentRequest = requests.current.get(target.key)
      if (currentRequest?.identity === identity) {
        updateEntry(target.key, {
          destinationId,
          filename: target.filename,
          preview: { kind: 'loading', filename: target.filename },
        })
        continue
      }

      requestSequence.current += 1
      const requestId = requestSequence.current
      requests.current.set(target.key, { identity, id: requestId })
      updateEntry(target.key, {
        destinationId,
        filename: target.filename,
        preview: { kind: 'loading', filename: target.filename },
      })

      void getFrontmatterFieldImages(fetch, destinationId, target.key).match(
        (result) => {
          if (requests.current.get(target.key)?.id !== requestId) return
          requests.current.delete(target.key)
          imageLists.current.set(identity, {
            destinationId,
            state: 'ready',
            images: result.images,
          })
          const currentTarget = targetsRef.current.find(
            (item) => item.key === target.key,
          )
          if (
            destinationRef.current !== destinationId ||
            currentTarget === undefined
          )
            return
          updateEntry(target.key, {
            destinationId,
            filename: currentTarget.filename,
            preview: previewFromImageList(
              result.images,
              currentTarget.filename,
            ),
          })
        },
        (error) => {
          if (requests.current.get(target.key)?.id !== requestId) return
          requests.current.delete(target.key)
          imageLists.current.set(identity, { destinationId, state: 'error' })
          console.warn('Frontmatter field image preview request failed', error)
          const currentTarget = targetsRef.current.find(
            (item) => item.key === target.key,
          )
          if (
            destinationRef.current !== destinationId ||
            currentTarget === undefined
          )
            return
          updateEntry(target.key, {
            destinationId,
            filename: currentTarget.filename,
            preview: { kind: 'error', filename: currentTarget.filename },
          })
        },
      )
    }
  }, [destinationId, refreshSequence, targetsKey, updateEntry])

  const currentTarget = (key: string, filename: string) =>
    destinationRef.current !== undefined &&
    targetsRef.current.some(
      (target) => target.key === key && target.filename === filename,
    )

  const setLoading = (key: string, filename: string | undefined) => {
    if (filename === undefined || destinationRef.current === undefined) return
    if (!currentTarget(key, filename)) return
    requests.current.delete(key)
    updateEntry(key, undefined)
  }

  const setError = (key: string, filename: string | undefined) => {
    if (filename === undefined || destinationRef.current === undefined) return
    if (!currentTarget(key, filename)) return
    requests.current.delete(key)
    updateEntry(key, {
      destinationId: destinationRef.current,
      filename,
      preview: { kind: 'error', filename },
    })
  }

  const refresh = (key: string) => {
    requests.current.delete(key)
    if (destinationRef.current !== undefined)
      imageLists.current.delete(`${destinationRef.current}\u0000${key}`)
    updateEntry(key, undefined)
    setRefreshSequence((current) => current + 1)
  }

  const previewByKey = Object.fromEntries(
    Object.entries(entries)
      .filter(
        ([key, entry]) =>
          entry.destinationId === destinationId &&
          targets.some(
            (target) =>
              target.key === key && target.filename === entry.filename,
          ),
      )
      .map(([key, entry]) => [key, entry.preview]),
  ) as Record<string, FrontmatterFieldPreview>

  return { previewByKey, refresh, setError, setLoading }
}
