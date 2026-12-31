import { Button } from '@fohte/ui/button'
import {
  type KeyboardEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'

import {
  type FrontmatterFieldType,
  type FrontmatterFieldValue,
  readFrontmatterFields,
} from '#article/frontmatter-fields'
import {
  ArticleInfoFieldView,
  type FrontmatterFieldPreview,
} from '#components/article-info-field-view'
import {
  ArticleInfoImageDialog,
  type ArticleInfoImageListState,
} from '#components/article-info-image-dialog'
import type { ExportDestination } from '#lib/article-export-api'
import { getFrontmatterFieldImages } from '#lib/article-export-api'
import type { Article } from '#lib/sync-client'

type FrontmatterField = ExportDestination['frontmatter_fields'][number]

type Props = {
  article: Article
  destinations: ExportDestination[]
  destinationState: 'loading' | 'disabled' | 'loaded' | 'error'
  onOpenPublish: () => void
  onRetryDestinations: () => void
  onSaveField: (
    destinationId: string,
    field: FrontmatterField,
    value: FrontmatterFieldValue,
  ) => string | false
}

const fieldOrder: Record<FrontmatterFieldType, number> = {
  text: 0,
  list: 1,
  image: 2,
}

function isCompositionKey(
  event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
) {
  // Safari can report a composition-ending key with isComposing false.
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- Safari reports keyCode 229 for some composition-ending keys.
  return event.nativeEvent.isComposing || event.keyCode === 229
}

function sortFields(fields: FrontmatterField[]) {
  return fields
    .map((field, index) => ({ field, index }))
    .sort(
      (a, b) =>
        fieldOrder[a.field.type] - fieldOrder[b.field.type] ||
        a.index - b.index,
    )
    .map(({ field }) => field)
}

export function ArticleInfoFields({
  article,
  destinations,
  destinationState,
  onOpenPublish,
  onRetryDestinations,
  onSaveField,
}: Props) {
  const destination =
    destinations.find(({ id }) => id === article.exportDestinationId) ??
    (article.exportDestinationId === undefined ? destinations[0] : undefined)
  const source =
    article.exportFrontmatter ?? destination?.frontmatter_template ?? ''
  const fields = useMemo(
    () => (destination ? sortFields(destination.frontmatter_fields) : []),
    [destination],
  )
  const parsed = useMemo(
    () => readFrontmatterFields(source, fields),
    [fields, source],
  )
  const [editingKey, setEditingKey] = useState<string>()
  const [draft, setDraft] = useState('')
  const draftRef = useRef('')
  const initialDraft = useRef('')
  const listValues = useRef<Record<string, string[]>>({})
  const inputRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const [activeImageField, setActiveImageField] = useState<FrontmatterField>()
  const [imageState, setImageState] = useState<ArticleInfoImageListState>()
  const dialogImageRequest = useRef(0)
  const previewRequests = useRef<Record<string, number>>({})
  const [previewByKey, setPreviewByKey] = useState<
    Record<string, FrontmatterFieldPreview>
  >({})
  const inputId = useId()

  useEffect(() => {
    const field = fields.find(({ key }) => key === editingKey)
    if (field?.type === 'text') textareaRef.current?.focus()
    else if (field?.type === 'list') inputRef.current?.focus()
  }, [editingKey, fields])

  const updateDraft = (value: string) => {
    draftRef.current = value
    setDraft(value)
  }

  const saveValue = (field: FrontmatterField, value: FrontmatterFieldValue) => {
    const saved = destination
      ? onSaveField(destination.id, field, value)
      : false
    return saved !== false
  }

  const saveList = (field: FrontmatterField, values: string[]) => {
    const normalized = [
      ...new Set(values.map((item) => item.trim()).filter(Boolean)),
    ]
    const current = listValues.current[field.key]
    if (
      current &&
      current.length === normalized.length &&
      current.every((item, index) => item === normalized[index])
    )
      return true
    const saved = saveValue(field, normalized)
    if (saved) listValues.current[field.key] = normalized
    return saved
  }

  const startTextEdit = (
    field: FrontmatterField,
    value: string | undefined,
  ) => {
    initialDraft.current = value ?? ''
    updateDraft(value ?? '')
    setEditingKey(field.key)
  }

  const finishTextEdit = (save: boolean) => {
    const field = fields.find(({ key }) => key === editingKey)
    if (!field) {
      setEditingKey(undefined)
      return
    }
    const nextValue = draftRef.current
    const valueChanged = nextValue.trim() !== initialDraft.current.trim()
    if (save && valueChanged && !saveValue(field, nextValue)) {
      if (field.type === 'text') textareaRef.current?.focus()
      else inputRef.current?.focus()
      return
    }
    setEditingKey(undefined)
  }

  const loadImageList = (field: FrontmatterField) => {
    if (!destination) return
    const selectedValue = parsed.isOk() ? parsed.value[field.key] : undefined
    const filename =
      typeof selectedValue === 'string' ? selectedValue : undefined
    const request = dialogImageRequest.current + 1
    dialogImageRequest.current = request
    setImageState({ kind: 'loading' })
    setPreviewByKey((current) => ({
      ...current,
      [field.key]: { kind: 'loading', filename },
    }))
    void getFrontmatterFieldImages(fetch, destination.id, field.key).match(
      (result) => {
        if (dialogImageRequest.current !== request) return
        setImageState({ kind: 'loaded', result })
        const image = result.images.find(({ name }) => name === filename)
        setPreviewByKey((current) => ({
          ...current,
          [field.key]: image
            ? { kind: 'ready', filename: image.name, url: image.url }
            : { kind: 'missing', filename },
        }))
      },
      () => {
        if (dialogImageRequest.current !== request) return
        setImageState({ kind: 'error' })
        setPreviewByKey((current) => ({
          ...current,
          [field.key]: { kind: 'error', filename },
        }))
      },
    )
  }

  useEffect(() => {
    listValues.current = {}
    if (parsed.isErr() || !destination) return
    const imageFields = fields.filter(({ type, key }) => {
      const value = parsed.value[key]
      return type === 'image' && typeof value === 'string' && value !== ''
    })
    for (const field of imageFields) {
      const value = parsed.value[field.key]
      const filename = typeof value === 'string' ? value : undefined
      const request = (previewRequests.current[field.key] ?? 0) + 1
      previewRequests.current[field.key] = request
      setPreviewByKey((current) => ({
        ...current,
        [field.key]: { kind: 'loading', filename },
      }))
      void getFrontmatterFieldImages(fetch, destination.id, field.key).match(
        (result) => {
          if (previewRequests.current[field.key] !== request) return
          const image =
            typeof value === 'string'
              ? result.images.find(({ name }) => name === value)
              : undefined
          setPreviewByKey((current) => ({
            ...current,
            [field.key]: image
              ? { kind: 'ready', filename: image.name, url: image.url }
              : { kind: 'missing', filename },
          }))
        },
        () => {
          if (previewRequests.current[field.key] !== request) return
          setPreviewByKey((current) => ({
            ...current,
            [field.key]: { kind: 'error', filename },
          }))
        },
      )
    }
    return () => {
      for (const field of imageFields)
        previewRequests.current[field.key] =
          (previewRequests.current[field.key] ?? 0) + 1
    }
  }, [destination?.id, fields, parsed])

  if (destinationState === 'disabled') return null

  if (destinationState === 'loading') {
    return (
      <div
        aria-label="記事の情報を読み込んでいます"
        aria-busy="true"
        className="flex flex-col gap-3.5"
        role="status"
      >
        {article.exportFrontmatter === undefined ? (
          <>
            <span className="article-info-skeleton-empty-label block bg-muted" />
            <span className="flex gap-1.5">
              <span className="article-info-skeleton-empty-chip block bg-muted" />
            </span>
            <span className="block h-24 w-full bg-muted" />
          </>
        ) : (
          <>
            <span className="article-info-skeleton-rich-text">
              <span className="article-info-skeleton-rich-text-line block w-full bg-muted" />
              <span className="article-info-skeleton-rich-text-line-short block bg-muted" />
            </span>
            <span className="flex gap-1.5">
              <span className="article-info-skeleton-rich-chip-first block bg-muted" />
              <span className="article-info-skeleton-rich-chip-second block bg-muted" />
              <span className="article-info-skeleton-rich-chip-third block bg-muted" />
            </span>
            <span className="block h-47 w-full bg-muted md:h-58" />
          </>
        )}
      </div>
    )
  }
  if (destinationState === 'error') {
    return (
      <section className="article-info-error-text flex flex-wrap items-center gap-x-4 gap-y-2 border border-border bg-card px-4 py-3.5">
        <p className="article-info-error-copy">
          <span className="font-mono text-destructive">!</span>{' '}
          公開先を読み込めないので、記事の情報を出せません。
        </p>
        <Button
          className="article-info-error-retry-mobile md:article-info-error-retry-desktop"
          onClick={onRetryDestinations}
          type="button"
          variant="outline"
        >
          もう一度読み込む
        </Button>
      </section>
    )
  }
  if (article.exportDestinationId !== undefined && !destination) {
    return (
      <section className="article-info-text-small border border-border bg-card px-3.5 py-3 leading-relaxed">
        <p>
          <span className="font-mono text-destructive">!</span>{' '}
          この記事の公開先が設定にないので、記事の情報を出せません。
        </p>
        <button
          className="mt-1 text-muted-foreground-strong underline underline-offset-3"
          onClick={onOpenPublish}
          type="button"
        >
          公開の画面で公開先を選び直す
        </button>
      </section>
    )
  }
  if (!destination || destination.frontmatter_fields.length === 0) return null
  if (parsed.isErr()) {
    return (
      <section className="article-info-text-small border border-border bg-card px-3.5 py-3 leading-relaxed">
        <p>
          <span className="font-mono text-destructive">!</span> 保存されている
          YAML を読めないので、ここでは直せません。
        </p>
        <button
          className="mt-1 text-muted-foreground-strong underline underline-offset-3"
          onClick={onOpenPublish}
          type="button"
        >
          公開の画面で YAML を直す
        </button>
      </section>
    )
  }

  const countByType = new Map<FrontmatterFieldType, number>()
  for (const field of fields)
    countByType.set(field.type, (countByType.get(field.type) ?? 0) + 1)

  const openImageDialog = (field: FrontmatterField) => {
    setActiveImageField(field)
    loadImageList(field)
  }
  const closeImageDialog = () => {
    dialogImageRequest.current += 1
    setActiveImageField(undefined)
    setImageState(undefined)
  }
  const currentImageValue = activeImageField
    ? parsed.value[activeImageField.key]
    : undefined
  const currentFilename =
    typeof currentImageValue === 'string' ? currentImageValue : undefined

  return (
    <>
      <div className="flex flex-col gap-3.5">
        {fields.map((field) => (
          <ArticleInfoFieldView
            draft={draft}
            editing={editingKey === field.key}
            field={field}
            inputId={inputId}
            key={field.key}
            onDraftChange={updateDraft}
            onListBlur={() => {
              const currentValue = parsed.value[field.key]
              const items = Array.isArray(currentValue) ? currentValue : []
              const next = draftRef.current.trim()
              const current = listValues.current[field.key] ?? items
              if (
                next &&
                !current.includes(next) &&
                !saveList(field, [...current, next])
              ) {
                inputRef.current?.focus()
                return
              }
              setEditingKey(undefined)
            }}
            onListKeyDown={(event) => {
              if (event.key === 'Escape') {
                if (isCompositionKey(event)) return
                event.preventDefault()
                setEditingKey(undefined)
              } else if (event.key === 'Enter') {
                if (isCompositionKey(event)) return
                event.preventDefault()
                const currentValue = parsed.value[field.key]
                const items = Array.isArray(currentValue) ? currentValue : []
                const next = draftRef.current.trim()
                const current = listValues.current[field.key] ?? items
                if (
                  next &&
                  !current.includes(next) &&
                  !saveList(field, [...current, next])
                )
                  return
                updateDraft('')
              }
            }}
            onOpenImage={() => {
              openImageDialog(field)
            }}
            onRemoveListItem={(item) => {
              const currentValue = parsed.value[field.key]
              const items = Array.isArray(currentValue) ? currentValue : []
              const current = listValues.current[field.key] ?? items
              void saveList(
                field,
                current.filter((value) => value !== item),
              )
            }}
            onStartEdit={() => {
              const value = parsed.value[field.key]
              if (field.type === 'text') {
                startTextEdit(
                  field,
                  typeof value === 'string' ? value : undefined,
                )
              } else {
                initialDraft.current = ''
                updateDraft('')
                setEditingKey(field.key)
              }
            }}
            onTextBlur={() => {
              finishTextEdit(true)
            }}
            onTextKeyDown={(event) => {
              if (event.key === 'Escape') {
                if (isCompositionKey(event)) return
                event.preventDefault()
                finishTextEdit(false)
              } else if (event.key === 'Enter' && !event.shiftKey) {
                if (isCompositionKey(event)) return
                event.preventDefault()
                finishTextEdit(true)
              }
            }}
            preview={previewByKey[field.key]}
            repeated={(countByType.get(field.type) ?? 0) > 1}
            value={parsed.value[field.key]}
          />
        ))}
      </div>
      <ArticleInfoImageDialog
        open={activeImageField !== undefined}
        state={imageState}
        destination={destination}
        selectedFilename={currentFilename}
        onClose={closeImageDialog}
        onRetry={() => {
          if (activeImageField) loadImageList(activeImageField)
        }}
        onSelect={(image) => {
          if (!activeImageField) return
          if (saveValue(activeImageField, image.name)) {
            setPreviewByKey((current) => ({
              ...current,
              [activeImageField.key]: {
                kind: 'ready',
                filename: image.name,
                url: image.url,
              },
            }))
            closeImageDialog()
          }
        }}
        onClear={() => {
          if (activeImageField && saveValue(activeImageField, undefined))
            closeImageDialog()
        }}
      />
    </>
  )
}
