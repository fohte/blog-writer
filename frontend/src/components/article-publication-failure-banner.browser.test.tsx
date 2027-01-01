import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { PublicationFailureKind } from '#article/article-publication'
import { ArticlePublicationFailureBanner } from '#components/article-publication-failure-banner'

let host: HTMLDivElement
let root: Root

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

describe('publication failure banner', () => {
  it.each<[PublicationFailureKind, string]>([
    ['check_failure', 'CI の check が失敗しています。'],
    ['unexpected_changes', 'PR に、この記事以外の変更が入っています。'],
    [
      'article_changed',
      '公開の途中で PR の記事が変わったため、公開を止めました。',
    ],
    ['conflict', 'PR が公開先の変更とぶつかっています。'],
    ['pull_closed', 'PR が閉じられています。'],
    ['merge_rejected', 'GitHub がマージを受け付けませんでした。'],
    ['timeout', 'CI が 60 分以内に終わりませんでした。'],
    ['git_hub_connection', 'GitHub に接続できませんでした。'],
  ])('shows the visible reason for %s', (kind, reason) => {
    act(() => {
      root.render(
        <ArticlePublicationFailureBanner
          failure={{ kind, details: '', paths: [], checks: [] }}
          mobile={false}
          onOpenPublish={() => {}}
        />,
      )
    })

    expect(host.querySelector('[role="alert"]')?.textContent).toEqual(
      `! 本番公開に失敗しました。${reason}`,
    )
  })
})
