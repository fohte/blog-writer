import { act } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'

import { mountMarkdownEditor } from '#editor/__tests__/markdown-editor-setup.test'

const imageSource =
  "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='1'%20height='1'%3E%3C/svg%3E"
const firstImage = `![First](${imageSource})`
const secondImage = `![Second](${imageSource})`
const imageGrid = `<ImageGrid>
  ${firstImage}
${secondImage}
</ImageGrid>`
const firstCard = '<CardLink href="https://docs.example.test/first" />'
const secondCard = '<CardLink href="https://docs.example.test/second" />'
const multilineCard = [
  '<CardLink',
  '  href="https://docs.example.test/multiline"',
  '  title="A title with > in it"',
  '  />',
].join('\n')

describe('MDX component block movement', () => {
  it('moves the complete ImageGrid as one block', async () => {
    const source = `Before.

${imageGrid}

${firstCard}
${secondCard}

After.`
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      initialSelection: { anchor: source.length },
      enableBlockMovement: true,
    })
    if (!content) throw new Error('The Markdown editor did not mount')
    const grid = await vi.waitUntil(() => {
      const grid = content.querySelector('.cm-markdown-block-widget .grid')
      return grid
    })

    await act(async () => {
      await userEvent.click(grid)
      await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}')
    })

    const readOutput = () => ({
      body: body.toJSON(),
      cardCount: content.querySelectorAll('.cm-markdown-block-widget a').length,
      gridCount: content.querySelectorAll('.cm-markdown-block-widget .grid')
        .length,
      imageSources: [
        ...content.querySelectorAll('.cm-markdown-block-widget .grid img'),
      ].map((image) => image.getAttribute('src')),
    })
    expect(readOutput()).toEqual({
      body: `${imageGrid}\n\nBefore.\n\n${firstCard}\n${secondCard}\n\nAfter.`,
      cardCount: 2,
      gridCount: 0,
      imageSources: [],
    })
  })

  it('moves an adjacent CardLink independently', async () => {
    const source = `Before.

${firstCard}
${secondCard}

After.`
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      initialSelection: { anchor: source.length },
      enableBlockMovement: true,
    })
    if (!content) throw new Error('The Markdown editor did not mount')
    const cardWidgets = await vi.waitUntil(() => {
      const widgets = [
        ...content.querySelectorAll<HTMLElement>('.cm-markdown-block-widget'),
      ].filter((widget) => widget.querySelector('a'))
      return widgets.length === 2 ? widgets : undefined
    })
    const secondWidget = cardWidgets.find(
      (widget) =>
        widget.querySelector('a')?.getAttribute('href') ===
        'https://docs.example.test/second',
    )
    if (!secondWidget) throw new Error('The second CardLink preview is missing')

    await act(async () => {
      await userEvent.click(secondWidget)
      await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}')
    })

    const readOutput = () => ({
      body: body.toJSON(),
      cardHrefs: [
        ...content.querySelectorAll<HTMLAnchorElement>(
          '.cm-markdown-block-widget a',
        ),
      ].map((card) => card.getAttribute('href')),
    })
    expect(readOutput()).toEqual({
      body: `Before.\n\n${secondCard}\n\n${firstCard}\nAfter.`,
      cardHrefs: ['https://docs.example.test/first'],
    })
  })

  it('moves a multiline CardLink independently from the paragraph before it', async () => {
    const source = `Before.\n\n${multilineCard}\n\nAfter.`
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      initialSelection: { anchor: source.length },
      enableBlockMovement: true,
    })
    if (!content) throw new Error('The Markdown editor did not mount')
    const cardWidget = await vi.waitUntil(() => {
      const widget = [
        ...content.querySelectorAll<HTMLElement>('.cm-markdown-block-widget'),
      ].find(
        (candidate) =>
          candidate
            .querySelector<HTMLAnchorElement>('a')
            ?.getAttribute('href') === 'https://docs.example.test/multiline',
      )
      return widget
    })
    await act(async () => {
      await userEvent.click(cardWidget)
      await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}')
    })

    const readOutput = () => ({
      body: body.toJSON(),
      cardHrefs: [
        ...content.querySelectorAll<HTMLAnchorElement>(
          '.cm-markdown-block-widget a',
        ),
      ].map((card) => card.getAttribute('href')),
    })
    expect(readOutput()).toEqual({
      body: `${multilineCard}\n\nBefore.\n\nAfter.`,
      cardHrefs: [],
    })
  })
})
