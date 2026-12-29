import { AppHeader } from '#components/app-header'
import { FileSyncSettingsSection } from '#components/file-sync-settings-section'

type SettingsViewProps = {
  onBack: () => void
  fileSyncDirectory?: string | undefined
  fileSyncConfigurationError?: string | undefined
}

export function SettingsView({
  onBack,
  fileSyncDirectory,
  fileSyncConfigurationError,
}: SettingsViewProps) {
  return (
    <div className="flex min-h-screen flex-col">
      <AppHeader onHome={onBack} />
      <main className="mx-auto flex w-full max-w-xl flex-col gap-6 px-6 py-8">
        <h1 className="text-sm font-bold">
          設定{' '}
          <span className="font-normal text-muted-foreground">
            (この端末だけ)
          </span>
        </h1>
        <FileSyncSettingsSection
          directory={fileSyncDirectory}
          error={fileSyncConfigurationError}
        />
      </main>
    </div>
  )
}
