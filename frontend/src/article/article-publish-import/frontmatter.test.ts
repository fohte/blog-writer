import { describe, expect, it } from 'vitest'

import {
  makeFieldChange,
  mapEntries,
  mergeFrontmatter,
} from '#article/article-publish-import/frontmatter'
import { createArticleFrontmatter } from '#article/export'

function restoredTitleState(merged: ReturnType<typeof mergeFrontmatter>) {
  return [
    merged?.title,
    createArticleFrontmatter(
      merged?.frontmatter ?? '',
      merged?.title ?? '',
      Date.UTC(2037, 4, 8, 12),
    ),
  ] as const
}

function fallbackTitleState(merged: ReturnType<typeof mergeFrontmatter>) {
  return [
    merged?.title,
    merged?.frontmatter,
    createArticleFrontmatter(
      merged?.frontmatter ?? '',
      merged?.title ?? '',
      Date.UTC(2037, 4, 8, 12),
    ),
  ] as const
}

describe('mergeFrontmatter', () => {
  it('keeps untouched YAML comments, flow style, and field order', () => {
    const github = [
      '# A fictional article note',
      'tags: [remote, shared] # Keep this flow list',
      'summary: "A remote summary" # Keep this remote comment only if chosen',
      'details: >-',
      '  A fictional first line',
      '  followed by a second line',
    ].join('\n')
    const body = [
      '# A fictional article note',
      'tags: [remote, shared] # Keep this flow list',
      'summary: >-',
      '  A local summary',
      '  with another line',
      'details: >-',
      '  A fictional first line',
      '  followed by a second line',
    ].join('\n')
    const baseline = [
      '# A fictional article note',
      'tags: [remote, shared] # Keep this flow list',
      'summary: "An earlier summary"',
      'details: >-',
      '  A fictional first line',
      '  followed by a second line',
    ].join('\n')

    expect(
      mergeFrontmatter(github, body, baseline, false, {
        'frontmatter:summary': 'body',
      }),
    ).toEqual({
      frontmatter: [
        '# A fictional article note',
        'tags: [remote, shared] # Keep this flow list',
        'summary: >-',
        '  A local summary',
        '  with another line',
        'details: >-',
        '  A fictional first line',
        '  followed by a second line',
      ].join('\n'),
      title: undefined,
    })
  })

  it('replaces a document-leading comment with the selected body field', () => {
    const github = '# A shared fictional note\n\nsummary: A remote summary'
    const body = '# A local fictional note\n\nsummary: A shared summary'
    const baseline = '# A shared fictional note\n\nsummary: A shared summary'

    expect(
      mergeFrontmatter(github, body, baseline, false, {
        'frontmatter:summary': 'body',
      }),
    ).toEqual({ frontmatter: body, title: undefined })
  })

  it('keeps a trailing document comment with the last selected body field', () => {
    const github = 'summary: A shared summary'
    const body = 'summary: A shared summary\n# A fictional pending note'

    expect(mergeFrontmatter(github, body, github, false, {})).toEqual({
      frontmatter: body,
      title: undefined,
    })
  })

  it('detects a GitHub-only comment change on a field', () => {
    const baseline = mapEntries('summary: A fictional summary # Earlier note')
    const body = mapEntries('summary: A fictional summary # Earlier note')
    const github = mapEntries('summary: A fictional summary # Updated note')

    expect(
      makeFieldChange(
        'frontmatter:summary',
        '概要',
        'frontmatter',
        github?.get('summary'),
        body?.get('summary'),
        baseline?.get('summary'),
        true,
      ),
    ).toEqual({
      id: 'frontmatter:summary',
      label: '概要',
      kind: 'frontmatter',
      githubValue: 'A fictional summary\n# Updated note',
      bodyValue: 'A fictional summary\n# Earlier note',
      conflict: false,
    })
  })

  it('restores a title template without dropping its inline comment', () => {
    const github = [
      'title: "A fictional remote title" # Keep the title note',
      'tags: [one, two] # Keep the flow style',
      'summary: >-',
      '  A fictional multi-line value',
      '  stays folded',
    ].join('\n')

    expect(mergeFrontmatter(github, '', undefined, true, {})).toEqual({
      frontmatter: [
        'title: {{ title }} # Keep the title note',
        'tags: [one, two] # Keep the flow style',
        'summary: >-',
        '  A fictional multi-line value',
        '  stays folded',
      ].join('\n'),
      title: 'A fictional remote title',
    })
  })

  it.each([
    {
      name: 'an inline comment',
      source:
        'title: "A fictional remote title" # Keep this title note\ntags: [one, two]',
      expectedExport:
        'title: "A fictional remote title" # Keep this title note\ntags: [one, two]',
      title: 'A fictional remote title',
    },
    {
      name: 'a folded block scalar',
      source: 'title: >-\n  A fictional remote title\ntags: [one, two]',
      expectedExport: 'title: "A fictional remote title"\ntags: [one, two]',
      title: 'A fictional remote title',
    },
    {
      name: 'a literal block scalar',
      source: 'title: |\n  A fictional remote title\ntags: [one, two]',
      expectedExport: 'title: "A fictional remote title\\n"\ntags: [one, two]',
      title: 'A fictional remote title\n',
    },
    {
      name: 'a scalar on the next line',
      source: 'title:\n  A fictional remote title\ntags: [one, two]',
      expectedExport: 'title: "A fictional remote title"\ntags: [one, two]',
      title: 'A fictional remote title',
    },
  ])(
    'exports a valid title after restoring the template from $name',
    ({ source, expectedExport, title }) => {
      const merged = mergeFrontmatter(source, '', undefined, true, {})

      expect(restoredTitleState(merged)).toEqual([title, expectedExport])
    },
  )

  it.each([
    {
      name: 'a flow-style top-level map',
      github:
        '{title: "A fictional remote title", summary: "A remote summary"}',
      body: '{title: "A fictional local title", summary: "A local summary"}',
      baseline: '{title: "An earlier title", summary: "An earlier summary"}',
      expectedFrontmatter: 'title: {{ title }}\nsummary: A remote summary',
      expectedExport:
        'title: "A fictional remote title"\nsummary: A remote summary',
    },
    {
      name: 'a block map with an anchor and alias',
      github: [
        'title: "A fictional remote title" # Keep the title note',
        'summary: &remote "A remote summary"',
        'details: *remote',
      ].join('\n'),
      body: [
        'title: "A fictional local title" # A local title note',
        'summary: &local "A local summary"',
        'details: *local',
      ].join('\n'),
      baseline: [
        'title: "An earlier title"',
        'summary: &earlier "An earlier summary"',
        'details: *earlier',
      ].join('\n'),
      expectedFrontmatter: [
        'title: {{ title }} # Keep the title note',
        'summary: &remote "A remote summary"',
        'details: *remote',
      ].join('\n'),
      expectedExport: [
        'title: "A fictional remote title" # Keep the title note',
        'summary: &remote "A remote summary"',
        'details: *remote',
      ].join('\n'),
    },
    {
      name: 'a title that aliases an anchored scalar',
      github: [
        'summary: &remote "A fictional remote title"',
        'title: *remote',
      ].join('\n'),
      body: ['summary: &local "A fictional local title"', 'title: *local'].join(
        '\n',
      ),
      baseline: [
        'summary: &earlier "An earlier title"',
        'title: *earlier',
      ].join('\n'),
      expectedFrontmatter: [
        'summary: &remote "A fictional remote title"',
        'title: {{ title }}',
      ].join('\n'),
      expectedExport: [
        'summary: &remote "A fictional remote title"',
        'title: "A fictional remote title"',
      ].join('\n'),
    },
  ])(
    'keeps the selected title in a title template when $name falls back to whole YAML',
    ({ github, body, baseline, expectedFrontmatter, expectedExport }) => {
      const merged = mergeFrontmatter(github, body, baseline, true, {
        'frontmatter:*': 'github',
      })

      expect(fallbackTitleState(merged)).toEqual([
        'A fictional remote title',
        expectedFrontmatter,
        expectedExport,
      ])
    },
  )

  it('imports malformed YAML as one selectable frontmatter unit', () => {
    const github = [
      'title: "A fictional remote title" # Keep this title note',
      'summary: [unterminated',
    ].join('\n')
    const body = `${[
      'title: "A fictional local title" # Keep this local note',
      'summary: [also unterminated',
    ].join('\n')}\n`
    const baseline = ['title: "An earlier title"', 'summary: []'].join('\n')

    expect(
      mergeFrontmatter(github, body, baseline, true, {
        'frontmatter:*': 'body',
      }),
    ).toEqual({
      frontmatter: [
        'title: {{ title }} # Keep this local note',
        'summary: [also unterminated',
      ].join('\n'),
      title: undefined,
    })
  })

  it.each([
    {
      name: 'a commented scalar',
      github:
        '# A fictional field note\nsummary: Shared # Earlier\ndetails: Remote',
      body: '# A fictional field note\nsummary: Local # New\ndetails: Shared',
      baseline:
        '# A fictional field note\nsummary: Shared # Earlier\ndetails: Shared',
      expected:
        '# A fictional field note\nsummary: Local # New\ndetails: Remote',
    },
    {
      name: 'a block scalar',
      github:
        '# A fictional field note\nsummary: >-\n  Shared\ndetails: Remote',
      body: '# A fictional field note\nsummary: >-\n  Local\ndetails: Shared',
      baseline:
        '# A fictional field note\nsummary: >-\n  Shared\ndetails: Shared',
      expected:
        '# A fictional field note\nsummary: >-\n  Local\ndetails: Remote',
    },
    {
      name: 'a block list',
      github: '# A fictional field note\ntags:\n  - shared\ndetails: Remote',
      body: '# A fictional field note\ntags:\n  - local\ndetails: Shared',
      baseline: '# A fictional field note\ntags:\n  - shared\ndetails: Shared',
      expected: '# A fictional field note\ntags:\n  - local\ndetails: Remote',
    },
  ])('replaces $name without changing the next field', (testCase) => {
    expect(
      mergeFrontmatter(
        testCase.github,
        testCase.body,
        testCase.baseline,
        false,
        {},
      ),
    ).toEqual({ frontmatter: testCase.expected, title: undefined })
  })

  it.each([
    {
      name: 'a commented scalar',
      field: 'summary: A fictional summary # Keep this note',
    },
    {
      name: 'a block scalar',
      field: 'summary: >-\n  A fictional summary',
    },
    {
      name: 'a block list',
      field: 'tags:\n  - fictional-tag',
    },
  ])('deletes $name without changing the next field', (testCase) => {
    const github = `# A fictional field note\n${testCase.field}\ndetails: Remote`
    const baseline = `# A fictional field note\n${testCase.field}\ndetails: Shared`

    expect(
      mergeFrontmatter(github, 'details: Shared', baseline, false, {}),
    ).toEqual({ frontmatter: 'details: Remote', title: undefined })
  })

  it('keeps one trailing document comment after deleting a final field', () => {
    const github =
      'summary: A shared summary\ndetails: A remote detail\n# A fictional trailing note'
    const body = 'summary: A shared summary\n# A fictional trailing note'
    const baseline =
      'summary: A shared summary\ndetails: A shared detail\n# A fictional trailing note'

    expect(
      mergeFrontmatter(github, body, baseline, false, {
        'frontmatter:details': 'body',
      }),
    ).toEqual({
      frontmatter: 'summary: A shared summary\n# A fictional trailing note',
      title: undefined,
    })
  })

  it('does not restore a trailing comment removed from the body', () => {
    const github = 'summary: A shared summary\n# A shared note'
    const body = 'summary: A shared summary'
    const baseline = 'summary: A shared summary\n# A shared note'

    expect(mergeFrontmatter(github, body, baseline, false, {})).toEqual({
      frontmatter: 'summary: A shared summary',
      title: undefined,
    })
  })

  it('preserves blank lines and indentation in the selected trailing comment', () => {
    const github =
      'summary: A shared summary\nremote: A GitHub detail\n\n# A GitHub note\n\n  # An indented note\n'
    const body = 'summary: An article summary\n# An article note'
    const baseline = 'summary: A shared summary\n# A shared note'

    expect(mergeFrontmatter(github, body, baseline, false, {})).toEqual({
      frontmatter:
        'summary: An article summary\nremote: A GitHub detail\n\n# A GitHub note\n\n  # An indented note',
      title: undefined,
    })
  })

  it('deletes a final field without leaving a trailing newline', () => {
    const github =
      'summary: A shared summary\nexcerpt: A shared excerpt\n# A shared note'
    const body = 'summary: A shared summary\n# A shared note'
    const baseline =
      'summary: A shared summary\nexcerpt: A shared excerpt\n# A shared note'

    expect(mergeFrontmatter(github, body, baseline, false, {})).toEqual({
      frontmatter: 'summary: A shared summary\n# A shared note',
      title: undefined,
    })
  })

  it('keeps independent fields from both sides and the shared trailing comment', () => {
    const baseline = 'summary: A shared summary\n# A shared note'
    const github =
      'summary: A shared summary\nremote: A GitHub detail\n# A shared note'
    const body =
      'summary: A shared summary\nlocal: An article detail\n# A shared note'

    expect(mergeFrontmatter(github, body, baseline, false, {})).toEqual({
      frontmatter:
        'summary: A shared summary\nremote: A GitHub detail\nlocal: An article detail\n# A shared note',
      title: undefined,
    })
  })

  it('keeps a GitHub-only field and the shared comment when the body wins a field conflict', () => {
    const baseline = 'summary: A shared summary\n# A shared note'
    const github =
      'summary: A shared summary\nremote: A GitHub detail\n# A shared note'
    const body = 'summary: An article summary\n# A shared note'

    expect(
      mergeFrontmatter(github, body, baseline, false, {
        'frontmatter:summary': 'body',
      }),
    ).toEqual({
      frontmatter:
        'summary: An article summary\nremote: A GitHub detail\n# A shared note',
      title: undefined,
    })
  })

  it('adds a non-final body field without duplicating the following GitHub field', () => {
    const github = 'summary: Shared\ndetails: Remote'
    const body = 'summary: Shared\nlabel: Local\ndetails: Shared'
    const baseline = 'summary: Shared\ndetails: Shared'

    expect(mergeFrontmatter(github, body, baseline, false, {})).toEqual({
      frontmatter: 'summary: Shared\ndetails: Remote\nlabel: Local',
      title: undefined,
    })
  })

  it('preserves a GitHub blank line before the closing frontmatter delimiter', () => {
    const github = 'title: A fictional post\nalpha: v2\n'
    const body = 'title: A fictional post\nalpha: v1'

    expect(mergeFrontmatter(github, body, body, false, {})).toEqual({
      frontmatter: 'title: A fictional post\nalpha: v2\n',
      title: undefined,
    })
  })

  it("keeps the GitHub line break when replacing the body's final field", () => {
    const github = 'summary: Shared\ndetails: Remote'
    const body = 'summary: Local'
    const baseline = 'summary: Shared\ndetails: Shared'

    expect(
      mergeFrontmatter(github, body, baseline, false, {
        'frontmatter:details': 'github',
      }),
    ).toEqual({
      frontmatter: 'summary: Local\ndetails: Remote',
      title: undefined,
    })
  })
})
