import { Button } from '@fohte/ui/button'

import {
  type PublicationFailure,
  publicationFailureHeading,
} from '#article/article-publication'

type ArticlePublicationFailureBannerProps = {
  failure: PublicationFailure
  mobile: boolean
  onOpenPublish: () => void
}

export function ArticlePublicationFailureBanner({
  failure,
  mobile,
  onOpenPublish,
}: ArticlePublicationFailureBannerProps) {
  const reason =
    failure.kind === 'check_failure'
      ? 'CI の check が失敗しています。'
      : publicationFailureHeading(failure.kind)

  return (
    <div
      className={
        mobile
          ? 'flex flex-col gap-2.5 border-b border-foreground px-4 py-2.5 text-sm leading-relaxed'
          : 'mx-auto my-6 flex max-w-151 items-center gap-3.5 border border-foreground px-3.5 py-2.5 text-sm leading-relaxed'
      }
    >
      <p className={mobile ? '' : 'min-w-0 flex-1'} role="alert">
        <span aria-hidden="true" className="font-mono text-destructive">
          !
        </span>{' '}
        本番公開に失敗しました。{reason}
      </p>
      <Button
        className={
          mobile
            ? 'h-11 self-start rounded-none border-muted-foreground-strong px-3.5 font-sans font-normal'
            : 'h-10 shrink-0 rounded-none border-muted-foreground-strong px-3.5 font-sans font-normal'
        }
        onClick={onOpenPublish}
        type="button"
        variant="outline"
      >
        公開の画面を開く
      </Button>
    </div>
  )
}
