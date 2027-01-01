import { describe, expect, it } from 'vitest'

import {
  makeFieldChange,
  mapEntries,
  mergeFrontmatter,
} from '#article/article-publish-import/frontmatter'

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

  it('imports malformed YAML as one selectable frontmatter unit', () => {
    const github = [
      'title: "A fictional remote title" # Keep this title note',
      'summary: [unterminated',
    ].join('\n')
    const body = [
      'title: "A fictional local title" # Keep this local note',
      'summary: [also unterminated',
    ].join('\n')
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

  it('adds a non-final body field without duplicating the following GitHub field', () => {
    const github = 'summary: Shared\ndetails: Remote'
    const body = 'summary: Shared\nlabel: Local\ndetails: Shared'
    const baseline = 'summary: Shared\ndetails: Shared'

    expect(mergeFrontmatter(github, body, baseline, false, {})).toEqual({
      frontmatter: 'summary: Shared\ndetails: Remote\nlabel: Local\n',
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
