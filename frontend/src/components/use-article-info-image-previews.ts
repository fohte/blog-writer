import { useCallback, useEffect, useRef, useState } from 'react'

import type { FrontmatterFieldPreview } from '#components/article-info-field-view'
import { getFrontmatterFieldImages } from '#lib/article-export-api'

type ImageTarget = { key: string; filename: string }
type PreviewEntry = {
  destinationId: string
  filename: string
  preview: FrontmatterFieldPreview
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

  useEffect(() => {
    const activeTargets = targetsRef.current
    const activeKeys = new Set(activeTargets.map(({ key }) => key))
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
    for (const key of requests.current.keys()) {
      if (!activeKeys.has(key)) requests.current.delete(key)
    }

    if (destinationId === undefined) {
      requests.current.clear()
      return
    }

    for (const target of activeTargets) {
      const identity = `${destinationId}\u0000${target.filename}`
      const existing = entriesRef.current[target.key]
      if (
        existing?.destinationId === destinationId &&
        existing.filename === target.filename &&
        existing.preview.kind === 'ready'
      )
        continue
      if (requests.current.get(target.key)?.identity === identity) continue

      requestSequence.current += 1
      const requestId = requestSequence.current
      requests.current.set(target.key, { identity, id: requestId })
      updateEntry(target.key, {
        destinationId,
        filename: target.filename,
        preview: { kind: 'loading', filename: target.filename },
      })

      const isCurrentRequest = () =>
        requests.current.get(target.key)?.id === requestId &&
        destinationRef.current === destinationId &&
        targetsRef.current.some(
          (item) =>
            item.key === target.key && item.filename === target.filename,
        )

      void getFrontmatterFieldImages(fetch, destinationId, target.key).match(
        (result) => {
          if (!isCurrentRequest()) return
          requests.current.delete(target.key)
          const image = result.images.find(
            ({ name }) => name === target.filename,
          )
          updateEntry(target.key, {
            destinationId,
            filename: target.filename,
            preview: image
              ? { kind: 'ready', filename: image.name, url: image.url }
              : { kind: 'missing', filename: target.filename },
          })
        },
        (error) => {
          if (!isCurrentRequest()) return
          requests.current.delete(target.key)
          console.warn('Frontmatter field image preview request failed', error)
          updateEntry(target.key, {
            destinationId,
            filename: target.filename,
            preview: { kind: 'error', filename: target.filename },
          })
        },
      )
    }
    return () => {
      requests.current.clear()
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
