import '#index.css'

import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'

import { ArticlePublishFrontmatter } from '#components/article-publish-frontmatter'

let host: HTMLDivElement
let root: Root

function renderFrontmatter(frontmatter: string) {
  function Harness() {
    const [value, setValue] = useState(frontmatter)
    return (
      <dl>
        <ArticlePublishFrontmatter
          dateUnavailable={false}
          frontmatter={value}
          lockedDateLine="date: 2031-01-02"
          onChange={setValue}
        />
      </dl>
    )
  }

  act(() => {
    root.render(<Harness />)
  })
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  await page.viewport(1280, 800)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => {
    root.unmount()
  })
  host.remove()
  vi.unstubAllGlobals()
})

describe('article publish frontmatter', () => {
  it.each([
    {
      name: 'returns the caret to the end of the locked date after an edit',
      frontmatter: 'title: Entry\ndate: 2031-01-02\ntags: [one]',
      caretLine: 'date: 2031-01-02',
      caretOffset: 7,
      expected: 'title: Entry\ndate: 2031-01-02\ntags: [one]',
      expectedSelectionLine: 'date: 2031-01-02',
      expectedSelectionOffset: 16,
    },
    {
      name: 'keeps the caret in tags when it removes a duplicate date',
      frontmatter:
        'title: Entry\ndate: 2031-01-02\ndate: 2034-08-09\ntags: [one]',
      caretLine: 'tags: [one]',
      caretOffset: 6,
      expected: 'title: Entry\ndate: 2031-01-02\ntags: x[one]',
      expectedSelectionLine: 'tags: x[one]',
      expectedSelectionOffset: 7,
    },
  ])('$name', async (scenario) => {
    renderFrontmatter(scenario.frontmatter)
    const textarea = host.querySelector<HTMLTextAreaElement>('textarea')
    if (textarea === null) throw new Error('Frontmatter input is missing')
    const caret = scenario.frontmatter.indexOf(scenario.caretLine)
    textarea.setSelectionRange(
      caret + scenario.caretOffset,
      caret + scenario.caretOffset,
    )

    await act(async () => {
      await userEvent.type(textarea, 'x')
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          resolve()
        })
      })
    })

    const expectedSelection =
      scenario.expected.indexOf(scenario.expectedSelectionLine) +
      scenario.expectedSelectionOffset
    const readOutput = () => ({
      value: textarea.value,
      selectionStart: textarea.selectionStart,
    })
    expect(readOutput()).toEqual({
      value: scenario.expected,
      selectionStart: expectedSelection,
    })
  })
})
