import { describe, expect, it } from 'vitest'

import {
  articleDateFromPathTemplate,
  articlePublishHasChanges,
  formatArticleFileUpdatedAt,
  frontmatterWithRemoteArticleDate,
  getArticlePublishTargetState,
} from '#article/article-publish-content'

describe('articleDateFromPathTemplate', () => {
  it.each([
    ['posts/{date}-{slug}.md', 'posts/2032-04-09-new-entry.md', '2032-04-09'],
    ['posts/{slug}.md', 'posts/new-entry.md', undefined],
    ['posts/{date}/{slug}.md', 'posts/new-entry/entry.md', undefined],
  ])(
    'reads only a date placeholder from the resolved path',
    (template, path, expected) => {
      expect(articleDateFromPathTemplate(template, path)).toEqual(expected)
    },
  )
})

describe('frontmatterWithRemoteArticleDate', () => {
  it.each([
    [
      'title: Entry\ndate: 2031-01-02\ntags: [notes]',
      '---\ntitle: Old title\ndate: "2032-04-09"\n---\n\nBody',
      undefined,
      'title: Entry\ndate: "2032-04-09"\ntags: [notes]',
    ],
    [
      'title: Entry\ntags: [notes]',
      '---\ntitle: Old title\ndate: 2032-04-09\n---\n\nBody',
      undefined,
      'title: Entry\ntags: [notes]\ndate: 2032-04-09',
    ],
    [
      'title: Entry\ndate: 2032-04-09',
      '---\ntitle: Old title\ndate: 2032-04-09\n---\n\nBody',
      '2031-01-02',
      'title: Entry\ndate: 2031-01-02',
    ],
    [
      'title: Entry',
      '---\ntitle: Old title\n---\n\nBody',
      '2032-04-09',
      'title: Entry\ndate: 2032-04-09',
    ],
    ['title: Entry', null, '2032-04-09', 'title: Entry'],
  ])(
    'keeps the local frontmatter and applies the remote date',
    (frontmatter, remoteContent, pathDate, expected) => {
      expect(
        frontmatterWithRemoteArticleDate(frontmatter, remoteContent, pathDate),
      ).toEqual(expected)
    },
  )
})

describe('getArticlePublishTargetState', () => {
  it('uses the existing article path date for comparison and publishing', () => {
    expect(
      getArticlePublishTargetState({
        frontmatter: 'title: Entry\ndate: 2032-04-09',
        path: 'posts/2031-01-02-entry.md',
        pathTemplate: 'posts/{date}-{slug}.md',
        remoteContent: '---\ntitle: Old title\ndate: 2032-04-09\n---\n\nBody',
        slug: '2032-04-09-entry',
      }),
    ).toEqual({
      pathDate: '2031-01-02',
      targetFrontmatter: 'title: Entry\ndate: 2031-01-02',
      targetState: {
        target: {
          date: '2031-01-02',
          slug: 'entry',
          path: 'posts/2031-01-02-entry.md',
        },
        slugIssue: undefined,
        dateIssue: undefined,
      },
    })
  })
})

describe('articlePublishHasChanges', () => {
  it.each([
    [
      'posts/old-entry.md',
      'posts/new-entry.md',
      'date: 2031-01-02\n\nBody',
      'date: 2031-01-02\n\nBody',
      true,
    ],
    [
      'posts/entry.md',
      'posts/entry.md',
      'date: 2031-01-02\n\nBody',
      'date: 2031-01-02\n\nBody',
      false,
    ],
    [
      'posts/entry.md',
      'posts/entry.md',
      'date: 2031-01-02\n\nBody',
      'date: 2031-01-02\n\nEdited body',
      true,
    ],
  ])(
    'compares file path and content',
    (currentPath, targetPath, current, next, expected) => {
      expect(
        articlePublishHasChanges(currentPath, targetPath, current, next),
      ).toEqual(expected)
    },
  )
})

describe('formatArticleFileUpdatedAt', () => {
  it.each([
    [
      '2032-04-09T05:16:00.000Z',
      new Date(2032, 3, 9, 16, 2).getTime(),
      '14:16',
    ],
    [
      '2032-04-08T05:16:00.000Z',
      new Date(2032, 3, 9, 16, 2).getTime(),
      '2032-04-08 14:16',
    ],
    [null, new Date(2032, 3, 9, 16, 2).getTime(), undefined],
  ])('formats file update times in local time', (updatedAt, now, expected) => {
    expect(formatArticleFileUpdatedAt(updatedAt, now)).toEqual(expected)
  })
})
