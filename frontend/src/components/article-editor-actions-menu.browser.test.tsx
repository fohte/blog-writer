import { errAsync, ResultAsync } from 'neverthrow'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { page, userEvent } from 'vitest/browser'
import * as Y from 'yjs'

import { setBody } from '#article/body'
import { downloadArticleFile, exportArticleBody } from '#article/export'
import { ArticleEditorActionsMenu } from '#components/article-editor-actions-menu'

const exportFailure = vi.hoisted(
  (): {
    active: boolean
    pending: boolean
    started: boolean
    resolvePending: (value: string) => void
  } => ({
    active: false,
    pending: false,
    started: false,
    resolvePending: () => {},
  }),
)

vi.mock('#article/export', async (importOriginal) => {
  const original = await importOriginal<typeof import('#article/export')>()
  return {
    ...original,
    exportArticleBody: (
      ...args: Parameters<typeof original.exportArticleBody>
    ) => {
      if (exportFailure.active) {
        return errAsync(new Error('MDX 形式に変換できませんでした。'))
      }
      if (exportFailure.pending) {
        exportFailure.started = true
        return ResultAsync.fromPromise(
          new Promise<string>((resolve) => {
            exportFailure.resolvePending = resolve
          }),
          (cause) => new Error('The pending conversion failed.', { cause }),
        )
      }
      return original.exportArticleBody(...args)
    },
  }
})

let host: HTMLDivElement | undefined
let root: Root | undefined
let doc: Y.Doc | undefined
let blob: Blob | undefined
let filename: string | undefined
let revokedUrls: string[] = []
let openedDialogCount = 0
let openedPublishCount = 0

async function readDownload() {
  return [filename, await blob?.text()]
}

function mount({
  mobile = false,
  fileSyncEnabled = false,
  fileSyncConfigurationError,
  syncFilePath,
  syncFileStatus = 'unset',
  publishAvailable = false,
  defaultOpen = false,
  initialError,
}: {
  mobile?: boolean
  fileSyncEnabled?: boolean
  fileSyncConfigurationError?: string
  syncFilePath?: string
  syncFileStatus?: 'unset' | 'synced' | 'external_changed'
  publishAvailable?: boolean
  defaultOpen?: boolean
  initialError?: string
} = {}) {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const articleDoc = new Y.Doc()
  doc = articleDoc
  setBody(articleDoc, 'Literal {x} and 1<2.')
  act(() => {
    root?.render(
      <ArticleEditorActionsMenu
        articleId="sample-article"
        articleTitle="Sample article"
        doc={articleDoc}
        fileSyncConfigurationError={fileSyncConfigurationError}
        fileSyncEnabled={fileSyncEnabled}
        mobile={mobile}
        onOpenFileSyncDialog={() => {
          openedDialogCount += 1
        }}
        onOpenPublish={() => {
          openedPublishCount += 1
        }}
        publishAvailable={publishAvailable}
        syncFilePath={syncFilePath}
        syncFileStatus={syncFileStatus}
        defaultOpen={defaultOpen}
        initialError={initialError}
      />,
    )
  })
}

function readMenuOutput() {
  const menuOpen =
    document
      .querySelector('[aria-label="記事の操作"]')
      ?.getAttribute('aria-expanded') === 'true'
  return {
    menuOpen,
    error: document.querySelector('[role="alert"]')?.textContent ?? null,
    menuItems: menuOpen
      ? [
          ...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
        ].map((item) => ({
          disabled: item.disabled,
          text: item.textContent,
        }))
      : [],
    fileStatus:
      [...document.querySelectorAll('span')].find(({ textContent }) =>
        textContent.startsWith('ファイル '),
      )?.textContent ?? null,
    publishVisible: [...document.querySelectorAll('button')].some(
      ({ textContent }) => textContent === '公開',
    ),
    openedDialogCount,
    openedPublishCount,
    filename: filename ?? null,
  }
}

async function openMenu() {
  await act(async () => {
    await userEvent.click(page.getByRole('button', { name: '記事の操作' }))
  })
}

async function clickMenuItem(name: string | RegExp) {
  await act(async () => {
    await userEvent.click(page.getByRole('menuitem', { name }))
  })
}

beforeAll(async () => {
  ;(await exportArticleBody('', 'mdx'))._unsafeUnwrap()
})

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  await page.viewport(1280, 900)
  blob = undefined
  filename = undefined
  revokedUrls = []
  openedDialogCount = 0
  openedPublishCount = 0
  exportFailure.active = false
  exportFailure.pending = false
  exportFailure.started = false
  exportFailure.resolvePending = () => {}
  vi.spyOn(URL, 'createObjectURL').mockImplementation((value) => {
    if (value instanceof Blob) blob = value
    return 'blob:article-export'
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => {
    revokedUrls.push(url)
  })
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    filename = this.download
  })
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = undefined
  doc?.destroy()
  doc = undefined
  host?.remove()
  host = undefined
  exportFailure.active = false
  exportFailure.pending = false
  exportFailure.started = false
  exportFailure.resolvePending = () => {}
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('ArticleEditorActionsMenu', () => {
  it('keeps the menu open with the conversion message and closes after retry', async () => {
    exportFailure.active = true
    mount()
    await openMenu()
    await clickMenuItem('MDX で保存')
    await vi.waitFor(() => {
      if (
        document.querySelector('[role="alert"]')?.textContent !==
        '! MDX 形式に変換できませんでした。'
      )
        throw new Error('The conversion error did not appear')
    })
    const afterFailure = readMenuOutput()

    exportFailure.active = false
    await clickMenuItem('MDX で保存')
    await vi.waitFor(async () => {
      const download = await readDownload()
      if (
        download[0] !== 'Sample article.mdx' ||
        download[1] !== 'Literal \\{x} and 1\\<2.\n'
      )
        throw new Error('The MDX download did not complete')
    })

    const readConversionOutput = () => ({
      afterFailure,
      afterRetry: readMenuOutput(),
    })

    expect(readConversionOutput()).toEqual({
      afterFailure: {
        menuOpen: true,
        error: '! MDX 形式に変換できませんでした。',
        menuItems: [
          { disabled: false, text: 'Markdown で保存' },
          { disabled: false, text: 'MDX で保存' },
        ],
        fileStatus: null,
        publishVisible: false,
        openedDialogCount: 0,
        openedPublishCount: 0,
        filename: null,
      },
      afterRetry: {
        menuOpen: false,
        error: null,
        menuItems: [],
        fileStatus: null,
        publishVisible: false,
        openedDialogCount: 0,
        openedPublishCount: 0,
        filename: 'Sample article.mdx',
      },
    })
  })

  it('clears the conversion error after closing and reopening the menu', async () => {
    exportFailure.active = true
    mount()
    await openMenu()
    await clickMenuItem('MDX で保存')
    await vi.waitFor(() => {
      if (
        document.querySelector('[role="alert"]')?.textContent !==
        '! MDX 形式に変換できませんでした。'
      )
        throw new Error('The conversion error did not appear')
    })

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: '記事の操作' }))
    })
    await openMenu()

    expect(readMenuOutput()).toEqual({
      menuOpen: true,
      error: null,
      menuItems: [
        { disabled: false, text: 'Markdown で保存' },
        { disabled: false, text: 'MDX で保存' },
      ],
      fileStatus: null,
      publishVisible: false,
      openedDialogCount: 0,
      openedPublishCount: 0,
      filename: null,
    })
  })

  it('ignores an MDX conversion that completes after the menu closes', async () => {
    exportFailure.pending = true
    mount()
    await openMenu()
    await clickMenuItem('MDX で保存')
    await vi.waitFor(() => {
      if (!exportFailure.started)
        throw new Error('The MDX conversion did not start')
    })
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: '記事の操作' }))
    })
    await act(async () => {
      exportFailure.resolvePending('Converted body')
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(readMenuOutput()).toEqual({
      menuOpen: false,
      error: null,
      menuItems: [],
      fileStatus: null,
      publishVisible: false,
      openedDialogCount: 0,
      openedPublishCount: 0,
      filename: null,
    })
  })

  it.each([
    {
      name: 'Markdown',
      format: 'Markdown で保存',
      expected: ['Sample article.md', 'Literal {x} and 1<2.'],
    },
    {
      name: 'MDX',
      format: 'MDX で保存',
      expected: ['Sample article.mdx', 'Literal \\{x} and 1\\<2.\n'],
    },
  ] as const)(
    'saves the current body as $name',
    async ({ format, expected }) => {
      mount()
      await openMenu()
      await clickMenuItem(format)
      await vi.waitFor(async () => {
        const download = await readDownload()
        if (download[0] !== expected[0] || download[1] !== expected[1])
          throw new Error('The download did not complete')
      })

      expect(readMenuOutput()).toEqual({
        menuOpen: false,
        error: null,
        menuItems: [],
        fileStatus: null,
        publishVisible: false,
        openedDialogCount: 0,
        openedPublishCount: 0,
        filename: expected[0],
      })
    },
  )

  it('saves the latest body after the editor action menu is open', async () => {
    mount()
    await openMenu()
    const mountedDoc = doc
    if (mountedDoc === undefined) throw new Error('The editor did not mount')
    setBody(mountedDoc, 'Latest body after opening the menu.')
    await clickMenuItem('Markdown で保存')
    await vi.waitFor(async () => {
      const download = await readDownload()
      if (
        download[0] !== 'Sample article.md' ||
        download[1] !== 'Latest body after opening the menu.'
      )
        throw new Error('The latest article body was not saved')
    })

    expect(await readDownload()).toEqual([
      'Sample article.md',
      'Latest body after opening the menu.',
    ])
  })

  it('closes the menu when the file sync dialog opens', async () => {
    mount({
      fileSyncEnabled: true,
      syncFilePath: 'notes/example.md',
      syncFileStatus: 'synced',
    })
    await openMenu()
    await clickMenuItem(/^本文ファイルへの自動同期…/)
    const afterOpen = readMenuOutput()

    expect(afterOpen).toEqual({
      menuOpen: false,
      error: null,
      menuItems: [],
      fileStatus: 'ファイル ✓ notes/example.md',
      publishVisible: false,
      openedDialogCount: 1,
      openedPublishCount: 0,
      filename: null,
    })
  })

  it('disables file synchronization when its settings cannot load', async () => {
    mount({
      fileSyncConfigurationError: 'The configuration could not be loaded.',
    })
    await openMenu()

    expect(readMenuOutput()).toEqual({
      menuOpen: true,
      error: null,
      menuItems: [
        { disabled: false, text: 'Markdown で保存' },
        { disabled: false, text: 'MDX で保存' },
        {
          disabled: true,
          text: '本文ファイルへの自動同期…! 同期設定を読み込めませんでした',
        },
      ],
      fileStatus: 'ファイル ! 読み込めません',
      publishVisible: false,
      openedDialogCount: 0,
      openedPublishCount: 0,
      filename: null,
    })
  })

  it('opens publishing only when a destination is available', async () => {
    mount({ publishAvailable: true, mobile: true })
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: '公開' }))
    })

    expect(readMenuOutput()).toEqual({
      menuOpen: false,
      error: null,
      menuItems: [],
      fileStatus: null,
      publishVisible: true,
      openedDialogCount: 0,
      openedPublishCount: 1,
      filename: null,
    })
  })
})

it('defers revoking the download URL', () => {
  vi.useFakeTimers()

  downloadArticleFile('Sample article.md', 'Article content')
  const callsBeforeTimer = [...revokedUrls]
  vi.runAllTimers()
  const getDownloadLifecycle = () => [callsBeforeTimer, revokedUrls]

  expect(getDownloadLifecycle()).toEqual([[], ['blob:article-export']])
})
