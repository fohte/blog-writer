export const sourceImportingLabel = '取り込み中'

export function formatCheckedAt(value: string | null): string | undefined {
  if (value === null || value.length === 0) return undefined
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return undefined
  return parsed.toISOString().slice(0, 10)
}

export function getSourceHost(url: string): string | undefined {
  return url.match(/^https?:\/\/([^/:?#]+)/i)?.[1]
}

export function getSourceLocation(source: {
  url: string | null
  fileName: string | null
}): string {
  if (source.url !== null) {
    return getSourceHost(source.url) ?? 'Web ページ'
  }
  if (source.fileName !== null) {
    const extension = source.fileName.split('.').at(-1)
    return extension !== undefined && extension.length > 0
      ? extension.toUpperCase()
      : 'ファイル'
  }
  return '貼り付けた資料'
}

export function getSourceState(
  source: { status: string; checkedAt: string | null },
  importing: boolean,
): string {
  if (importing) return sourceImportingLabel
  if (source.status === 'unavailable') return '取得できず'
  if (source.status === 'loginRequired') return '取得できず (要ログイン)'
  const checkedAt = formatCheckedAt(source.checkedAt)
  return checkedAt === undefined ? '取得済み' : `取得 ${checkedAt}`
}

export function isSourceOpenable(status: string): boolean {
  return status === 'ready' || status === 'analysisFailed'
}
