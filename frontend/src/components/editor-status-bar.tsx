import { Kbd } from '@fohte/ui/kbd'

import { formatLocalTime } from '#article/format-local-date'
import { altLabel, writeMemoKeyLabel } from '#lib/key-labels'
import type { SyncState } from '#lib/sync-client'

const serverStateLabels: Record<SyncState, string> = {
  saved: '',
  unsynced: ' · 未同期',
  syncing: ' · 同期中',
  synced: ' · 同期済み',
}

type EditorStatusBarProps = {
  syncStatus?: SyncState | undefined
  syncedAt?: number | undefined
  characterCount?: number | undefined
}

export function EditorStatusBar({
  syncStatus,
  syncedAt,
  characterCount,
}: EditorStatusBarProps) {
  return (
    <footer className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border px-4 py-1.5 font-mono text-2xs text-muted-foreground-strong">
      <span>
        端末に保存済み
        {syncStatus === undefined ? '' : serverStateLabels[syncStatus]}
        {syncStatus === 'synced' && syncedAt !== undefined
          ? ` ${formatLocalTime(syncedAt)}`
          : ''}
      </span>
      {characterCount === undefined ? null : (
        <span>{characterCount.toLocaleString('ja-JP')} 字</span>
      )}
      <span className="flex-1" />
      <span>
        <Kbd>Tab</Kbd> 提案を選ぶ・採用
      </span>
      <span>
        <Kbd>{altLabel}↑</Kbd>
        <Kbd>{altLabel}↓</Kbd> 移動
      </span>
      <span>
        <Kbd>{writeMemoKeyLabel}</Kbd> メモ
      </span>
    </footer>
  )
}
