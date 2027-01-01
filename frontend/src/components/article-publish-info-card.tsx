import type { FrontmatterFieldValue } from '#article/frontmatter-fields'
import type { FrontmatterFieldPreview } from '#components/article-info-field-view'
import type { ExportDestination } from '#lib/article-export-api'

type FrontmatterField = ExportDestination['frontmatter_fields'][number]

type Props = {
  fields: FrontmatterField[]
  values: Record<string, FrontmatterFieldValue>
  imagePreviews?: Record<string, FrontmatterFieldPreview | undefined>
}

const fieldOrder = { text: 0, list: 1, image: 2 } as const

function sortFields(fields: FrontmatterField[]) {
  return fields
    .map((field, index) => ({ field, index }))
    .sort(
      (left, right) =>
        fieldOrder[left.field.type] - fieldOrder[right.field.type] ||
        left.index - right.index,
    )
    .map(({ field }) => field)
}

function textField(field: FrontmatterField, value: FrontmatterFieldValue) {
  const text = typeof value === 'string' && value !== '' ? value : undefined
  return (
    <section className="min-w-0" key={field.key}>
      {text === undefined ? (
        <p className="article-publish-info-card-empty-value">
          {field.label}なし
        </p>
      ) : (
        <p className="article-publish-info-card-copy">{text}</p>
      )}
    </section>
  )
}

function listField(field: FrontmatterField, value: FrontmatterFieldValue) {
  const items = Array.isArray(value) ? value : []
  return (
    <section className="min-w-0" key={field.key}>
      {items.length === 0 ? (
        <p className="article-publish-info-card-empty-value">
          {field.label}なし
        </p>
      ) : (
        <ul aria-label={field.label} className="flex flex-wrap gap-1.5">
          {items.map((item, index) => (
            <li
              className="article-info-field-list-value inline-flex bg-article-info-tag font-mono leading-none text-foreground"
              key={`${String(index)}-${item}`}
            >
              {item}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function imageField(
  field: FrontmatterField,
  value: FrontmatterFieldValue,
  preview: FrontmatterFieldPreview | undefined,
) {
  const filename = typeof value === 'string' && value !== '' ? value : undefined
  if (filename === undefined)
    return (
      <div
        className="article-publish-info-card-image article-publish-info-card-image-empty"
        key={field.key}
      >
        画像なし
      </div>
    )

  const currentPreview =
    preview?.filename === filename
      ? preview
      : { kind: 'loading' as const, filename }
  return (
    <div
      aria-label={field.label}
      className="article-publish-info-card-image min-w-0"
      key={field.key}
    >
      {currentPreview.kind === 'ready' ? (
        <img
          alt={filename}
          className="article-publish-info-card-image-preview block w-full object-contain"
          src={currentPreview.url}
        />
      ) : currentPreview.kind === 'loading' ? (
        <div
          aria-label="画像を読み込んでいます"
          aria-busy="true"
          className="article-publish-info-card-image-loading w-full bg-article-info-skeleton"
          role="status"
        />
      ) : currentPreview.kind === 'missing' ? (
        <div className="article-publish-info-card-image-failure">
          <span className="font-mono text-foreground">{filename}</span>
          <p>
            <span className="font-mono text-destructive">!</span>{' '}
            ブログに見つかりません。
          </p>
        </div>
      ) : (
        <div className="article-publish-info-card-image-failure">
          <span className="font-mono text-foreground">{filename}</span>
          <p>画像を読み込めませんでした。</p>
        </div>
      )}
    </div>
  )
}

export function ArticlePublishInfoCard({
  fields,
  values,
  imagePreviews = {},
}: Props) {
  const sortedFields = sortFields(fields)
  const images = sortedFields.filter(({ type }) => type === 'image')
  const content = sortedFields.filter(({ type }) => type !== 'image')
  const textCount = content.filter(({ type }) => type === 'text').length
  const listCount = content.filter(({ type }) => type === 'list').length

  return (
    <section
      aria-label="記事の情報"
      className={`article-publish-info-card ${images.length === 0 ? 'article-publish-info-card-text-only' : 'article-publish-info-card-with-image'}`}
    >
      {images.length === 0 ? null : (
        <div className="flex min-w-0 flex-col gap-3.5">
          {images.map((field) => (
            <div className="min-w-0" key={field.key}>
              {images.length > 1 ? (
                <p className="article-info-field-label">{field.label}</p>
              ) : null}
              {imageField(field, values[field.key], imagePreviews[field.key])}
            </div>
          ))}
        </div>
      )}
      {content.length === 0 ? null : (
        <div className="article-publish-info-card-content min-w-0">
          {content.map((field) => (
            <div className="flex min-w-0 flex-col gap-1" key={field.key}>
              {(field.type === 'text' && textCount > 1) ||
              (field.type === 'list' && listCount > 1) ? (
                <p className="article-info-field-label">{field.label}</p>
              ) : null}
              {field.type === 'text'
                ? textField(field, values[field.key])
                : listField(field, values[field.key])}
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
