const skeletonLineWidths = ['w-3/5', 'w-full', 'w-11/12', 'w-4/5', 'w-2/3']

export function ArticleBodySkeleton() {
  return (
    <div aria-busy="true" className="flex flex-col gap-3" role="status">
      <span className="sr-only">記事を開いています</span>
      {skeletonLineWidths.map((width) => (
        <span
          aria-hidden="true"
          className={`block h-4 bg-surface-strong ${width}`}
          key={width}
        />
      ))}
    </div>
  )
}
