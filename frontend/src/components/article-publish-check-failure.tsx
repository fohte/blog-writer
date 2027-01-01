import { Button } from '@fohte/ui/button'

type Props = {
  message: string | undefined
  onRetry: () => void
}

export function ArticlePublishCheckFailure({ message, onRetry }: Props) {
  return (
    <>
      <div className="border border-foreground px-3.5 py-3 text-sm leading-relaxed">
        <p role="alert">
          <span className="font-mono text-destructive">!</span>{' '}
          {message ?? '公開先を確認できませんでした。'}
        </p>
      </div>
      <Button
        className="self-start"
        onClick={onRetry}
        type="button"
        variant="outline"
      >
        もう一度確認する
      </Button>
    </>
  )
}
