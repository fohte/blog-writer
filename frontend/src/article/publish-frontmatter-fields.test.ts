import { describe, expect, it } from 'vitest'

import { readPublishFrontmatterFields } from '#article/publish-frontmatter-fields'
import type { ExportDestination } from '#lib/article-export-api'

type Field = ExportDestination['frontmatter_fields'][number]

const fields: Field[] = [
  { key: 'sample-summary', label: 'Summary', type: 'text' },
  { key: 'sample-tags', label: 'Topics', type: 'list' },
  { key: 'sample-cover', label: 'Cover', type: 'image' },
]

describe('readPublishFrontmatterFields', () => {
  it('reads resolved values in the configured fields', () => {
    expect(
      readPublishFrontmatterFields(
        'sample-summary: Sample article\nsample-tags:\n  - sample-one\nsample-cover: sample-image.svg\n',
        fields,
      ),
    ).toEqual({
      ok: true,
      values: {
        'sample-summary': 'Sample article',
        'sample-tags': ['sample-one'],
        'sample-cover': 'sample-image.svg',
      },
    })
  })

  it.each([
    {
      name: 'an empty source',
      source: '',
      values: {
        'sample-summary': undefined,
        'sample-tags': undefined,
        'sample-cover': undefined,
      },
    },
    {
      name: 'empty fields and list items',
      source: 'sample-summary:\nsample-tags: ["", sample-one]\n',
      values: {
        'sample-summary': undefined,
        'sample-tags': ['sample-one'],
        'sample-cover': undefined,
      },
    },
    {
      name: 'numeric scalar values',
      source:
        'sample-summary: 42\nsample-tags: [1, true]\nsample-cover: 2027\n',
      values: {
        'sample-summary': '42',
        'sample-tags': ['1', 'true'],
        'sample-cover': '2027',
      },
    },
  ])('reads $name', ({ source, values }) => {
    expect(readPublishFrontmatterFields(source, fields)).toEqual({
      ok: true,
      values,
    })
  })

  it.each([
    {
      name: 'an unclosed quote',
      source: "title: Sample\ndate: 2032-04-09\nsample-summary: 'unfinished\n",
      expected: { ok: false, issue: { kind: 'yaml', line: 3 } },
    },
    {
      name: 'an unclosed list',
      source: 'sample-tags: [sample-one, sample-two\nother: value\n',
      expected: { ok: false, issue: { kind: 'yaml', line: 1 } },
    },
    {
      name: 'an unclosed list after another field',
      source: 'sample-summary: value\nsample-tags: [sample-one\nother: value\n',
      expected: { ok: false, issue: { kind: 'yaml', line: 2 } },
    },
    {
      name: 'a duplicate key',
      source: 'sample-summary: first\nsample-summary: second\n',
      expected: { ok: false, issue: { kind: 'yaml', line: 2 } },
    },
    {
      name: 'a root scalar',
      source: 'hello\n',
      expected: { ok: false, issue: { kind: 'yaml', line: 1 } },
    },
    {
      name: 'a flow root map',
      source: '{ sample-summary: value }\n',
      expected: { ok: false, issue: { kind: 'yaml', line: 1 } },
    },
    {
      name: 'a non-text value in a text field',
      source: 'sample-summary: [one, two]\n',
      expected: { ok: false, issue: { kind: 'text', label: 'Summary' } },
    },
    {
      name: 'a non-list value in a list field',
      source: 'sample-tags: sample-one\n',
      expected: { ok: false, issue: { kind: 'list', label: 'Topics' } },
    },
    {
      name: 'a nested list item',
      source: 'sample-tags:\n  - [sample-one]\n',
      expected: { ok: false, issue: { kind: 'list', label: 'Topics' } },
    },
    {
      name: 'a referenced field value',
      source: 'sample-summary: &shared value\nother: *shared\n',
      expected: { ok: false, issue: { kind: 'yaml', line: 1 } },
    },
  ])('reports $name', ({ source, expected }) => {
    expect(readPublishFrontmatterFields(source, fields)).toEqual(expected)
  })

  it('accepts any source when no fields are configured', () => {
    expect(readPublishFrontmatterFields('hello\n', [])).toEqual({
      ok: true,
      values: {},
    })
  })
})
