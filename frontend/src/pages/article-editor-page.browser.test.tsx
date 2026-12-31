import '#index.css'

import { ok, okAsync } from 'neverthrow'
import { act, useRef, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import * as Y from 'yjs'

import { setBody } from '#article/index'
import { ArticlePublishContainer } from '#components/article-publish-container'
import type { ArticlePulls } from '#hooks/use-article-pulls'
import type { ExportDestination } from '#lib/article-export-api'
import type { Article, SyncClientApi } from '#lib/sync-client'
import { ArticleEditorPage } from '#pages/article-editor-page'

const initialArticle: Article = {
  id: 'slug-editor-flow',
  createdAt: Date.UTC(2026, 0, 15),
  title: 'A starting headline',
  exportDestinationId: 'writing-room',
}

const destination: ExportDestination = {
  id: 'writing-room',
  repository: 'author/writing-room',
  base_branch: 'main',
  path_template: 'articles/{slug}.md',
  article_url_template: null,
  format: 'markdown',
  frontmatter_template: 'title: {{ title }}',
  frontmatter_fields: [],
}

const articlePulls: ArticlePulls = {
  read: () => undefined,
  reload: () => {},
}

let host: HTMLDivElement
let root: Root
let doc: Y.Doc
let settingsUpdates: Array<
  Parameters<SyncClientApi['updateArticleExportSettings']>[1]
>

async function renderEditorAndPublish() {
  function Harness() {
    const [article, setArticle] = useState(initialArticle)
    const articleRef = useRef(article)
    const [publishActive, setPublishActive] = useState(false)
    const [client] = useState<SyncClientApi>(() => ({
      start: () => okAsync(undefined),
      getArticleIndexState: () => 'synced',
      openDocument: () => ok(doc),
      createArticle: () => ok(articleRef.current),
      duplicateArticle: () => ok(articleRef.current),
      trashArticle: () => ok(undefined),
      restoreArticle: () => ok(undefined),
      updateArticleTitle: (id, title) => {
        if (id === articleRef.current.id) {
          const nextArticle = { ...articleRef.current, title }
          articleRef.current = nextArticle
          setArticle(nextArticle)
        }
        return ok(undefined)
      },
      updateArticleExportSettings: (id, settings) => {
        settingsUpdates.push(settings)
        if (id === articleRef.current.id) {
          const nextArticle = { ...articleRef.current }
          if ('exportDestinationId' in settings) {
            if (settings.exportDestinationId === undefined)
              delete nextArticle.exportDestinationId
            else nextArticle.exportDestinationId = settings.exportDestinationId
          }
          if ('exportSlug' in settings) {
            if (settings.exportSlug === undefined) delete nextArticle.exportSlug
            else nextArticle.exportSlug = settings.exportSlug
          }
          if ('exportFrontmatter' in settings) {
            if (settings.exportFrontmatter === undefined)
              delete nextArticle.exportFrontmatter
            else nextArticle.exportFrontmatter = settings.exportFrontmatter
          }
          articleRef.current = nextArticle
          setArticle(nextArticle)
        }
        return ok(undefined)
      },
      listArticles: () => [articleRef.current],
      getArticleSummary: () => undefined,
      getStatus: () => 'synced',
      getSyncedAt: () => undefined,
      getError: () => undefined,
      requiresAuthentication: () => false,
      subscribe: () => () => {},
      destroy: () => {},
    }))

    return (
      <ArticleEditorPage
        article={article}
        client={client}
        publish={{
          active: publishActive,
          available: true,
          onClose: () => {
            setPublishActive(false)
          },
          onOpen: () => {
            setPublishActive(true)
          },
          screen: ({ doc: articleDoc }) => (
            <ArticlePublishContainer
              article={article}
              articlePulls={articlePulls}
              client={client}
              destinations={[destination]}
              doc={articleDoc}
            />
          ),
        }}
        onBack={() => {}}
        onLoginAgain={() => {}}
        requiresAuthentication={false}
      />
    )
  }

  await act(async () => {
    root.render(<Harness />)
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 0)
    })
  })
}

function readPublishedSlug() {
  return document
    .querySelector('button[aria-label="slug を変更"]')
    ?.parentElement?.querySelector('span')?.textContent
}

function readEditorPublishOutput() {
  return {
    title: host.querySelector<HTMLInputElement>('input[aria-label="タイトル"]')
      ?.value,
    publishSlug: readPublishedSlug(),
    settingsUpdates,
  }
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  await page.viewport(1280, 800)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  doc = new Y.Doc()
  setBody(doc, 'An article body.\n')
  settingsUpdates = []
})

afterEach(() => {
  act(() => {
    root.unmount()
  })
  host.remove()
  doc.destroy()
  vi.unstubAllGlobals()
})

describe('ArticleEditorPage slug', () => {
  it('shows the editor slug in publishing and keeps it after a title change', async () => {
    await renderEditorAndPublish()
    await vi.waitFor(() => {
      if (host.querySelector('button[aria-label="slug を変更"]') === null)
        throw new Error('Waiting for the slug field')
    })
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: 'slug を変更' }))
      await userEvent.fill(
        page.getByRole('textbox', { name: 'slug' }),
        'early-notes',
      )
      await userEvent.keyboard('{Enter}')
      await userEvent.fill(
        page.getByRole('textbox', { name: 'タイトル' }),
        'A revised headline',
      )
    })
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: '公開' }))
    })
    await vi.waitFor(() => {
      if (readPublishedSlug() !== 'early-notes')
        throw new Error('Waiting for the publishing slug')
    })

    expect(readEditorPublishOutput()).toEqual({
      title: 'A revised headline',
      publishSlug: 'early-notes',
      settingsUpdates: [{ exportSlug: 'early-notes' }],
    })
  })
})
