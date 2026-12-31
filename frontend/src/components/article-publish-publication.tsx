import { Button } from '@fohte/ui/button'

import {
  articlePathTarget,
  type ArticlePublication,
  articleUrl,
  formatPublicationDate,
  type PublicationFailure,
} from '#article/article-publication'
import type { ArticleFileResponse } from '#lib/article-export-api'

type Props = {
  publication?: ArticlePublication | undefined
  requestPending?: boolean | undefined
  requestDate?: string | undefined
  requestFailure?: PublicationFailure | undefined
  refreshPending?: boolean | undefined
  destinationId?: string | undefined
  pathTemplate?: string | undefined
  articleUrlTemplate?: string | null | undefined
  slug: string
  response?: ArticleFileResponse | undefined
  remoteStatus: 'idle' | 'checking' | 'ready' | 'failed'
  initialCheck: boolean
  hasChanges?: boolean | undefined
  canPublish: boolean
  onPublish: () => void
}

export function ArticlePublishPublication({
  publication,
  requestPending = false,
  requestDate,
  requestFailure,
  refreshPending = false,
  destinationId,
  pathTemplate,
  articleUrlTemplate,
  slug,
  response,
  remoteStatus,
  initialCheck,
  hasChanges,
  canPublish,
  onPublish,
}: Props) {
  const active = publication?.status === 'running' || requestPending
  const pull = response?.pull_request ?? undefined
  const publishedNeedsRefresh =
    publication?.status === 'published' &&
    (refreshPending ||
      remoteStatus !== 'ready' ||
      response?.published?.path !== publication.path ||
      (pull !== undefined &&
        pull.number === publication.pull_number &&
        pull.state !== 'merged'))
  const progress = active || publishedNeedsRefresh ? publication : undefined
  const failure = requestFailure ?? publication?.failure ?? undefined
  const published = response?.published ?? null
  const openPull = response?.pull_request?.state === 'open'
  const completed =
    remoteStatus === 'ready' &&
    hasChanges === false &&
    !openPull &&
    published !== null
  const pullClosedWasConfirmed =
    response !== undefined && pull?.state !== 'merged' && pull?.state !== 'open'
  const failureBelongsHere =
    failure !== undefined &&
    ((publication !== undefined &&
      publication.destination_id === destinationId &&
      (response?.pull_request?.number === publication.pull_number ||
        (failure.kind === 'pull_closed' && pullClosedWasConfirmed))) ||
      requestFailure !== undefined)
  const failureVisible =
    failureBelongsHere &&
    !requestPending &&
    !completed &&
    !publishedNeedsRefresh &&
    !(failure.kind === 'article_changed' && hasChanges === false) &&
    !(
      failure.kind === 'pull_closed' &&
      response?.pull_request?.state === 'merged'
    )
  const publishable = canPublish && !active && !publishedNeedsRefresh
  const unavailable =
    remoteStatus === 'ready' &&
    (hasChanges === true || response?.pull_request?.state !== 'open')
  const waiting =
    !initialCheck && (remoteStatus === 'checking' || remoteStatus === 'failed')
  const target: { date?: string; slug: string } | undefined =
    progress === undefined
      ? published === null
        ? targetForToday(pathTemplate, slug)
        : articlePathTarget(pathTemplate ?? '', published.path)
      : articlePathTarget(pathTemplate ?? '', progress.path)
  const url = articleUrl(articleUrlTemplate, target)
  const date =
    progress?.is_update === true
      ? published?.date == null
        ? undefined
        : `${formatPublicationDate(published.date)} (初回のまま)`
      : progress?.date_to_apply !== undefined && progress.date_to_apply !== null
        ? formatPublicationDate(progress.date_to_apply)
        : published?.date == null
          ? progress === undefined && published === null
            ? 'ボタンを押した時刻'
            : undefined
          : formatPublicationDate(published.date)
  const displayedDate =
    progress === undefined && requestDate !== undefined
      ? formatPublicationDate(requestDate)
      : date
  const filePath =
    progress?.path ??
    published?.path ??
    (target === undefined ? undefined : targetPath(pathTemplate, target))

  if (initialCheck && progress === undefined) return null

  return (
    <section aria-label="本番公開" className="flex gap-3 md:gap-4">
      <span
        aria-hidden="true"
        className={`relative z-10 flex size-6 shrink-0 items-center justify-center border font-mono text-xs font-bold ${active || completed ? 'border-muted-foreground-strong bg-background text-foreground' : unavailable || waiting ? 'border-muted-foreground bg-background text-muted-foreground' : 'border-foreground bg-foreground text-background'}`}
      >
        {completed ? '✓' : '2'}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-3.5">
        <div className="flex flex-col gap-1">
          <h2
            className={`text-base font-bold leading-6 ${unavailable || waiting ? 'text-muted-foreground-strong' : ''}`}
          >
            {active || publishedNeedsRefresh
              ? '本番公開しています'
              : '本番公開'}
          </h2>
          {completed ? null : (
            <p className="text-sm leading-relaxed text-muted-foreground-strong">
              PR をマージして、読者が見られるようにします。
            </p>
          )}
        </div>

        {active || publishedNeedsRefresh ? (
          <>
            <ol className="flex flex-col gap-1.5">
              {progress?.is_update === true ? null : (
                <ProgressStep
                  complete={
                    progress?.stage !== 'reflection' && progress !== undefined
                  }
                  current={
                    progress?.stage === 'reflection' || progress === undefined
                  }
                  label="公開日時とファイル名を PR に反映"
                />
              )}
              <ProgressStep
                complete={
                  progress?.stage === 'merge' ||
                  progress?.status === 'published'
                }
                label="CI の完了を待っています"
                current={
                  progress?.stage === 'ci_wait' ||
                  (progress?.is_update === true &&
                    progress.stage === 'reflection')
                }
                detail={
                  progress?.stage !== 'ci_wait'
                    ? undefined
                    : progress.waiting_for_generated_commits
                      ? progress.checks_total > 0
                        ? `CI がコミットを足したので、待ち直しています ${String(progress.checks_done)} / ${String(progress.checks_total)} 件`
                        : 'CI がコミットを足したので、待ち直しています'
                      : progress.checks_total > 0
                        ? `CI の完了を待っています ${String(progress.checks_done)} / ${String(progress.checks_total)} 件`
                        : undefined
                }
              />
              <ProgressStep
                complete={progress?.status === 'published'}
                label="マージ"
                current={progress?.stage === 'merge'}
              />
            </ol>
            {displayedDate === undefined ? null : (
              <Detail label="公開日時" value={displayedDate} />
            )}
            {filePath === undefined ? null : (
              <Detail label="ファイル名" value={filePath} />
            )}
            {url === undefined ? null : <Detail label="URL" value={url} link />}
            <p className="text-sm leading-relaxed text-muted-foreground-strong">
              画面を閉じても続きます。本文はそのまま書けますが、公開されるのは
              PR に入っている内容です。
            </p>
          </>
        ) : null}

        {completed ? (
          <>
            {date === undefined ? null : (
              <Detail label="公開日時" value={date} />
            )}
            {url === undefined ? null : <Detail label="URL" value={url} link />}
            {filePath === undefined ? null : (
              <Detail label="ファイル名" value={filePath} />
            )}
            <p className="text-sm leading-relaxed text-muted-foreground-strong">
              サイトに出るまで少し時間がかかります。本文を直すと、ここから次の
              PR を作って公開できます。公開日時と URL は変わりません。
            </p>
          </>
        ) : null}

        {unavailable ? (
          <p className="text-sm leading-relaxed text-muted-foreground-strong">
            {response?.pull_request?.state === 'open'
              ? 'PR を更新すると、公開できるようになります。'
              : 'PR を作ると、公開できるようになります。'}
            {published !== null
              ? ' 公開日時と URL は初回のまま変わりません。'
              : ''}
          </p>
        ) : null}

        {failure === undefined || !failureVisible ? null : (
          <FailureBox
            failure={failure}
            retryable={publishable}
            isUpdate={published !== null}
            onRetry={onPublish}
          />
        )}

        {publishable && !failureVisible ? (
          <>
            {date === undefined ? null : (
              <Detail label="公開日時" value={date} />
            )}
            {filePath === undefined ? null : (
              <Detail label="ファイル名" value={filePath} />
            )}
            {url === undefined ? null : <Detail label="URL" value={url} link />}
            <Button onClick={onPublish} type="button" variant="solid">
              本番公開する
            </Button>
          </>
        ) : null}
      </div>
    </section>
  )
}

function targetForToday(pathTemplate: string | undefined, slug: string) {
  if (pathTemplate === undefined) return undefined
  const date = localDate(new Date())
  if (pathTemplate.includes('{date}')) return { date, slug }
  return { slug }
}

function localDate(date: Date) {
  return `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function targetPath(
  pathTemplate: string | undefined,
  target: { date?: string; slug: string },
) {
  return (pathTemplate ?? '')
    .replaceAll('{date}', target.date ?? '')
    .replaceAll('{slug}', target.slug)
}

function Detail({
  label,
  value,
  link = false,
}: {
  label: string
  value: string
  link?: boolean
}) {
  return (
    <dl
      className="grid min-w-0 gap-x-4 gap-y-2 text-xs leading-relaxed text-muted-foreground-strong"
      style={{ gridTemplateColumns: 'max-content minmax(0, 1fr)' }}
    >
      <dt className="pt-1">{label}</dt>
      <dd className="min-w-0 wrap-anywhere font-mono text-foreground">
        {link ? (
          <a
            href={value}
            rel="noreferrer"
            target="_blank"
            className="underline underline-offset-4"
          >
            {value} ↗
          </a>
        ) : (
          value
        )}
      </dd>
    </dl>
  )
}

function ProgressStep({
  label,
  complete = false,
  current = false,
  detail,
}: {
  label: string
  complete?: boolean
  current?: boolean
  detail?: string | undefined
}) {
  return (
    <li className="flex gap-2.5 text-sm leading-relaxed">
      <span aria-hidden="true" className="w-3.5 shrink-0 font-mono">
        {complete ? '✓' : current ? '◐' : '○'}
      </span>
      <span className="min-w-0">{detail ?? label}</span>
    </li>
  )
}

function FailureBox({
  failure,
  retryable,
  isUpdate,
  onRetry,
}: {
  failure: PublicationFailure
  retryable: boolean
  isUpdate: boolean
  onRetry: () => void
}) {
  const heading = {
    check_failure: 'CI の check が失敗しました。',
    unexpected_changes: 'PR に、この記事以外の変更が入っています。',
    article_changed:
      '公開の途中で PR の記事が変わったため、公開を止めました。PR は残っています。PR を更新してから、もう一度公開してください。',
    conflict: 'PR が公開先の変更とぶつかっています。',
    pull_closed: 'PR が閉じられています。',
    merge_rejected: 'GitHub がマージを受け付けませんでした。',
    timeout: 'CI が 60 分以内に終わりませんでした。',
    git_hub_connection: 'GitHub に接続できませんでした。',
  }[failure.kind]
  const extra = {
    check_failure: '公開は止まり、PR は残っています。',
    unexpected_changes:
      '公開は止まり、PR は残っています。次のファイルを PR から取り除いてください。',
    article_changed: undefined,
    conflict:
      '公開は止まり、PR は残っています。GitHub でコンフリクトを解消してください。',
    pull_closed: '公開は止まりました。PR を作り直してください。',
    merge_rejected: '公開は止まり、PR は残っています。',
    timeout: '公開は止まり、PR は残っています。そのままもう一度公開できます。',
    git_hub_connection:
      '公開は止まり、PR は残っています。そのままもう一度公開できます。',
  }[failure.kind]
  const explainRetry =
    retryable &&
    failure.kind !== 'timeout' &&
    failure.kind !== 'git_hub_connection'
  return (
    <>
      <div className="flex flex-col gap-1.5 border border-foreground px-3.5 py-3 text-sm leading-relaxed">
        <p role="alert">
          <span className="font-mono text-destructive">!</span> {heading}
        </p>
        {extra === undefined ? null : <p>{extra}</p>}
        {failure.kind === 'check_failure'
          ? failure.checks.map(({ name, url }) => (
              <p key={`${name}-${url}`} className="text-xs">
                {name}{' '}
                <a
                  className="ml-2 whitespace-nowrap text-muted-foreground-strong underline underline-offset-4"
                  href={url}
                  rel="noreferrer"
                  target="_blank"
                >
                  ログを見る ↗
                </a>
              </p>
            ))
          : null}
        {failure.kind === 'unexpected_changes'
          ? failure.paths.map((path) => (
              <p className="font-mono text-xs" key={path}>
                {path}
              </p>
            ))
          : null}
        {failure.kind === 'merge_rejected' ? (
          <p className="font-mono text-xs">{failure.details}</p>
        ) : null}
        {explainRetry ? (
          <p>
            原因を直してから、もう一度公開してください。
            {isUpdate
              ? ' 公開日時と URL は変わりません。'
              : ' 公開日時とファイル名は、押した時刻で決め直します。'}
          </p>
        ) : null}
      </div>
      {retryable ? (
        <Button
          className="self-start"
          onClick={onRetry}
          type="button"
          variant="solid"
        >
          もう一度公開する
        </Button>
      ) : null}
    </>
  )
}
