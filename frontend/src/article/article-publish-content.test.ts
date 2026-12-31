import { describe, expect, it } from 'vitest'

import {
  articlePublishHasChanges,
  formatArticleFileUpdatedAt,
  getArticlePublishTargetState,
} from '#article/article-publish-content'

describe('getArticlePublishTargetState', () => {
  it.each([
    {
      name: 'keeps the remote date when a path date exists',
      input: {
        frontmatter: 'title: Entry\ndate: 2029-02-03',
        path: 'posts/2031-01-02-entry.md',
        pathTemplate: 'posts/{date}-{slug}.md',
        remoteContent: '---\ntitle: Old title\ndate: 2032-04-09\n---\n\nBody',
        slug: '2032-04-09-entry',
      },
      expected: {
        pathDate: '2031-01-02',
        targetFrontmatter: 'title: Entry\ndate: 2032-04-09',
        targetState: {
          target: {
            date: '2031-01-02',
            slug: 'entry',
            path: 'posts/2031-01-02-entry.md',
          },
          slugIssue: undefined,
          dateIssue: undefined,
        },
      },
    },
    {
      name: 'appends the remote date when local frontmatter has no date',
      input: {
        frontmatter: 'title: Entry',
        path: 'posts/2030-07-11-entry.md',
        pathTemplate: 'posts/{date}-{slug}.md',
        remoteContent:
          '---\ntitle: Old title\ndate: 2030-07-11T09:30:00+09:00\n---\n\nBody',
        slug: 'entry',
      },
      expected: {
        pathDate: '2030-07-11',
        targetFrontmatter: 'title: Entry\ndate: 2030-07-11T09:30:00+09:00',
        targetState: {
          target: {
            date: '2030-07-11',
            slug: 'entry',
            path: 'posts/2030-07-11-entry.md',
          },
          slugIssue: undefined,
          dateIssue: undefined,
        },
      },
    },
    {
      name: 'preserves the remote time and timezone when a path date exists',
      input: {
        frontmatter: 'title: Entry\ndate: 2032-04-09',
        path: 'posts/2030-07-11-entry.md',
        pathTemplate: 'posts/{date}-{slug}.md',
        remoteContent:
          '---\ntitle: Old title\ndate: 2030-07-11T09:30:00+09:00\n---\n\nBody',
        slug: '2032-04-09-entry',
      },
      expected: {
        pathDate: '2030-07-11',
        targetFrontmatter: 'title: Entry\ndate: 2030-07-11T09:30:00+09:00',
        targetState: {
          target: {
            date: '2030-07-11',
            slug: 'entry',
            path: 'posts/2030-07-11-entry.md',
          },
          slugIssue: undefined,
          dateIssue: undefined,
        },
      },
    },
    {
      name: 'uses the path date when the remote article has no date',
      input: {
        frontmatter: 'title: Entry\ndate: 2032-04-09',
        path: 'posts/2031-01-02-entry.md',
        pathTemplate: 'posts/{date}-{slug}.md',
        remoteContent: '---\ntitle: Old title\n---\n\nBody',
        slug: '2032-04-09-entry',
      },
      expected: {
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
      },
    },
    {
      name: 'keeps the local frontmatter when there is no remote article',
      input: {
        frontmatter: 'title: Entry',
        path: null,
        pathTemplate: 'posts/{slug}.md',
        remoteContent: null,
        slug: 'entry',
      },
      expected: {
        pathDate: undefined,
        targetFrontmatter: 'title: Entry',
        targetState: {
          target: {
            slug: 'entry',
            path: 'posts/entry.md',
          },
          slugIssue: undefined,
          dateIssue: undefined,
        },
      },
    },
  ])('$name', ({ input, expected }) => {
    expect(getArticlePublishTargetState(input)).toEqual(expected)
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
