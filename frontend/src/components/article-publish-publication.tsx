import { Button } from '@fohte/ui/button'

import {
  articlePathTarget,
  type ArticlePublication,
  articleUrl,
  formatPublicationDate,
  isAwaitingPublishedRefresh,
  type PublicationFailure,
} from '#article/article-publication'
import { formatLocalDate } from '#article/format-local-date'
import type { ArticleFileResponse } from '#lib/article-export-api'

type Props = {
  publication?: ArticlePublication | undefined
  requestPending?: boolean | undefined
  requestSlug?: string | undefined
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
  hasGithubImportChanges?: boolean | undefined
  onPublish: () => void
}

type DetailItem = {
  label: string
  value: string
  note?: string | undefined
  link?: boolean | undefined
}

const ACTION_BUTTON_CLASS =
  'article-publish-action-text h-12 w-full md:article-publish-action-text-desktop md:h-9 md:w-auto md:self-start'

export function ArticlePublishPublication({
  publication,
  requestPending = false,
  requestSlug,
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
  hasGithubImportChanges = false,
  onPublish,
}: Props) {
  const active =
    publication?.status === 'running' ||
    isAwaitingPublishedRefresh(publication, refreshPending)
  const pull = response?.pull_request ?? undefined
  const published = response?.published ?? null
  const openPull = pull?.state === 'open'
  const completed =
    !active &&
    remoteStatus === 'ready' &&
    hasChanges === false &&
    !openPull &&
    published !== null
  const unavailable =
    !active &&
    !requestPending &&
    !completed &&
    remoteStatus === 'ready' &&
    (hasChanges === true || (hasChanges === false && !openPull))
  const publishable = (canPublish || requestPending) && !active
  const waiting = !active && !completed && !unavailable && !publishable
  const failure = requestFailure ?? publication?.failure ?? undefined
  const failureMatches =
    failure !== undefined &&
    (requestFailure !== undefined ||
      (publication !== undefined &&
        publication.destination_id === destinationId &&
        (failure.kind === 'pull_closed'
          ? response !== undefined &&
            pull?.state !== 'open' &&
            pull?.number !== publication.pull_number
          : pull?.state === 'open' && pull.number === publication.pull_number)))
  const failureVisible =
    failureMatches &&
    !active &&
    !completed &&
    !(failure.kind === 'article_changed' && hasChanges === false)
  const target: { date?: string; slug: string } | undefined =
    publication !== undefined && active
      ? articlePathTarget(pathTemplate ?? '', publication.path)
      : published === null
        ? targetForToday(
            pathTemplate,
            requestPending ? (requestSlug ?? slug) : slug,
          )
        : articlePathTarget(pathTemplate ?? '', published.path)
  const url = articleUrl(articleUrlTemplate, target)
  const progressDate =
    publication?.date_to_apply == null ? undefined : publication.date_to_apply
  const displayedDate = active
    ? progressDate
    : published === null
      ? publishable
        ? 'ボタンを押した時刻'
        : undefined
      : (published.date ?? undefined)
  const dateNote =
    active && publication?.is_update === true
      ? '初回のまま'
      : publishable && published !== null
        ? '初回のまま'
        : undefined
  const filePath =
    active && publication !== undefined
      ? publication.path
      : (published?.path ??
        (target === undefined ? undefined : targetPath(pathTemplate, target)))
  const details: DetailItem[] = [
    ...(displayedDate === undefined
      ? []
      : [
          {
            label: '公開日時',
            value:
              displayedDate === 'ボタンを押した時刻'
                ? displayedDate
                : formatPublicationDate(displayedDate),
            ...(dateNote === undefined ? {} : { note: dateNote }),
          },
        ]),
    ...(url === undefined
      ? []
      : [{ label: 'URL', value: url, link: completed }]),
    ...(filePath === undefined
      ? []
      : [{ label: 'ファイル名', value: filePath }]),
  ]

  if (initialCheck && !active) return null

  const articleChangedFailure =
    failure !== undefined &&
    failureVisible &&
    failure.kind === 'article_changed'
  const showSubtitle =
    !active &&
    !completed &&
    !(failureVisible && publishable) &&
    (unavailable || waiting || publishable || articleChangedFailure)
  const subtitle =
    publishable && published !== null
      ? 'PR をマージして、公開済みの記事を更新します。'
      : 'PR をマージして、読者が見られるようにします。'

  return (
    <section aria-label="本番公開" className="flex gap-3 md:gap-4">
      <span
        aria-hidden="true"
        className={`relative z-10 flex size-6 shrink-0 items-center justify-center border font-mono text-xs font-bold ${active ? 'article-publish-active-step border-foreground' : completed ? 'border-muted-foreground-strong bg-background text-foreground' : articleChangedFailure ? 'border-foreground bg-background text-foreground' : unavailable || waiting ? 'border-muted-foreground-ghost bg-background text-muted-foreground-strong' : 'border-foreground bg-foreground text-background'}`}
      >
        {completed ? '✓' : '2'}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-3.5">
        <div className="flex flex-col gap-1">
          <h2
            className={`text-base font-bold leading-6 ${(unavailable || waiting) && !articleChangedFailure ? 'text-muted-foreground-strong' : ''}`}
          >
            {active ? '本番公開しています' : '本番公開'}
          </h2>
          {showSubtitle ? (
            <p className="text-sm leading-relaxed text-muted-foreground-strong">
              {subtitle}
            </p>
          ) : null}
        </div>

        {active ? (
          <>
            <ol className="flex flex-col gap-1">
              {publication?.is_update === true ? null : (
                <ProgressStep
                  complete={publication?.stage !== 'reflection'}
                  current={publication?.stage === 'reflection'}
                  label="公開日時とファイル名を PR に反映"
                />
              )}
              <ProgressStep
                complete={
                  publication?.stage === 'merge' ||
                  publication?.status === 'published'
                }
                current={isWaitingForCi(publication)}
                detail={ciDetail(publication)}
                label="CI の完了待ち"
              />
              <ProgressStep
                complete={publication?.status === 'published'}
                current={publication?.stage === 'merge'}
                label="マージ"
              />
            </ol>
            <Details items={details} />
            <p className="text-sm leading-relaxed text-muted-foreground-strong">
              画面を閉じても続きます。本文はそのまま書けますが、公開されるのは
              PR に入っている内容です。
            </p>
          </>
        ) : null}

        {completed ? (
          <>
            <Details items={details} />
            <p className="text-sm leading-relaxed text-muted-foreground-strong">
              サイトに出るまで少し時間がかかります。本文を直すと、ここから次の
              PR を作って公開できます。公開日時と URL は変わりません。
            </p>
          </>
        ) : null}

        {unavailable && !articleChangedFailure ? (
          <p className="text-sm leading-relaxed text-muted-foreground-strong">
            {openPull
              ? hasGithubImportChanges
                ? 'GitHub での変更を取り込むか、PR を更新すると、公開できるようになります。'
                : 'PR を更新すると、公開できるようになります。'
              : hasGithubImportChanges
                ? 'GitHub での変更を取り込むか、PR を作ると、公開できるようになります。'
                : 'PR を作ると、公開できるようになります。'}
            {published !== null
              ? '公開日時と URL は初回のまま変わりません。'
              : ''}
          </p>
        ) : null}

        {failure === undefined || !failureVisible ? null : (
          <FailureBox
            failure={failure}
            retryable={publishable}
            retryPending={requestPending}
            isUpdate={published !== null || publication?.is_update === true}
            hasGithubImportChanges={hasGithubImportChanges}
            onRetry={onPublish}
          />
        )}

        {publishable && !failureVisible ? (
          <>
            <Details items={details} />
            <p className="text-sm leading-relaxed text-muted-foreground-strong">
              {published === null
                ? '公開日時とファイル名を PR に反映し、CI が通ったらマージします。数分かかり、途中で画面を閉じても続きます。'
                : 'CI が通ったらマージします。数分かかり、途中で画面を閉じても続きます。'}
            </p>
            <Button
              className={ACTION_BUTTON_CLASS}
              disabled={requestPending}
              onClick={onPublish}
              type="button"
              variant="solid"
            >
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
  const date = formatLocalDate(Date.now())
  if (pathTemplate.includes('{date}')) return { date, slug }
  return { slug }
}

function targetPath(
  pathTemplate: string | undefined,
  target: { date?: string; slug: string },
) {
  return (pathTemplate ?? '')
    .replaceAll('{date}', target.date ?? '')
    .replaceAll('{slug}', target.slug)
}

function ciDetail(publication: ArticlePublication | undefined) {
  if (!isWaitingForCi(publication)) return undefined
  const count =
    publication.checks_total > 0
      ? `${String(publication.checks_done)} / ${String(publication.checks_total)} 件`
      : undefined
  return publication.waiting_for_generated_commits
    ? {
        label: 'CI がコミットを足したので、待ち直しています',
        ...(count === undefined ? {} : { count }),
      }
    : {
        label: 'CI の完了を待っています',
        ...(count === undefined ? {} : { count }),
      }
}

function isWaitingForCi(
  publication: ArticlePublication | undefined,
): publication is ArticlePublication {
  return (
    publication !== undefined &&
    (publication.stage === 'ci_wait' ||
      (publication.is_update && publication.stage === 'reflection'))
  )
}

function Details({ items }: { items: DetailItem[] }) {
  if (items.length === 0) return null
  return (
    <dl
      className="grid min-w-0 text-xs leading-relaxed text-muted-foreground-strong"
      style={{
        gridTemplateColumns: 'max-content minmax(0, 1fr)',
        columnGap: 18,
        rowGap: 8,
      }}
    >
      {items.map(({ label, link, note, value }) => (
        <Detail
          key={label}
          label={label}
          link={link}
          note={note}
          value={value}
        />
      ))}
    </dl>
  )
}

function Detail({ label, value, note, link = false }: DetailItem) {
  return (
    <>
      <dt>{label}</dt>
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
        {note === undefined ? null : (
          <span className="ml-1 font-mono whitespace-nowrap text-muted-foreground-strong">
            {note}
          </span>
        )}
      </dd>
    </>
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
  detail?: { label: string; count?: string | undefined } | undefined
}) {
  const pending = !complete && !current
  return (
    <li
      className={`flex gap-2.5 text-sm leading-relaxed ${pending ? 'text-muted-foreground-strong' : ''}`}
    >
      <span aria-hidden="true" className="w-3.5 shrink-0 font-mono">
        {complete ? '✓' : current ? '◐' : '○'}
      </span>
      {detail === undefined ? (
        <span className="min-w-0">{label}</span>
      ) : (
        <span className="min-w-0">
          <span>{detail.label}</span>
          {detail.count === undefined ? null : (
            <span className="ml-2.5 whitespace-nowrap text-xs text-muted-foreground-strong">
              {detail.count}
            </span>
          )}
        </span>
      )}
    </li>
  )
}

function FailureBox({
  failure,
  retryable,
  retryPending,
  isUpdate,
  hasGithubImportChanges,
  onRetry,
}: {
  failure: PublicationFailure
  retryable: boolean
  retryPending: boolean
  isUpdate: boolean
  hasGithubImportChanges: boolean
  onRetry: () => void
}) {
  const heading = {
    check_failure: 'CI の check が失敗しました。',
    unexpected_changes: 'PR に、この記事以外の変更が入っています。',
    article_changed: '公開の途中で PR の記事が変わったため、公開を止めました。',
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
    article_changed: 'PR は残っています。',
    conflict:
      '公開は止まり、PR は残っています。GitHub でコンフリクトを解消してください。',
    pull_closed: '公開は止まりました。PR を作り直してください。',
    merge_rejected: '公開は止まり、PR は残っています。',
    timeout: '公開は止まり、PR は残っています。そのままもう一度公開できます。',
    git_hub_connection:
      '公開は止まり、PR は残っています。そのままもう一度公開できます。',
  }[failure.kind]
  const retryText =
    retryable &&
    failure.kind !== 'timeout' &&
    failure.kind !== 'git_hub_connection'
      ? isUpdate
        ? '原因を直してから、もう一度公開してください。公開日時と URL は変わりません。'
        : '原因を直してから、もう一度公開してください。公開日時とファイル名は、押した時刻で決め直します。'
      : failure.kind === 'article_changed'
        ? hasGithubImportChanges
          ? '取り込むか、PR を更新してから、もう一度公開してください。'
          : 'PR を更新してから、もう一度公開してください。'
        : undefined
  return (
    <>
      <div className="flex flex-col gap-1.5 border border-foreground px-3.5 py-3 text-sm leading-relaxed">
        <p role="alert">
          <span className="font-mono text-destructive">!</span> {heading}
        </p>
        <p>{extra}</p>
        {failure.kind === 'check_failure'
          ? failure.checks.map(({ name, url }) => (
              <p key={`${name}-${url}`} className="font-mono text-xs">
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
      </div>
      {retryText === undefined ? null : (
        <p className="text-sm leading-relaxed text-muted-foreground-strong">
          {retryText}
        </p>
      )}
      {retryable ? (
        <Button
          className={ACTION_BUTTON_CLASS}
          disabled={retryPending}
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
