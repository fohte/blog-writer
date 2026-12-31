import { Button } from '@fohte/ui/button'
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import {
  type FrontmatterFieldType,
  type FrontmatterFieldValue,
  readFrontmatterFields,
} from '#article/frontmatter-fields'
import { ArticleInfoFieldView } from '#components/article-info-field-view'
import {
  ArticleInfoImageDialog,
  type ArticleInfoImageListState,
} from '#components/article-info-image-dialog'
import { useArticleInfoImagePreviews } from '#components/use-article-info-image-previews'
import type { ExportDestination } from '#lib/article-export-api'
import { getFrontmatterFieldImages } from '#lib/article-export-api'
import { isCompositionKey } from '#lib/is-composition-key'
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
  ) => boolean
}

const fieldOrder: Record<FrontmatterFieldType, number> = {
  text: 0,
  list: 1,
  image: 2,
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
  const imageTargets = useMemo(
    () =>
      parsed.match(
        (values) =>
          fields.flatMap((field) => {
            const value = values[field.key]
            return field.type === 'image' &&
              typeof value === 'string' &&
              value !== ''
              ? [{ key: field.key, filename: value }]
              : []
          }),
        () => [],
      ),
    [fields, parsed],
  )
  const imagePreviews = useArticleInfoImagePreviews(
    destination?.id,
    imageTargets,
  )
  const [editingKey, setEditingKey] = useState<string>()
  const [draft, setDraft] = useState('')
  const draftRef = useRef('')
  const initialDraft = useRef('')
  const listValues = useRef<Record<string, string[]>>({})
  const inputRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const [activeImageField, setActiveImageField] = useState<FrontmatterField>()
  const [activeImageDestinationId, setActiveImageDestinationId] =
    useState<string>()
  const [imageState, setImageState] = useState<ArticleInfoImageListState>()
  const dialogImageRequest = useRef(0)
  const destinationIdRef = useRef(destination?.id)
  const previousDestinationId = useRef(destination?.id)
  const inputId = useId()

  destinationIdRef.current = destination?.id

  useEffect(() => {
    const field = fields.find(({ key }) => key === editingKey)
    if (field?.type === 'text') textareaRef.current?.focus()
    else if (field?.type === 'list') inputRef.current?.focus()
  }, [editingKey, fields])

  useLayoutEffect(() => {
    if (editingKey === undefined) return
    const field = fields.find(({ key }) => key === editingKey)
    if (field?.type !== 'text' || textareaRef.current === null) return
    textareaRef.current.style.height = 'auto'
    textareaRef.current.style.height = `${textareaRef.current.scrollHeight.toString()}px`
  }, [draft, editingKey, fields])

  const updateDraft = (value: string) => {
    draftRef.current = value
    setDraft(value)
  }

  const saveValue = (
    field: FrontmatterField,
    value: FrontmatterFieldValue,
    destinationId = destination?.id,
  ) =>
    destination && destination.id === destinationId
      ? onSaveField(destinationId, field, value)
      : false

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
      return true
    }
    const nextValue = draftRef.current
    const valueChanged = nextValue.trim() !== initialDraft.current.trim()
    if (save && valueChanged && !saveValue(field, nextValue)) {
      if (field.type === 'text') textareaRef.current?.focus()
      else inputRef.current?.focus()
      return false
    }
    setEditingKey(undefined)
    return true
  }

  const currentListItems = (field: FrontmatterField) => {
    const value = parsed.isOk() ? parsed.value[field.key] : undefined
    return listValues.current[field.key] ?? (Array.isArray(value) ? value : [])
  }

  const commitDraftListItem = (field: FrontmatterField) => {
    const next = draftRef.current.trim()
    const current = currentListItems(field)
    if (next !== '' && !current.includes(next)) {
      if (!saveList(field, [...current, next])) {
        inputRef.current?.focus()
        return false
      }
    }
    updateDraft('')
    return true
  }

  const finishCurrentEdit = (save: boolean) => {
    const field = fields.find(({ key }) => key === editingKey)
    if (field?.type === 'text') return finishTextEdit(save)
    if (field?.type === 'list') {
      if (save && !commitDraftListItem(field)) return false
      if (!save) updateDraft('')
      setEditingKey(undefined)
    }
    return true
  }

  const loadImageList = (field: FrontmatterField) => {
    if (!destination) return
    const destinationId = destination.id
    const selectedValue = parsed.isOk() ? parsed.value[field.key] : undefined
    const filename =
      typeof selectedValue === 'string' ? selectedValue : undefined
    const request = dialogImageRequest.current + 1
    dialogImageRequest.current = request
    setImageState({ kind: 'loading' })
    imagePreviews.setLoading(field.key, filename)
    void getFrontmatterFieldImages(fetch, destinationId, field.key).match(
      (result) => {
        if (
          dialogImageRequest.current !== request ||
          destinationIdRef.current !== destinationId
        )
          return
        setImageState({ kind: 'loaded', result })
      },
      (error) => {
        if (
          dialogImageRequest.current !== request ||
          destinationIdRef.current !== destinationId
        )
          return
        console.warn('Frontmatter field image chooser request failed', error)
        imagePreviews.setError(field.key, filename)
        setImageState({ kind: 'error' })
      },
    )
  }

  useEffect(() => {
    listValues.current = {}
  }, [destination?.id, source])

  useEffect(() => {
    if (previousDestinationId.current === destination?.id) return
    previousDestinationId.current = destination?.id
    dialogImageRequest.current += 1
    setActiveImageField(undefined)
    setActiveImageDestinationId(undefined)
    setImageState(undefined)
    setEditingKey(undefined)
    draftRef.current = ''
    setDraft('')
  }, [destination?.id])

  if (destinationState === 'disabled') return null

  if (destinationState === 'loading') {
    return (
      <div
        aria-label="記事の情報を読み込んでいます"
        aria-busy="true"
        className="mt-1.5 flex flex-col gap-3.5 md:mt-3.5"
        role="status"
      >
        {article.exportFrontmatter === undefined ? (
          <>
            <span className="article-info-skeleton-empty-label block bg-article-info-skeleton" />
            <span className="flex gap-1.5">
              <span className="article-info-skeleton-empty-chip block bg-article-info-skeleton" />
            </span>
            <span className="article-info-skeleton-empty-image block w-full bg-article-info-skeleton" />
          </>
        ) : (
          <>
            <span className="article-info-skeleton-rich-text">
              <span className="article-info-skeleton-rich-text-line block w-full bg-article-info-skeleton" />
              <span className="article-info-skeleton-rich-text-line block w-full bg-article-info-skeleton" />
              <span className="article-info-skeleton-rich-text-line-short block bg-article-info-skeleton" />
            </span>
            <span className="flex gap-1.5">
              <span className="article-info-skeleton-rich-chip-first block bg-article-info-skeleton" />
              <span className="article-info-skeleton-rich-chip-second block bg-article-info-skeleton" />
              <span className="article-info-skeleton-rich-chip-third block bg-article-info-skeleton" />
            </span>
            <span className="article-info-skeleton-rich-image block w-full bg-article-info-skeleton" />
          </>
        )}
      </div>
    )
  }
  if (destinationState === 'error') {
    return (
      <section className="article-info-error-text mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-2 border border-border bg-card px-4 py-3.5 md:mt-3.5">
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
      <section className="article-info-error-text mt-1.5 border border-border bg-card px-4 py-3.5 md:mt-3.5">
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
      <section className="article-info-error-text mt-1.5 border border-border bg-card px-4 py-3.5 md:mt-3.5">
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
  const showMetadataLabels =
    (countByType.get('text') ?? 0) > 1 || (countByType.get('list') ?? 0) > 1

  const openImageDialog = (field: FrontmatterField) => {
    setActiveImageField(field)
    setActiveImageDestinationId(destination.id)
    loadImageList(field)
  }
  const closeImageDialog = () => {
    if (
      activeImageField !== undefined &&
      activeImageDestinationId === destination.id
    )
      imagePreviews.refresh(activeImageField.key)
    dialogImageRequest.current += 1
    setActiveImageField(undefined)
    setActiveImageDestinationId(undefined)
    setImageState(undefined)
  }
  const currentImageValue = activeImageField
    ? parsed.value[activeImageField.key]
    : undefined
  const currentFilename =
    typeof currentImageValue === 'string' ? currentImageValue : undefined

  return (
    <>
      <div className="mt-1.5 flex flex-col gap-3.5 md:mt-3.5">
        {fields.map((field) => (
          <ArticleInfoFieldView
            draft={draft}
            editing={editingKey === field.key}
            field={field}
            inputId={inputId}
            key={field.key}
            onDraftChange={updateDraft}
            onListBlur={() => {
              if (!commitDraftListItem(field)) return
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
                commitDraftListItem(field)
              }
            }}
            onOpenImage={() => {
              if (editingKey !== undefined && !finishCurrentEdit(true)) return
              openImageDialog(field)
            }}
            onRemoveListItem={(item) => {
              const current = currentListItems(field)
              const saved = saveList(
                field,
                current.filter((value) => value !== item),
              )
              if (saved) inputRef.current?.focus()
            }}
            onStartEdit={() => {
              if (editingKey !== undefined && !finishCurrentEdit(true)) return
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
            preview={imagePreviews.previewByKey[field.key]}
            repeated={
              field.type === 'image'
                ? (countByType.get('image') ?? 0) > 1
                : showMetadataLabels
            }
            value={parsed.value[field.key]}
          />
        ))}
      </div>
      <ArticleInfoImageDialog
        open={
          activeImageField !== undefined &&
          activeImageDestinationId === destination.id
        }
        state={imageState}
        destination={destination}
        selectedFilename={currentFilename}
        onClose={closeImageDialog}
        onRetry={() => {
          if (activeImageField) loadImageList(activeImageField)
        }}
        onSelect={(image) => {
          if (!activeImageField) return
          if (
            activeImageDestinationId !== undefined &&
            saveValue(activeImageField, image.name, activeImageDestinationId)
          ) {
            closeImageDialog()
          }
        }}
        onClear={() => {
          if (
            activeImageField &&
            activeImageDestinationId !== undefined &&
            saveValue(activeImageField, undefined, activeImageDestinationId)
          )
            closeImageDialog()
        }}
      />
    </>
  )
}
