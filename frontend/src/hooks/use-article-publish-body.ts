import { useEffect, useRef, useState } from 'react'

import { exportArticleBody } from '#article/export'
import type { ExportDestination } from '#lib/article-export-api'

type BodyExportState =
  | { body: string; format: ExportDestination['format']; status: 'pending' }
  | {
      body: string
      format: ExportDestination['format']
      status: 'ready'
      content: string
    }
  | {
      body: string
      format: ExportDestination['format']
      status: 'failed'
      error: string
    }

export function useArticlePublishBody({
  body,
  format,
}: {
  body: string
  format: ExportDestination['format'] | undefined
}) {
  const [bodyExport, setBodyExport] = useState<BodyExportState>()
  const exportId = useRef(0)
  const bodyExportIsCurrent =
    bodyExport !== undefined &&
    bodyExport.body === body &&
    bodyExport.format === format

  useEffect(() => {
    return () => {
      exportId.current += 1
    }
  }, [])

  useEffect(() => {
    if (format === undefined) {
      setBodyExport(undefined)
      return
    }
    const currentExportId = exportId.current + 1
    exportId.current = currentExportId
    setBodyExport({ body, format, status: 'pending' })
    void exportArticleBody(body, format).match(
      (content) => {
        if (exportId.current === currentExportId) {
          setBodyExport({ body, format, status: 'ready', content })
        }
      },
      (error) => {
        if (exportId.current === currentExportId) {
          setBodyExport({
            body,
            format,
            status: 'failed',
            error: error.message,
          })
        }
      },
    )
  }, [body, format])

  const currentBodyExport = bodyExportIsCurrent ? bodyExport : undefined
  const bodyError =
    currentBodyExport?.status === 'failed' ? currentBodyExport.error : undefined

  return { bodyExport: currentBodyExport, bodyError }
}
