import { describe, expect, it } from 'vitest'

import {
  compareArticlePublish,
  formatArticleFileUpdatedAt,
  formatPublishedArticleDate,
  frontmatterWithLockedDateLine,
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

describe('compareArticlePublish', () => {
  it.each([
    {
      name: 'detects a path change',
      input: {
        body: 'Body',
        frontmatter: 'date: 2031-01-02',
        pathTemplate: 'posts/{slug}.md',
        response: {
          path: 'posts/old-entry.md',
          content: '---\ndate: 2031-01-02\n---\n\nBody',
        },
        slug: 'new-entry',
      },
      expected: {
        pathDate: undefined,
        targetFrontmatter: 'date: 2031-01-02',
        targetState: {
          target: { slug: 'new-entry', path: 'posts/new-entry.md' },
          slugIssue: undefined,
          dateIssue: undefined,
        },
        content: '---\ndate: 2031-01-02\n---\n\nBody',
        hasChanges: true,
      },
    },
    {
      name: 'matches when path and content are unchanged',
      input: {
        body: 'Body',
        frontmatter: 'date: 2031-01-02',
        pathTemplate: 'posts/{slug}.md',
        response: {
          path: 'posts/entry.md',
          content: '---\ndate: 2031-01-02\n---\n\nBody',
        },
        slug: 'entry',
      },
      expected: {
        pathDate: undefined,
        targetFrontmatter: 'date: 2031-01-02',
        targetState: {
          target: { slug: 'entry', path: 'posts/entry.md' },
          slugIssue: undefined,
          dateIssue: undefined,
        },
        content: '---\ndate: 2031-01-02\n---\n\nBody',
        hasChanges: false,
      },
    },
    {
      name: 'detects a content change',
      input: {
        body: 'Edited body',
        frontmatter: 'date: 2031-01-02',
        pathTemplate: 'posts/{slug}.md',
        response: {
          path: 'posts/entry.md',
          content: '---\ndate: 2031-01-02\n---\n\nBody',
        },
        slug: 'entry',
      },
      expected: {
        pathDate: undefined,
        targetFrontmatter: 'date: 2031-01-02',
        targetState: {
          target: { slug: 'entry', path: 'posts/entry.md' },
          slugIssue: undefined,
          dateIssue: undefined,
        },
        content: '---\ndate: 2031-01-02\n---\n\nEdited body',
        hasChanges: true,
      },
    },
    {
      name: 'keeps the remote date when local frontmatter has no date',
      input: {
        body: 'Body',
        frontmatter: 'title: Entry',
        pathTemplate: 'posts/{date}-{slug}.md',
        response: {
          path: 'posts/2031-01-02-entry.md',
          content: '---\ntitle: Entry\ndate: 2031-01-02\n---\n\nBody',
        },
        slug: 'entry',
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
        content: '---\ntitle: Entry\ndate: 2031-01-02\n---\n\nBody',
        hasChanges: false,
      },
    },
    {
      name: 'preserves the remote date quote in the exported content',
      input: {
        body: 'Body',
        frontmatter: 'title: Entry\ndate: 2029-02-03',
        pathTemplate: 'posts/{date}-{slug}.md',
        response: {
          path: 'posts/2031-01-02-entry.md',
          content: '---\ntitle: Remote title\ndate: "2031-01-02"\n---\n\nBody',
        },
        slug: 'entry',
      },
      expected: {
        pathDate: '2031-01-02',
        targetFrontmatter: 'title: Entry\ndate: "2031-01-02"',
        targetState: {
          target: {
            date: '2031-01-02',
            slug: 'entry',
            path: 'posts/2031-01-02-entry.md',
          },
          slugIssue: undefined,
          dateIssue: undefined,
        },
        content: '---\ntitle: Entry\ndate: "2031-01-02"\n---\n\nBody',
        hasChanges: true,
      },
    },
    {
      name: 'restores the published path and date when the saved metadata and open pull drift',
      input: {
        body: 'Edited body',
        frontmatter: 'title: Entry\ndate: 2034-08-09',
        pathTemplate: 'posts/{date}-{slug}.md',
        response: {
          path: 'posts/2035-09-10-changed-entry.md',
          content: '---\ntitle: Entry\ndate: 2035-09-10\n---\n\nOld body',
          published: {
            path: 'posts/2033-07-08-original-entry.md',
            date: '2033-07-08T11:12:13+09:00',
          },
        },
        slug: 'changed-entry',
      },
      expected: {
        pathDate: '2033-07-08',
        targetFrontmatter: 'title: Entry\ndate: 2033-07-08T11:12:13+09:00',
        targetState: {
          target: {
            date: '2033-07-08',
            slug: 'original-entry',
            path: 'posts/2033-07-08-original-entry.md',
          },
          slugIssue: undefined,
          dateIssue: undefined,
        },
        content:
          '---\ntitle: Entry\ndate: 2033-07-08T11:12:13+09:00\n---\n\nEdited body',
        hasChanges: true,
      },
    },
    {
      name: 'keeps the pull request date line when its value matches the published date',
      input: {
        body: 'Body',
        frontmatter: 'title: Entry\ndate: 2034-08-09',
        pathTemplate: 'posts/{date}-{slug}.md',
        response: {
          path: 'posts/2033-07-08-original-entry.md',
          content:
            '---\ntitle: Entry\ndate: "2033-07-08T11:12:13+09:00"\n---\n\nBody',
          published: {
            path: 'posts/2033-07-08-original-entry.md',
            date: '2033-07-08T11:12:13+09:00',
          },
        },
        slug: 'changed-entry',
      },
      expected: {
        pathDate: '2033-07-08',
        targetFrontmatter: 'title: Entry\ndate: "2033-07-08T11:12:13+09:00"',
        targetState: {
          target: {
            date: '2033-07-08',
            slug: 'original-entry',
            path: 'posts/2033-07-08-original-entry.md',
          },
          slugIssue: undefined,
          dateIssue: undefined,
        },
        content:
          '---\ntitle: Entry\ndate: "2033-07-08T11:12:13+09:00"\n---\n\nBody',
        hasChanges: false,
      },
    },
    {
      name: 'keeps current slug and path behavior when the published path does not match the template',
      input: {
        body: 'Body',
        frontmatter: 'title: Entry\ndate: 2034-08-09',
        pathTemplate: 'posts/{date}-{slug}.md',
        response: {
          path: 'legacy/entry.md',
          content: '---\ntitle: Entry\ndate: 2034-08-09\n---\n\nBody',
          published: {
            path: 'legacy/entry.md',
            date: '2033-07-08',
          },
        },
        slug: 'changed-entry',
      },
      expected: {
        pathDate: undefined,
        targetFrontmatter: 'title: Entry\ndate: 2033-07-08',
        targetState: {
          target: {
            date: '2033-07-08',
            slug: 'changed-entry',
            path: 'posts/2033-07-08-changed-entry.md',
          },
          slugIssue: undefined,
          dateIssue: undefined,
        },
        content: '---\ntitle: Entry\ndate: 2033-07-08\n---\n\nBody',
        hasChanges: true,
      },
    },
    {
      name: 'keeps date handling unchanged when the published article has no date',
      input: {
        body: 'Body',
        frontmatter: 'title: Entry\ndate: 2034-08-09',
        pathTemplate: 'posts/{date}-{slug}.md',
        response: {
          path: 'posts/2034-08-09-changed-entry.md',
          content: '---\ntitle: Entry\ndate: 2034-08-09\n---\n\nBody',
          published: {
            path: 'posts/2033-07-08-original-entry.md',
            date: null,
          },
        },
        slug: 'changed-entry',
      },
      expected: {
        pathDate: '2033-07-08',
        targetFrontmatter: 'title: Entry\ndate: 2034-08-09',
        targetState: {
          target: {
            date: '2033-07-08',
            slug: 'original-entry',
            path: 'posts/2033-07-08-original-entry.md',
          },
          slugIssue: undefined,
          dateIssue: undefined,
        },
        content: '---\ntitle: Entry\ndate: 2034-08-09\n---\n\nBody',
        hasChanges: true,
      },
    },
  ])('$name', ({ input, expected }) => {
    expect(compareArticlePublish(input)).toEqual(expected)
  })
})

describe('frontmatterWithLockedDateLine', () => {
  it('keeps one canonical date line when the input adds another date', () => {
    expect(
      frontmatterWithLockedDateLine(
        'title: Entry\ndate: 2034-08-09\ndate: 2035-09-10',
        'date: 2033-07-08',
      ),
    ).toEqual('title: Entry\ndate: 2033-07-08')
  })
})

describe('formatPublishedArticleDate', () => {
  it.each([
    ['2033-07-08T11:12:13+09:00', '2033-07-08 11:12 (+09:00) に公開しました。'],
    ['2033-07-08T11:12:13Z', '2033-07-08 11:12 (+00:00) に公開しました。'],
    ['2033-07-08', '2033-07-08 に公開しました。'],
    ['custom date', 'custom date に公開しました。'],
  ])('formats %s without changing its time zone', (value, expected) => {
    expect(formatPublishedArticleDate(value)).toEqual(expected)
  })
})

describe('formatArticleFileUpdatedAt', () => {
  it.each([
    [
      new Date(2032, 3, 9, 14, 16).toISOString(),
      new Date(2032, 3, 9, 16, 2).getTime(),
      '14:16',
    ],
    [
      new Date(2032, 3, 8, 14, 16).toISOString(),
      new Date(2032, 3, 9, 16, 2).getTime(),
      '2032-04-08 14:16',
    ],
    [null, new Date(2032, 3, 9, 16, 2).getTime(), undefined],
  ])('formats file update times in local time', (updatedAt, now, expected) => {
    expect(formatArticleFileUpdatedAt(updatedAt, now)).toEqual(expected)
  })
})
