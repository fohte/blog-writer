import { describe, expect, it } from 'vitest'

import {
  articlePathTarget,
  articleUrl,
  formatPublicationDate,
  parseArticlePublication,
  publicationDateTime,
} from '#article/article-publication'

const publication = {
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
} as const

describe('parseArticlePublication', () => {
  it('accepts publication progress from the synchronized article index', () => {
    expect(parseArticlePublication(publication)).toEqual(publication)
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

  it('formats the current instant with its local UTC offset', () => {
    const date = new Date(2032, 3, 9, 5, 16, 2)
    const offset = -date.getTimezoneOffset()
    const zone = `${offset < 0 ? '-' : '+'}${String(Math.floor(Math.abs(offset) / 60)).padStart(2, '0')}:${String(Math.abs(offset) % 60).padStart(2, '0')}`
    expect(publicationDateTime(date)).toEqual(`2032-04-09T05:16:02${zone}`)
  })
})
