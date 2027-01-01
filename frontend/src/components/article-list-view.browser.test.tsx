import { act, type ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ArticleListView } from '#components/article-list-view'
import type { Article, ArticleSummary } from '#lib/sync-client'

const firstArticle: Article = {
  id: 'first',
  title: 'First',
  createdAt: Date.UTC(2026, 0, 15, 9),
}
const secondArticle: Article = {
  id: 'second',
  title: 'Second',
  createdAt: Date.UTC(2026, 0, 16, 9),
}
const trashedArticle: Article = {
  id: 'trashed',
  title: 'Trashed',
  createdAt: Date.UTC(2026, 0, 17, 9),
  trashedAt: Date.UTC(2026, 0, 18, 9),
}

let host: HTMLDivElement
let root: Root

function renderList(
  props: Partial<ComponentProps<typeof ArticleListView>> &
    Pick<ComponentProps<typeof ArticleListView>, 'articles'>,
) {
  act(() => {
    root.render(
      <ArticleListView
        bodySearch={{ status: 'done', articleIds: [] }}
        canCreate
        offline={false}
        isArticleOnDevice={() => true}
        onCreateArticle={() => {}}
        onDuplicateArticle={() => {}}
        onLoginAgain={() => {}}
        onOpenArticle={() => {}}
        onRestoreArticle={() => {}}
        onRetryBodySearch={() => {}}
        onSearchQueryChange={() => {}}
        onSortOrderChange={() => {}}
        onTrashArticle={() => {}}
        readArticleBody={() => ''}
        readArticlePull={() => undefined}
        readArticleSummary={() => undefined}
        requiresAuthentication={false}
        searchQuery=""
        sortOrder="edited"
        statuses={{}}
        {...props}
      />,
    )
  })
}

function readRows() {
  return [...host.querySelectorAll('main li')].map((row) => row.textContent)
}

function readProgress() {
  return [...host.querySelectorAll('main > p')].map((line) => line.textContent)
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => {
    root.unmount()
  })
  host.remove()
  vi.unstubAllGlobals()
})

describe('article list summaries', () => {
  it.each<[string, ArticleSummary | undefined, string]>([
    [
      'active memos',
      { memoCount: 7, bodyIsEmpty: false, proposalCount: 0 },
      'メモ 7',
    ],
    [
      'a missing body',
      { memoCount: 0, bodyIsEmpty: true, proposalCount: 0 },
      '本文なし',
    ],
    [
      'both',
      { memoCount: 3, bodyIsEmpty: true, proposalCount: 0 },
      'メモ 3 · 本文なし',
    ],
    [
      'pending suggestions before the active memo count',
      { memoCount: 7, bodyIsEmpty: false, proposalCount: 5 },
      '提案 5メモ 7',
    ],
    ['neither', { memoCount: 0, bodyIsEmpty: false, proposalCount: 0 }, ''],
    ['content that has not loaded yet', undefined, ''],
  ])('labels a row with %s', (_name, summary, label) => {
    renderList({
      articles: [firstArticle],
      readArticleSummary: () => summary,
    })

    expect(readRows()).toEqual([`First${label}作成 2026-01-15⋯`])
  })
})

describe('article list pull request state', () => {
  it('shows a running publication before the pull request list loads', () => {
    renderList({
      articles: [
        {
          ...firstArticle,
          exportDestinationId: 'sample-site',
          publication: {
            destination_id: 'sample-site',
            pull_number: 14,
            pull_url: 'https://github.com/example/site/pull/14',
            slug: 'sample-entry',
            date_to_apply: '2032-04-09T05:16:00+09:00',
            path: 'posts/2032-04-09-sample-entry.md',
            article_paths: ['posts/2032-04-09-sample-entry.md'],
            is_update: false,
            source_sha: 'fictional-source-sha',
            desired_content_sha256: 'fictional-content-sha256',
            started_at: Date.UTC(2032, 3, 9, 5, 16),
            confirmed_commit: null,
            status: 'running',
            stage: 'ci_wait',
            checks_done: 2,
            checks_total: 4,
            waiting_for_generated_commits: false,
            failure: null,
          },
        },
      ],
    })

    expect(readRows()).toEqual(['First◐ 公開中作成 2026-01-15⋯'])
  })

  it('labels a row with the pull request of its saved destination', () => {
    renderList({
      articles: [
        { ...firstArticle, exportDestinationId: 'sample-site' },
        secondArticle,
      ],
      readArticlePull: (destinationId, articleId) =>
        destinationId === 'sample-site'
          ? {
              article_id: articleId,
              number: 14,
              state: 'open',
              url: 'https://github.com/example/site/pull/14',
              published: false,
            }
          : undefined,
    })

    expect(readRows()).toEqual([
      'Second作成 2026-01-16⋯',
      'FirstPR #14 open作成 2026-01-15⋯',
    ])
  })

  it('shows published status instead of a stale open pull request number', () => {
    renderList({
      articles: [
        {
          ...firstArticle,
          exportDestinationId: 'sample-site',
          publication: {
            destination_id: 'sample-site',
            pull_number: 14,
            pull_url: 'https://github.com/example/site/pull/14',
            slug: 'sample-entry',
            date_to_apply: '2032-04-09T05:16:00+09:00',
            path: 'posts/2032-04-09-sample-entry.md',
            article_paths: ['posts/2032-04-09-sample-entry.md'],
            is_update: false,
            source_sha: 'fictional-source-sha',
            desired_content_sha256: 'fictional-content-sha256',
            started_at: Date.UTC(2032, 3, 9, 5, 16),
            confirmed_commit: null,
            status: 'published',
            stage: 'merge',
            checks_done: 4,
            checks_total: 4,
            waiting_for_generated_commits: false,
            failure: null,
          },
        },
      ],
      readArticlePull: () => ({
        article_id: 'first',
        number: 14,
        state: 'open',
        url: 'https://github.com/example/site/pull/14',
        published: false,
      }),
      readArticleSummary: (_id, slugLocked) => ({
        memoCount: 0,
        bodyIsEmpty: false,
        proposalCount: slugLocked === true ? 1 : 2,
      }),
    })

    expect(readRows()).toEqual(['First提案 1公開済み作成 2026-01-15⋯'])
  })
})

describe('article list sync progress', () => {
  it.each<[string, Parameters<typeof renderList>[0], string[]]>([
    [
      'counts synced articles while others are syncing',
      {
        articles: [firstArticle, secondArticle],
        statuses: { first: 'synced', second: 'syncing' },
      },
      ['◐ 全記事を同期中 1 / 2 · 開ける記事から使えます'],
    ],
    [
      'leaves trashed articles out of the count',
      {
        articles: [firstArticle, secondArticle, trashedArticle],
        statuses: { first: 'synced', second: 'syncing', trashed: 'synced' },
      },
      ['◐ 全記事を同期中 1 / 2 · 開ける記事から使えます'],
    ],
    [
      'hides once nothing is syncing',
      {
        articles: [firstArticle, secondArticle],
        statuses: { first: 'synced', second: 'unsynced' },
      },
      [],
    ],
    [
      'hides when only a trashed article is syncing',
      {
        articles: [firstArticle, trashedArticle],
        statuses: { first: 'synced', trashed: 'syncing' },
      },
      [],
    ],
    [
      'hides while offline',
      {
        articles: [firstArticle],
        offline: true,
        statuses: { first: 'syncing' },
      },
      [],
    ],
  ])('%s', (_name, props, expected) => {
    renderList(props)

    expect(readProgress()).toEqual(expected)
  })
})

describe('article list search', () => {
  // The result area in reading order, then the count under the list.
  const readResults = () =>
    [
      ...host.querySelectorAll('main > p, main h2, main h2 ~ *, main li'),
      // `main > div > span` also matches the sort label, so keep only the count.
      ...[...host.querySelectorAll('main > div > span')].filter((element) =>
        element.textContent.endsWith(' 件'),
      ),
    ].map((element) => element.textContent)

  const firstRow = 'First作成 2026-01-15⋯'
  const secondRow = 'Second作成 2026-01-16⋯'
  const offlineNote = 'オフラインのため、この端末で開いた記事だけを探しました。'
  const noMatch = '一致する記事はありません'

  it.each<[string, Partial<Parameters<typeof renderList>[0]>, string[]]>([
    [
      'adds the body matches the server found below the title matches',
      {
        searchQuery: 'first',
        bodySearch: { status: 'done', articleIds: ['first', 'second'] },
      },
      [firstRow, '本文に一致', secondRow, '2 件'],
    ],
    [
      'leaves out the body section without a body match',
      { searchQuery: 'first' },
      [firstRow, '1 件'],
    ],
    [
      'reports no match once the server found nothing',
      { searchQuery: 'absent' },
      [noMatch, '0 件'],
    ],
    [
      'ignores found articles that are trashed or not in the index',
      {
        searchQuery: 'absent',
        bodySearch: { status: 'done', articleIds: ['trashed', 'unknown'] },
      },
      [noMatch, '0 件'],
    ],
    [
      'does not report no match while searching',
      { searchQuery: 'absent', bodySearch: { status: 'searching' } },
      ['本文に一致', '◐ 検索中…', '0 件'],
    ],
    [
      'does not report no match after a failure',
      { searchQuery: 'absent', bodySearch: { status: 'failed' } },
      ['本文に一致', '! 本文を検索できませんでした。', 'もう一度検索', '0 件'],
    ],
    [
      'says offline that only this device was searched, even without a match',
      { searchQuery: 'absent', offline: true },
      [noMatch, '本文に一致', offlineNote, '0 件'],
    ],
    [
      'searches the bodies on this device while offline',
      {
        searchQuery: 'compost',
        offline: true,
        readArticleBody: (id) => (id === 'second' ? 'Compost.' : ''),
      },
      ['本文に一致', offlineNote, secondRow, '1 件'],
    ],
    [
      'marks a title match that is not on this device while offline',
      {
        searchQuery: 'second',
        offline: true,
        isArticleOnDevice: () => false,
      },
      ['Second開けません作成 2026-01-16⋯', '本文に一致', offlineNote, '1 件'],
    ],
  ])('%s', (_name, props, expected) => {
    renderList({
      articles: [firstArticle, secondArticle, trashedArticle],
      ...props,
    })

    expect(readResults()).toEqual(expected)
  })

  it('searches again from the failure line', () => {
    const onRetryBodySearch = vi.fn<() => void>()
    renderList({
      articles: [firstArticle],
      searchQuery: 'absent',
      bodySearch: { status: 'failed' },
      onRetryBodySearch,
    })

    act(() => {
      const retry = host.querySelector('[role="alert"]')?.nextElementSibling
      if (retry instanceof HTMLButtonElement) retry.click()
    })

    expect(onRetryBodySearch.mock.calls.length).toEqual(1)
  })
})

describe('article list duplication', () => {
  it('replaces the counts with a progress label on the row being copied', () => {
    renderList({
      articles: [firstArticle, secondArticle],
      duplicatingIds: ['first'],
      readArticleSummary: () => ({
        memoCount: 3,
        bodyIsEmpty: true,
        proposalCount: 5,
      }),
    })

    expect(readRows()).toEqual([
      'Second提案 5メモ 3 · 本文なし作成 2026-01-16⋯',
      'First◐ 複製中作成 2026-01-15⋯',
    ])
  })

  it('reports a failed copy and retries it', () => {
    const onDuplicateArticle = vi.fn<(id: string) => void>()
    renderList({
      articles: [firstArticle],
      duplicateFailure: { id: 'first', title: 'First' },
      onDuplicateArticle,
    })
    const alert = host.querySelector('[role="alert"]')
    const retry = alert?.nextElementSibling
    act(() => {
      if (retry instanceof HTMLButtonElement) retry.click()
    })

    const readResult = () => ({
      alert: alert?.textContent,
      retry: retry?.textContent,
      calls: onDuplicateArticle.mock.calls,
    })
    expect(readResult()).toEqual({
      alert: '! 「First」を複製できませんでした。',
      retry: 'もう一度複製する',
      calls: [['first']],
    })
  })
})

describe('article list while offline', () => {
  it.each<[string, boolean, string[]]>([
    [
      'marks the articles that are not on this device',
      true,
      [
        'Third開けません作成 2026-01-17⋯',
        'Second公開済み外部で変更あり開けません作成 2026-01-16⋯',
        'First提案 5メモ 3 · 本文なし未同期作成 2026-01-15⋯',
      ],
    ],
    [
      'shows every row as usual once back online',
      false,
      [
        'Third提案 5メモ 3 · 本文なし同期中作成 2026-01-17⋯',
        'Second提案 5メモ 3 · 本文なし公開済み外部で変更あり作成 2026-01-16⋯',
        'First提案 5メモ 3 · 本文なし未同期作成 2026-01-15⋯',
      ],
    ],
  ])('%s', (_name, offline, expected) => {
    renderList({
      articles: [
        firstArticle,
        {
          ...secondArticle,
          exportDestinationId: 'sample-site',
          syncFileStatus: 'external_changed',
        },
        {
          id: 'third',
          title: 'Third',
          createdAt: Date.UTC(2026, 0, 17, 9),
        },
      ],
      offline,
      isArticleOnDevice: (id) => id === 'first',
      statuses: { first: 'unsynced', second: 'unsynced', third: 'syncing' },
      readArticleSummary: () => ({
        memoCount: 3,
        bodyIsEmpty: true,
        proposalCount: 5,
      }),
      readArticlePull: (destinationId, articleId) =>
        destinationId === 'sample-site'
          ? {
              article_id: articleId,
              number: 14,
              state: 'merged',
              url: 'https://github.com/example/site/pull/14',
              published: true,
            }
          : undefined,
    })

    expect(readRows()).toEqual(expected)
  })

  it('opens and duplicates nothing from an unavailable row, but still trashes it', () => {
    const onOpenArticle = vi.fn<(id: string) => void>()
    const onDuplicateArticle = vi.fn<(id: string) => void>()
    const onTrashArticle = vi.fn<(id: string) => void>()
    renderList({
      articles: [firstArticle],
      offline: true,
      isArticleOnDevice: () => false,
      onOpenArticle,
      onDuplicateArticle,
      onTrashArticle,
    })
    const click = (element: Element | null | undefined) => {
      act(() => {
        if (element instanceof HTMLElement) element.click()
      })
    }
    const title = host.querySelector('main li button')
    const readItems = () => [...document.querySelectorAll('[role="menuitem"]')]
    if (title instanceof HTMLElement) title.focus()
    const titleFocused = document.activeElement === title
    click(title)
    click(host.querySelector('[aria-label="記事の操作"]'))
    const disabledItems = readItems().map((item) => [
      item.textContent,
      item.getAttribute('aria-disabled'),
    ])
    click(readItems()[0])
    click(readItems()[1])

    const readResult = () => ({
      titleFocused,
      titleDisabled: title?.getAttribute('aria-disabled'),
      disabledItems,
      opened: onOpenArticle.mock.calls,
      duplicated: onDuplicateArticle.mock.calls,
      trashed: onTrashArticle.mock.calls,
    })
    expect(readResult()).toEqual({
      titleFocused: true,
      titleDisabled: 'true',
      disabledItems: [
        ['複製', 'true'],
        ['ゴミ箱へ移す', 'false'],
      ],
      opened: [],
      duplicated: [],
      trashed: [['first']],
    })
  })
})
