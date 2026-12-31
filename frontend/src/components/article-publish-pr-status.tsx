import type { ArticlePublication } from '#article/article-publication'
import { ArticlePublishCheckFailure } from '#components/article-publish-check-failure'

type Pull = { number: number; url: string; state: 'open' | 'merged' }

type Props = {
  initialCheck: boolean
  selectedDestinationId?: string | undefined
  bodyError?: string | undefined
  checkError?: string | undefined
  remoteStatus: 'idle' | 'checking' | 'ready' | 'failed'
  publicationRunning: boolean
  publication?: ArticlePublication | undefined
  hasChanges?: boolean | undefined
  updatedAt?: string | undefined
  sameOpenPull?: Pull | undefined
  sameMergedPull?: Pull | undefined
  contentOpen: boolean
  onContentOpenChange: (open: boolean) => void
  onRetry: () => void
}

export function ArticlePublishPrStatus({
  initialCheck,
  selectedDestinationId,
  bodyError,
  checkError,
  remoteStatus,
  publicationRunning,
  publication,
  hasChanges,
  updatedAt,
  sameOpenPull,
  sameMergedPull,
  contentOpen,
  onContentOpenChange,
  onRetry,
}: Props) {
  if (
    initialCheck &&
    selectedDestinationId !== undefined &&
    bodyError === undefined &&
    (remoteStatus === 'idle' ||
      remoteStatus === 'checking' ||
      remoteStatus === 'ready')
  ) {
    return (
      <section aria-label="PR" className="flex flex-col gap-5">
        <p
          className="text-sm leading-relaxed text-muted-foreground-strong"
          role="status"
        >
          公開先と本文を比べています…
        </p>
      </section>
    )
  }

  if (initialCheck && remoteStatus === 'failed') {
    return (
      <section aria-label="PR" className="flex flex-col items-start gap-3">
        <ArticlePublishCheckFailure message={checkError} onRetry={onRetry} />
      </section>
    )
  }

  return (
    <>
      {publicationRunning ? (
        <p className="text-sm leading-relaxed text-muted-foreground-strong">
          {publication !== undefined ? (
            <>
              <PullLink
                number={publication.pull_number}
                url={publication.pull_url}
              />
              {hasChanges === false && remoteStatus === 'ready'
                ? ` は本文と同じ内容です${updatedAt === undefined ? '' : ` (${updatedAt} に更新)`}。公開が終わるまで更新できません。`
                : ' は公開が終わるまで更新できません。'}
            </>
          ) : null}
          {publication === undefined ? '公開を開始しています。' : null}
        </p>
      ) : null}

      {sameOpenPull !== undefined ? (
        <p className="text-sm leading-relaxed text-muted-foreground-strong">
          <PullLink number={sameOpenPull.number} url={sameOpenPull.url} />
          {' は本文と同じ内容です'}
          {updatedAt === undefined ? '' : ` (${updatedAt} に更新)`}。{' '}
          <button
            className="whitespace-nowrap text-muted-foreground-strong underline underline-offset-4"
            onClick={() => {
              onContentOpenChange(!contentOpen)
            }}
            type="button"
          >
            {contentOpen ? '内容を閉じる' : '内容を見る'}
          </button>
        </p>
      ) : null}

      {sameMergedPull !== undefined ? (
        <p className="text-sm leading-relaxed text-muted-foreground-strong">
          <PullLink number={sameMergedPull.number} url={sameMergedPull.url} />{' '}
          をマージしました。
        </p>
      ) : null}
    </>
  )
}

function PullLink({ number, url }: { number: number; url: string }) {
  return (
    <a
      className="font-mono text-destructive underline-offset-4 hover:underline"
      href={url}
      rel="noreferrer"
      target="_blank"
    >
      PR #{String(number)}
    </a>
  )
}
