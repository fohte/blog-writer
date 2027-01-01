import '#index.css'

import { syntaxTreeAvailable } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import * as Y from 'yjs'

import { getBody, setBody } from '#article/body'
import { ArticleEditorView } from '#components/article-editor-view'
import { storedProposalExtension } from '#editor/stored-proposal-extension'
import { altLabel } from '#lib/key-labels'

let host: HTMLDivElement
let root: Root
let doc: Y.Doc
let setTitle: (title: string) => void
let currentTitle = 'Old title'
let currentSlug: string | undefined

const body = 'First paragraph.\n\nSecond paragraph.\n'

function writeBodyProposal(id: string, original: string) {
  const currentBody = getBody(doc).toJSON()
  const from = currentBody.indexOf(original)
  const position = (index: number, assoc: number): unknown =>
    Y.relativePositionToJSON(
      Y.createRelativePositionFromTypeIndex(getBody(doc), index, assoc),
    )
  doc.getMap('proposals').set(
    id,
    new Y.Map(
      Object.entries({
        from: position(from, 1),
        to: position(from + original.length, -1),
        original,
        replacement: `${original} Revised.`,
        note: id,
        status: 'pending',
        createdAt: '2026-12-01T00:00:00.000Z',
      }),
    ),
  )
}

function writeTitleProposal(
  id: string,
  {
    original = 'Old title',
    replacement = `${id} title`,
    createdAt = '2026-12-01T00:00:00.000Z',
  } = {},
) {
  act(() => {
    doc.getMap('titleProposals').set(
      id,
      new Y.Map(
        Object.entries({
          original,
          replacement,
          note: id,
          status: 'pending',
          createdAt,
        }),
      ),
    )
  })
}

function writeSlugProposal(
  id: string,
  {
    original = 'old-slug',
    replacement = `${id}-slug`,
    createdAt = '2026-12-01T00:00:00.000Z',
  } = {},
) {
  act(() => {
    doc.getMap('slugProposals').set(
      id,
      new Y.Map(
        Object.entries({
          original,
          replacement,
          note: id,
          status: 'pending',
          createdAt,
        }),
      ),
    )
  })
}

function render({
  title = 'Old title',
  slug,
  published = false,
  slugLocked = false,
  publicationStatus,
  noDocument = false,
  initialOutlineMode = false,
  layout = 'desktop',
  saves = true,
  titleSaves = saves,
  slugSaves = saves,
}: {
  title?: string
  slug?: string
  published?: boolean
  slugLocked?: boolean
  publicationStatus?: 'running'
  noDocument?: boolean
  initialOutlineMode?: boolean
  layout?: 'desktop' | 'mobile'
  saves?: boolean
  titleSaves?: boolean
  slugSaves?: boolean
} = {}) {
  currentTitle = title
  currentSlug = slug
  function Harness() {
    const [titleState, setTitleState] = useState(title)
    const [slugState, setSlugState] = useState(slug)
    setTitle = (nextTitle) => {
      currentTitle = nextTitle
      setTitleState(nextTitle)
    }
    return (
      <ArticleEditorView
        articleId="article-title-proposals"
        doc={noDocument ? undefined : doc}
        editorExtensions={
          noDocument ? undefined : () => [storedProposalExtension(doc)]
        }
        initialOutlineMode={initialOutlineMode}
        layout={layout}
        published={published}
        slugLocked={slugLocked}
        publicationStatus={publicationStatus}
        status={noDocument ? { kind: 'loading' } : undefined}
        onBack={() => {}}
        onSlugChange={(nextSlug) => {
          if (slugSaves) {
            currentSlug = nextSlug
            setSlugState(nextSlug)
          }
          return slugSaves
        }}
        onTitleChange={(nextTitle) => {
          if (titleSaves) {
            currentTitle = nextTitle
            setTitleState(nextTitle)
          }
          return titleSaves
        }}
        slug={slugState}
        title={titleState}
      />
    )
  }
  act(() => {
    root.render(<Harness />)
  })
}

function titleInput() {
  return host.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    '[aria-label="タイトル"]',
  )
}

function lineHeightRatio(element: HTMLElement) {
  const { fontSize, lineHeight } = getComputedStyle(element)
  const value = Number.parseFloat(lineHeight)
  return (
    lineHeight.endsWith('px') ? value / Number.parseFloat(fontSize) : value
  ).toFixed(2)
}

function readTitleProposalSlugState() {
  return {
    titleProposalVisible:
      host.querySelector('[aria-label="タイトルの提案"]') !== null,
    slugRow: host.querySelector('button[aria-label="slug を変更"]')
      ?.textContent,
    actionBarVisible: host.querySelector('[aria-label="提案の操作"]') !== null,
  }
}

function readCanceledSlugProposalState() {
  return {
    titleProposalVisible:
      host.querySelector('[aria-label="タイトルの提案"]') !== null,
    slugRow: host.querySelector('button[aria-label="slug を変更"]')
      ?.textContent,
    slugInputVisible: host.querySelector('input[aria-label="slug"]') !== null,
  }
}

function readSlugDraftWithTitleProposal() {
  return {
    titleProposalVisible:
      host.querySelector('[aria-label="タイトルの提案"]') !== null,
    slugInput: host.querySelector<HTMLInputElement>('input[aria-label="slug"]')
      ?.value,
    slugError: host.querySelector('[role="alert"]')?.textContent,
  }
}

function readSlugDraftStates(
  openState: ReturnType<typeof readSlugDraftWithTitleProposal>,
) {
  return { openState, closedState: readSlugDraftWithTitleProposal() }
}

function slugRowAlignsWithTitle() {
  const titleLeft = titleInput()?.getBoundingClientRect().left
  const slugRowLeft = host
    .querySelector('button[aria-label="slug を変更"]')
    ?.parentElement?.getBoundingClientRect().left
  return titleLeft !== undefined && slugRowLeft === titleLeft
}

function readMobileProposalSlugGap() {
  const slugRow =
    host.querySelector<HTMLElement>('button[aria-label="slug を変更"]') ??
    host.querySelector<HTMLElement>('[aria-label="slug の提案"]')
  const titleDiff = host.querySelector<HTMLElement>(
    '[aria-label="タイトルの提案"]',
  )
  return slugRow && titleDiff
    ? slugRow.getBoundingClientRect().top -
        titleDiff.getBoundingClientRect().bottom
    : undefined
}

function readImageUploadErrorOutput(alert: HTMLElement) {
  const alertRect = alert.getBoundingClientRect()
  return {
    message: alert.textContent,
    leftInset: Math.round(alertRect.left),
    rightInset: Math.round(window.innerWidth - alertRect.right),
  }
}

/** What the writer can see about the suggestions, so one assertion covers the whole screen. */
function screen() {
  return {
    input: titleInput()?.value,
    marked: host.querySelector('[aria-label="タイトルの提案を開く"]') !== null,
    diff: host.querySelector('[aria-label="タイトルの提案"]')?.textContent,
    actions: Array.from(
      host.querySelectorAll('[aria-label="提案の操作"]'),
      (bar) => bar.textContent,
    ),
  }
}

function statuses(map: 'titleProposals' | 'slugProposals' | 'proposals') {
  return Object.fromEntries(
    [...doc.getMap<Y.Map<unknown>>(map)].map(([id, data]) => [
      id,
      data.get('status'),
    ]),
  )
}

function metadataScreen() {
  const actionButtons = host.querySelectorAll<HTMLButtonElement>(
    '[aria-label="提案の操作"] button',
  )
  const acceptButton = Array.from(actionButtons).at(-1)
  return {
    title: currentTitle,
    titleDiff: host.querySelector('[aria-label="タイトルの提案"]')?.textContent,
    slug: currentSlug,
    slugInput: host.querySelector<HTMLInputElement>('input[aria-label="slug"]')
      ?.value,
    slugDiff: host.querySelector('[aria-label="slug の提案"]')?.textContent,
    markers: Array.from(
      host.querySelectorAll<HTMLButtonElement>(
        'button[aria-label*="提案を開く"]',
      ),
      (button) => button.getAttribute('aria-label'),
    ),
    actions: Array.from(
      host.querySelectorAll('[aria-label="提案の操作"]'),
      (bar) => bar.textContent,
    ),
    acceptDisabled: acceptButton?.disabled === true,
    selected: {
      title:
        host
          .querySelector('[aria-label="タイトルを採用"]')
          ?.hasAttribute('data-checked') === true,
      slug:
        host
          .querySelector('[aria-label="slug を採用"]')
          ?.hasAttribute('data-checked') === true,
    },
  }
}

function focusedLabel() {
  return document.activeElement?.getAttribute('aria-label') ?? null
}

async function expectScreen(expected: ReturnType<typeof screen>) {
  await vi.waitFor(() => {
    expect(screen()).toEqual(expected)
  })
}

async function press(keys: string) {
  await act(async () => {
    await userEvent.keyboard(keys)
  })
}

async function click(name: string) {
  await act(async () => {
    await userEvent.click(page.getByRole('button', { name, exact: true }))
  })
}

async function clickCheckbox(name: string) {
  await act(async () => {
    const checkbox = host.querySelector<HTMLElement>(`[aria-label="${name}"]`)
    if (checkbox === null) throw new Error(`Missing checkbox: ${name}`)
    await userEvent.click(checkbox)
  })
}

async function fillSlug(value: string) {
  await act(async () => {
    await userEvent.fill(page.getByRole('textbox', { name: 'slug' }), value)
  })
}

async function focusInput() {
  await vi.waitFor(() => {
    expect(titleInput()).not.toBeNull()
  })
  act(() => {
    titleInput()?.focus()
  })
}

async function openFromInput() {
  await vi.waitFor(() => {
    expect(screen().marked).toBe(true)
  })
  await focusInput()
  await press('{Tab}')
}

function focusButton(name: string) {
  act(() => {
    page.getByRole('button', { name, exact: true }).element().focus()
  })
}

const nextKey = '{Alt>}]{/Alt}'

const closed = (input: string, marked = true) => ({
  input,
  marked,
  diff: undefined,
  actions: [],
})

/** The text of the inline action bar, which offers to move only when there is a count. */
const bar = (target: string, note: string, count = '') =>
  `${target}${count}${note}${count === '' ? '' : `${altLabel}] 次の提案`}却下 Esc採用 Tab`

const titleBar = (note: string, count?: string) =>
  bar('タイトルを置き換え', note, count)

/** The text of the phone sheet. */
const sheet = (target: string, note: string, count: string) =>
  `${target}‹${count}›${note}却下採用`

const openedTitle = (diff: string, action: string) => ({
  input: undefined,
  marked: false,
  diff,
  actions: [action],
})

const inBody = (action: string) => ({
  ...closed('Old title'),
  actions: [action],
})

const outcome = () => ({
  screen: screen(),
  statuses: statuses('titleProposals'),
})

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  await page.viewport(1280, 800)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  doc = new Y.Doc()
  setBody(doc, body)
})

afterEach(() => {
  act(() => {
    root.unmount()
  })
  host.remove()
  doc.destroy()
  vi.unstubAllGlobals()
})

describe('title suggestions in the article editor', () => {
  it('uses compact phone typography and grows a long title', async () => {
    setBody(
      doc,
      '# Main heading\n\n## Supporting heading\n\n### Short detail\n\nA body paragraph.',
    )
    await page.viewport(375, 667)
    render({
      layout: 'mobile',
      slug: 'field-notes',
      title: 'A title that can grow as the writer types on a phone',
    })
    const phoneTitle = titleInput()
    const slugRow = host.querySelector<HTMLElement>(
      'button[aria-label="slug を変更"]',
    )
    if (!(phoneTitle instanceof HTMLTextAreaElement) || !slugRow)
      throw new Error('The phone title or slug row did not mount')
    const initialTitleRect = phoneTitle.getBoundingClientRect()
    const titleLineHeight = Number.parseFloat(
      getComputedStyle(phoneTitle).lineHeight,
    )
    const initialTitleHeight = initialTitleRect.height
    const slugRowContainer = slugRow.parentElement
    if (!slugRowContainer)
      throw new Error('The phone slug row container did not mount')
    const bodyContent = host.querySelector<HTMLElement>('.cm-content')
    const bodyLine = Array.from(
      host.querySelectorAll<HTMLElement>('.cm-line'),
    ).find((line) => line.textContent.includes('A body paragraph.'))
    if (!bodyContent || !bodyLine)
      throw new Error('The phone body editor did not mount')
    const bodyView = EditorView.findFromDOM(bodyContent)
    if (!bodyView) throw new Error('The phone body editor view did not mount')
    await vi.waitUntil(
      () =>
        syntaxTreeAvailable(bodyView.state) &&
        [1, 2, 3].every(
          (level) =>
            host.querySelector(`.cm-md-heading-${String(level)}`) !== null,
        ),
      { timeout: 5_000 },
    )
    const bodyWalker = document.createTreeWalker(bodyLine, NodeFilter.SHOW_TEXT)
    const bodyText = bodyWalker.nextNode()
    if (!(bodyText instanceof Text))
      throw new Error('The phone body text did not mount')
    const bodyRange = document.createRange()
    bodyRange.setStart(bodyText, 0)
    bodyRange.setEnd(bodyText, 1)

    await act(async () => {
      await userEvent.fill(
        phoneTitle,
        'A much longer phone title that grows across several lines while the writer enters the full sentence. '.repeat(
          2,
        ),
      )
    })

    await click('slug を変更')
    const slugInput = host.querySelector<HTMLInputElement>(
      'input[aria-label="slug"]',
    )
    if (!slugInput) throw new Error('The phone slug input did not mount')
    const titleRect = phoneTitle.getBoundingClientRect()
    const slugRowRect = slugRowContainer.getBoundingClientRect()
    const bodyContentRect = bodyContent.getBoundingClientRect()
    const bodyRightInset = Math.round(
      window.innerWidth -
        bodyContentRect.right +
        Number.parseFloat(getComputedStyle(bodyContent).paddingRight),
    )

    const readOutput = () => ({
      phoneTag: phoneTitle.tagName,
      phoneTitleFontSize: getComputedStyle(phoneTitle).fontSize,
      phoneTitleLineHeight: lineHeightRatio(phoneTitle),
      phoneTitleWraps: initialTitleHeight > titleLineHeight + 1,
      phoneTitleGrows: titleRect.height > initialTitleHeight + 1,
      phoneTitleLeft: Math.round(titleRect.left),
      phoneTitleRight: Math.round(window.innerWidth - titleRect.right),
      titleSlugGap: Math.round(slugRowRect.top - titleRect.bottom),
      slugRowLeft: Math.round(slugRowRect.left),
      slugInputFontSize: getComputedStyle(slugInput).fontSize,
      editorContentFontSize: getComputedStyle(bodyContent).fontSize,
      bodyFontSize: getComputedStyle(bodyLine).fontSize,
      bodyLineHeight: lineHeightRatio(bodyLine),
      headingFontSizes: [1, 2, 3].map(
        (level) =>
          getComputedStyle(
            host.querySelector<HTMLElement>(
              `.cm-md-heading-${String(level)}`,
            ) ?? bodyLine,
          ).fontSize,
      ),
      headingLineHeights: [1, 2, 3].map((level) => {
        const heading =
          host.querySelector<HTMLElement>(`.cm-md-heading-${String(level)}`) ??
          bodyLine
        return lineHeightRatio(heading)
      }),
      bodyTextLeft: Math.round(bodyRange.getBoundingClientRect().left),
      bodyRightInset,
    })
    expect(readOutput()).toEqual({
      phoneTag: 'TEXTAREA',
      phoneTitleFontSize: '22px',
      phoneTitleLineHeight: '1.40',
      phoneTitleWraps: true,
      phoneTitleGrows: true,
      phoneTitleLeft: 16,
      phoneTitleRight: 16,
      titleSlugGap: 0,
      slugRowLeft: 16,
      slugInputFontSize: '16px',
      editorContentFontSize: '16px',
      bodyFontSize: '15px',
      bodyLineHeight: '1.75',
      headingFontSizes: ['20px', '18px', '16px'],
      headingLineHeights: ['1.45', '1.45', '1.45'],
      bodyTextLeft: 16,
      bodyRightInset: 16,
    })
  })

  it('keeps a failed phone image upload error within the page inset', async () => {
    await page.viewport(375, 667)
    render({ layout: 'mobile' })
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error('Upload failed')),
    )
    const content = host.querySelector<HTMLElement>('.cm-content')
    if (!content) throw new Error('The phone body editor did not mount')
    const file = new File(['image data'], 'sample.png', { type: 'image/png' })
    const transfer = new DataTransfer()
    transfer.items.add(file)
    const event = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', { value: transfer })

    await act(async () => {
      content.dispatchEvent(event)
      await vi.waitUntil(() => host.querySelector('[role="alert"]') !== null)
    })

    const alert = host.querySelector<HTMLElement>('[role="alert"]')
    if (!alert) throw new Error('The image upload error did not mount')
    expect(readImageUploadErrorOutput(alert)).toEqual({
      message: '画像をアップロードできませんでした: 接続できませんでした。',
      leftInset: 16,
      rightInset: 16,
    })
  })

  it('keeps the desktop title as a single-line input', () => {
    render()

    expect(titleInput()?.tagName).toBe('INPUT')
  })

  it('removes pasted title line breaks', async () => {
    await page.viewport(375, 667)
    render({ layout: 'mobile' })
    const title = titleInput()
    if (!(title instanceof HTMLTextAreaElement))
      throw new Error('The phone title field did not mount')
    await act(async () => {
      await userEvent.fill(title, 'First line\nSecond line')
    })
    const readOutput = () => ({ title: title.value })
    expect(readOutput()).toEqual({ title: 'First lineSecond line' })
  })

  it('lets Enter finish an IME composition and prevents an ordinary line break', async () => {
    await page.viewport(375, 667)
    render({ layout: 'mobile' })
    const title = titleInput()
    if (!(title instanceof HTMLTextAreaElement))
      throw new Error('The phone title field did not mount')
    const compositionEnter = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      isComposing: true,
      key: 'Enter',
    })
    title.dispatchEvent(compositionEnter)
    const safariCompositionEnter = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Enter',
    })
    Object.defineProperty(safariCompositionEnter, 'keyCode', { value: 229 })
    title.dispatchEvent(safariCompositionEnter)
    const regularEnter = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Enter',
    })
    title.dispatchEvent(regularEnter)

    const readOutput = () => ({
      compositionEnterPrevented: compositionEnter.defaultPrevented,
      safariCompositionEnterPrevented: safariCompositionEnter.defaultPrevented,
      regularEnterPrevented: regularEnter.defaultPrevented,
    })
    expect(readOutput()).toEqual({
      compositionEnterPrevented: false,
      safariCompositionEnterPrevented: false,
      regularEnterPrevented: true,
    })
  })

  it('aligns the slug row with the title field', () => {
    render({ slug: 'field-notes' })

    expect(slugRowAlignsWithTitle()).toBe(true)
  })

  it.each([
    { name: 'tablet width', width: 768 },
    { name: 'desktop width', width: 1280 },
  ])(
    'aligns body text with the title and keeps its suggestion marker visible at $name',
    async ({ width }) => {
      await page.viewport(width, 800)
      writeBodyProposal('body', 'First paragraph.')
      writeTitleProposal('title')
      render()
      const bodyContent = host.querySelector<HTMLElement>('.cm-content')
      const bodyView = bodyContent ? EditorView.findFromDOM(bodyContent) : null
      if (!bodyView) throw new Error('The article body editor did not mount')
      act(() => {
        bodyView.dispatch({
          selection: { anchor: body.indexOf('Second paragraph.') + 1 },
        })
      })
      await vi.waitFor(() => {
        expect(host.querySelector('.cm-suggestion-marker')).not.toBeNull()
        expect(
          host.querySelector('button[aria-label="タイトルの提案を開く"]'),
        ).not.toBeNull()
      })

      const title = titleInput()
      const titleMarker = host.querySelector<HTMLElement>(
        'button[aria-label="タイトルの提案を開く"]',
      )
      const bodyLine = host.querySelector<HTMLElement>('.cm-line')
      const marker = host.querySelector<HTMLElement>('.cm-suggestion-marker')
      const main = host.querySelector<HTMLElement>('main')
      if (!title || !titleMarker || !bodyLine || !marker || !main)
        throw new Error('The title or body suggestion marker did not mount')

      const walker = document.createTreeWalker(bodyLine, NodeFilter.SHOW_TEXT)
      let textNode = walker.nextNode()
      while (
        textNode &&
        textNode.parentElement?.closest('.cm-suggestion-marker') !== null
      ) {
        textNode = walker.nextNode()
      }
      if (!(textNode instanceof Text))
        throw new Error('The body text did not mount')
      const textRange = document.createRange()
      textRange.setStart(textNode, 0)
      textRange.setEnd(textNode, 1)

      const readOutput = () => {
        const titleTextLeft =
          title.getBoundingClientRect().left +
          Number.parseFloat(getComputedStyle(title).paddingLeft)
        const bodyTextLeft = textRange.getBoundingClientRect().left
        const titleMarkerRect = titleMarker.getBoundingClientRect()
        const markerRect = marker.getBoundingClientRect()
        const mainRect = main.getBoundingClientRect()
        const titleMarkerGap = Math.round(titleTextLeft - titleMarkerRect.right)
        const bodyMarkerGap = Math.round(bodyTextLeft - markerRect.right)
        return {
          bodyTextOffset: Math.round(bodyTextLeft - titleTextLeft),
          bodyTextAlignedWithTitle:
            Math.round(bodyTextLeft - titleTextLeft) === 0,
          titleMarkerGap,
          bodyMarkerGap,
          markersHaveSameSize:
            Math.round(titleMarkerRect.width) === Math.round(markerRect.width),
          bodyMarkerWithinMain:
            markerRect.left >= mainRect.left + main.clientLeft &&
            markerRect.right <=
              mainRect.left + main.clientLeft + main.clientWidth,
        }
      }
      expect(readOutput()).toEqual({
        bodyTextOffset: 0,
        bodyTextAlignedWithTitle: true,
        titleMarkerGap: 2,
        bodyMarkerGap: 2,
        markersHaveSameSize: true,
        bodyMarkerWithinMain: true,
      })
    },
  )

  it('places the phone suggestion marker above body text with eight pixels of space', async () => {
    await page.viewport(375, 667)
    setBody(doc, 'First paragraph.\nSecond paragraph.\n')
    writeBodyProposal('body', 'Second paragraph.')
    render({ layout: 'mobile' })
    const bodyContent = host.querySelector<HTMLElement>('.cm-content')
    const bodyView = bodyContent ? EditorView.findFromDOM(bodyContent) : null
    if (!bodyView) throw new Error('The article body editor did not mount')
    act(() => {
      bodyView.dispatch({
        selection: { anchor: 0 },
      })
    })
    await vi.waitFor(() => {
      expect(host.querySelector('.cm-suggestion-marker')).not.toBeNull()
    })

    const bodyLine = Array.from(
      host.querySelectorAll<HTMLElement>('.cm-line'),
    ).find((line) => line.textContent.includes('Second paragraph.'))
    const previousLine = Array.from(
      host.querySelectorAll<HTMLElement>('.cm-line'),
    ).find((line) => line.textContent.includes('First paragraph.'))
    const marker = host.querySelector<HTMLElement>('.cm-suggestion-marker')
    const scroller = host.querySelector<HTMLElement>('.cm-scroller')
    const walker = bodyLine
      ? document.createTreeWalker(bodyLine, NodeFilter.SHOW_TEXT)
      : null
    let textNode = walker?.nextNode()
    while (
      textNode &&
      textNode.parentElement?.closest('.cm-suggestion-marker') !== null
    ) {
      textNode = walker?.nextNode() ?? null
    }
    if (
      !(textNode instanceof Text) ||
      !bodyLine ||
      !previousLine ||
      !marker ||
      !scroller
    )
      throw new Error('The article body text did not mount')
    const textRange = document.createRange()
    textRange.setStart(textNode, 0)
    textRange.setEnd(textNode, 1)

    const textRect = textRange.getBoundingClientRect()
    const markerRect = marker.getBoundingClientRect()
    const bodyLineRect = bodyLine.getBoundingClientRect()
    const previousLineRect = previousLine.getBoundingClientRect()
    const scrollerRect = scroller.getBoundingClientRect()
    const readOutput = () => ({
      bodyTextLeft: Math.round(textRect.left),
      markerLeft: Math.round(markerRect.left),
      markerBelowGap: Math.round(bodyLineRect.top - markerRect.bottom),
      markerDoesNotOverlapPreviousLine:
        markerRect.top >= previousLineRect.bottom,
      markerWithinViewport: markerRect.left >= 0,
      markerWithinScroller:
        markerRect.left >= scrollerRect.left + scroller.clientLeft,
    })
    expect(readOutput()).toEqual({
      bodyTextLeft: 16,
      markerLeft: 16,
      markerBelowGap: 8,
      markerDoesNotOverlapPreviousLine: true,
      markerWithinViewport: true,
      markerWithinScroller: true,
    })
  })

  it('shows phone body suggestion typography and keeps its outline inside the scroller', async () => {
    await page.viewport(375, 667)
    setBody(doc, 'First paragraph.\nSecond paragraph.\n')
    writeBodyProposal('body', 'Second paragraph.')
    render({ layout: 'mobile' })
    await click('提案を開く')
    await vi.waitFor(() => {
      expect(host.querySelector('.cm-suggestion-block')).not.toBeNull()
    })
    const diff = host.querySelector<HTMLElement>('.cm-suggestion-block')
    if (!diff) throw new Error('The phone body suggestion did not open')
    const diffTypography = {
      fontSize: getComputedStyle(diff).fontSize,
      lineHeight: lineHeightRatio(diff),
    }
    const diffRect = diff.getBoundingClientRect()
    const scroller = host.querySelector<HTMLElement>('.cm-scroller')
    if (!scroller) throw new Error('The phone body scroller did not mount')
    const scrollerRect = scroller.getBoundingClientRect()
    const outlineFitsScroller =
      diffRect.left - scrollerRect.left >= 9 &&
      scrollerRect.right - diffRect.right >= 9

    const readOutput = () => ({ diffTypography, outlineFitsScroller })
    expect(readOutput()).toEqual({
      diffTypography: { fontSize: '15px', lineHeight: '1.75' },
      outlineFitsScroller: true,
    })
  })

  it.each([
    {
      decision: '採用',
      expectedBody: 'First paragraph.\nSecond paragraph. Revised.\n',
      expectedStatus: 'accepted',
    },
    {
      decision: '却下',
      expectedBody: 'First paragraph.\nSecond paragraph.\n',
      expectedStatus: 'rejected',
    },
  ])(
    'can $decision a phone body suggestion',
    async ({ decision, expectedBody, expectedStatus }) => {
      await page.viewport(375, 667)
      setBody(doc, 'First paragraph.\nSecond paragraph.\n')
      writeBodyProposal('body', 'Second paragraph.')
      render({ layout: 'mobile' })
      await click('提案を開く')
      await click(decision)

      const readOutput = () => ({
        body: getBody(doc).toJSON(),
        statuses: statuses('proposals'),
      })
      expect(readOutput()).toEqual({
        body: expectedBody,
        statuses: { body: expectedStatus },
      })
    },
  )

  it('keeps the slug row below the title while a title suggestion is open', async () => {
    writeTitleProposal('suggestion')
    render({ slug: 'field-notes' })
    await openFromInput()

    expect(readTitleProposalSlugState()).toEqual({
      titleProposalVisible: true,
      slugRow: 'field-notes',
      actionBarVisible: true,
    })
  })

  it('cancels slug editing without rejecting an open title suggestion', async () => {
    writeTitleProposal('suggestion')
    render({ slug: 'field-notes' })
    await openFromInput()
    await click('slug を変更')
    await press('{Escape}')

    expect(readCanceledSlugProposalState()).toEqual({
      titleProposalVisible: true,
      slugRow: 'field-notes',
      slugInputVisible: false,
    })
  })

  it('keeps an invalid slug draft when a title suggestion opens and closes', async () => {
    writeTitleProposal('suggestion')
    render({ slug: 'field-notes' })
    await click('slug を変更')
    await fillSlug('field notes')
    await openFromInput()
    const openState = readSlugDraftWithTitleProposal()
    await press('{Escape}')

    expect(readSlugDraftStates(openState)).toEqual({
      openState: {
        titleProposalVisible: true,
        slugInput: 'field notes',
        slugError:
          '! 英数字と . _ - だけを使えます。先頭は英数字にしてください。',
      },
      closedState: {
        titleProposalVisible: false,
        slugInput: 'field notes',
        slugError:
          '! 英数字と . _ - だけを使えます。先頭は英数字にしてください。',
      },
    })
  })

  it('leaves 34 pixels between the phone title diff and the slug row', async () => {
    writeTitleProposal('suggestion')
    render({ layout: 'mobile', slug: 'field-notes' })
    await openFromInput()

    const titleDiff = host.querySelector<HTMLElement>(
      '[aria-label="タイトルの提案"]',
    )
    if (!titleDiff) throw new Error('The phone title suggestion did not open')

    const readOutput = () => ({
      gap: readMobileProposalSlugGap(),
      fontSize: getComputedStyle(titleDiff).fontSize,
      lineHeight: lineHeightRatio(titleDiff),
    })
    expect(readOutput()).toEqual({
      gap: 34,
      fontSize: '22px',
      lineHeight: '1.40',
    })
  })

  it('leaves 34 pixels between paired phone title and slug differences', async () => {
    writeTitleProposal('pair', { replacement: 'paired-title' })
    writeSlugProposal('pair', { replacement: 'paired-slug' })
    render({ layout: 'mobile', slug: 'old-slug' })
    await click('タイトルと slug の提案を開く')

    expect(readMobileProposalSlugGap()).toBe(34)
  })

  it('accepts the newest suggestion with Tab and rejects the rest', async () => {
    writeTitleProposal('older')
    writeTitleProposal('newer', { createdAt: '2026-12-02T00:00:00.000Z' })
    render()

    await openFromInput()
    const afterOpen = screen()
    await press('{Tab}')

    await expectScreen(closed('newer title', false))
    const readOutput = () => ({ afterOpen, ...outcome() })
    expect(readOutput()).toEqual({
      afterOpen: openedTitle('Oldnewer title', titleBar('newer', ' · 1 / 2')),
      screen: closed('newer title', false),
      statuses: { older: 'rejected', newer: 'accepted' },
    })
  })

  it.each([
    {
      name: 'shows the older one after rejecting the newest',
      keys: ['{Escape}'],
      shown: openedTitle('Oldolder title', titleBar('older')),
      expected: { older: 'pending', newer: 'rejected' },
    },
    {
      name: 'goes back to the newer one after rejecting the last',
      keys: [nextKey, '{Escape}'],
      shown: openedTitle('Oldnewer title', titleBar('newer')),
      expected: { older: 'rejected', newer: 'pending' },
    },
  ])('$name', async ({ keys, shown, expected }) => {
    writeTitleProposal('older')
    writeTitleProposal('newer', { createdAt: '2026-12-02T00:00:00.000Z' })
    render()

    await openFromInput()
    for (const key of keys) await press(key)

    await vi.waitFor(() => {
      expect(outcome()).toEqual({ screen: shown, statuses: expected })
    })
  })

  it('keeps every status when the title cannot be saved', async () => {
    writeTitleProposal('older')
    writeTitleProposal('newer', { createdAt: '2026-12-02T00:00:00.000Z' })
    render({ saves: false })

    await openFromInput()
    await press('{Tab}')

    expect(statuses('titleProposals')).toEqual({
      older: 'pending',
      newer: 'pending',
    })
  })

  it('moves through the title and the body suggestions as one list', async () => {
    writeBodyProposal('first', 'First paragraph.')
    writeTitleProposal('older')
    writeTitleProposal('newer', { createdAt: '2026-12-02T00:00:00.000Z' })
    render()
    const newer = openedTitle('Oldnewer title', titleBar('newer', ' · 1 / 3'))

    await openFromInput()
    await expectScreen(newer)
    await press(nextKey)
    await expectScreen(
      openedTitle('Oldolder title', titleBar('older', ' · 2 / 3')),
    )
    await press(nextKey)
    await expectScreen(inBody(bar('段落を置き換え', 'first', ' · 3 / 3')))
    await press(nextKey)
    await expectScreen(newer)
  })

  it('moves backwards across the title with the phone sheet', async () => {
    await page.viewport(375, 667)
    writeBodyProposal('first', 'First paragraph.')
    writeTitleProposal('title')
    render({ layout: 'mobile' })
    const title = openedTitle(
      'Oldtitle title',
      sheet('タイトルを置き換え', 'title', '1/2'),
    )

    await openFromInput()
    await expectScreen(title)
    await click('前の提案')
    await expectScreen(inBody(sheet('段落を置き換え', 'first', '2/2')))
    await click('前の提案')
    await expectScreen(title)
  })

  it('replaces a rewritten title only when the button is pressed', async () => {
    writeTitleProposal('title', { original: 'Earlier title' })
    render()

    await openFromInput()
    const warned = screen().actions
    await press('{Tab}')
    const afterTab = statuses('titleProposals')
    await click('今の値を置き換える')

    await expectScreen(closed('title title', false))
    const readOutput = () => ({
      warned,
      afterTab,
      statuses: statuses('titleProposals'),
    })
    expect(readOutput()).toEqual({
      warned: [
        '! 提案のあとに内容が変わりました。上は今の値との差分です。提案時: Earlier titleタイトルを置き換えtitle却下 Esc今の値を置き換える',
      ],
      afterTab: { title: 'pending' },
      statuses: { title: 'accepted' },
    })
  })

  it('offers to add a title while it stays empty', async () => {
    writeTitleProposal('title', { original: '' })
    render({ title: '' })

    await openFromInput()

    await vi.waitFor(() => {
      expect(screen().actions).toEqual([
        'タイトルを付ける (新規)title却下 Esc採用 Tab',
      ])
    })
  })

  it('hides a suggestion that the title already matches', async () => {
    writeTitleProposal('title', { replacement: 'Same title' })
    render()
    await expectScreen(closed('Old title'))

    act(() => {
      setTitle('Same title')
    })

    await expectScreen(closed('Same title', false))
    expect(statuses('titleProposals')).toEqual({ title: 'pending' })
  })

  it('keeps the field focused when a suggestion arrives while typing', async () => {
    render()
    const input = titleInput()
    act(() => {
      input?.focus()
    })
    await press('{End} draft')

    writeTitleProposal('title')

    await expectScreen(closed('Old title draft'))
    expect(document.activeElement).toBe(input)
  })

  it('closes the title suggestion when the writer returns to the body', async () => {
    writeTitleProposal('title')
    render()
    await openFromInput()

    await act(async () => {
      await userEvent.click(page.getByRole('textbox', { name: '本文' }))
    })

    await expectScreen(closed('Old title'))
  })

  it.each([
    { name: 'accepting the title', key: '{Tab}', title: 'title title' },
    { name: 'rejecting it', key: '{Escape}', title: 'Old title' },
  ])(
    'moves on to the body with Option+] right after $name',
    async ({ key, title }) => {
      writeBodyProposal('first', 'First paragraph.')
      writeTitleProposal('title')
      render()

      await openFromInput()
      await press(key)
      await vi.waitFor(() => {
        expect(document.activeElement).toBe(titleInput())
      })
      await press(nextKey)

      const readOutput = () => ({
        screen: screen(),
        focused: document.activeElement?.getAttribute('aria-label'),
      })
      await vi.waitFor(() => {
        expect(readOutput()).toEqual({
          screen: {
            ...closed(title, false),
            actions: [bar('段落を置き換え', 'first')],
          },
          focused: '本文',
        })
      })
    },
  )

  it('opens the title suggestion with Option+] from the title field', async () => {
    writeTitleProposal('title')
    render()

    await focusInput()
    await press(nextKey)

    await expectScreen(openedTitle('Oldtitle title', titleBar('title')))
  })

  it('leaves Option+] to the title field when there is no suggestion', async () => {
    render()
    const prevented: boolean[] = []
    const record = (event: KeyboardEvent) => {
      if (event.code === 'BracketRight') prevented.push(event.defaultPrevented)
    }
    window.addEventListener('keydown', record)

    await focusInput()
    await press(nextKey)
    window.removeEventListener('keydown', record)

    expect(prevented).toEqual([false])
  })

  it.each([
    {
      name: 'rejects with Escape',
      key: '{Escape}',
      shown: {
        ...closed('Old title', false),
        actions: [bar('段落を置き換え', 'first')],
      },
      expected: { title: 'rejected' },
    },
    {
      name: 'moves on with Option+]',
      key: nextKey,
      shown: inBody(bar('段落を置き換え', 'first', ' · 2 / 2')),
      expected: { title: 'pending' },
    },
  ])(
    '$name while a button of the bar has the focus',
    async ({ key, shown, expected }) => {
      writeBodyProposal('first', 'First paragraph.')
      writeTitleProposal('title')
      render()

      await openFromInput()
      focusButton('却下 Esc')
      await press(key)

      await vi.waitFor(() => {
        expect(outcome()).toEqual({ screen: shown, statuses: expected })
      })
    },
  )

  it('only moves the focus with Tab on a button of the bar', async () => {
    writeTitleProposal('title')
    render()

    await openFromInput()
    focusButton('却下 Esc')
    await press('{Tab}')

    const readOutput = () => ({
      ...outcome(),
      focused: document.activeElement?.textContent,
    })
    expect(readOutput()).toEqual({
      screen: openedTitle('Oldtitle title', titleBar('title')),
      statuses: { title: 'pending' },
      focused: '採用 Tab',
    })
  })

  it('leaves the title field unfocused after deciding on the phone', async () => {
    await page.viewport(375, 667)
    writeTitleProposal('title')
    render({ layout: 'mobile' })

    await openFromInput()
    await click('却下')

    const readOutput = () => ({
      screen: screen(),
      focused: document.activeElement?.tagName,
    })
    await vi.waitFor(() => {
      expect(readOutput()).toEqual({
        screen: closed('Old title', false),
        focused: 'BODY',
      })
    })
  })

  const opened = openedTitle('Oldtitle title', titleBar('title'))
  const untouched = closed('Old title')

  // The keys as macOS reports them, where `code` depends on the physical layout.
  it.each([
    {
      name: 'Option+] on a US keyboard',
      init: { key: '‘', code: 'BracketRight' },
      shown: opened,
    },
    {
      name: 'Option+] on a JIS keyboard',
      init: { key: '‘', code: 'Backslash' },
      shown: opened,
    },
    {
      name: 'Option+[ on a JIS keyboard',
      init: { key: '“', code: 'BracketRight' },
      shown: untouched,
    },
    {
      name: 'Option+Shift+] on a US keyboard',
      init: { key: '’', code: 'BracketRight', shiftKey: true },
      shown: untouched,
    },
  ])('matches the key from the title field: $name', async ({ init, shown }) => {
    writeTitleProposal('title')
    render()
    await focusInput()
    await expectScreen(untouched)

    act(() => {
      titleInput()?.dispatchEvent(
        new KeyboardEvent('keydown', {
          ...init,
          altKey: true,
          bubbles: true,
          cancelable: true,
        }),
      )
    })

    await expectScreen(shown)
  })
})

describe('slug and paired metadata suggestions in the article editor', () => {
  it('leaves the focus in the body when it closes an open slug suggestion', async () => {
    writeSlugProposal('slug')
    render({ slug: 'old-slug' })
    await click('slug の提案を開く')

    await act(async () => {
      await userEvent.click(page.getByRole('textbox', { name: '本文' }))
    })

    const readOutput = () => ({
      focused: focusedLabel(),
      open: host.querySelector('[aria-label="slug の提案"]') !== null,
    })
    expect(readOutput()).toEqual({ focused: '本文', open: false })
  })

  it('keeps the saved slug unchanged until a slug-only suggestion is accepted with Tab', async () => {
    writeSlugProposal('slug', { replacement: 'new-slug' })
    render({ slug: 'old-slug' })
    const before = metadataScreen()

    await click('slug の提案を開く')
    const opened = metadataScreen()
    await press('{Tab}')
    const focusReturned =
      document.activeElement ===
      host.querySelector('button[aria-label="slug を変更"]')

    const readOutput = () => ({
      before,
      opened,
      after: metadataScreen(),
      focusReturned,
      statuses: statuses('slugProposals'),
    })
    expect(readOutput()).toEqual({
      before: {
        title: 'Old title',
        titleDiff: undefined,
        slug: 'old-slug',
        slugInput: undefined,
        slugDiff: undefined,
        markers: ['slug の提案を開く'],
        actions: [],
        acceptDisabled: false,
        selected: { title: false, slug: false },
      },
      opened: {
        title: 'Old title',
        titleDiff: undefined,
        slug: 'old-slug',
        slugInput: undefined,
        slugDiff: 'old-slug new-slug',
        markers: [],
        actions: ['slug を置き換えslug却下 Esc採用 Tab'],
        acceptDisabled: false,
        selected: { title: false, slug: false },
      },
      after: {
        title: 'Old title',
        titleDiff: undefined,
        slug: 'new-slug',
        slugInput: undefined,
        slugDiff: undefined,
        markers: [],
        actions: [],
        acceptDisabled: false,
        selected: { title: false, slug: false },
      },
      focusReturned: true,
      statuses: { slug: 'accepted' },
    })
  })

  it('opens a slug-only suggestion with Tab from the slug input', async () => {
    writeSlugProposal('slug', { replacement: 'new-slug' })
    render({ slug: 'old-slug' })
    await click('slug を変更')
    await press('{Tab}')

    const readOutput = () => ({
      screen: metadataScreen(),
      statuses: statuses('slugProposals'),
    })
    expect(readOutput()).toEqual({
      screen: {
        title: 'Old title',
        titleDiff: undefined,
        slug: 'old-slug',
        slugInput: undefined,
        slugDiff: 'old-slug new-slug',
        markers: [],
        actions: ['slug を置き換えslug却下 Esc採用 Tab'],
        acceptDisabled: false,
        selected: { title: false, slug: false },
      },
      statuses: { slug: 'pending' },
    })
  })

  it('moves between slug suggestions with Option+]', async () => {
    writeSlugProposal('older', { replacement: 'older-slug' })
    writeSlugProposal('newer', {
      replacement: 'newer-slug',
      createdAt: '2026-12-02T00:00:00.000Z',
    })
    render({ slug: 'old-slug' })
    await click('slug の提案を開く')
    const newest = metadataScreen()
    await press(nextKey)

    const readOutput = () => ({ newest, next: metadataScreen() })
    expect(readOutput()).toEqual({
      newest: {
        title: 'Old title',
        titleDiff: undefined,
        slug: 'old-slug',
        slugInput: undefined,
        slugDiff: 'old-slug newer-slug',
        markers: [],
        actions: [
          `slug を置き換え · 1 / 2newer${altLabel}] 次の提案却下 Esc採用 Tab`,
        ],
        acceptDisabled: false,
        selected: { title: false, slug: false },
      },
      next: {
        title: 'Old title',
        titleDiff: undefined,
        slug: 'old-slug',
        slugInput: undefined,
        slugDiff: 'old-slug older-slug',
        markers: [],
        actions: [
          `slug を置き換え · 2 / 2older${altLabel}] 次の提案却下 Esc採用 Tab`,
        ],
        acceptDisabled: false,
        selected: { title: false, slug: false },
      },
    })
  })

  it('focuses a new slug difference after moving from the action bar', async () => {
    writeSlugProposal('older', { replacement: 'older-slug' })
    writeSlugProposal('newer', {
      replacement: 'newer-slug',
      createdAt: '2026-12-02T00:00:00.000Z',
    })
    render({ slug: 'old-slug' })

    await click('slug の提案を開く')
    focusButton('却下 Esc')
    await press(nextKey)

    const readFocus = () => ({
      focused: focusedLabel(),
      slugDiff: host.querySelector('[aria-label="slug の提案"]')?.textContent,
    })
    expect(readFocus()).toEqual({
      focused: 'slug の提案',
      slugDiff: 'old-slug older-slug',
    })
  })

  it('moves to other suggestions with Option+] from a slug row without a slug proposal', async () => {
    writeTitleProposal('title')
    render({ slug: 'old-slug' })

    focusButton('slug を変更')
    await press(nextKey)

    const readFocus = () => ({
      focused: focusedLabel(),
      titleOpen: host.querySelector('[aria-label="タイトルの提案"]') !== null,
      slugOpen: host.querySelector('[aria-label="slug の提案"]') !== null,
      statuses: statuses('titleProposals'),
    })
    expect(readFocus()).toEqual({
      focused: 'タイトルの提案',
      titleOpen: true,
      slugOpen: false,
      statuses: { title: 'pending' },
    })
  })

  it('opens a slug-only suggestion before a newer title suggestion from the slug row', async () => {
    writeTitleProposal('title', { createdAt: '2026-12-02T00:00:00.000Z' })
    writeSlugProposal('slug')
    render({ slug: 'old-slug' })

    focusButton('slug を変更')
    await press(nextKey)

    const readFocus = () => ({
      focused: focusedLabel(),
      titleOpen: host.querySelector('[aria-label="タイトルの提案"]') !== null,
      slugDiff: host.querySelector('[aria-label="slug の提案"]')?.textContent,
      statuses: {
        title: statuses('titleProposals'),
        slug: statuses('slugProposals'),
      },
    })
    expect(readFocus()).toEqual({
      focused: 'slug の提案',
      titleOpen: false,
      slugDiff: 'old-slug slug-slug',
      statuses: { title: { title: 'pending' }, slug: { slug: 'pending' } },
    })
  })

  it('keeps an invalid slug draft unfocused when a paired suggestion arrives', async () => {
    render({ slug: 'old-slug' })
    await click('slug を変更')
    await fillSlug('invalid slug')
    await focusInput()
    writeTitleProposal('pair', { replacement: 'paired-title' })
    writeSlugProposal('pair', { replacement: 'paired-slug' })

    const readDraftFocus = () => ({
      focused: focusedLabel(),
      slugDraft: host.querySelector<HTMLInputElement>(
        'input[aria-label="slug"]',
      )?.value,
      slugError: host.querySelector('[role="alert"]')?.textContent,
      titleProposalOpen:
        host.querySelector('[aria-label="タイトルの提案"]') !== null,
    })
    expect(readDraftFocus()).toEqual({
      focused: 'タイトル',
      slugDraft: 'invalid slug',
      slugError:
        '! 英数字と . _ - だけを使えます。先頭は英数字にしてください。',
      titleProposalOpen: false,
    })
  })

  it('does not accept a stale slug-only suggestion with Tab and shows an empty original', async () => {
    writeSlugProposal('slug', { original: '', replacement: 'new-slug' })
    render({ slug: 'rewritten-slug' })

    await click('slug の提案を開く')
    const opened = metadataScreen()
    await press('{Tab}')
    const afterTab = {
      slug: currentSlug,
      status: statuses('slugProposals'),
    }
    await click('今の値を置き換える')

    const readOutput = () => ({
      opened,
      afterTab,
      slug: currentSlug,
      status: statuses('slugProposals'),
    })
    expect(readOutput()).toEqual({
      opened: {
        title: 'Old title',
        titleDiff: undefined,
        slug: 'rewritten-slug',
        slugInput: undefined,
        slugDiff: 'rewritten-slug new-slug',
        markers: [],
        actions: [
          '! 提案のあとに内容が変わりました。上は今の値との差分です。提案時: (空)slug を置き換えslug却下 Esc今の値を置き換える',
        ],
        acceptDisabled: false,
        selected: { title: false, slug: false },
      },
      afterTab: {
        slug: 'rewritten-slug',
        status: { slug: 'pending' },
      },
      slug: 'new-slug',
      status: { slug: 'accepted' },
    })
  })

  it.each([
    {
      name: 'accepts title and slug together',
      titleSelected: true,
      slugSelected: true,
      title: 'paired-title',
      slug: 'paired-slug',
      titleStatus: 'accepted',
      slugStatus: 'accepted',
      button: '両方を採用',
    },
    {
      name: 'accepts only the title and rejects the pair slug',
      titleSelected: true,
      slugSelected: false,
      title: 'paired-title',
      slug: 'old-slug',
      titleStatus: 'accepted',
      slugStatus: 'rejected',
      button: 'タイトルだけ採用',
    },
    {
      name: 'accepts only the slug and rejects the pair title',
      titleSelected: false,
      slugSelected: true,
      title: 'Old title',
      slug: 'paired-slug',
      titleStatus: 'rejected',
      slugStatus: 'accepted',
      button: 'slug だけ採用',
    },
  ])('$name', async (scenario) => {
    writeTitleProposal('pair', { replacement: 'paired-title' })
    writeSlugProposal('pair', { replacement: 'paired-slug' })
    render({ slug: 'old-slug' })

    await click('タイトルと slug の提案を開く')
    const opened = metadataScreen()
    if (!scenario.titleSelected) await clickCheckbox('タイトルを採用')
    if (!scenario.slugSelected) await clickCheckbox('slug を採用')
    await click(`${scenario.button} Tab`)

    const readOutput = () => ({
      opened,
      title: currentTitle,
      slug: currentSlug,
      titleStatuses: statuses('titleProposals'),
      slugStatuses: statuses('slugProposals'),
    })
    expect(readOutput()).toEqual({
      opened: {
        title: 'Old title',
        titleDiff: 'Old paired-title',
        slug: 'old-slug',
        slugInput: undefined,
        slugDiff: 'old-slug paired-slug',
        markers: [],
        actions: ['タイトルと slugpairタイトルslug却下 Esc両方を採用 Tab'],
        acceptDisabled: false,
        selected: { title: true, slug: true },
      },
      title: scenario.title,
      slug: scenario.slug,
      titleStatuses: { pair: scenario.titleStatus },
      slugStatuses: { pair: scenario.slugStatus },
    })
  })

  it('does not accept a changed pair with Tab and shows the old selected value', async () => {
    writeTitleProposal('pair', {
      original: 'Old title',
      replacement: 'paired-title',
    })
    writeSlugProposal('pair', {
      original: 'old-slug',
      replacement: 'paired-slug',
    })
    render({ title: 'Rewritten title', slug: 'old-slug' })

    await click('タイトルと slug の提案を開く')
    const opened = metadataScreen()
    await press('{Tab}')
    const afterTab = {
      title: currentTitle,
      slug: currentSlug,
      titleStatuses: statuses('titleProposals'),
      slugStatuses: statuses('slugProposals'),
    }
    await click('今の値を置き換える')

    const readOutput = () => ({
      opened,
      afterTab,
      afterReplace: { title: currentTitle, slug: currentSlug },
      titleStatuses: statuses('titleProposals'),
      slugStatuses: statuses('slugProposals'),
    })
    expect(readOutput()).toEqual({
      opened: {
        title: 'Rewritten title',
        titleDiff: 'Rewritten paired-title',
        slug: 'old-slug',
        slugInput: undefined,
        slugDiff: 'old-slug paired-slug',
        markers: [],
        actions: [
          '! 提案のあとに内容が変わりました。上は今の値との差分です。提案時のタイトル: Old titleタイトルと slugpairタイトルslug却下 Esc今の値を置き換える',
        ],
        acceptDisabled: false,
        selected: { title: true, slug: true },
      },
      afterTab: {
        title: 'Rewritten title',
        slug: 'old-slug',
        titleStatuses: { pair: 'pending' },
        slugStatuses: { pair: 'pending' },
      },
      afterReplace: { title: 'paired-title', slug: 'paired-slug' },
      titleStatuses: { pair: 'accepted' },
      slugStatuses: { pair: 'accepted' },
    })
  })

  it('removes the stale warning after unselecting the rewritten field', async () => {
    writeTitleProposal('pair', {
      original: 'Earlier title',
      replacement: 'paired-title',
    })
    writeSlugProposal('pair', {
      original: 'old-slug',
      replacement: 'paired-slug',
    })
    render({ title: 'Rewritten title', slug: 'old-slug' })

    await click('タイトルと slug の提案を開く')
    const stale = metadataScreen()
    await clickCheckbox('タイトルを採用')
    const unselectedTitle = metadataScreen()
    await press('{Tab}')

    const readOutput = () => ({
      stale,
      unselectedTitle,
      title: currentTitle,
      slug: currentSlug,
      titleStatuses: statuses('titleProposals'),
      slugStatuses: statuses('slugProposals'),
    })
    expect(readOutput()).toEqual({
      stale: {
        title: 'Rewritten title',
        titleDiff: 'Rewritten paired-title',
        slug: 'old-slug',
        slugInput: undefined,
        slugDiff: 'old-slug paired-slug',
        markers: [],
        actions: [
          '! 提案のあとに内容が変わりました。上は今の値との差分です。提案時のタイトル: Earlier titleタイトルと slugpairタイトルslug却下 Esc今の値を置き換える',
        ],
        acceptDisabled: false,
        selected: { title: true, slug: true },
      },
      unselectedTitle: {
        title: 'Rewritten title',
        titleDiff: undefined,
        slug: 'old-slug',
        slugInput: undefined,
        slugDiff: 'old-slug paired-slug',
        markers: [],
        actions: ['タイトルと slugpairタイトルslug却下 Escslug だけ採用 Tab'],
        acceptDisabled: false,
        selected: { title: false, slug: true },
      },
      title: 'Rewritten title',
      slug: 'paired-slug',
      titleStatuses: { pair: 'rejected' },
      slugStatuses: { pair: 'accepted' },
    })
  })

  it('keeps both original values in the stale warning while one rewritten field remains selected', async () => {
    writeTitleProposal('pair', {
      original: 'Old title',
      replacement: 'paired-title',
    })
    writeSlugProposal('pair', {
      original: 'old-slug',
      replacement: 'paired-slug',
    })
    render({ title: 'Rewritten title', slug: 'rewritten-slug' })

    await click('タイトルと slug の提案を開く')
    const bothSelected = metadataScreen()
    await clickCheckbox('タイトルを採用')
    const titleUnselected = metadataScreen()

    const readOutput = () => ({ bothSelected, titleUnselected })
    expect(readOutput()).toEqual({
      bothSelected: {
        title: 'Rewritten title',
        titleDiff: 'Rewritten paired-title',
        slug: 'rewritten-slug',
        slugInput: undefined,
        slugDiff: 'rewritten-slug paired-slug',
        markers: [],
        actions: [
          '! 提案のあとに内容が変わりました。上は今の値との差分です。提案時のタイトル: Old title提案時の slug: old-slugタイトルと slugpairタイトルslug却下 Esc今の値を置き換える',
        ],
        acceptDisabled: false,
        selected: { title: true, slug: true },
      },
      titleUnselected: {
        title: 'Rewritten title',
        titleDiff: undefined,
        slug: 'rewritten-slug',
        slugInput: undefined,
        slugDiff: 'rewritten-slug paired-slug',
        markers: [],
        actions: [
          '! 提案のあとに内容が変わりました。上は今の値との差分です。提案時のタイトル: Old title提案時の slug: old-slugタイトルと slugpairタイトルslug却下 Esc今の値を置き換える',
        ],
        acceptDisabled: false,
        selected: { title: false, slug: true },
      },
    })
  })

  it('disables accepting with no selected fields and rejects both pair entries with Escape', async () => {
    writeTitleProposal('pair', { replacement: 'paired-title' })
    writeSlugProposal('pair', { replacement: 'paired-slug' })
    render({ slug: 'old-slug' })

    await click('タイトルと slug の提案を開く')
    await clickCheckbox('タイトルを採用')
    await clickCheckbox('slug を採用')
    const unselected = metadataScreen()
    await press('{Tab}')
    await press('{Escape}')

    const readOutput = () => ({
      unselected,
      title: currentTitle,
      slug: currentSlug,
      titleStatuses: statuses('titleProposals'),
      slugStatuses: statuses('slugProposals'),
    })
    expect(readOutput()).toEqual({
      unselected: {
        title: 'Old title',
        titleDiff: undefined,
        slug: 'old-slug',
        slugInput: undefined,
        slugDiff: undefined,
        markers: [],
        actions: ['タイトルと slugpairタイトルslug却下 Esc採用'],
        acceptDisabled: true,
        selected: { title: false, slug: false },
      },
      title: 'Old title',
      slug: 'old-slug',
      titleStatuses: { pair: 'rejected' },
      slugStatuses: { pair: 'rejected' },
    })
  })

  it('leaves slug and its proposal pending when a title-only proposal is accepted', async () => {
    writeTitleProposal('title', { replacement: 'new-title' })
    writeSlugProposal('slug', { replacement: 'new-slug' })
    render({ slug: 'old-slug' })

    await openFromInput()
    await press('{Tab}')

    const readOutput = () => ({
      title: currentTitle,
      slug: currentSlug,
      titleStatuses: statuses('titleProposals'),
      slugStatuses: statuses('slugProposals'),
    })
    expect(readOutput()).toEqual({
      title: 'new-title',
      slug: 'old-slug',
      titleStatuses: { title: 'accepted' },
      slugStatuses: { slug: 'pending' },
    })
  })

  it.each([
    { decision: 'accepted', action: 'accepts' },
    { decision: 'rejected', action: 'rejects' },
  ] as const)(
    'shows the hidden slug proposal again after the first publication unlocks it when the writer $action the title',
    async ({ decision }) => {
      writeTitleProposal('pair', { replacement: 'new-title' })
      writeSlugProposal('pair', { replacement: 'new-slug' })
      render({
        slug: 'old-slug',
        slugLocked: true,
        publicationStatus: 'running',
      })

      await openFromInput()
      if (decision === 'accepted') await press('{Tab}')
      else await click('却下 Esc')
      render({
        title: decision === 'accepted' ? 'new-title' : 'Old title',
        slug: 'old-slug',
      })

      const readPendingSlugProposal = () => ({
        title: currentTitle,
        slug: currentSlug,
        marker:
          host.querySelector('button[aria-label="slug の提案を開く"]') !== null,
        titleStatuses: statuses('titleProposals'),
        slugStatuses: statuses('slugProposals'),
      })
      expect(readPendingSlugProposal()).toEqual({
        title: decision === 'accepted' ? 'new-title' : 'Old title',
        slug: 'old-slug',
        marker: true,
        titleStatuses: { pair: decision },
        slugStatuses: { pair: 'pending' },
      })
    },
  )

  it('shows the outline introduction while the article is loading', () => {
    render({ noDocument: true, initialOutlineMode: true })

    const readOutlineIntroduction = () => ({
      title: host.querySelector('h1')?.textContent ?? null,
      description: host.querySelector('header p')?.textContent ?? null,
    })
    expect(readOutlineIntroduction()).toEqual({
      title: 'Old title',
      description:
        '見出しだけを表示しています。ここで書いた行は、そのまま本文の見出しになります。段落は畳まれているだけで消えません。',
    })
  })

  it('accepts only the title from a paired proposal and rejects its slug for a published article', async () => {
    writeTitleProposal('pair', { replacement: 'new-title' })
    writeSlugProposal('pair', { replacement: 'new-slug' })
    writeSlugProposal('slug-only', { replacement: 'other-slug' })
    render({ slug: 'old-slug', published: true, slugLocked: true })

    const slugRow = host.querySelector('.editor-slug-text')?.textContent
    await openFromInput()
    await press('{Tab}')

    const readPublishedProposalState = () => ({
      slugRow,
      editButton:
        host.querySelector('button[aria-label="slug を変更"]') !== null,
      title: currentTitle,
      slug: currentSlug,
      titleStatuses: statuses('titleProposals'),
      slugStatuses: statuses('slugProposals'),
    })
    expect(readPublishedProposalState()).toEqual({
      slugRow: 'slugold-slug公開済み',
      editButton: false,
      title: 'new-title',
      slug: 'old-slug',
      titleStatuses: { pair: 'accepted' },
      slugStatuses: { pair: 'rejected', 'slug-only': 'pending' },
    })
  })

  it('keeps both parts of a published pair pending when saving the title fails', async () => {
    writeTitleProposal('pair', { replacement: 'new-title' })
    writeSlugProposal('pair', { replacement: 'new-slug' })
    render({
      saves: false,
      slug: 'old-slug',
      published: true,
      slugLocked: true,
    })

    await openFromInput()
    await press('{Tab}')

    const readPendingPublishedPair = () => ({
      title: currentTitle,
      slug: currentSlug,
      titleStatuses: statuses('titleProposals'),
      slugStatuses: statuses('slugProposals'),
    })
    expect(readPendingPublishedPair()).toEqual({
      title: 'Old title',
      slug: 'old-slug',
      titleStatuses: { pair: 'pending' },
      slugStatuses: { pair: 'pending' },
    })
  })

  it('rejects the hidden slug when a published title and slug pair is rejected', async () => {
    writeTitleProposal('pair', { replacement: 'new-title' })
    writeSlugProposal('pair', { replacement: 'new-slug' })
    render({ slug: 'old-slug', published: true, slugLocked: true })

    await openFromInput()
    await vi.waitFor(() => {
      expect(host.querySelector('[aria-label="提案の操作"]')).not.toBeNull()
    })
    await click('却下 Esc')

    const readRejectedPublishedPair = () => ({
      title: currentTitle,
      slug: currentSlug,
      titleStatuses: statuses('titleProposals'),
      slugStatuses: statuses('slugProposals'),
    })
    expect(readRejectedPublishedPair()).toEqual({
      title: 'Old title',
      slug: 'old-slug',
      titleStatuses: { pair: 'rejected' },
      slugStatuses: { pair: 'rejected' },
    })
  })

  it('keeps a slug proposal pending when saving its replacement fails', async () => {
    writeSlugProposal('slug', { replacement: 'new-slug' })
    render({ saves: false, slug: 'old-slug' })

    await click('slug の提案を開く')
    await click('採用 Tab')

    const readOutput = () => ({
      title: currentTitle,
      slug: currentSlug,
      open: host.querySelector('[aria-label="slug の提案"]') !== null,
      statuses: statuses('slugProposals'),
    })
    expect(readOutput()).toEqual({
      title: 'Old title',
      slug: 'old-slug',
      open: true,
      statuses: { slug: 'pending' },
    })
  })

  it.each([
    {
      name: 'keeps the title pending when its save fails',
      titleSaves: false,
      slugSaves: true,
      title: 'Old title',
      slug: 'paired-slug',
      titleStatus: 'pending',
      slugStatus: 'accepted',
      markers: ['タイトルの提案を開く'],
    },
    {
      name: 'keeps the slug pending when its save fails',
      titleSaves: true,
      slugSaves: false,
      title: 'paired-title',
      slug: 'old-slug',
      titleStatus: 'accepted',
      slugStatus: 'pending',
      markers: ['slug の提案を開く'],
    },
  ])('$name', async (scenario) => {
    writeTitleProposal('pair', { replacement: 'paired-title' })
    writeSlugProposal('pair', { replacement: 'paired-slug' })
    render({
      slug: 'old-slug',
      titleSaves: scenario.titleSaves,
      slugSaves: scenario.slugSaves,
    })

    await click('タイトルと slug の提案を開く')
    await click('両方を採用 Tab')

    const readOutput = () => ({
      title: currentTitle,
      slug: currentSlug,
      titleStatuses: statuses('titleProposals'),
      slugStatuses: statuses('slugProposals'),
      markers: Array.from(
        host.querySelectorAll<HTMLButtonElement>(
          'button[aria-label*="提案を開く"]',
        ),
        (button) => button.getAttribute('aria-label'),
      ),
    })
    expect(readOutput()).toEqual({
      title: scenario.title,
      slug: scenario.slug,
      titleStatuses: { pair: scenario.titleStatus },
      slugStatuses: { pair: scenario.slugStatus },
      markers: scenario.markers,
    })
  })

  it('shows a mobile slug proposal in the bottom sheet and rejects only that slug', async () => {
    await page.viewport(375, 667)
    writeSlugProposal('slug', { replacement: 'new-slug' })
    render({ layout: 'mobile', slug: 'old-slug' })

    await click('slug の提案を開く')
    const opened = metadataScreen()
    await click('却下')

    const readOutput = () => ({
      opened,
      title: currentTitle,
      slug: currentSlug,
      statuses: statuses('slugProposals'),
    })
    expect(readOutput()).toEqual({
      opened: {
        title: 'Old title',
        titleDiff: undefined,
        slug: 'old-slug',
        slugInput: undefined,
        slugDiff: 'old-slug new-slug',
        markers: [],
        actions: ['slug を置き換えslug却下採用'],
        acceptDisabled: false,
        selected: { title: false, slug: false },
      },
      title: 'Old title',
      slug: 'old-slug',
      statuses: { slug: 'rejected' },
    })
  })

  it.each([
    {
      name: 'saves a usable draft before opening',
      draft: 'draft-slug',
      expectedSlug: 'draft-slug',
    },
    {
      name: 'discards an unusable draft before opening',
      draft: 'bad slug',
      expectedSlug: 'old-slug',
    },
  ])('$name', async ({ draft, expectedSlug }) => {
    writeSlugProposal('slug', { replacement: 'proposed-slug' })
    render({ slug: 'old-slug' })
    await click('slug を変更')
    await fillSlug(draft)
    await click('slug の提案を開く')

    const readOutput = () => ({
      slug: currentSlug,
      input: host.querySelector<HTMLInputElement>('input[aria-label="slug"]')
        ?.value,
      diff: host.querySelector('[aria-label="slug の提案"]')?.textContent,
      status: statuses('slugProposals'),
    })
    expect(readOutput()).toEqual({
      slug: expectedSlug,
      input: undefined,
      diff:
        expectedSlug === 'draft-slug'
          ? 'draft-slug proposed-slug'
          : 'old-slug proposed-slug',
      status: { slug: 'pending' },
    })
  })

  it('hides the phone marker until slug editing ends', async () => {
    await page.viewport(375, 667)
    writeSlugProposal('slug', { replacement: 'proposed-slug' })
    render({ layout: 'mobile', slug: 'old-slug' })
    await click('slug を変更')
    const editingMarker =
      host.querySelector('button[aria-label="slug の提案を開く"]') !== null
    await fillSlug('draft-slug')
    await press('{Enter}')

    const readOutput = () => ({
      editingMarker,
      marker:
        host.querySelector('button[aria-label="slug の提案を開く"]') !== null,
      markerHeight: host
        .querySelector('button[aria-label="slug の提案を開く"]')
        ?.getBoundingClientRect().height,
      slug: currentSlug,
    })
    expect(readOutput()).toEqual({
      editingMarker: false,
      marker: true,
      markerHeight: 44,
      slug: 'draft-slug',
    })
  })
})
