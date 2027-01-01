import { describe, expect, it } from 'vitest'
import { isScalar, isSeq, parseDocument } from 'yaml'

import { prependArticleFrontmatter } from '#article/export'
import {
  readFrontmatterFields,
  updateFrontmatterField,
} from '#article/frontmatter-fields'

type FrontmatterField = { key: string; type: 'text' | 'list' | 'image' }

const textField: FrontmatterField = { key: 'sample-text', type: 'text' }
const listField: FrontmatterField = { key: 'sample-list', type: 'list' }
const imageField: FrontmatterField = { key: 'sample-image', type: 'image' }

describe('readFrontmatterFields', () => {
  it.each([
    ['plain string', "sample-text: 'a value'\n", 'a value'],
    ['date-looking text', 'sample-text: 2031-04-07\n', '2031-04-07'],
    ['number-looking text', 'sample-text: 42\n', '42'],
    ['boolean-looking text', 'sample-text: yes\n', 'yes'],
    ['empty value', 'sample-text:\n', undefined],
  ])('reads %s as text', (_name, source, expected) => {
    expect(
      readFrontmatterFields(source, [textField]).match(
        (values) => values['sample-text'],
        (error) => error.message,
      ),
    ).toEqual(expected)
  })

  it('keeps the template placeholders outside the selected field intact', () => {
    expect(
      readFrontmatterFields(
        'title: {{ title }}\ndate: {{ date }}\nsample-text: value\n',
        [textField],
      ).match(
        (values) => values,
        (error) => error.message,
      ),
    ).toEqual({ 'sample-text': 'value' })
  })

  it('reads unquoted dates and numbers in a list as the written strings', () => {
    expect(
      readFrontmatterFields('sample-list:\n  - 2031-04-07\n  - 42\n', [
        listField,
      ]).match(
        (values) => values,
        (error) => ({ error: error.message }),
      ),
    ).toEqual({ 'sample-list': ['2031-04-07', '42'] })
  })

  it.each([
    ['empty', 'sample-list:\n'],
    ['null', 'sample-list: null\n'],
    ['tilde', 'sample-list: ~\n'],
  ])('treats a %s list value as unset', (_name, source) => {
    expect(
      readFrontmatterFields(source, [listField]).match(
        (values) => values,
        (error) => ({ error: error.message }),
      ),
    ).toEqual({ 'sample-list': undefined })
  })

  it.each([
    ['text', textField, "sample-text: ''\n", { 'sample-text': undefined }],
    [
      'image',
      imageField,
      "sample-image: '  '\n",
      { 'sample-image': undefined },
    ],
  ])('treats an empty %s field as unset', (_name, field, source, expected) => {
    expect(
      readFrontmatterFields(source, [field]).match(
        (values) => values,
        (error) => ({ error: error.message }),
      ),
    ).toEqual(expected)
  })

  it('reads an unquoted number in an image field as the written string', () => {
    expect(
      readFrontmatterFields('sample-image: 42\n', [imageField]).match(
        (values) => values,
        (error) => ({ error: error.message }),
      ),
    ).toEqual({ 'sample-image': '42' })
  })

  it.each([
    { name: 'a comment only', source: '# memo\n' },
    { name: 'a document start marker only', source: '---\n' },
  ])('treats $name as an empty map', ({ source }) => {
    expect(
      readFrontmatterFields(source, [textField]).match(
        (values) => values,
        (error) => ({ error: error.message }),
      ),
    ).toEqual({ 'sample-text': undefined })
  })

  it.each([
    {
      name: 'syntax error',
      source: 'sample-text: [\n',
      field: textField,
      error: '保存されている YAML を読めません。',
    },
    {
      name: 'flow root',
      source: '{ sample-text: value }\n',
      field: textField,
      error: 'YAML の最上位が block 形式の map ではありません。',
    },
    {
      name: 'sequence for text',
      source: 'sample-text: [value]\n',
      field: textField,
      error: 'YAML の値の形が項目の種類と合いません。',
    },
    {
      name: 'scalar for list',
      source: 'sample-list: value\n',
      field: listField,
      error: 'YAML の値の形が項目の種類と合いません。',
    },
    {
      name: 'nested list item',
      source: 'sample-list:\n  - [value]\n',
      field: listField,
      error: 'YAML の値の形が項目の種類と合いません。',
    },
    {
      name: 'referenced anchor',
      source: 'sample-text: &shared value\nother: *shared\n',
      field: textField,
      error: '別の YAML キーがこの値を参照しています。',
    },
  ])('rejects $name', ({ source, field, error }) => {
    expect(
      readFrontmatterFields(source, [field]).match(
        (values) => ({ values }),
        (failure) => ({ error: failure.message }),
      ),
    ).toEqual({ error })
  })

  it.each([
    {
      name: 'a syntax error at the parser position',
      source: 'other: okay\nsample-text: "bad\\q"\n',
      expected: { kind: 'yaml', reason: 'syntax', line: 2 },
    },
    {
      name: 'an unclosed quote at the value start',
      source: "other: okay\nsample-text: 'unfinished\n",
      expected: { kind: 'yaml', reason: 'syntax', line: 2 },
    },
    {
      name: 'an unclosed flow list at the value start',
      source: 'other: okay\nsample-list: [\n  one,\n  two\n',
      expected: { kind: 'yaml', reason: 'syntax', line: 2 },
    },
    {
      name: 'an unclosed quote on the third line',
      source: `title: 'T'\ndate: 2032-04-09\nsummary: 'foo\n`,
      expected: { kind: 'yaml', reason: 'syntax', line: 3 },
    },
    {
      name: 'an unclosed flow list on the third line',
      source: `title: 'T'\ndate: 2032-04-09\ntopics: [a\n`,
      expected: { kind: 'yaml', reason: 'syntax', line: 3 },
    },
    {
      name: 'an unclosed quote in another field on the third line',
      source: `title: 'T'\ndate: 2032-04-09\ncover: 'x\n`,
      expected: { kind: 'yaml', reason: 'syntax', line: 3 },
    },
    {
      name: 'a duplicate key at its second occurrence',
      source: 'other: okay\nsample-text: first\nsample-text: second\n',
      expected: { kind: 'yaml', reason: 'duplicate', line: 3 },
    },
    {
      name: 'a root value at its content start',
      source: '# note\nhello\n',
      expected: { kind: 'yaml', reason: 'root', line: 2 },
    },
    {
      name: 'a value referenced by another key',
      source: '# note\nsample-text: &shared value\nother: *shared\n',
      expected: { kind: 'yaml', reason: 'referenced-value', line: 2 },
    },
    {
      name: 'a quoted scalar followed by another token',
      source: `title: 'T'\ndate: 2032-04-09\nsummary: "abc" def\n`,
      expected: { kind: 'yaml', reason: 'syntax', line: 3 },
    },
    {
      name: 'an apostrophe in a plain scalar before another error',
      source: `title: 'T'\ndate: 2032-04-09\nsummary: It's fine\nseries: a: b\n`,
      expected: { kind: 'yaml', reason: 'syntax', line: 4 },
    },
    {
      name: 'an opening bracket in a plain scalar before another error',
      source: `title: 'T'\ndate: 2032-04-09\nsummary: see [1\nseries: a: b\n`,
      expected: { kind: 'yaml', reason: 'syntax', line: 4 },
    },
    {
      name: 'a later quote token after an apostrophe in a plain scalar',
      source: `title: 'T'\ndate: 2032-04-09\nsummary: It's fine\ntopics: ['a]\n`,
      expected: { kind: 'yaml', reason: 'syntax', line: 4 },
    },
    {
      name: 'a block scalar with brackets before another error',
      source: `title: 'T'\ndate: 2032-04-09\nsummary: |\n  It's fine\ntopics: [a] b\n`,
      expected: { kind: 'yaml', reason: 'syntax', line: 5 },
    },
    {
      name: 'tab indentation',
      source: `title: 'T'\ndate: 2032-04-09\nsummary: body\n\tkey: value\n`,
      expected: { kind: 'yaml', reason: 'syntax', line: 4 },
    },
    {
      name: 'an over-indented key',
      source: `title: 'T'\ndate: 2032-04-09\nsummary: 'body'\n    extra: value\n`,
      expected: { kind: 'yaml', reason: 'syntax', line: 4 },
    },
    {
      name: 'a list item with inconsistent indentation',
      source: `title: 'T'\ndate: 2032-04-09\ntags:\n  - a\n - b\n`,
      expected: { kind: 'yaml', reason: 'syntax', line: 5 },
    },
    {
      name: 'a second document start marker',
      source: `title: 'T'\ndate: 2032-04-09\n---\n`,
      expected: { kind: 'yaml', reason: 'syntax', line: 3 },
    },
    {
      name: 'a sequence after a leading blank line',
      source: `\n- a\n`,
      expected: { kind: 'yaml', reason: 'root', line: 2 },
    },
    {
      name: 'a tilde root value',
      source: '~\n',
      expected: { kind: 'yaml', reason: 'root', line: 1 },
    },
    {
      name: 'a null root value',
      source: 'null\n',
      expected: { kind: 'yaml', reason: 'root', line: 1 },
    },
  ])('returns structured details for $name', ({ source, expected }) => {
    expect(
      readFrontmatterFields(source, [textField]).match(
        () => ({ kind: 'ok' }),
        (error) =>
          error.kind === 'yaml'
            ? { kind: error.kind, reason: error.reason, line: error.line }
            : { kind: error.kind, key: error.key, line: error.line },
      ),
    ).toEqual(expected)
  })

  it.each([
    {
      name: 'text field value',
      field: textField,
      source: 'other: okay\nsample-text: [one]\n',
      expected: {
        kind: 'field-type',
        key: 'sample-text',
        fieldType: 'text',
        line: 2,
      },
    },
    {
      name: 'list field value',
      field: listField,
      source: 'other: okay\nsample-list: one\n',
      expected: {
        kind: 'field-type',
        key: 'sample-list',
        fieldType: 'list',
        line: 2,
      },
    },
  ])(
    'returns structured details for a mismatched $name',
    ({ field, source, expected }) => {
      expect(
        readFrontmatterFields(source, [field]).match(
          () => ({ kind: 'ok' }),
          (error) =>
            error.kind === 'field-type'
              ? {
                  kind: error.kind,
                  key: error.key,
                  fieldType: error.fieldType,
                  line: error.line,
                }
              : { kind: error.kind, reason: error.reason, line: error.line },
        ),
      ).toEqual(expected)
    },
  )
})

describe('updateFrontmatterField', () => {
  it.each([
    {
      name: 'an unquoted scalar',
      source: 'sample-text: unchanged # note\n',
      field: textField,
      value: 'unchanged',
    },
    {
      name: 'a flow list',
      source: 'sample-list: [first, second]\n',
      field: listField,
      value: ['first', 'second'],
    },
  ])('keeps $name unchanged', ({ source, field, value }) => {
    expect(
      updateFrontmatterField(source, field, value).match(
        (next) => next,
        (error) => error.message,
      ),
    ).toEqual(source)
  })

  it.each([
    ['quotes and colon', 'A: “quoted”', "sample-text: 'A: “quoted”'\n"],
    ['newlines', 'first\nsecond', 'sample-text: "first\\nsecond"\n'],
    ['date text', '2031-04-07', "sample-text: '2031-04-07'\n"],
    ['boolean-like text', 'yes', "sample-text: 'yes'\n"],
  ])('writes %s as a YAML string', (_name, value, expected) => {
    expect(
      updateFrontmatterField('', textField, value).match(
        (next) => ({
          source: next,
          restored: parseDocument(next).get('sample-text'),
        }),
        (error) => ({ error: error.message }),
      ),
    ).toEqual({
      source: expected,
      restored: value,
    })
  })

  it('keeps quoted newline values intact after adding export frontmatter', () => {
    const value = 'first: line\nsecond: "quoted"'
    const written = updateFrontmatterField('', textField, value).unwrapOr('')
    const exported = prependArticleFrontmatter(written, 'body')
    const exportedFrontmatter = exported.slice(
      4,
      exported.indexOf('\n---\n', 4),
    )

    expect(
      readFrontmatterFields(exportedFrontmatter, [textField]).match(
        (values) => values['sample-text'],
        (error) => error.message,
      ),
    ).toEqual(value)
  })

  it('replaces only the selected value and preserves nearby source', () => {
    const source =
      '# kept\nother: untouched # note\nsample-text: old # inline note\nlast: same\n'

    expect(
      updateFrontmatterField(source, textField, 'new').match(
        (next) => next,
        (error) => error.message,
      ),
    ).toEqual(
      "# kept\nother: untouched # note\nsample-text: 'new' # inline note\nlast: same\n",
    )
  })

  it('replaces a block scalar and preserves the adjacent key', () => {
    expect(
      updateFrontmatterField(
        'sample-text: |-\n  old line\nother: same\n',
        textField,
        'first\nsecond',
      ).match(
        (next) => ({
          source: next,
          restored: readFrontmatterFields(next, [textField]).match(
            (values) => values['sample-text'],
            (error) => error.message,
          ),
        }),
        (error) => ({ error: error.message }),
      ),
    ).toEqual({
      source: 'sample-text: "first\\nsecond"\nother: same\n',
      restored: 'first\nsecond',
    })
  })

  it('removes an empty field and keeps the other lines intact', () => {
    expect(
      updateFrontmatterField(
        'before: same\nsample-text: old # remove with the field\nafter: same\n',
        textField,
        '  ',
      ).match(
        (next) => next,
        (error) => error.message,
      ),
    ).toEqual('before: same\nafter: same\n')
  })

  it('keeps an unchanged empty YAML value', () => {
    expect(
      updateFrontmatterField(
        'before: same\nsample-text: # keep other lines\nafter: same\n',
        textField,
        undefined,
      ).match(
        (next) => next,
        (error) => error.message,
      ),
    ).toEqual('before: same\nsample-text: # keep other lines\nafter: same\n')
  })

  it('fills an empty list value with a block sequence', () => {
    expect(
      updateFrontmatterField('sample-list:\nother: same\n', listField, [
        'first',
      ]).match(
        (next) => next,
        (error) => error.message,
      ),
    ).toEqual("sample-list:\n  - 'first'\nother: same\n")
  })

  it('fills an empty list value and keeps its inline comment', () => {
    expect(
      updateFrontmatterField(
        'sample-list: # keep this note\nother: same\n',
        listField,
        ['first'],
      ).match(
        (next) => {
          const document = parseDocument(next)
          const node = document.get('sample-list', true)
          const otherNode = document.get('other', true)
          return {
            source: next,
            parsed: {
              'sample-list':
                isSeq(node) && isScalar(node.items[0])
                  ? [node.items[0].value]
                  : [],
              other: isScalar(otherNode) ? otherNode.value : undefined,
            },
          }
        },
        (error) => ({ error: error.message }),
      ),
    ).toEqual({
      source: "sample-list: ['first'] # keep this note\nother: same\n",
      parsed: { 'sample-list': ['first'], other: 'same' },
    })
  })

  it('removes a block value without removing the next key', () => {
    expect(
      updateFrontmatterField(
        'before: same\nsample-text: |-\n  old line\nafter: same\n',
        textField,
        undefined,
      ).match(
        (next) => next,
        (error) => error.message,
      ),
    ).toEqual('before: same\nafter: same\n')
  })

  it('fills a key with an empty value without changing its comment', () => {
    expect(
      updateFrontmatterField(
        'sample-text: # keep this note\nother: same\n',
        textField,
        'filled',
      ).match(
        (next) => next,
        (error) => error.message,
      ),
    ).toEqual("sample-text: 'filled' # keep this note\nother: same\n")
  })

  it('writes a list as quoted block items and removes duplicate values', () => {
    const next = updateFrontmatterField(
      'other: same\nsample-list: [old]\n',
      listField,
      [' first ', 'second', 'first'],
    )

    expect(
      next.match(
        (value) => ({
          source: value,
          parsed: (() => {
            const node = parseDocument(value).get('sample-list', true)
            return isSeq(node)
              ? node.items.map((item) => (isScalar(item) ? item.value : null))
              : null
          })(),
        }),
        (error) => error.message,
      ),
    ).toEqual({
      source: "other: same\nsample-list: ['first', 'second']\n",
      parsed: ['first', 'second'],
    })
  })

  it.each([
    {
      name: 'an anchored empty value',
      source: 'sample-text: &shared\n',
      field: textField,
      value: 'new',
    },
    {
      name: 'a tagged empty value',
      source: 'sample-text: !!str\n',
      field: textField,
      value: 'new',
    },
    {
      name: 'a key after the document end marker',
      source: 'other: same\n...\n',
      field: textField,
      value: 'new',
    },
    {
      name: 'a key after an indented root map',
      source: '  other: same\n',
      field: textField,
      value: 'new',
    },
  ])('rejects an update that would make YAML invalid after $name', (test) => {
    expect(
      updateFrontmatterField(test.source, test.field, test.value).match(
        (source) => ({ source }),
        (error) => ({ error: error.message }),
      ),
    ).toEqual({ error: 'YAML の更新結果を確認できません。' })
  })

  it.each([
    {
      name: 'a comment only',
      source: '# memo\n',
      expected: "# memo\nsample-text: 'new'\n",
    },
    {
      name: 'a document start marker only',
      source: '---\n',
      expected: "---\nsample-text: 'new'\n",
    },
    {
      name: 'a comment without a terminal newline',
      source: '# memo',
      expected: "# memo\nsample-text: 'new'\n",
    },
    {
      name: 'a document start marker without a terminal newline',
      source: '---',
      expected: "---\nsample-text: 'new'\n",
    },
  ])('adds a field to $name without rewriting it', ({ source, expected }) => {
    const next = updateFrontmatterField(source, textField, 'new')

    expect(
      next.match(
        (updated) => ({
          source: updated,
          value: readFrontmatterFields(updated, [textField]).match(
            (values) => values['sample-text'],
            () => undefined,
          ),
        }),
        (error) => ({ error: error.message }),
      ),
    ).toEqual({ source: expected, value: 'new' })
  })

  it.each([
    {
      name: 'a block sequence',
      source: 'sample-collection:\n  - first',
      expected: "sample-collection:\n  - first\nsample-text: 'new'\n",
    },
    {
      name: 'a block map',
      source: 'sample-map:\n  nested: value',
      expected: "sample-map:\n  nested: value\nsample-text: 'new'\n",
    },
  ])('appends a field after $name without changing the collection', (test) => {
    expect(
      updateFrontmatterField(test.source, textField, 'new').match(
        (source) => source,
        (error) => error.message,
      ),
    ).toEqual(test.expected)
  })

  it.each([
    {
      name: 'a literal block scalar',
      source: `sample-block: |
  a`,
      expected: `sample-block: |
  a
sample-text: 'new'
`,
      blockValue: 'a\n',
    },
    {
      name: 'a folded block scalar with strip chomping',
      source: `sample-block: >-
  a`,
      expected: `sample-block: >-
  a
sample-text: 'new'
`,
      blockValue: 'a',
    },
    {
      name: 'a literal block scalar with keep chomping',
      source: `sample-block: |+
  a`,
      expected: `sample-block: |+
  a
sample-text: 'new'
`,
      blockValue: 'a\n',
    },
  ])('appends a field after $name without changing its value', (test) => {
    const next = updateFrontmatterField(test.source, textField, 'new').match(
      (source) => ({
        source,
        blockValue: readFrontmatterFields(source, [
          { key: 'sample-block', type: 'text' },
        ]).match(
          (values) => values['sample-block'],
          (error) => error.message,
        ),
      }),
      (error) => ({ error: error.message }),
    )

    expect(next).toEqual({ source: test.expected, blockValue: test.blockValue })
  })

  it.each([
    {
      name: 'a top-level literal block scalar with keep chomping',
      source: `sample-block: |+
  a
sample-text: old


`,
    },
    {
      name: 'a top-level folded block scalar with keep chomping',
      source: `sample-block: >+
  a
sample-text: old


`,
    },
    {
      name: 'a nested literal block scalar with keep chomping',
      source: `sample-map:
  sample-block: |+
    a
sample-text: old


`,
    },
    {
      name: 'a nested folded block scalar with keep chomping',
      source: `sample-map:
  sample-block: >+
    a
sample-text: old


`,
    },
  ])('rejects deleting a field when it changes $name', ({ source }) => {
    expect(
      updateFrontmatterField(source, textField, undefined).match(
        (updated) => ({ source: updated }),
        (error) => ({ error: error.message }),
      ),
    ).toEqual({ error: 'YAML の更新結果を確認できません。' })
  })

  it.each([
    {
      name: 'template placeholders',
      source: 'title: {{ title }}\ndate: {{ date }}\nsample-text: old\n',
      expected: "title: {{ title }}\ndate: {{ date }}\nsample-text: 'new'\n",
    },
    {
      name: 'an unrelated anchor and alias',
      source:
        'sample-linked: &shared value\nsample-copy: *shared\nsample-text: old\n',
      expected:
        "sample-linked: &shared value\nsample-copy: *shared\nsample-text: 'new'\n",
    },
  ])(
    'keeps $name intact when updating another field',
    ({ source, expected }) => {
      expect(
        updateFrontmatterField(source, textField, 'new').match(
          (updated) => updated,
          (error) => error.message,
        ),
      ).toEqual(expected)
    },
  )

  it('allows adding a field after deleting the last key and keeping its comment', () => {
    const deleted = updateFrontmatterField(
      'sample-text: old\n# memo\n',
      textField,
      undefined,
    )
    const added = deleted.andThen((source) =>
      updateFrontmatterField(source, imageField, 'sample-file.svg'),
    )

    expect(
      added.match(
        (source) => source,
        (error) => error.message,
      ),
    ).toEqual("# memo\nsample-image: 'sample-file.svg'\n")
  })

  it('replaces a block list without joining the following key', () => {
    expect(
      updateFrontmatterField(
        "sample-list:\n  - 'old'\nother: same\n",
        listField,
        ['new'],
      ).match(
        (next) => next,
        (error) => error.message,
      ),
    ).toEqual("sample-list:\n  - 'new'\nother: same\n")
  })

  it('removes a block list without removing the following key', () => {
    expect(
      updateFrontmatterField(
        "sample-list:\n  - 'old'\nother: same\n",
        listField,
        undefined,
      ).match(
        (next) => next,
        (error) => error.message,
      ),
    ).toEqual('other: same\n')
  })

  it('does not replace a value referenced by another key', () => {
    expect(
      updateFrontmatterField(
        'sample-text: &shared value\nother: *shared\n',
        textField,
        'new',
      ).match(
        (next) => next,
        (error) => error.message,
      ),
    ).toEqual('別の YAML キーがこの値を参照しています。')
  })

  it('does not replace a value whose nested anchor is referenced elsewhere', () => {
    expect(
      updateFrontmatterField(
        'sample-list:\n  - &shared value\nother: *shared\n',
        listField,
        ['new'],
      ).match(
        (next) => ({ source: next }),
        (error) => ({ error: error.message }),
      ),
    ).toEqual({ error: '別の YAML キーがこの値を参照しています。' })
  })

  it('does not change a field whose stored value has the wrong shape', () => {
    expect(
      updateFrontmatterField('sample-text: [old]\n', textField, 'new').match(
        (next) => ({ source: next }),
        (error) => ({ error: error.message }),
      ),
    ).toEqual({ error: 'YAML の値の形が項目の種類と合いません。' })
  })
})
