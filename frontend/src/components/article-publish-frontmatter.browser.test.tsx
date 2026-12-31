import '#index.css'

import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'

import { ArticlePublishFrontmatter } from '#components/article-publish-frontmatter'

let host: HTMLDivElement
let root: Root

function renderFrontmatter(frontmatter: string) {
  const changes: string[] = []
  function Harness() {
    const [value, setValue] = useState(frontmatter)
    return (
      <dl>
        <ArticlePublishFrontmatter
          dateUnavailable={false}
          frontmatter={value}
          lockedDateLine="date: 2031-01-02"
          onChange={(next) => {
            changes.push(next)
            setValue(next)
          }}
        />
      </dl>
    )
  }

  act(() => {
    root.render(<Harness />)
  })
  return changes
}

function readFrontmatterState(
  textarea: HTMLTextAreaElement,
  changes: string[],
) {
  return {
    value: textarea.value,
    changes: [...changes],
    selectionStart: textarea.selectionStart,
    selectionEnd: textarea.selectionEnd,
  }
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
      name: 'rejects backspace at the start of the locked date line',
      edit: async (textarea: HTMLTextAreaElement, dateStart: number) => {
        textarea.setSelectionRange(dateStart, dateStart)
        await userEvent.keyboard('{Backspace}')
        return dateStart - 1
      },
    },
    {
      name: 'rejects input before the locked date line',
      edit: async (textarea: HTMLTextAreaElement, dateStart: number) => {
        textarea.setSelectionRange(dateStart, dateStart)
        await userEvent.type(textarea, 'x')
        return dateStart
      },
    },
    {
      name: 'rejects deleting the colon in the locked date line',
      edit: async (textarea: HTMLTextAreaElement, dateStart: number) => {
        const colon = dateStart + 'date'.length
        textarea.setSelectionRange(colon, colon)
        await userEvent.keyboard('{Delete}')
        return colon
      },
    },
    {
      name: 'rejects deleting the locked date line',
      edit: async (textarea: HTMLTextAreaElement, dateStart: number) => {
        textarea.setSelectionRange(dateStart, dateStart + 17)
        await userEvent.keyboard('{Backspace}')
        return dateStart
      },
    },
    {
      name: 'rejects adding a duplicate date line',
      edit: async (textarea: HTMLTextAreaElement) => {
        await userEvent.fill(
          textarea,
          `title: Entry\ndate: 2031-01-02\ndate: 2034-08-09\ntags: [one]`,
        )
        return 'title: Entry\ndate: 2031-01-02\ntags: [one]'.length
      },
    },
  ])('$name', async ({ edit }) => {
    const original = 'title: Entry\ndate: 2031-01-02\ntags: [one]'
    const changes = renderFrontmatter(original)
    const textarea = host.querySelector<HTMLTextAreaElement>('textarea')
    if (textarea === null) throw new Error('Frontmatter input is missing')
    const dateStart = original.indexOf('date:')

    let expectedSelection = 0
    await act(async () => {
      textarea.focus()
      expectedSelection = await edit(textarea, dateStart)
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          resolve()
        })
      })
    })

    expect(readFrontmatterState(textarea, changes)).toEqual({
      value: original,
      changes: [],
      selectionStart: expectedSelection,
      selectionEnd: expectedSelection,
    })
  })

  it('allows editing another line while keeping the locked date', async () => {
    const original = 'title: Entry\ndate: 2031-01-02\ntags: [one]'
    const changes = renderFrontmatter(original)
    const textarea = host.querySelector<HTMLTextAreaElement>('textarea')
    if (textarea === null) throw new Error('Frontmatter input is missing')
    const insertionPoint = original.indexOf('[one]') + 1

    await act(async () => {
      textarea.setSelectionRange(insertionPoint, insertionPoint)
      await userEvent.type(textarea, 'x')
    })

    expect(readFrontmatterState(textarea, changes)).toEqual({
      value: 'title: Entry\ndate: 2031-01-02\ntags: [xone]',
      changes: ['title: Entry\ndate: 2031-01-02\ntags: [xone]'],
      selectionStart: insertionPoint + 1,
      selectionEnd: insertionPoint + 1,
    })
  })

  it('allows adding another line while keeping the locked date', async () => {
    const original = 'title: Entry\ndate: 2031-01-02'
    const changes = renderFrontmatter(original)
    const textarea = host.querySelector<HTMLTextAreaElement>('textarea')
    if (textarea === null) throw new Error('Frontmatter input is missing')
    const next = `${original}\nsummary: note`

    await act(async () => {
      await userEvent.fill(textarea, next)
    })

    expect(readFrontmatterState(textarea, changes)).toEqual({
      value: next,
      changes: [next],
      selectionStart: next.length,
      selectionEnd: next.length,
    })
  })
})
