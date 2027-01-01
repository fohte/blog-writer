export function getArticlePublishActionLabel(
  pullLabel: string | undefined,
  skipImport = false,
) {
  if (skipImport)
    return pullLabel === undefined
      ? '取り込まずに PR を作成'
      : '取り込まずに PR を更新'
  return pullLabel === undefined ? 'PR を作成' : `${pullLabel} を更新`
}

export function getArticlePublishBusyLabel(hasOpenPull: boolean) {
  return hasOpenPull ? '更新しています…' : '作成しています…'
}
