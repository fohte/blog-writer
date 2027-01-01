import { describe, expect, it, vi } from 'vitest'

import type { ArticlePublication } from '#article/article-publication'
import {
  articlePathTarget,
  articleUrl,
  formatPublicationDate,
  getArticlePublicationView,
  parseArticlePublication,
  publicationDateTime,
} from '#article/article-publication'
import type { ArticlePull } from '#lib/article-export-api'

const publication: ArticlePublication = {
  destination_id: 'sample-site',
  pull_number: 14,
  pull_url: 'https://github.com/example/blog/pull/14',
  slug: 'sample-entry',
  date_to_apply: '2032-04-09T05:16:00+09:00',
  path: 'posts/2032-04-09-sample-entry.md',
  article_paths: ['posts/2032-04-09-sample-entry.md'],
  is_update: false,
  source_sha: 'fictional-source-sha',
  desired_content_sha256: 'fictional-content-sha256',
  started_at: 1_965_000_000_000,
  confirmed_commit: null,
  status: 'running',
  stage: 'ci_wait',
  checks_done: 2,
  checks_total: 4,
  waiting_for_generated_commits: false,
  failure: null,
}

const failedPublicationFailure: NonNullable<ArticlePublication['failure']> = {
  kind: 'check_failure',
  details: '',
  paths: [],
  checks: [],
}

const failedPublication: ArticlePublication = {
  ...publication,
  destination_id: 'sample-site',
  status: 'failed',
  failure: failedPublicationFailure,
}

describe('parseArticlePublication', () => {
  it('accepts publication progress from the synchronized article index', () => {
    expect(parseArticlePublication(publication)).toEqual(publication)
  })

  it.each([
    ['with the original date', '2031-01-02T14:05:00+09:00'],
    ['without a stored date', null],
  ])('accepts a correction publication %s', (_name, dateToApply) => {
    const correction = {
      ...publication,
      date_to_apply: dateToApply,
      is_update: true,
    }
    expect(parseArticlePublication(correction)).toEqual(correction)
  })

  it.each([
    ['missing status', { ...publication, status: undefined }],
    ['unknown status', { ...publication, status: 'done' }],
    ['missing check list', { ...publication, checks_total: undefined }],
    ['invalid failure', { ...publication, failure: { kind: 'unknown' } }],
  ])('ignores publication progress with %s', (_name, value) => {
    expect(parseArticlePublication(value)).toEqual(undefined)
  })
})

describe('publication path and date formatting', () => {
  it('extracts a date and slug from a date-based path without splitting the date', () => {
    expect(
      articlePathTarget(
        'posts/{date}-{slug}.md',
        'posts/2032-04-09-sample-entry.md',
      ),
    ).toEqual({ date: '2032-04-09', slug: 'sample-entry' })
  })

  it('extracts a slug from a path without a date placeholder', () => {
    expect(
      articlePathTarget('posts/{slug}.md', 'posts/sample-entry.md'),
    ).toEqual({ slug: 'sample-entry' })
  })

  it('fills the date and slug into the article URL template', () => {
    expect(
      articleUrl('https://blog.example.test/posts/{date}-{slug}', {
        date: '2032-04-09',
        slug: 'sample-entry',
      }),
    ).toEqual('https://blog.example.test/posts/2032-04-09-sample-entry')
  })

  it('leaves the URL out when its path cannot be parsed', () => {
    expect(
      articleUrl(
        'https://blog.example.test/posts/{date}-{slug}',
        articlePathTarget('posts/{date}-{slug}.md', 'notes/sample-entry.md'),
      ),
    ).toEqual(undefined)
  })

  it('formats the publication offset without converting time zones', () => {
    expect(formatPublicationDate('2032-04-09T05:16:00+09:00')).toEqual(
      '2032-04-09 05:16 (+09:00)',
    )
  })

  it.each([
    ['east of UTC', -540, '+09:00'],
    ['west of UTC with minutes', 210, '-03:30'],
  ])('formats the current instant %s', (_name, offset, zone) => {
    const date = new Date(2032, 3, 9, 5, 16, 2)
    vi.spyOn(date, 'getTimezoneOffset').mockReturnValue(offset)
    expect(publicationDateTime(date)).toEqual(`2032-04-09T05:16:02${zone}`)
  })
})

describe('article publication view', () => {
  const cases: [
    string,
    ArticlePublication | undefined,
    string | undefined,
    Pick<ArticlePull, 'number' | 'state' | 'published'> | undefined,
    ReturnType<typeof getArticlePublicationView>,
  ][] = [
    [
      'shows running before its pull request is read',
      publication,
      'different-site',
      undefined,
      {
        status: 'running',
        published: false,
        slugLocked: true,
        failure: undefined,
      },
    ],
    [
      'ignores a failure from another destination',
      failedPublication,
      'different-site',
      undefined,
      {
        status: undefined,
        published: false,
        slugLocked: false,
        failure: undefined,
      },
    ],
    [
      'keeps a failure when the pull request is older',
      failedPublication,
      'sample-site',
      { number: 13, state: 'merged', published: false },
      {
        status: 'failed',
        published: false,
        slugLocked: false,
        failure: failedPublicationFailure,
      },
    ],
    [
      'keeps a failure when the pull request has not loaded',
      failedPublication,
      'sample-site',
      undefined,
      {
        status: 'failed',
        published: false,
        slugLocked: false,
        failure: failedPublicationFailure,
      },
    ],
    [
      'keeps a failure for an open matching pull request',
      failedPublication,
      'sample-site',
      { number: 14, state: 'open', published: false },
      {
        status: 'failed',
        published: false,
        slugLocked: false,
        failure: failedPublicationFailure,
      },
    ],
    [
      'ignores a failure after a newer pull request exists',
      failedPublication,
      'sample-site',
      { number: 15, state: 'open', published: false },
      {
        status: undefined,
        published: false,
        slugLocked: false,
        failure: undefined,
      },
    ],
    [
      'ignores a failure after its pull request was merged',
      failedPublication,
      'sample-site',
      { number: 14, state: 'merged', published: true },
      {
        status: undefined,
        published: true,
        slugLocked: true,
        failure: undefined,
      },
    ],
    [
      'ignores a closed pull request for other failure kinds',
      failedPublication,
      'sample-site',
      { number: 14, state: 'closed', published: false },
      {
        status: undefined,
        published: false,
        slugLocked: false,
        failure: undefined,
      },
    ],
    [
      'keeps a closed pull request only for the pull closed failure',
      {
        ...failedPublication,
        failure: { ...failedPublicationFailure, kind: 'pull_closed' },
      },
      'sample-site',
      { number: 14, state: 'closed', published: false },
      {
        status: 'failed',
        published: false,
        slugLocked: false,
        failure: { ...failedPublicationFailure, kind: 'pull_closed' },
      },
    ],
    [
      'shows a publication as published before refreshing pulls',
      { ...publication, destination_id: 'sample-site', status: 'published' },
      'sample-site',
      undefined,
      {
        status: undefined,
        published: true,
        slugLocked: true,
        failure: undefined,
      },
    ],
    [
      'keeps an already published article published while a correction fails',
      failedPublication,
      'sample-site',
      { number: 14, state: 'open', published: true },
      {
        status: 'failed',
        published: true,
        slugLocked: true,
        failure: failedPublicationFailure,
      },
    ],
  ]

  it.each(cases)(
    '%s',
    (_name, currentPublication, destinationId, pull, expected) => {
      expect(
        getArticlePublicationView(currentPublication, destinationId, pull),
      ).toEqual(expected)
    },
  )
})
