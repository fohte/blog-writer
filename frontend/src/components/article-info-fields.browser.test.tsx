import '#index.css'

import { err, ok } from 'neverthrow'
import { act, useRef, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'

import { saveFrontmatterField } from '#article/save-frontmatter-field'
import { ArticleInfoFields } from '#components/article-info-fields'
import type { ExportDestination } from '#lib/article-export-api'
import type { Article, SyncClientApi } from '#lib/sync-client'
import { SyncClientError } from '#lib/sync-client-errors'

type Field = ExportDestination['frontmatter_fields'][number]

const destination: ExportDestination = {
  id: 'sample-site',
  repository: 'example/site',
  base_branch: 'main',
  path_template: 'posts/{slug}.md',
  article_url_template: null,
  format: 'markdown',
  frontmatter_template: 'title: {{ title }}',
  frontmatter_fields: [
    { key: 'sample-summary', label: 'Summary', type: 'text' },
    { key: 'sample-labels', label: 'Labels', type: 'list' },
    { key: 'sample-image', label: 'Cover', type: 'image' },
  ],
}

const otherDestination: ExportDestination = {
  ...destination,
  id: 'sample-other-site',
  repository: 'example/other-site',
}

let host: HTMLDivElement | undefined
let root: Root | undefined
let articleState: Article
let replaceHarnessArticle: ((article: Article) => void) | undefined
let updates: Array<{
  destinationId: string
  field: Field
  value: string | string[] | undefined
}> = []
let saveSucceeds = true
let requests: string[] = []

function renderInfo(
  frontmatter: string | undefined,
  includeDestination = true,
  availableDestinations: ExportDestination[] = [destination],
) {
  const article: Article = {
    id: 'sample-article',
    createdAt: 0,
    title: 'Sample article',
    ...(includeDestination ? { exportDestinationId: destination.id } : {}),
    ...(frontmatter === undefined ? {} : { exportFrontmatter: frontmatter }),
  }
  articleState = article
  host = document.createElement('div')
  document.body.append(host)
  const currentRoot = createRoot(host)
  root = currentRoot

  function Harness() {
    const [currentArticle, setCurrentArticle] = useState(article)
    const articleRef = useRef(currentArticle)
    articleRef.current = currentArticle
    replaceHarnessArticle = (nextArticle) => {
      articleState = nextArticle
      setCurrentArticle(nextArticle)
    }
    return (
      <ArticleInfoFields
        article={currentArticle}
        destinations={availableDestinations}
        destinationState="loaded"
        onOpenPublish={() => {}}
        onRetryDestinations={() => {}}
        onSaveField={(destinationId, field, value) => {
          const selectedDestination = availableDestinations.find(
            ({ id }) => id === destinationId,
          )
          if (!selectedDestination) return false
          const client: Pick<
            SyncClientApi,
            'listArticles' | 'updateArticleExportSettings'
          > = {
            listArticles: () => [articleRef.current],
            updateArticleExportSettings: (id, settings) => {
              if (id !== articleRef.current.id)
                return err(new SyncClientError('article not found', undefined))
              if (!saveSucceeds)
                return err(new SyncClientError('save failed', undefined))
              const updated = { ...articleRef.current }
              if ('exportDestinationId' in settings) {
                if (settings.exportDestinationId === undefined)
                  delete updated.exportDestinationId
                else updated.exportDestinationId = settings.exportDestinationId
              }
              if ('exportFrontmatter' in settings) {
                if (settings.exportFrontmatter === undefined)
                  delete updated.exportFrontmatter
                else updated.exportFrontmatter = settings.exportFrontmatter
              }
              articleRef.current = updated
              articleState = updated
              setCurrentArticle(updated)
              return ok(undefined)
            },
          }
          const result = saveFrontmatterField(
            client,
            article.id,
            selectedDestination,
            field,
            value,
          )
          if (result.isErr()) return false
          if (result.value === 'saved')
            updates.push({ destinationId, field, value })
          return true
        }}
      />
    )
  }

  act(() => {
    currentRoot.render(<Harness />)
  })
}

function readState() {
  return {
    frontmatter: articleState.exportFrontmatter,
    updates: [...updates],
  }
}

function updateHarnessArticle(article: Article): Promise<void> {
  if (!replaceHarnessArticle) throw new Error('Article harness is not mounted')
  replaceHarnessArticle(article)
  return Promise.resolve()
}

function readArticleSaveState() {
  return { article: articleState, updates }
}

function readSummaryInputState() {
  return {
    inputOpen:
      host !== undefined &&
      host.querySelector('textarea[aria-label="Summary"]') !== null,
    updates,
  }
}

function readEditingState() {
  const textInput = host?.querySelector<HTMLTextAreaElement>(
    'textarea[aria-label="Summary"]',
  )
  const listInput = host?.querySelector<HTMLInputElement>(
    'input[aria-label="Labels"]',
  )
  return {
    frontmatter: articleState.exportFrontmatter,
    textInput: textInput?.value,
    listInput: listInput?.value,
    updates,
  }
}

function readEditingAndDialogState() {
  return {
    ...readEditingState(),
    imageDialogOpen: document.querySelector('[role="dialog"]') !== null,
  }
}

function readImageListState() {
  return {
    frontmatter: articleState.exportFrontmatter,
    requests,
  }
}

function readSavedImageState() {
  const dialog = document.querySelector('[role="dialog"]')
  return {
    frontmatter: articleState.exportFrontmatter,
    updates,
    dialogText: dialog?.textContent.replace(/\s+/g, ' ').trim(),
  }
}

function readListRemovalState() {
  return {
    frontmatter: articleState.exportFrontmatter,
    editing:
      host !== undefined &&
      host.querySelector('input[aria-label="Labels"]') !== null,
    updates: updates.map(({ value }) => value),
  }
}

function readSelectedImageOutput() {
  return {
    frontmatter: articleState.exportFrontmatter,
    updates,
    previewUrl:
      host
        ?.querySelector<HTMLImageElement>('img[alt="sample-file.svg"]')
        ?.getAttribute('src') ?? null,
  }
}

async function perform(action: () => Promise<unknown>) {
  await act(async () => {
    await action()
  })
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  updates = []
  saveSucceeds = true
  requests = []
  replaceHarnessArticle = undefined
})

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = undefined
  host = undefined
  replaceHarnessArticle = undefined
  vi.unstubAllGlobals()
})

describe('ArticleInfoFields', () => {
  it('saves trimmed text when Enter confirms the edit', async () => {
    renderInfo('sample-summary: old\n')
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: 'old' })),
    )
    const input = page.getByRole('textbox', { name: 'Summary' })
    await perform(() => userEvent.fill(input, '  new value  '))
    await perform(() => userEvent.keyboard('{Enter}'))

    expect(readState()).toEqual({
      frontmatter: "sample-summary: 'new value'\n",
      updates: [
        {
          destinationId: 'sample-site',
          field: { key: 'sample-summary', label: 'Summary', type: 'text' },
          value: '  new value  ',
        },
      ],
    })
  })

  it('does not save a text value that is unchanged after trimming', async () => {
    renderInfo('sample-summary: old\n')
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: 'old' })),
    )
    await perform(() =>
      userEvent.fill(page.getByRole('textbox', { name: 'Summary' }), ' old '),
    )
    await perform(() => userEvent.keyboard('{Enter}'))

    expect(readState()).toEqual({
      frontmatter: 'sample-summary: old\n',
      updates: [],
    })
  })

  it('selects the first destination when saving the first field', async () => {
    renderInfo(undefined, false)
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: '+ Labels' })),
    )
    await perform(() =>
      userEvent.fill(page.getByRole('textbox', { name: 'Labels' }), 'new'),
    )
    await perform(() => userEvent.keyboard('{Enter}'))

    expect(readArticleSaveState()).toEqual({
      article: {
        id: 'sample-article',
        createdAt: 0,
        title: 'Sample article',
        exportDestinationId: 'sample-site',
        exportFrontmatter: "title: {{ title }}\nsample-labels:\n  - 'new'\n",
      },
      updates: [
        {
          destinationId: 'sample-site',
          field: { key: 'sample-labels', label: 'Labels', type: 'list' },
          value: ['new'],
        },
      ],
    })
  })

  it('discards edits on Escape and commits them when focus moves elsewhere', async () => {
    renderInfo('sample-summary: old\nsample-labels: [one]\n')
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: 'old' })),
    )
    await perform(() =>
      userEvent.fill(page.getByRole('textbox', { name: 'Summary' }), 'discard'),
    )
    await perform(() => userEvent.keyboard('{Escape}'))
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: 'old' })),
    )
    await perform(() =>
      userEvent.fill(page.getByRole('textbox', { name: 'Summary' }), 'saved'),
    )
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: '+ Labels' })),
    )

    expect(readState()).toEqual({
      frontmatter: "sample-summary: 'saved'\nsample-labels: [one]\n",
      updates: [
        {
          destinationId: 'sample-site',
          field: { key: 'sample-summary', label: 'Summary', type: 'text' },
          value: 'saved',
        },
      ],
    })
  })

  it('does not add a duplicate list value and saves a new value once', async () => {
    renderInfo("sample-labels:\n  - 'same'\n")
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: '+ Labels' })),
    )
    const input = page.getByRole('textbox', { name: 'Labels' })
    await perform(() => userEvent.fill(input, 'same'))
    await perform(() => userEvent.keyboard('{Enter}'))
    await perform(() => userEvent.fill(input, 'new'))
    await perform(() => userEvent.keyboard('{Enter}'))

    expect(readState()).toEqual({
      frontmatter: "sample-labels:\n  - 'same'\n  - 'new'\n",
      updates: [
        {
          destinationId: 'sample-site',
          field: { key: 'sample-labels', label: 'Labels', type: 'list' },
          value: ['same', 'new'],
        },
      ],
    })
  })

  it('keeps the editor open when saving fails', async () => {
    renderInfo('sample-summary: old\n')
    saveSucceeds = false
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: 'old' })),
    )
    const input = page.getByRole('textbox', { name: 'Summary' })
    await perform(() => userEvent.fill(input, 'new value'))
    await perform(() => userEvent.keyboard('{Enter}'))

    expect(readSummaryInputState()).toEqual({ inputOpen: true, updates: [] })
  })

  it('keeps a failed text draft when another field is clicked', async () => {
    renderInfo('sample-summary: old\n')
    saveSucceeds = false
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: 'old' })),
    )
    await perform(() =>
      userEvent.fill(page.getByRole('textbox', { name: 'Summary' }), 'draft'),
    )
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: '+ Labels' })),
    )

    expect(readEditingState()).toEqual({
      frontmatter: 'sample-summary: old\n',
      textInput: 'draft',
      listInput: undefined,
      updates: [],
    })
  })

  it('keeps a failed list draft when another field is clicked', async () => {
    renderInfo('sample-summary: old\n')
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: '+ Labels' })),
    )
    await perform(() =>
      userEvent.fill(page.getByRole('textbox', { name: 'Labels' }), 'draft'),
    )
    saveSucceeds = false
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: 'old' })),
    )

    expect(readEditingState()).toEqual({
      frontmatter: 'sample-summary: old\n',
      textInput: undefined,
      listInput: 'draft',
      updates: [],
    })
  })

  it('saves a text edit before opening the image chooser', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(() =>
        Promise.resolve(
          Response.json({ directory: 'sample/assets', images: [] }),
        ),
      ),
    )
    renderInfo('sample-summary: old\n')
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: 'old' })),
    )
    await perform(() =>
      userEvent.fill(page.getByRole('textbox', { name: 'Summary' }), 'updated'),
    )
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: '画像を選ぶ' })),
    )

    expect(readEditingAndDialogState()).toEqual({
      frontmatter: "sample-summary: 'updated'\n",
      textInput: undefined,
      listInput: undefined,
      updates: [
        {
          destinationId: 'sample-site',
          field: { key: 'sample-summary', label: 'Summary', type: 'text' },
          value: 'updated',
        },
      ],
      imageDialogOpen: true,
    })
  })

  it('keeps a failed text edit open when the image chooser is clicked', async () => {
    renderInfo('sample-summary: old\n')
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: 'old' })),
    )
    await perform(() =>
      userEvent.fill(page.getByRole('textbox', { name: 'Summary' }), 'draft'),
    )
    saveSucceeds = false
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: '画像を選ぶ' })),
    )

    expect(readEditingAndDialogState()).toEqual({
      frontmatter: 'sample-summary: old\n',
      textInput: 'draft',
      listInput: undefined,
      updates: [],
      imageDialogOpen: false,
    })
  })

  it('discards a text draft when the article destination changes', async () => {
    renderInfo('sample-summary: old\n', true, [destination, otherDestination])
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: 'old' })),
    )
    await perform(() =>
      userEvent.fill(page.getByRole('textbox', { name: 'Summary' }), 'draft'),
    )
    await perform(() =>
      updateHarnessArticle({
        ...articleState,
        exportDestinationId: otherDestination.id,
      }),
    )

    expect(readEditingState()).toEqual({
      frontmatter: 'sample-summary: old\n',
      textInput: undefined,
      listInput: undefined,
      updates: [],
    })
  })

  it('moves to another field after one click on its add button', async () => {
    renderInfo('sample-summary: old\n')
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: 'old' })),
    )
    await perform(() =>
      userEvent.fill(
        page.getByRole('textbox', { name: 'Summary' }),
        'one\ntwo\nthree\nfour',
      ),
    )
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: '+ Labels' })),
    )

    expect(readEditingState()).toEqual({
      frontmatter: 'sample-summary: "one\\ntwo\\nthree\\nfour"\n',
      textInput: undefined,
      listInput: '',
      updates: [
        {
          destinationId: 'sample-site',
          field: { key: 'sample-summary', label: 'Summary', type: 'text' },
          value: 'one\ntwo\nthree\nfour',
        },
      ],
    })
  })

  it('does not finish text editing when Enter confirms an IME composition', async () => {
    renderInfo('sample-summary: old\n')
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: 'old' })),
    )
    const input = page.getByRole('textbox', { name: 'Summary' })
    await perform(() => userEvent.fill(input, 'new value'))
    const nativeInput = host?.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Summary"]',
    )
    if (!nativeInput) throw new Error('Summary input not found')
    act(() => {
      nativeInput.dispatchEvent(
        new KeyboardEvent('keydown', {
          bubbles: true,
          cancelable: true,
          isComposing: true,
          key: 'Enter',
        }),
      )
    })

    expect(readSummaryInputState()).toEqual({ inputOpen: true, updates: [] })
  })

  it('refetches images when the chooser opens without refetching for text edits', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>((input) => {
        requests.push(
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url,
        )
        return Promise.resolve(
          Response.json({
            directory: 'sample/assets',
            images: [
              {
                name: 'sample-file.svg',
                url: 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg"/%3E',
              },
            ],
          }),
        )
      }),
    )
    renderInfo("sample-summary: old\nsample-image: 'sample-file.svg'\n")
    await perform(() =>
      vi.waitFor(() => {
        expect(requests.length).toEqual(1)
      }),
    )
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: 'old' })),
    )
    await perform(() =>
      userEvent.fill(page.getByRole('textbox', { name: 'Summary' }), 'new'),
    )
    await perform(() => userEvent.keyboard('{Enter}'))
    expect(requests.length).toEqual(1)
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: '画像を変える' })),
    )
    await perform(() =>
      vi.waitFor(() => {
        expect(
          document.querySelector(
            'button[aria-label="sample-file.svg、選択中"]',
          ) !== null,
        ).toEqual(true)
      }),
    )
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: '閉じる' })),
    )
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: '画像を変える' })),
    )
    await perform(() =>
      vi.waitFor(() => {
        expect(
          document.querySelector(
            'button[aria-label="sample-file.svg、選択中"]',
          ) !== null,
        ).toEqual(true)
      }),
    )

    expect(readImageListState()).toEqual({
      frontmatter: "sample-summary: 'new'\nsample-image: 'sample-file.svg'\n",
      requests: [
        '/api/export/sample-site/frontmatter-fields/sample-image/images',
        '/api/export/sample-site/frontmatter-fields/sample-image/images',
        '/api/export/sample-site/frontmatter-fields/sample-image/images',
        '/api/export/sample-site/frontmatter-fields/sample-image/images',
      ],
    })
  })

  it('saves the selected image filename without saving its URL', async () => {
    let imageRequestCount = 0
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(() => {
        imageRequestCount += 1
        return Promise.resolve(
          Response.json({
            directory: 'sample/assets',
            images: [
              {
                name: 'sample-file.svg',
                url: `data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg"/%3E#${imageRequestCount.toString()}`,
              },
            ],
          }),
        )
      }),
    )
    renderInfo('sample-summary: old\n')
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: '画像を選ぶ' })),
    )
    await perform(() =>
      vi.waitFor(() => {
        expect(
          document.querySelector('button[aria-label="sample-file.svg"]') !==
            null,
        ).toEqual(true)
      }),
    )
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: 'sample-file.svg' })),
    )
    await perform(() =>
      vi.waitFor(() => {
        expect(readSelectedImageOutput().previewUrl).toEqual(
          'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg"/%3E#2',
        )
      }),
    )

    expect(readSelectedImageOutput()).toEqual({
      frontmatter: "sample-summary: old\nsample-image: 'sample-file.svg'\n",
      updates: [
        {
          destinationId: 'sample-site',
          field: { key: 'sample-image', label: 'Cover', type: 'image' },
          value: 'sample-file.svg',
        },
      ],
      previewUrl:
        'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg"/%3E#2',
    })
  })

  it('closes the image chooser when the article destination changes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(() =>
        Promise.resolve(
          Response.json({
            directory: 'sample/assets',
            images: [
              {
                name: 'sample-file.svg',
                url: 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg"/%3E',
              },
            ],
          }),
        ),
      ),
    )
    const original = "sample-image: 'sample-file.svg'\n"
    renderInfo(original, true, [destination, otherDestination])
    await perform(() =>
      userEvent.click(
        page.getByRole('button', {
          name: /^画像を(?:変える|読み込んでいます)$/,
        }),
      ),
    )
    await perform(() =>
      vi.waitFor(() => {
        expect(
          document.querySelector(
            '[role="dialog"] button[aria-label="sample-file.svg、選択中"]',
          ) !== null,
        ).toEqual(true)
      }),
    )
    await perform(() =>
      updateHarnessArticle({
        ...articleState,
        exportDestinationId: otherDestination.id,
      }),
    )
    await perform(() =>
      vi.waitFor(() => {
        expect(document.querySelector('[role="dialog"]') === null).toEqual(true)
      }),
    )

    expect(readSavedImageState()).toEqual({
      frontmatter: original,
      updates: [],
      dialogText: undefined,
    })
  })

  it('keeps the refreshed preview when a closed chooser request later fails', async () => {
    let resolveChooserRequest: (response: Response) => void = () => {}
    const chooserResponse = new Promise<Response>((resolve) => {
      resolveChooserRequest = resolve
    })
    let imageRequestCount = 0
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(() => {
        imageRequestCount += 1
        if (imageRequestCount === 2) return chooserResponse
        const url =
          imageRequestCount === 1
            ? 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg"/%3E#initial'
            : 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg"/%3E#refreshed'
        return Promise.resolve(
          Response.json({
            directory: 'sample/assets',
            images: [{ name: 'sample-file.svg', url }],
          }),
        )
      }),
    )
    renderInfo("sample-image: 'sample-file.svg'\n")
    await perform(() =>
      vi.waitFor(() => {
        expect(imageRequestCount).toEqual(1)
      }),
    )
    await perform(() =>
      userEvent.click(
        page.getByRole('button', {
          name: /^画像を(?:変える|読み込んでいます)$/,
        }),
      ),
    )
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: '閉じる' })),
    )
    await perform(() =>
      vi.waitFor(() => {
        expect(readSelectedImageOutput().previewUrl).toEqual(
          'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg"/%3E#refreshed',
        )
      }),
    )
    await perform(() => {
      resolveChooserRequest(
        Response.json({ error: 'unavailable' }, { status: 500 }),
      )
      return Promise.resolve()
    })

    expect(readSelectedImageOutput()).toEqual({
      frontmatter: "sample-image: 'sample-file.svg'\n",
      updates: [],
      previewUrl:
        'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg"/%3E#refreshed',
    })
  })

  it('removes list items without closing the editor', async () => {
    renderInfo("sample-labels:\n  - 'first'\n  - 'second'\n")
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: 'first を編集' })),
    )
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: 'first を削除' })),
    )
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: 'second を削除' })),
    )

    expect(readListRemovalState()).toEqual({
      frontmatter: '',
      editing: true,
      updates: [['second'], []],
    })
  })

  it('removes an image field when images are cleared', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(() =>
        Promise.resolve(
          Response.json({
            directory: 'sample/assets',
            images: [
              {
                name: 'sample-file.svg',
                url: 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg"/%3E',
              },
            ],
          }),
        ),
      ),
    )
    renderInfo("sample-summary: old\nsample-image: 'sample-file.svg'\n")
    await perform(() =>
      userEvent.click(
        page.getByRole('button', {
          name: /^画像を(?:変える|読み込んでいます)$/,
        }),
      ),
    )
    await perform(() =>
      vi.waitFor(() => {
        expect(
          document.querySelector(
            'button[aria-label="sample-file.svg、選択中"]',
          ) !== null,
        ).toEqual(true)
      }),
    )
    await perform(() =>
      userEvent.click(page.getByRole('button', { name: '画像を使わない' })),
    )

    expect(readState()).toEqual({
      frontmatter: 'sample-summary: old\n',
      updates: [
        {
          destinationId: 'sample-site',
          field: { key: 'sample-image', label: 'Cover', type: 'image' },
          value: undefined,
        },
      ],
    })
  })

  it.each([
    [
      'the list request fails',
      'failed',
      '画像を選ぶ閉じる! 画像を読み込めませんでした。選んである画像: stored-file.svg (このまま使えます)もう一度読み込む',
    ],
    [
      'the saved image is missing from the list',
      'missing',
      '画像を選ぶ閉じるother-file画像を使わない',
    ],
    [
      'the folder is empty',
      'empty',
      '画像を選ぶ閉じる画像がまだありません。example/site の sample/assets に足すと、ここに出ます。',
    ],
  ] as const)(
    'keeps the saved filename when %s',
    async (_name, outcome, dialogText) => {
      vi.stubGlobal(
        'fetch',
        vi.fn<typeof fetch>(() =>
          Promise.resolve(
            outcome === 'failed'
              ? Response.json({ error: 'unavailable' }, { status: 500 })
              : Response.json({
                  directory: 'sample/assets',
                  images:
                    outcome === 'empty'
                      ? []
                      : [
                          {
                            name: 'other-file.svg',
                            url: 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg"/%3E',
                          },
                        ],
                }),
          ),
        ),
      )
      const original = "sample-image: 'stored-file.svg'\n"
      renderInfo(original)
      await perform(() =>
        userEvent.click(
          page.getByRole('button', {
            name: /^画像を(?:変える|読み込んでいます)$/,
          }),
        ),
      )
      await perform(() =>
        vi.waitFor(() => {
          expect(readSavedImageState().dialogText).toEqual(dialogText)
        }),
      )

      expect(readSavedImageState()).toEqual({
        frontmatter: original,
        updates: [],
        dialogText,
      })
    },
  )
})
