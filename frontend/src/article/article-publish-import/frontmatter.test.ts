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
})
