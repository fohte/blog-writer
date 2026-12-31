import '#index.css'

import { EditorView } from '@codemirror/view'
import { errAsync, okAsync, ResultAsync } from 'neverthrow'
import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'

import { createMdxCardLinkPreview } from '#components/mdx-card-link-preview'
import { mountMarkdownEditor } from '#editor/__tests__/markdown-editor-setup.test'
import { DomWidget } from '#editor/dom-widget'
import type { OgpFetcher, OgpResponse } from '#lib/ogp-api'

const cardSource = '<CardLink href="https://docs.example.test/guide" />'
const metadata = {
  available: true,
  description: 'A useful description.',
  final_url: 'https://docs.example.test/guide',
  image:
    'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="160" height="100"%3E%3Crect width="160" height="100" fill="%23dbeafe"/%3E%3C/svg%3E',
  title: 'A useful guide',
}

function editorLines(content: HTMLElement | null): string[] {
  return [...(content?.querySelectorAll<HTMLElement>('.cm-line') ?? [])].map(
    (line) => line.textContent,
  )
}

async function openCardLinkEditor(
  source: string,
  fetchOgp?: OgpFetcher,
  enableBlockMovement = false,
) {
  const editorFetcher = fetchOgp ?? (() => errAsync(new Error('offline')))
  const mounted = mountMarkdownEditor(source, [], undefined, {
    fetchOgp: editorFetcher,
    ...(enableBlockMovement ? { enableBlockMovement: true } : {}),
  })
  const view = mounted.content ? EditorView.findFromDOM(mounted.content) : null
  if (!view || !mounted.content)
    throw new Error('The Markdown editor did not mount')

  view.dispatch({
    selection: { anchor: source.indexOf('<CardLink') + 1 },
  })
  const trigger = await vi.waitUntil(() => {
    const button = [
      ...(mounted.content?.querySelectorAll('button') ?? []),
    ].find(
      (candidate) => candidate.textContent === 'タイトル・説明文・画像を指定',
    )
    return button
  })
  await userEvent.click(trigger)
  const title = await vi.waitUntil(
    () =>
      mounted.content?.querySelector<HTMLInputElement>('#card-link-title') ??
      undefined,
  )
  return { ...mounted, title, view }
}

describe('Markdown MDX component previews', () => {
  afterEach(async () => {
    await page.viewport(390, 660)
    document.documentElement.classList.remove('dark')
  })

  it('edits attributes on a multiline CardLink without changing its other source', async () => {
    const source = [
      'before',
      '<CardLink',
      '  href="https://docs.example.test/guide?first=1&amp;second=2"',
      '  title="old"',
      '  data-note="left > right"',
      '  data-extra="keep"',
      '/>',
      'after',
    ].join('\n')
    const { body, content, title } = await openCardLinkEditor(source)
    title.setSelectionRange(1, 1)
    await userEvent.type(title, 'Q')
    const description = content?.querySelector<HTMLTextAreaElement>(
      '#card-link-description',
    )
    if (!description) throw new Error('The CardLink editor did not mount')
    await userEvent.fill(description, 'Line 1\nLine 2 & "quote" <tag> >')

    const readOutput = () => ({
      body: body.toJSON(),
      description: description.value,
      focused: document.activeElement === description,
      title: title.value,
      titleSelection: title.selectionStart,
    })
    expect(readOutput()).toEqual({
      body: [
        'before',
        '<CardLink',
        '  href="https://docs.example.test/guide?first=1&amp;second=2"',
        '  title="oQld"',
        '  data-note="left > right"',
        '  data-extra="keep"',
        '  description="Line 1 Line 2 &amp; &quot;quote&quot; &lt;tag&gt; &gt;"',
        '/>',
        'after',
      ].join('\n'),
      description: 'Line 1 Line 2 & "quote" <tag> >',
      focused: true,
      title: 'oQld',
      titleSelection: 2,
    })
  })

  it('keeps the CardLink editor trigger current after an href edit', async () => {
    const source = '<CardLink href="https://docs.example.test/guide" />'
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      fetchOgp: () => errAsync(new Error('offline')),
      initialSelection: { anchor: source.indexOf('guide') },
      enableBlockMovement: true,
    })
    if (!content) throw new Error('The Markdown editor did not mount')
    const view = EditorView.findFromDOM(content)
    if (!view) throw new Error('The Markdown editor view did not mount')
    const insertion = '-updated'
    const insertionPosition = source.indexOf('" />')
    const edited =
      source.slice(0, insertionPosition) +
      insertion +
      source.slice(insertionPosition)
    act(() => {
      view.dispatch({
        changes: { from: insertionPosition, insert: insertion },
      })
    })
    await vi.waitUntil(() => (body.toJSON() === edited ? true : undefined))

    const trigger = await vi.waitUntil(() =>
      [...content.querySelectorAll<HTMLButtonElement>('button')].find(
        (button) => button.textContent === 'タイトル・説明文・画像を指定',
      ),
    )
    await userEvent.click(trigger)
    await vi.waitUntil(() =>
      content.querySelector('#card-link-title') ? true : undefined,
    )

    const readOutput = () => ({
      body: body.toJSON(),
      editorRange: {
        from: view.state.selection.main.from,
        to: view.state.selection.main.to,
      },
      openEditorCount: content.querySelectorAll('#card-link-title').length,
    })
    expect(readOutput()).toEqual({
      body: edited,
      editorRange: { from: 0, to: edited.length },
      openEditorCount: 1,
    })
  })

  it('decodes only the supported manual attribute entities', async () => {
    const source =
      '<CardLink href="https://docs.example.test/guide" title="A &quot; &apos; &#39; &lt; &gt; &amp; &amp;quot;" />'
    const { title } = await openCardLinkEditor(source)

    const readOutput = () => ({ title: title.value })
    expect(readOutput()).toEqual({
      title: "A \" ' ' < > & &quot;",
    })
  })

  it('removes only the selected manual attribute when returning to automatic details', async () => {
    const source =
      '<CardLink href="https://docs.example.test/guide" title="manual" description="keep this" data-note="keep too" />'
    const { body, content, title } = await openCardLinkEditor(source, () =>
      okAsync(metadata),
    )
    await vi.waitUntil(() => title.placeholder === metadata.title)
    const reset = [...(content?.querySelectorAll('button') ?? [])].find(
      (button) => button.textContent === '自動取得に戻す',
    )
    if (!reset) throw new Error('The reset button did not mount')
    await userEvent.click(reset)

    const readOutput = () => ({
      body: body.toJSON(),
      automaticTitle: title.placeholder,
      focused: document.activeElement === title,
      previewTitle: content?.querySelector('[data-mdx-card-link] p:first-child')
        ?.textContent,
      title: title.value,
    })
    expect(readOutput()).toEqual({
      body: '<CardLink href="https://docs.example.test/guide" description="keep this" data-note="keep too" />',
      automaticTitle: metadata.title,
      focused: true,
      previewTitle: metadata.title,
      title: '',
    })
  })

  it.each([
    {
      field: 'description',
      resetIndex: 0,
      source:
        '<CardLink href="https://docs.example.test/guide" description="manual description" image="https://assets.example.test/images/manual.webp" />',
      expectedBody:
        '<CardLink href="https://docs.example.test/guide" image="https://assets.example.test/images/manual.webp" />',
    },
    {
      field: 'image',
      resetIndex: 1,
      source:
        '<CardLink href="https://docs.example.test/guide" description="manual description" image="https://assets.example.test/images/manual.webp" />',
      expectedBody:
        '<CardLink href="https://docs.example.test/guide" description="manual description" />',
    },
  ] as const)(
    'returns focus to the $field field after restoring automatic details',
    async ({ field, resetIndex, source, expectedBody }) => {
      const { body, content } = await openCardLinkEditor(source, () =>
        okAsync(metadata),
      )
      const resets = [
        ...(content?.querySelectorAll<HTMLButtonElement>('button') ?? []),
      ].filter((button) => button.textContent === '自動取得に戻す')
      const reset = resets[resetIndex]
      const input = content?.querySelector<
        HTMLInputElement | HTMLTextAreaElement
      >(`#card-link-${field}`)
      if (!reset || !input)
        throw new Error(`The ${field} reset control did not mount`)
      await userEvent.click(reset)

      const readOutput = () => ({
        body: body.toJSON(),
        focused: document.activeElement === input,
        value: input.value,
      })
      expect(readOutput()).toEqual({
        body: expectedBody,
        focused: true,
        value: '',
      })
    },
  )

  it('undoes title edits from inside the CardLink editor', async () => {
    const { body, content, title } = await openCardLinkEditor(cardSource)
    await userEvent.fill(title, 'manual title')
    const modifier = navigator.platform.includes('Mac') ? 'Meta' : 'Control'
    await userEvent.keyboard(`{${modifier}>}z{/${modifier}}`)

    const readOutput = () => ({
      body: body.toJSON(),
      focused: document.activeElement === title,
      panelCount: content?.querySelectorAll('#card-link-title').length,
      title: title.value,
    })
    expect(readOutput()).toEqual({
      body: cardSource,
      focused: true,
      panelCount: 1,
      title: '',
    })
  })

  it('reapplies an undone title edit without losing focus', async () => {
    const { body, title } = await openCardLinkEditor(cardSource)
    await userEvent.fill(title, 'manual title')
    const modifier = navigator.platform.includes('Mac') ? 'Meta' : 'Control'
    await userEvent.keyboard(`{${modifier}>}z{/${modifier}}`)
    if (modifier === 'Meta')
      await userEvent.keyboard('{Meta>}{Shift>}z{/Shift}{/Meta}')
    else await userEvent.keyboard('{Control>}y{/Control}')

    const readOutput = () => ({
      body: body.toJSON(),
      focused: document.activeElement === title,
      title: title.value,
    })
    expect(readOutput()).toEqual({
      body: '<CardLink href="https://docs.example.test/guide" title="manual title" />',
      focused: true,
      title: 'manual title',
    })
  })

  it.each([{ action: 'Escape' }, { action: 'close button' }])(
    'closes the CardLink editor with $action without changing the source',
    async ({ action }) => {
      const { body, content, view } = await openCardLinkEditor(cardSource)
      if (action === 'Escape') {
        await userEvent.keyboard('{Escape}')
      } else {
        const close = content?.querySelector<HTMLButtonElement>(
          '[aria-label="カードの内容"] button',
        )
        if (!close) throw new Error('The close button did not mount')
        await userEvent.click(close)
      }
      await vi.waitUntil(() =>
        content?.querySelector('#card-link-title') === null ? true : undefined,
      )
      await userEvent.keyboard('x')

      const readOutput = () => ({
        body: body.toJSON(),
        editorFocused: document.activeElement === view.contentDOM,
        openEditorCount: content?.querySelectorAll('#card-link-title').length,
      })
      expect(readOutput()).toEqual({
        body: `${cardSource}x`,
        editorFocused: true,
        openEditorCount: 0,
      })
    },
  )

  it('keeps focus in the editor when its note is clicked', async () => {
    const { body, content, view } = await openCardLinkEditor(cardSource)
    const note = content?.querySelector<HTMLElement>(
      '[aria-label="カードの内容"] > div > p',
    )
    if (!note) throw new Error('The CardLink editor note did not mount')
    await userEvent.click(note)
    await userEvent.keyboard('{Escape}')
    await vi.waitUntil(() =>
      content?.querySelector('#card-link-title') === null ? true : undefined,
    )

    const readOutput = () => ({
      body: body.toJSON(),
      editorFocused: document.activeElement === view.contentDOM,
      openEditorCount: content?.querySelectorAll('#card-link-title').length,
    })
    expect(readOutput()).toEqual({
      body: cardSource,
      editorFocused: true,
      openEditorCount: 0,
    })
  })

  it.each([
    { label: 'PC', viewportWidth: 1280 },
    { label: 'iPhone', viewportWidth: 390 },
  ])(
    'keeps CardLink editing focused after clicking the $label preview',
    async ({ viewportWidth }) => {
      await page.viewport(viewportWidth, 800)
      const { body, content, title, view } =
        await openCardLinkEditor(cardSource)
      const preview = await vi.waitUntil(() =>
        [
          ...(content?.querySelectorAll<HTMLAnchorElement>(
            '[data-mdx-card-link]',
          ) ?? []),
        ].find((card) => card.getBoundingClientRect().width > 0),
      )
      const preventPreviewNavigation = (event: Event) => {
        const target = event.target
        if (target instanceof Element && target.closest('[data-mdx-card-link]'))
          event.preventDefault()
      }
      document.addEventListener('click', preventPreviewNavigation, true)
      try {
        await userEvent.click(preview)
        const focusedAfterPreviewClick = document.activeElement === title
        await userEvent.keyboard('z')
        await userEvent.keyboard('{Escape}')
        await vi.waitUntil(() =>
          content?.querySelector('#card-link-title') === null
            ? true
            : undefined,
        )

        const readOutput = () => ({
          body: body.toJSON(),
          editorFocused: document.activeElement === view.contentDOM,
          focusedAfterPreviewClick,
          openEditorCount: content?.querySelectorAll('#card-link-title').length,
        })
        expect(readOutput()).toEqual({
          body: '<CardLink href="https://docs.example.test/guide" title="z" />',
          editorFocused: true,
          focusedAfterPreviewClick: true,
          openEditorCount: 0,
        })
      } finally {
        document.removeEventListener('click', preventPreviewNavigation, true)
      }
    },
  )

  it.each([
    { label: 'PC', viewportWidth: 1280 },
    { label: 'iPhone', viewportWidth: 390 },
  ])(
    'keeps the editor retrieval notice close to its preview at $label width',
    async ({ viewportWidth }) => {
      await page.viewport(viewportWidth, 800)
      const { content } = await openCardLinkEditor(cardSource)
      const notice = await vi.waitUntil(() =>
        [
          ...(content?.querySelectorAll<HTMLElement>('[role="status"]') ?? []),
        ].find((candidate) => candidate.getBoundingClientRect().width > 0),
      )

      const readOutput = () => ({
        marginBottom: getComputedStyle(notice).marginBottom,
      })
      expect(readOutput()).toEqual({ marginBottom: '0px' })
    },
  )

  it.each([
    {
      background: 'rgb(20, 20, 20)',
      fontSize: '16px',
      label: 'iPhone',
      viewportWidth: 375,
    },
    {
      background: 'rgb(10, 10, 10)',
      fontSize: '13px',
      label: 'PC',
      viewportWidth: 1280,
    },
  ])(
    'matches the $label input colors and focus border',
    async ({ background, fontSize, viewportWidth }) => {
      document.documentElement.classList.add('dark')
      await page.viewport(viewportWidth, 800)
      const { content, title } = await openCardLinkEditor(cardSource)
      const image = content?.querySelector<HTMLInputElement>('#card-link-image')
      if (!image) throw new Error('The CardLink editor did not mount')
      act(() => {
        title.focus()
      })
      await vi.waitUntil(() =>
        document.activeElement === title ? true : undefined,
      )
      await vi.waitUntil(() =>
        getComputedStyle(title).borderTopColor === 'rgb(250, 250, 250)'
          ? true
          : undefined,
      )
      const focusedTitleBorder = getComputedStyle(title).borderTopColor
      act(() => {
        image.focus()
      })
      await vi.waitUntil(() =>
        getComputedStyle(image).borderTopColor === 'rgb(250, 250, 250)'
          ? true
          : undefined,
      )
      const focusedImageBorder = getComputedStyle(image).borderTopColor
      await userEvent.fill(image, '/images/manual.webp')
      const invalidImage = await vi.waitUntil(() =>
        content
          ?.querySelector<HTMLInputElement>('#card-link-image')
          ?.getAttribute('aria-invalid') === 'true'
          ? content.querySelector<HTMLInputElement>('#card-link-image')
          : undefined,
      )
      const currentTitle =
        content?.querySelector<HTMLInputElement>('#card-link-title')
      if (!currentTitle) throw new Error('The CardLink title did not mount')
      act(() => {
        invalidImage.focus()
      })
      await vi.waitUntil(() =>
        getComputedStyle(invalidImage).borderTopColor === 'rgb(239, 68, 68)'
          ? true
          : undefined,
      )
      await vi.waitUntil(() =>
        getComputedStyle(currentTitle).borderTopColor === 'rgb(42, 42, 42)'
          ? true
          : undefined,
      )

      const readOutput = () => ({
        focusedTitleBorder,
        focusedImageBorder,
        imageBackground: getComputedStyle(invalidImage).backgroundColor,
        imageBorder: getComputedStyle(invalidImage).borderTopColor,
        imageFocused: document.activeElement === invalidImage,
        imageRing: getComputedStyle(invalidImage).boxShadow,
        titleBackground: getComputedStyle(currentTitle).backgroundColor,
        titleBorderAfterBlur: getComputedStyle(currentTitle).borderTopColor,
        titleFontSize: getComputedStyle(currentTitle).fontSize,
        titlePlaceholder: getComputedStyle(currentTitle, '::placeholder').color,
      })
      expect(readOutput()).toEqual({
        focusedTitleBorder: 'rgb(250, 250, 250)',
        focusedImageBorder: 'rgb(250, 250, 250)',
        imageBackground: background,
        imageBorder: 'rgb(239, 68, 68)',
        imageFocused: true,
        imageRing: 'none',
        titleBackground: background,
        titleBorderAfterBlur: 'rgb(42, 42, 42)',
        titleFontSize: fontSize,
        titlePlaceholder: 'rgb(113, 113, 122)',
      })
    },
  )

  it('keeps the CardLink editor open when Escape is part of IME composition', async () => {
    const { content, title } = await openCardLinkEditor(cardSource)
    const event = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      isComposing: true,
      key: 'Escape',
    })
    title.dispatchEvent(event)

    const readOutput = () => ({
      defaultPrevented: event.defaultPrevented,
      focused: document.activeElement === title,
      panelCount: content?.querySelectorAll('#card-link-title').length,
    })
    expect(readOutput()).toEqual({
      defaultPrevented: false,
      focused: true,
      panelCount: 1,
    })
  })

  it('keeps the opened CardLink visible after undo from a distant cursor', async () => {
    const source = `before\n${cardSource}\nafter`
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      fetchOgp: () => errAsync(new Error('offline')),
    })
    const view = content ? EditorView.findFromDOM(content) : null
    if (!view) throw new Error('The Markdown editor did not mount')
    view.dispatch({ selection: { anchor: 'before'.length } })
    const noticeButton = await vi.waitUntil(
      () =>
        content?.querySelector<HTMLButtonElement>('[role="status"] button') ??
        undefined,
    )
    await userEvent.click(noticeButton)
    const title = await vi.waitUntil(
      () =>
        content?.querySelector<HTMLInputElement>('#card-link-title') ??
        undefined,
    )
    await userEvent.fill(title, 'manual title')
    const modifier = navigator.platform.includes('Mac') ? 'Meta' : 'Control'
    await userEvent.keyboard(`{${modifier}>}z{/${modifier}}`)

    const selection = view.state.selection.main
    const tagStart = source.indexOf('<CardLink')
    const readOutput = () => ({
      body: body.toJSON(),
      focused: document.activeElement === title,
      panelCount: content?.querySelectorAll('#card-link-title').length,
      selectionInsideCard:
        selection.from >= tagStart &&
        selection.from <= tagStart + cardSource.length,
      title: title.value,
    })
    expect(readOutput()).toEqual({
      body: source,
      focused: true,
      panelCount: 1,
      selectionInsideCard: true,
      title: '',
    })
  })

  it('keeps body focus when a long article scrolls past the open CardLink editor', async () => {
    const paragraphs = Array.from(
      { length: 200 },
      (_, index) => `Paragraph ${String(index)}.`,
    )
    const source = `${paragraphs.join('\n\n')}\n\n${cardSource}`
    const { body, content, title, view } = await openCardLinkEditor(source)
    view.scrollDOM.style.height = '240px'
    view.scrollDOM.style.overflowY = 'auto'
    view.scrollDOM.scrollTop = 0
    view.scrollDOM.dispatchEvent(new Event('scroll'))
    view.dispatch({ selection: { anchor: 0 } })
    view.focus()
    act(() => {
      view.setState(view.state)
    })
    await vi.waitUntil(() =>
      content?.querySelector('#card-link-title') === null ? true : undefined,
    )
    view.scrollDOM.scrollTop = view.scrollDOM.scrollHeight
    view.scrollDOM.dispatchEvent(new Event('scroll'))
    const restoredTitle = await vi.waitUntil(
      () =>
        content?.querySelector<HTMLInputElement>('#card-link-title') ??
        undefined,
    )
    await userEvent.keyboard('x')

    const readOutput = () => ({
      body: body.toJSON(),
      bodyFocused: document.activeElement === view.contentDOM,
      originalTitleDisconnected: !title.isConnected,
      restoredTitle: restoredTitle.value,
      restoredTitleFocused: document.activeElement === restoredTitle,
    })
    expect(readOutput()).toEqual({
      body: `x${source}`,
      bodyFocused: true,
      originalTitleDisconnected: true,
      restoredTitle: '',
      restoredTitleFocused: false,
    })
  })

  it('preserves the description caret when it normalizes a newline', async () => {
    const { body, content } = await openCardLinkEditor(cardSource)
    const description = content?.querySelector<HTMLTextAreaElement>(
      '#card-link-description',
    )
    if (!description) throw new Error('The CardLink editor did not mount')
    await userEvent.fill(description, 'abcd')
    description.setSelectionRange(2, 2)
    await userEvent.type(description, '{Enter}')

    const readOutput = () => ({
      body: body.toJSON(),
      description: description.value,
      focused: document.activeElement === description,
      selection: description.selectionStart,
    })
    expect(readOutput()).toEqual({
      body: '<CardLink href="https://docs.example.test/guide" description="ab cd" />',
      description: 'ab cd',
      focused: true,
      selection: 3,
    })
  })

  it('escapes an apostrophe inside a single quoted CardLink attribute', async () => {
    const source =
      "<CardLink href='https://docs.example.test/guide' title='initial' />"
    const { body, title } = await openCardLinkEditor(source)
    await userEvent.fill(title, "It's useful")

    const readOutput = () => ({ body: body.toJSON(), title: title.value })
    expect(readOutput()).toEqual({
      body: "<CardLink href='https://docs.example.test/guide' title='It&#39;s useful' />",
      title: "It's useful",
    })
  })

  it('updates the active editor after a same length source edit', async () => {
    const source =
      '<CardLink href="https://docs.example.test/guide" title="old" />'
    const { body, content, title, view } = await openCardLinkEditor(source)
    const valueFrom = source.indexOf('old')
    view.dispatch({
      changes: { from: valueFrom, insert: 'new', to: valueFrom + 3 },
    })
    await vi.waitUntil(() => (title.value === 'new' ? true : undefined))
    await userEvent.type(title, '!')

    const readOutput = () => ({
      body: body.toJSON(),
      title: title.value,
      titleFieldCount: content?.querySelectorAll('#card-link-title').length,
    })
    expect(readOutput()).toEqual({
      body: '<CardLink href="https://docs.example.test/guide" title="new!" />',
      title: 'new!',
      titleFieldCount: 1,
    })
  })

  it('removes an attribute when its field is emptied', async () => {
    const source =
      '<CardLink href="https://docs.example.test/guide" description="manual" data-note="preserve" />'
    const { body, content } = await openCardLinkEditor(source)
    const description = content?.querySelector<HTMLTextAreaElement>(
      '#card-link-description',
    )
    if (!description) throw new Error('The CardLink editor did not mount')
    await userEvent.clear(description)

    const readOutput = () => ({
      body: body.toJSON(),
      description: description.value,
    })
    expect(readOutput()).toEqual({
      body: '<CardLink href="https://docs.example.test/guide" data-note="preserve" />',
      description: '',
    })
  })

  it('updates the opened CardLink when another editor inserts text before duplicate URLs', async () => {
    const href = 'https://docs.example.test/shared'
    const first = `<CardLink href="${href}" title="first" />`
    const second = `<CardLink href="${href}" title="second" />`
    const source = `${first}\n${second}`
    const { body, content, title } = await openCardLinkEditor(source)
    body.insert(0, 'remote text\n')
    await vi.waitUntil(() => body.toJSON().startsWith('remote text\n'))
    await userEvent.fill(title, 'updated first')

    const readOutput = () => ({
      body: body.toJSON(),
      openTitle: title.value,
      panelCount: content?.querySelectorAll('[aria-label="カードの内容"]')
        .length,
    })
    expect(readOutput()).toEqual({
      body: `remote text\n<CardLink href="${href}" title="updated first" />\n${second}`,
      openTitle: 'updated first',
      panelCount: 1,
    })
  })

  it('closes the editor when its CardLink is removed beside a duplicate URL', async () => {
    const href = 'https://docs.example.test/shared'
    const first = `<CardLink href="${href}" />`
    const second = `<CardLink href="${href}" />`
    const source = `${first}\n${second}`
    const { body, content, title } = await openCardLinkEditor(
      source,
      () => errAsync(new Error('offline')),
      true,
    )
    body.delete(0, first.length)
    await vi.waitUntil(() =>
      content?.querySelector('#card-link-title') === null ? true : undefined,
    )
    await vi.waitUntil(() =>
      content?.querySelectorAll('[data-mdx-card-link]').length === 1
        ? true
        : undefined,
    )

    const readOutput = () => ({
      body: body.toJSON(),
      inputValue: title.value,
      panelCount: content?.querySelectorAll('[aria-label="カードの内容"]')
        .length,
      previewCount: content?.querySelectorAll('[data-mdx-card-link]').length,
    })
    expect(readOutput()).toEqual({
      body: `\n${second}`,
      inputValue: '',
      panelCount: 0,
      previewCount: 1,
    })
  })

  it.each([
    {
      name: 'an unavailable response',
      fetchOgp: () =>
        okAsync({ ...metadata, available: false, image: null, title: null }),
    },
    {
      name: 'a rejected request',
      fetchOgp: () => errAsync(new Error('offline')),
    },
  ])('shows the retrieval notice for $name', async ({ fetchOgp }) => {
    const source = `before\n${cardSource}`
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      fetchOgp,
    })
    await vi.waitUntil(() =>
      content?.querySelector('[role="status"]')?.textContent ===
      '! ページの情報を取得できませんでした内容を指定'
        ? true
        : undefined,
    )
    const status = content?.querySelector('[role="status"]')
    const readOutput = () => ({
      body: body.toJSON(),
      button: status?.querySelector('button')?.textContent,
      message: status?.textContent,
    })
    expect(readOutput()).toEqual({
      body: source,
      button: '内容を指定',
      message: '! ページの情報を取得できませんでした内容を指定',
    })
  })

  it.each([
    { image: '/images/guide.webp' },
    { image: 'ftp://assets.example.test/guide.webp' },
  ])(
    'keeps invalid image URL $image while the preview uses its automatic image',
    async ({ image: invalidImage }) => {
      const source =
        '<CardLink href="https://docs.example.test/guide" title="manual" />'
      const automaticImage = metadata.image
      const { body, content, title } = await openCardLinkEditor(source, () =>
        okAsync({ ...metadata, image: automaticImage }),
      )
      const image = content?.querySelector<HTMLInputElement>('#card-link-image')
      if (!image) throw new Error('The CardLink editor did not mount')
      await userEvent.fill(image, invalidImage)
      await vi.waitUntil(() =>
        content?.querySelector('[role="alert"]') !== null ? true : undefined,
      )

      const readOutput = () => ({
        body: body.toJSON(),
        error: content?.querySelector('[role="alert"]')?.textContent,
        image: image.value,
        manualTitle: title.value,
        retrievalNotice: content?.querySelector('[role="status"]')?.textContent,
        previewImage: content
          ?.querySelector('[data-mdx-card-link] img')
          ?.getAttribute('src'),
      })
      expect(readOutput()).toEqual({
        body: `<CardLink href="https://docs.example.test/guide" title="manual" image="${invalidImage}" />`,
        error:
          '! http:// か https:// で始まる URL を入れてください。直すまでは自動取得の画像を使います。',
        image: invalidImage,
        manualTitle: 'manual',
        retrievalNotice: undefined,
        previewImage: automaticImage,
      })
    },
  )

  it('saves a valid manual image URL from the editor', async () => {
    const manualImage = ' https://assets.example.test/images/manual.webp '
    const { body, content } = await openCardLinkEditor(cardSource, () =>
      okAsync(metadata),
    )
    const image = content?.querySelector<HTMLInputElement>('#card-link-image')
    if (!image) throw new Error('The CardLink editor did not mount')
    await userEvent.fill(image, manualImage)

    const readOutput = () => ({
      body: body.toJSON(),
      error: content?.querySelector('[role="alert"]')?.textContent,
      image: image.value,
    })
    expect(readOutput()).toEqual({
      body: `<CardLink href="https://docs.example.test/guide" image="${manualImage}" />`,
      error: undefined,
      image: manualImage,
    })
  })

  it('uses a valid manual image before the automatic image', () => {
    const manualImage = 'https://assets.example.test/images/manual.webp'
    const preview = createMdxCardLinkPreview({
      href: 'https://docs.example.test/guide',
      manual: { image: manualImage },
      ogp: { ...metadata, image: metadata.image },
    })

    const readOutput = () => ({
      imageCount: preview.querySelectorAll('img').length,
      imageSrc: preview.querySelector('img')?.getAttribute('src'),
    })
    expect(readOutput()).toEqual({ imageCount: 1, imageSrc: manualImage })
  })

  it('does not show retrieval failure while automatic metadata is loading', async () => {
    const fetchOgp: OgpFetcher = () =>
      ResultAsync.fromPromise(
        new Promise<OgpResponse>(() => undefined),
        (cause) => new Error('offline', { cause }),
      )
    const source = `before\n${cardSource}`
    const { content } = mountMarkdownEditor(source, [], undefined, { fetchOgp })
    await vi.waitUntil(() =>
      content?.querySelector('[data-mdx-card-link]') ? true : undefined,
    )

    const readOutput = () => ({
      cardCount: content?.querySelectorAll('[data-mdx-card-link]').length,
      retrievalNoticeCount: content?.querySelectorAll('[role="status"]').length,
    })
    expect(readOutput()).toEqual({ cardCount: 1, retrievalNoticeCount: 0 })
  })

  it('opens the same editor from the failed retrieval notice', async () => {
    const source = `before\n${cardSource}`
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      fetchOgp: () => errAsync(new Error('offline')),
    })
    const button = await vi.waitUntil(
      () =>
        content?.querySelector<HTMLButtonElement>('[role="status"] button') ??
        undefined,
    )
    await userEvent.click(button)
    const title = await vi.waitUntil(
      () =>
        content?.querySelector<HTMLInputElement>('#card-link-title') ??
        undefined,
    )

    const readOutput = () => ({
      body: body.toJSON(),
      focused: document.activeElement === title,
      inputCount: content?.querySelectorAll('#card-link-title').length,
      title: title.value,
    })
    expect(readOutput()).toEqual({
      body: source,
      focused: true,
      inputCount: 1,
      title: '',
    })
  })

  it('opens the same CardLink after text is inserted before its retrieval notice', async () => {
    const source = `before\n${cardSource}`
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      fetchOgp: () => errAsync(new Error('offline')),
    })
    await vi.waitUntil(
      () => content?.querySelector('[role="status"] button') ?? undefined,
    )
    body.insert(0, 'remote text\n')
    await vi.waitUntil(() =>
      body.toJSON() === `remote text\n${source}` ? true : undefined,
    )
    const button = content?.querySelector<HTMLButtonElement>(
      '[role="status"] button',
    )
    if (!button) throw new Error('The retrieval notice did not mount')
    await userEvent.click(button)
    const title = await vi.waitUntil(
      () =>
        content?.querySelector<HTMLInputElement>('#card-link-title') ??
        undefined,
    )

    const readOutput = () => ({
      body: body.toJSON(),
      panelCount: content?.querySelectorAll('#card-link-title').length,
      title: title.value,
    })
    expect(readOutput()).toEqual({
      body: `remote text\n${source}`,
      panelCount: 1,
      title: '',
    })
  })

  it('opens the clicked CardLink after an earlier source insertion', async () => {
    const href = 'https://docs.example.test/shared'
    const first = `<CardLink href="${href}" data-note="first" />`
    const second = `<CardLink href="${href}" data-note="second" />`
    const source = `before\n${first}\n${second}`
    const prefix = 'remote text\n'
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      fetchOgp: () => errAsync(new Error('offline')),
      initialSelection: { anchor: 1 },
      enableBlockMovement: true,
    })
    await vi.waitUntil(() => {
      const buttons = [
        ...(content?.querySelectorAll<HTMLButtonElement>(
          '[role="status"] button',
        ) ?? []),
      ]
      return buttons.length === 2 ? buttons : undefined
    })
    body.insert(0, prefix)
    await vi.waitUntil(() =>
      body.toJSON() === `${prefix}${source}` ? true : undefined,
    )
    const buttons = [
      ...(content?.querySelectorAll<HTMLButtonElement>(
        '[role="status"] button',
      ) ?? []),
    ]
    const secondButton = buttons[1]
    if (!secondButton) throw new Error('The second retrieval notice is missing')
    await userEvent.click(secondButton)
    const title = await vi.waitUntil(
      () =>
        content?.querySelector<HTMLInputElement>('#card-link-title') ??
        undefined,
    )
    await userEvent.fill(title, 'manual second')

    const readOutput = () => ({
      body: body.toJSON(),
      panelCount: content?.querySelectorAll('#card-link-title').length,
      title: title.value,
    })
    expect(readOutput()).toEqual({
      body: `${prefix}before\n${first}\n<CardLink href="${href}" data-note="second" title="manual second" />`,
      panelCount: 1,
      title: 'manual second',
    })
  })

  it('hides the retrieval notice after a valid manual title is set', async () => {
    const source =
      'before\n<CardLink href="https://docs.example.test/guide" title="manual" />'
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      fetchOgp: () => errAsync(new Error('offline')),
    })
    await vi.waitUntil(() =>
      content?.querySelector('[data-mdx-card-link] p:first-child')
        ?.textContent === 'manual'
        ? true
        : undefined,
    )

    const readOutput = () => ({
      body: body.toJSON(),
      retrievalNotice: content?.querySelector('[role="status"]')?.textContent,
      title: content?.querySelector('[data-mdx-card-link] p:first-child')
        ?.textContent,
    })
    expect(readOutput()).toEqual({
      body: source,
      retrievalNotice: undefined,
      title: 'manual',
    })
  })

  it('keeps manual values when automatic metadata arrives later', async () => {
    let resolveOgp: ((value: OgpResponse) => void) | undefined
    const fetchOgp = vi.fn(() =>
      ResultAsync.fromPromise(
        new Promise<OgpResponse>((resolve) => {
          resolveOgp = resolve
        }),
        (cause) => new Error('offline', { cause }),
      ),
    )
    const { body, content, title } = await openCardLinkEditor(
      cardSource,
      fetchOgp,
    )
    await userEvent.fill(title, 'manual after loading')
    await vi.waitUntil(() =>
      content?.querySelector('[data-mdx-card-link] p:first-child')
        ?.textContent === 'manual after loading'
        ? true
        : undefined,
    )
    const beforeResolution = {
      body: body.toJSON(),
      previewTitle: content?.querySelector('[data-mdx-card-link] p:first-child')
        ?.textContent,
    }
    if (!resolveOgp) throw new Error('The OGP request did not start')
    resolveOgp(metadata)
    await vi.waitUntil(() =>
      content?.querySelector('[data-mdx-card-link] p:nth-child(3)')
        ?.textContent === metadata.description
        ? true
        : undefined,
    )

    const readOutput = () => ({
      beforeResolution,
      body: body.toJSON(),
      description: content?.querySelector('[data-mdx-card-link] p:last-child')
        ?.textContent,
      previewTitle: content?.querySelector('[data-mdx-card-link] p:first-child')
        ?.textContent,
      title: title.value,
    })
    expect(readOutput()).toEqual({
      beforeResolution: {
        body: '<CardLink href="https://docs.example.test/guide" title="manual after loading" />',
        previewTitle: 'manual after loading',
      },
      body: '<CardLink href="https://docs.example.test/guide" title="manual after loading" />',
      description: metadata.description,
      previewTitle: 'manual after loading',
      title: 'manual after loading',
    })
  })

  it('keeps the active field focused when automatic metadata arrives later', async () => {
    let resolveOgp: ((value: OgpResponse) => void) | undefined
    let settleOgp: Promise<void> | undefined
    const fetchOgp: OgpFetcher = () => {
      const pending = ResultAsync.fromPromise(
        new Promise<OgpResponse>((resolve) => {
          resolveOgp = resolve
        }),
        (cause) => new Error('offline', { cause }),
      )
      settleOgp = pending.match(
        () => undefined,
        () => undefined,
      )
      return pending
    }
    const { content, title } = await openCardLinkEditor(cardSource, fetchOgp)
    const description = content?.querySelector<HTMLTextAreaElement>(
      '#card-link-description',
    )
    if (!description) throw new Error('The description field did not mount')
    await userEvent.click(description)
    if (!resolveOgp || !settleOgp)
      throw new Error('The OGP request did not start')
    const resolveOriginal = resolveOgp
    const completeOgp = settleOgp
    await act(async () => {
      resolveOriginal(metadata)
      await completeOgp
    })

    const readOutput = () => ({
      descriptionFocused: document.activeElement === description,
      descriptionValue: description.value,
      titleFocused: document.activeElement === title,
      titlePlaceholder: title.placeholder,
    })
    expect(readOutput()).toEqual({
      descriptionFocused: true,
      descriptionValue: '',
      titleFocused: false,
      titlePlaceholder: metadata.title,
    })
  })

  it('refetches metadata for a changed href and ignores the earlier response', async () => {
    const oldHref = 'https://docs.example.test/old'
    const newHref = 'https://docs.example.test/new'
    const newMetadata = {
      ...metadata,
      description: 'The updated description.',
      final_url: newHref,
      title: 'The updated guide',
    }
    let resolveOld: ((value: OgpResponse) => void) | undefined
    let settleOld: Promise<void> | undefined
    const fetchOgp = vi.fn((href: string) => {
      if (href !== oldHref) return okAsync(newMetadata)
      const pending = ResultAsync.fromPromise(
        new Promise<OgpResponse>((resolve) => {
          resolveOld = resolve
        }),
        (cause) => new Error('offline', { cause }),
      )
      settleOld = pending.match(
        () => undefined,
        () => undefined,
      )
      return pending
    })
    const source = `<CardLink href="${oldHref}" />`
    const { body, content, title } = await openCardLinkEditor(source, fetchOgp)
    const hrefStart = source.indexOf(oldHref)
    const doc = body.doc
    if (!doc) throw new Error('The shared document did not mount')
    doc.transact(() => {
      body.delete(hrefStart, oldHref.length)
      body.insert(hrefStart, newHref)
    })
    await vi.waitUntil(() =>
      fetchOgp.mock.calls.some(([href]) => href === newHref) &&
      content?.querySelector('[data-mdx-card-link] p:first-child')
        ?.textContent === newMetadata.title
        ? true
        : undefined,
    )
    if (!resolveOld || !settleOld)
      throw new Error('The original OGP request did not start')
    const completeOld = settleOld
    const resolveOriginal = resolveOld
    await act(async () => {
      resolveOriginal(metadata)
      await completeOld
    })

    const readOutput = () => ({
      body: body.toJSON(),
      fetchCalls: fetchOgp.mock.calls,
      previewTitle: content?.querySelector('[data-mdx-card-link] p:first-child')
        ?.textContent,
      titlePlaceholder: title.placeholder,
    })
    expect(readOutput()).toEqual({
      body: `<CardLink href="${newHref}" />`,
      fetchCalls: [[oldHref], [newHref]],
      previewTitle: newMetadata.title,
      titlePlaceholder: newMetadata.title,
    })
  })

  it('uses the OGP fetcher and displays metadata as text', async () => {
    const fetchOgp = vi.fn(() => okAsync(metadata))
    const source = `before\n${cardSource}`
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      fetchOgp,
    })
    const card = await vi.waitUntil(() => {
      const preview = content?.querySelector<HTMLAnchorElement>('a')
      if (
        preview !== null &&
        preview !== undefined &&
        preview.textContent.includes(metadata.title)
      )
        return preview
      return undefined
    })

    const readOutput = () => ({
      body: body.toJSON(),
      card: {
        description: card.querySelector('p:last-child')?.textContent,
        domain: card.querySelector('p:nth-child(2)')?.textContent,
        href: card.getAttribute('href'),
        image: card.querySelector('img')?.getAttribute('referrerpolicy'),
        imageDraggable: card.querySelector('img')?.getAttribute('draggable'),
        title: card.querySelector('p:first-child')?.textContent,
      },
      fetchCalls: fetchOgp.mock.calls,
    })
    expect(readOutput()).toEqual({
      body: source,
      card: {
        description: metadata.description,
        domain: 'docs.example.test',
        href: 'https://docs.example.test/guide',
        image: 'no-referrer',
        imageDraggable: 'false',
        title: metadata.title,
      },
      fetchCalls: [['https://docs.example.test/guide']],
    })
  })

  it('prefers a manual title over the automatic title', async () => {
    const source =
      'before\n<CardLink title="Guide" href="https://docs.example.test/guide" />'
    const fetchOgp = vi.fn(() => okAsync(metadata))
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      fetchOgp,
    })
    const card = await vi.waitUntil(() => {
      const preview = content?.querySelector<HTMLAnchorElement>(
        '.cm-markdown-block-widget a',
      )
      return preview?.querySelector('p')?.textContent === 'Guide'
        ? preview
        : undefined
    })

    const readOutput = () => ({
      body: body.toJSON(),
      href: card.getAttribute('href'),
      title: card.querySelector('p')?.textContent,
      fetchCalls: fetchOgp.mock.calls,
    })
    expect(readOutput()).toEqual({
      body: source,
      href: 'https://docs.example.test/guide',
      title: 'Guide',
      fetchCalls: [['https://docs.example.test/guide']],
    })
  })

  it('reuses an OGP request when an edit before the card rebuilds its widget', async () => {
    const fetchOgp = vi.fn(() => okAsync(metadata))
    const source = `before\n${cardSource}`
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      fetchOgp,
    })
    const view = content ? EditorView.findFromDOM(content) : null
    await vi.waitUntil(() =>
      fetchOgp.mock.calls.length === 1 ? true : undefined,
    )
    view?.dispatch({ changes: { from: 0, insert: 'updated ' } })
    await vi.waitUntil(() => {
      const title = content?.querySelector('a p')?.textContent
      return title === metadata.title ? title : undefined
    })

    const readOutput = () => ({
      body: body.toJSON(),
      calls: fetchOgp.mock.calls,
      title: content?.querySelector('a p')?.textContent,
    })
    expect(readOutput()).toEqual({
      body: `updated ${source}`,
      calls: [['https://docs.example.test/guide']],
      title: metadata.title,
    })
  })

  it('keeps metadata separate for cards with different URLs', async () => {
    const firstUrl = 'https://docs.example.test/first'
    const secondUrl = 'https://docs.example.test/second'
    const secondMetadata = {
      ...metadata,
      description: 'A different description.',
      final_url: secondUrl,
      image: null,
      title: 'Another guide',
    }
    const fetchOgp = vi.fn((url: string) =>
      okAsync(url === firstUrl ? metadata : secondMetadata),
    )
    const source = [
      'before',
      `<CardLink href="${firstUrl}" />`,
      `<CardLink href="${secondUrl}" />`,
    ].join('\n')
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      fetchOgp,
    })
    await vi.waitUntil(() => {
      const cards = [
        ...(content?.querySelectorAll<HTMLAnchorElement>(
          '.cm-markdown-block-widget a',
        ) ?? []),
      ]
      return cards.length === 2 &&
        cards[0]?.querySelector('p:first-child')?.textContent ===
          metadata.title &&
        cards[1]?.querySelector('p:first-child')?.textContent ===
          secondMetadata.title
        ? true
        : undefined
    })

    const readOutput = () => ({
      body: body.toJSON(),
      cards: [
        ...(content?.querySelectorAll<HTMLAnchorElement>(
          '.cm-markdown-block-widget a',
        ) ?? []),
      ].map((card) => ({
        href: card.getAttribute('href'),
        title: card.querySelector('p:first-child')?.textContent,
      })),
      fetchCalls: fetchOgp.mock.calls,
    })
    expect(readOutput()).toEqual({
      body: source,
      cards: [
        { href: firstUrl, title: metadata.title },
        { href: secondUrl, title: secondMetadata.title },
      ],
      fetchCalls: [[firstUrl], [secondUrl]],
    })
  })

  it.each([
    {
      name: 'a rejected OGP request',
      fetchOgp: () => errAsync(new Error('offline')),
      retrievalNoticeCount: 1,
    },
    {
      name: 'no OGP fetcher',
      fetchOgp: undefined,
      retrievalNoticeCount: 0,
    },
  ])(
    'shows the URL and domain for $name',
    async ({ fetchOgp, retrievalNoticeCount }) => {
      const source = `before\n${cardSource}`
      const { body, content } = mountMarkdownEditor(source, [], undefined, {
        ...(fetchOgp ? { fetchOgp } : {}),
      })
      const card = await vi.waitUntil(
        () => content?.querySelector('a') ?? undefined,
      )
      await vi.waitUntil(() =>
        content?.querySelectorAll('[role="status"]').length ===
        retrievalNoticeCount
          ? true
          : undefined,
      )

      const readOutput = () => ({
        body: body.toJSON(),
        cardText: card.textContent,
        link: card.getAttribute('href'),
        retrievalNoticeCount:
          content?.querySelectorAll('[role="status"]').length,
      })
      expect(readOutput()).toEqual({
        body: source,
        cardText: 'https://docs.example.test/guidedocs.example.test',
        link: 'https://docs.example.test/guide',
        retrievalNoticeCount,
      })
    },
  )

  it('returns a block component to its source when the cursor enters it', () => {
    const source = `before\n${cardSource}\nafter`
    const { body, content } = mountMarkdownEditor(source)
    const view = content ? EditorView.findFromDOM(content) : null
    view?.dispatch({ selection: { anchor: source.indexOf(cardSource) + 4 } })

    const editingLines = editorLines(content)
    view?.dispatch({ selection: { anchor: source.indexOf('after') } })

    const readOutput = () => ({
      body: body.toJSON(),
      editingLines,
      previewCount: content?.querySelectorAll('.cm-markdown-block-widget')
        .length,
    })
    expect(readOutput()).toEqual({
      body: source,
      editingLines: ['before', cardSource, 'after'],
      previewCount: 1,
    })
  })

  it.each([
    { name: 'Command', modifier: { metaKey: true } },
    { name: 'Control', modifier: { ctrlKey: true } },
  ])(
    'opens a CardLink with $name-click without entering source',
    ({ modifier }) => {
      const source = `before\n${cardSource}`
      const { body, content } = mountMarkdownEditor(source)
      const link = content?.querySelector<HTMLAnchorElement>(
        '[data-mdx-card-link]',
      )
      if (!link) throw new Error('The CardLink preview did not mount')
      const event = new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        ...modifier,
      })
      const dispatchResult = link.dispatchEvent(event)

      const readOutput = () => ({
        body: body.toJSON(),
        defaultPrevented: event.defaultPrevented,
        dispatchResult,
        draggable: link.getAttribute('draggable'),
        widgetCount: content?.querySelectorAll('.cm-markdown-block-widget')
          .length,
      })
      expect(readOutput()).toEqual({
        body: source,
        defaultPrevented: false,
        dispatchResult: true,
        draggable: 'false',
        widgetCount: 1,
      })
    },
  )

  it('enters CardLink source on an unmodified click', () => {
    const source = `before\n${cardSource}`
    const { body, content } = mountMarkdownEditor(source)
    const link = content?.querySelector<HTMLAnchorElement>(
      '[data-mdx-card-link]',
    )
    if (!link) throw new Error('The CardLink preview did not mount')
    const event = new MouseEvent('click', { bubbles: true, cancelable: true })
    const dispatchResult = link.dispatchEvent(event)

    const readOutput = () => ({
      body: body.toJSON(),
      defaultPrevented: event.defaultPrevented,
      dispatchResult,
      lines: editorLines(content),
      widgetCount: content?.querySelectorAll('.cm-markdown-block-widget')
        .length,
    })
    expect(readOutput()).toEqual({
      body: source,
      defaultPrevented: true,
      dispatchResult: false,
      lines: ['before', cardSource],
      widgetCount: 0,
    })
  })

  it.each([
    {
      name: 'an alphanumeric id',
      source: 'before\n<SpeakerDeck id="deck123" />',
      expectedSrc: 'https://speakerdeck.com/player/deck123',
      expectedLine: undefined,
    },
    {
      name: 'an id containing punctuation',
      source: 'before\n<SpeakerDeck id="deck-123" />',
      expectedSrc: undefined,
      expectedLine: '<SpeakerDeck id="deck-123" />',
    },
  ])(
    'renders SpeakerDeck only with $name',
    ({ source, expectedSrc, expectedLine }) => {
      const { body, content } = mountMarkdownEditor(source)

      const readOutput = () => ({
        body: body.toJSON(),
        iframeSrc: content?.querySelector('iframe')?.getAttribute('src'),
        lines: editorLines(content),
      })
      expect(readOutput()).toEqual({
        body: source,
        iframeSrc: expectedSrc,
        lines:
          expectedLine === undefined ? ['before'] : ['before', expectedLine],
      })
    },
  )

  it('renders images inside ImageGrid and shows its full source while editing', () => {
    const first = '![First](https://assets.example.test/first.png?w=100&h=80)'
    const second =
      '![Second](https://assets.example.test/second.png?w=120&h=80)'
    const source = `Before\n<ImageGrid>\n  ${first}\n${second}\n</ImageGrid>`
    const { body, content } = mountMarkdownEditor(source)
    const view = content ? EditorView.findFromDOM(content) : null
    const grid = content?.querySelector<HTMLElement>(
      '.cm-markdown-block-widget .grid',
    )
    const gridPreview = {
      blockWidgets: content?.querySelectorAll('.cm-markdown-block-widget')
        .length,
      className: grid?.className,
      images: [...(grid?.querySelectorAll<HTMLImageElement>('img') ?? [])].map(
        (image) => ({
          referrerPolicy: image.getAttribute('referrerpolicy'),
          src: image.getAttribute('src'),
        }),
      ),
    }
    view?.dispatch({ selection: { anchor: source.indexOf('<ImageGrid>') + 1 } })

    const readOutput = () => ({
      body: body.toJSON(),
      editingLines: editorLines(content),
      gridPreview,
    })
    expect(readOutput()).toEqual({
      body: source,
      editingLines: [
        'Before',
        '<ImageGrid>',
        `  ${first}`,
        second,
        '</ImageGrid>',
      ],
      gridPreview: {
        blockWidgets: 1,
        className:
          'mt-4 grid grid-cols-1 items-center gap-4 sm:auto-cols-fr sm:grid-flow-col [&>figure]:mt-0',
        images: [
          {
            referrerPolicy: 'no-referrer',
            src: 'https://assets.example.test/first.png?w=100&h=80',
          },
          {
            referrerPolicy: 'no-referrer',
            src: 'https://assets.example.test/second.png?w=120&h=80',
          },
        ],
      },
    })
  })

  it('renders a quoted img tag with only its decoded image attributes', () => {
    const source =
      'Before\n<ImageGrid>\n  <img src="https://assets.example.test/a&amp;b.png" alt="A &amp; B" width="120" height="80" loading="lazy" onerror="window.__imageGridHandlerRan = true" />\n</ImageGrid>'
    const { body, content } = mountMarkdownEditor(source)
    const image = content?.querySelector<HTMLImageElement>(
      '.cm-markdown-block-widget img',
    )
    const readOutput = () => ({
      alt: image?.getAttribute('alt'),
      body: body.toJSON(),
      imageAttributes: [...(image?.attributes ?? [])].map(({ name, value }) => [
        name,
        value,
      ]),
      lines: editorLines(content),
      widgetCount: content?.querySelectorAll('.cm-markdown-block-widget')
        .length,
    })

    expect(readOutput()).toEqual({
      alt: 'A & B',
      body: source,
      imageAttributes: [
        ['alt', 'A & B'],
        ['class', 'max-h-128 max-w-full rounded-md object-contain'],
        ['referrerpolicy', 'no-referrer'],
        ['src', 'https://assets.example.test/a&b.png'],
      ],
      lines: ['Before'],
      widgetCount: 1,
    })
  })

  it('renders an img tag without alt using an empty alt value', () => {
    const source =
      'Before\n<ImageGrid>\n<img src="http://assets.example.test/a.png" />\n</ImageGrid>'
    const { content } = mountMarkdownEditor(source)
    const image = content?.querySelector<HTMLImageElement>(
      '.cm-markdown-block-widget img',
    )

    expect(
      image ? { alt: image.alt, src: image.getAttribute('src') } : null,
    ).toEqual({
      alt: '',
      src: 'http://assets.example.test/a.png',
    })
  })

  it('renders a single-quoted img tag with decoded alt text', () => {
    const source =
      "Before\n<ImageGrid>\n<img src='https://assets.example.test/a.png' alt='A &quot;quoted&quot;' />\n</ImageGrid>"
    const { content } = mountMarkdownEditor(source)
    const image = content?.querySelector<HTMLImageElement>(
      '.cm-markdown-block-widget img',
    )

    expect(
      image ? { alt: image.alt, src: image.getAttribute('src') } : null,
    ).toEqual({
      alt: 'A "quoted"',
      src: 'https://assets.example.test/a.png',
    })
  })

  it('renders multiple img tags in one ImageGrid', () => {
    const source = [
      'Before',
      '<ImageGrid>',
      '<img src="https://assets.example.test/first.png" alt="First" />',
      '  <img src="/api/images/second.png" alt="Second" />',
      '</ImageGrid>',
    ].join('\n')
    const { body, content } = mountMarkdownEditor(source)
    const grid = content?.querySelector<HTMLElement>(
      '.cm-markdown-block-widget .grid',
    )
    const readOutput = () => ({
      body: body.toJSON(),
      gridChildCount: grid?.childElementCount,
      gridClassName: grid?.className,
      images: [...(grid?.querySelectorAll<HTMLImageElement>('img') ?? [])].map(
        (image) => ({
          alt: image.alt,
          src: image.getAttribute('src'),
        }),
      ),
      widgetCount: content?.querySelectorAll('.cm-markdown-block-widget')
        .length,
    })

    expect(readOutput()).toEqual({
      body: source,
      gridChildCount: 2,
      gridClassName:
        'mt-4 grid grid-cols-1 items-center gap-4 sm:auto-cols-fr sm:grid-flow-col [&>figure]:mt-0',
      images: [
        {
          alt: 'First',
          src: 'https://assets.example.test/first.png',
        },
        { alt: 'Second', src: '/api/images/second.png' },
      ],
      widgetCount: 1,
    })
  })

  it('keeps HTML-like text in markdown image alt text', () => {
    const source =
      'Before\n<ImageGrid>\n![<T>](https://assets.example.test/a.png)\n</ImageGrid>'
    const { content } = mountMarkdownEditor(source)
    const image = content?.querySelector<HTMLImageElement>(
      '.cm-markdown-block-widget img',
    )

    expect(
      image ? { alt: image.alt, src: image.getAttribute('src') } : null,
    ).toEqual({
      alt: '<T>',
      src: 'https://assets.example.test/a.png',
    })
  })

  it('renders markdown images and img tags together in one ImageGrid', () => {
    const markdownImage =
      '![Markdown](https://assets.example.test/markdown.png)'
    const htmlImage = '<img src="/api/images/uploaded.png" alt="Uploaded" />'
    const source = `Before\n<ImageGrid>\n${markdownImage}\n  ${htmlImage}\n</ImageGrid>`
    const { body, content } = mountMarkdownEditor(source)
    const grid = content?.querySelector<HTMLElement>(
      '.cm-markdown-block-widget .grid',
    )
    const readOutput = () => ({
      body: body.toJSON(),
      gridChildCount: grid?.childElementCount,
      gridClassName: grid?.className,
      images: [...(grid?.querySelectorAll<HTMLImageElement>('img') ?? [])].map(
        (image) => ({
          alt: image.alt,
          src: image.getAttribute('src'),
        }),
      ),
      widgetCount: content?.querySelectorAll('.cm-markdown-block-widget')
        .length,
    })

    expect(readOutput()).toEqual({
      body: source,
      gridChildCount: 2,
      gridClassName:
        'mt-4 grid grid-cols-1 items-center gap-4 sm:auto-cols-fr sm:grid-flow-col [&>figure]:mt-0',
      images: [
        {
          alt: 'Markdown',
          src: 'https://assets.example.test/markdown.png',
        },
        { alt: 'Uploaded', src: '/api/images/uploaded.png' },
      ],
      widgetCount: 1,
    })
  })

  it.each([
    { name: 'non-image content', content: 'plain content' },
    {
      name: 'multiple images on one line',
      content:
        '![First](https://assets.example.test/first.png) ![Second](https://assets.example.test/second.png)',
    },
    {
      name: 'an image without src',
      content: '<img alt="Missing source" />',
    },
    {
      name: 'an unsafe image source',
      content: '<img src="javascript:alert(1)" />',
    },
    {
      name: 'a valid image followed by an unsafe img tag',
      content:
        '<img src="/api/images/safe.png" />\n<img src="javascript:alert(1)" />',
    },
    {
      name: 'an unquoted attribute value',
      content: '<img src=https://assets.example.test/a.png />',
    },
    {
      name: 'an attribute without a value',
      content: '<img src="https://assets.example.test/a.png" lazy />',
    },
    { name: 'an expression attribute value', content: '<img src={image} />' },
    {
      name: 'a duplicate attribute',
      content:
        '<img src="https://assets.example.test/a.png" src="https://assets.example.test/b.png" />',
    },
    {
      name: 'an unclosed img tag',
      content: '<img src="https://assets.example.test/a.png">',
    },
    {
      name: 'a multiline img tag',
      content: '<img\nsrc="https://assets.example.test/a.png"\n/>',
    },
    {
      name: 'multiple img tags on one line',
      content:
        '<img src="https://assets.example.test/a.png" /> <img src="https://assets.example.test/b.png" />',
    },
    {
      name: 'HTML line breaks inside a table',
      content:
        '![Sample](https://assets.example.test/sample.png)\n| Name | Value |\n| --- | --- |\n| first<br>second | value |',
    },
  ])('keeps an ImageGrid with $name as source', ({ content: gridContent }) => {
    const source = `<ImageGrid>\n${gridContent}\n</ImageGrid>`
    const { body, content } = mountMarkdownEditor(source)

    const readOutput = () => ({
      body: body.toJSON(),
      gridCount: content?.querySelectorAll('.grid').length,
      imageCount: content?.querySelectorAll('img').length,
      widgetCount: content?.querySelectorAll('.cm-markdown-block-widget')
        .length,
    })
    expect(readOutput()).toEqual({
      body: source,
      gridCount: 0,
      imageCount: 0,
      widgetCount: 0,
    })
  })

  it('does not pair an unclosed ImageGrid with a later grid close', () => {
    const image = '![Sample](https://assets.example.test/sample.png)'
    const source = [
      '<ImageGrid>',
      '## Preserved heading',
      'Preserved paragraph.',
      '<ImageGrid>',
      image,
      '</ImageGrid>',
      '<ImageGrid />',
    ].join('\n')
    const { body, content } = mountMarkdownEditor(source)

    const readOutput = () => ({
      body: body.toJSON(),
      gridCount: content?.querySelectorAll('.grid').length,
      imageCount: content?.querySelectorAll('img').length,
      lines: editorLines(content),
      widgetCount: content?.querySelectorAll('.cm-markdown-block-widget')
        .length,
    })
    expect(readOutput()).toEqual({
      body: source,
      gridCount: 1,
      imageCount: 1,
      lines: [
        '<ImageGrid>',
        '## Preserved heading',
        'Preserved paragraph.',
        '<ImageGrid />',
      ],
      widgetCount: 1,
    })
  })

  it.each([
    { name: 'an indented line', prefix: '  ' },
    { name: 'a list item', prefix: '- ' },
    { name: 'a blockquote line', prefix: '> ' },
  ])('does not render a component from $name', ({ prefix }) => {
    const source = `${prefix}<CardLink href="https://docs.example.test/guide" />`
    const { body, content } = mountMarkdownEditor(source)

    const readOutput = () => ({
      body: body.toJSON(),
      lines: editorLines(content),
      widgetCount: content?.querySelectorAll('.cm-markdown-block-widget')
        .length,
    })
    expect(readOutput()).toEqual({
      body: source,
      lines: [source],
      widgetCount: 0,
    })
  })

  it('does not extract a SpeakerDeck id from another attribute value', () => {
    const source = '<SpeakerDeck title=" id=\'abc\'" id="bad-id" />'
    const { body, content } = mountMarkdownEditor(source)

    const readOutput = () => ({
      body: body.toJSON(),
      iframeCount: content?.querySelectorAll('iframe').length,
      lines: editorLines(content),
      widgetCount: content?.querySelectorAll('.cm-markdown-block-widget')
        .length,
    })
    expect(readOutput()).toEqual({
      body: source,
      iframeCount: 0,
      lines: [source],
      widgetCount: 0,
    })
  })

  it('leaves lowercase HTML and unknown component tags as editable text', () => {
    const source = '<UnknownWidget />\n<div>plain text</div>'
    const { body, content } = mountMarkdownEditor(source)

    const readOutput = () => ({
      body: body.toJSON(),
      lines: editorLines(content),
      widgets: content?.querySelectorAll('.cm-markdown-block-widget').length,
    })
    expect(readOutput()).toEqual({
      body: source,
      lines: ['<UnknownWidget />', '<div>plain text</div>'],
      widgets: 0,
    })
  })

  it('renders Kbd inline and returns its original tags on click', () => {
    const source = 'Use <Kbd>Ctrl</Kbd> + <Kbd>K</Kbd>'
    const { body, content } = mountMarkdownEditor(source)
    const key = content?.querySelector<HTMLElement>('kbd')
    key?.click()

    const readOutput = () => ({
      body: body.toJSON(),
      keyText: key?.textContent,
      keys: content?.querySelectorAll('kbd').length,
      sourceVisible: content?.textContent,
    })
    expect(readOutput()).toEqual({
      body: source,
      keyText: 'Ctrl',
      keys: 1,
      sourceVisible: 'Use <Kbd>Ctrl</Kbd> + K',
    })
  })

  it('matches Kbd tags only within one line', () => {
    const source = 'A <Kbd>\nB <Kbd>k</Kbd> tail'
    const { body, content } = mountMarkdownEditor(source)

    const readOutput = () => ({
      body: body.toJSON(),
      keyText: content?.querySelector('kbd')?.textContent,
      keyCount: content?.querySelectorAll('kbd').length,
      text: content?.textContent,
    })
    expect(readOutput()).toEqual({
      body: source,
      keyText: 'k',
      keyCount: 1,
      text: 'A <Kbd>B k tail',
    })
  })

  it('shows Kbd source when a selection crosses its range', () => {
    const source = 'Use <Kbd>Ctrl</Kbd> now'
    const { body, content } = mountMarkdownEditor(source)
    const view = content ? EditorView.findFromDOM(content) : null
    if (!view || !content) throw new Error('The Markdown editor did not mount')
    const selection = { anchor: 0, head: source.length }
    view.dispatch({
      selection,
    })

    const readOutput = () => ({
      body: body.toJSON(),
      keyCount: content.querySelectorAll('kbd').length,
      selection: {
        anchor: view.state.selection.main.anchor,
        head: view.state.selection.main.head,
      },
      text: content.textContent,
    })
    expect(readOutput()).toEqual({
      body: source,
      keyCount: 0,
      selection,
      text: source,
    })
  })

  it('keeps the Kbd widget during Japanese composition', () => {
    const source = 'Type <Kbd>Enter</Kbd> to continue'
    const { body, content } = mountMarkdownEditor(source)
    const view = content ? EditorView.findFromDOM(content) : null
    const key = content?.querySelector<HTMLElement>('kbd')
    if (!view || !content || !key)
      throw new Error('The Kbd preview did not mount')
    const toDOM = vi.spyOn(DomWidget.prototype, 'toDOM')
    const initialRenderCount = toDOM.mock.calls.length
    const japaneseInput = 'にほんご '
    const selectionPosition = japaneseInput.length + source.indexOf('Enter') + 1

    content.dispatchEvent(
      new CompositionEvent('compositionstart', { bubbles: true }),
    )
    view.dispatch({
      changes: { from: 0, insert: japaneseInput },
      userEvent: 'input.type.compose',
    })
    view.dispatch({ selection: { anchor: selectionPosition } })

    const readOutput = () => ({
      body: body.toJSON(),
      keyIsSame: content.querySelector('kbd') === key,
      keyText: content.querySelector('kbd')?.textContent,
      selection: {
        anchor: view.state.selection.main.anchor,
        head: view.state.selection.main.head,
      },
      renderCountDelta: toDOM.mock.calls.length - initialRenderCount,
    })
    const output = readOutput()
    content.dispatchEvent(
      new CompositionEvent('compositionend', { bubbles: true }),
    )
    toDOM.mockRestore()
    expect(output).toEqual({
      body: `${japaneseInput}${source}`,
      keyIsSame: true,
      keyText: 'Enter',
      selection: { anchor: selectionPosition, head: selectionPosition },
      renderCountDelta: 0,
    })
  })

  it('does not rebuild component decorations during Japanese composition', async () => {
    const fetchOgp = vi.fn(() => okAsync(metadata))
    const source = `before\n\n${cardSource}\n\nafter`
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      fetchOgp,
    })
    const view = content ? EditorView.findFromDOM(content) : null
    await vi.waitUntil(() => {
      const title = content?.querySelector('a p')?.textContent
      return title === metadata.title ? title : undefined
    })
    const previewBefore = content?.querySelector('.cm-markdown-block-widget')
    content?.dispatchEvent(
      new CompositionEvent('compositionstart', { bubbles: true }),
    )
    view?.dispatch({
      changes: { from: 0, insert: 'にほんご' },
      userEvent: 'input.type.compose',
    })
    const callsDuringComposition = fetchOgp.mock.calls.length
    const previewDuringComposition = content?.querySelector(
      '.cm-markdown-block-widget',
    )
    content?.dispatchEvent(
      new CompositionEvent('compositionend', { bubbles: true }),
    )

    const readOutput = () => ({
      body: body.toJSON(),
      callsDuringComposition,
      previewRetained: previewDuringComposition === previewBefore,
      title: content?.querySelector('a p')?.textContent,
    })
    expect(readOutput()).toEqual({
      body: `にほんご${source}`,
      callsDuringComposition: 1,
      previewRetained: true,
      title: metadata.title,
    })
  })
})
