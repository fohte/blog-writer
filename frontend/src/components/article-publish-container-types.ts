import type { ExportDestination } from '#lib/article-export-api'

export type BodyExportState =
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

export type BodySpellingState = {
  body: string
  remoteContent: string
  content: string
}
