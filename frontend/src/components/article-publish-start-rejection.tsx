export type ArticlePublishStartRejection =
  { kind: 'article_path_exists' } | { kind: 'invalid_request'; message: string }

type Props = {
  rejection: ArticlePublishStartRejection
}

export function ArticlePublishStartRejectionView({ rejection }: Props) {
  const pathExists = rejection.kind === 'article_path_exists'
  const reason = pathExists
    ? '同じ日付と slug の記事が、公開先にすでにあります。'
    : '記事の slug か YAML に、使えない内容があります。'
  const instruction = pathExists
    ? 'slug を変えて PR を更新してから、もう一度公開してください。'
    : 'slug か YAML を直して PR を更新してから、もう一度公開してください。'

  return (
    <section aria-label="本番公開" className="flex gap-3 md:gap-4">
      <span
        aria-hidden="true"
        className="relative z-10 flex size-6 shrink-0 items-center justify-center border border-foreground bg-foreground font-mono text-xs font-bold text-background"
      >
        2
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-3.5">
        <h2 className="text-base font-bold leading-6">本番公開</h2>
        <div className="flex flex-col gap-1.5 border border-foreground px-3.5 py-3 text-sm leading-relaxed">
          <p role="alert">
            <span className="font-mono text-destructive">!</span> {reason}
          </p>
          <p>公開は始まっていません。PR は残っています。</p>
          {pathExists ? null : (
            <p className="wrap-anywhere font-mono text-xs">
              {rejection.message}
            </p>
          )}
        </div>
        <p className="text-sm leading-relaxed text-muted-foreground-strong">
          {instruction}
        </p>
      </div>
    </section>
  )
}
