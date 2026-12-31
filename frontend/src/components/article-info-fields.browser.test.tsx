import '#index.css'

import { act, useRef, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'

import { updateFrontmatterField } from '#article/frontmatter-fields'
import { ArticleInfoFields } from '#components/article-info-fields'
import type { ExportDestination } from '#lib/article-export-api'
import type { Article } from '#lib/sync-client'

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

let host: HTMLDivElement | undefined
let root: Root | undefined
let articleState: Article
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
    return (
      <ArticleInfoFields
        article={currentArticle}
        destinations={[destination]}
        destinationState="loaded"
        onOpenPublish={() => {}}
        onRetryDestinations={() => {}}
        onSaveField={(destinationId, field, value) => {
          if (!saveSucceeds) return false
          const source =
            articleRef.current.exportFrontmatter ??
            destination.frontmatter_template
          const next = updateFrontmatterField(source, field, value)
          if (next.isErr()) return false
          if (next.value !== source) {
            updates.push({ destinationId, field, value })
            const updated = {
              ...articleRef.current,
              exportDestinationId: destinationId,
              exportFrontmatter: next.value,
            }
            articleRef.current = updated
            articleState = updated
            setCurrentArticle(updated)
          }
          return next.value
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

function readImageListState() {
  return {
    frontmatter: articleState.exportFrontmatter,
    requests,
  }
}

function readSavedImageState() {
  return {
    frontmatter: articleState.exportFrontmatter,
    updates,
    dialogText: document.body.textContent.includes('このまま使えます'),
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
})

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = undefined
  host = undefined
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

  it('refetches images every time the chooser opens and saves only the filename', async () => {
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
      frontmatter: "sample-summary: old\nsample-image: 'sample-file.svg'\n",
      requests: [
        '/api/export/sample-site/frontmatter-fields/sample-image/images',
        '/api/export/sample-site/frontmatter-fields/sample-image/images',
        '/api/export/sample-site/frontmatter-fields/sample-image/images',
      ],
    })
  })

  it.each([
    ['the list request fails', 'failed'],
    ['the saved image is missing from the list', 'missing'],
  ] as const)('keeps the saved filename when %s', async (_name, outcome) => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(() =>
        Promise.resolve(
          outcome === 'failed'
            ? Response.json({ error: 'unavailable' }, { status: 500 })
            : Response.json({ directory: 'sample/assets', images: [] }),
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
        expect(document.body.textContent.includes('このまま使えます')).toEqual(
          true,
        )
      }),
    )

    expect(readSavedImageState()).toEqual({
      frontmatter: original,
      updates: [],
      dialogText: true,
    })
  })
})
