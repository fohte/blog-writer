import '#index.css'

import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useArticleInfoImagePreviews } from '#components/use-article-info-image-previews'

let host: HTMLDivElement | undefined
let root: Root | undefined

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})

function renderHarness() {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)

  function Harness() {
    const [filename, setFilename] = useState<string | undefined>(
      'sample-one.svg',
    )
    const previews = useArticleInfoImagePreviews(
      'sample-site',
      filename === undefined ? [] : [{ key: 'sample-image', filename }],
    )
    const preview = previews.previewByKey['sample-image']
    return (
      <>
        <output>
          {preview === undefined
            ? 'empty'
            : preview.filename === undefined
              ? preview.kind
              : `${preview.kind}:${preview.filename}`}
        </output>
        <button
          onClick={() => {
            setFilename('sample-two.svg')
          }}
          type="button"
        >
          Change filename
        </button>
        <button
          onClick={() => {
            setFilename((current) =>
              current === undefined ? 'sample-two.svg' : undefined,
            )
          }}
          type="button"
        >
          Toggle target
        </button>
        <button
          onClick={() => {
            previews.refresh('sample-image')
          }}
          type="button"
        >
          Refresh image list
        </button>
      </>
    )
  }

  act(() => {
    root?.render(<Harness />)
  })
}

async function flushReactUpdates() {
  await act(async () => {
    for (let index = 0; index < 10; index += 1) await Promise.resolve()
  })
}

function clickButton(name: string) {
  const button = [...(host?.querySelectorAll('button') ?? [])].find(
    (candidate) => candidate.textContent === name,
  )
  if (button === undefined) throw new Error(`Missing button: ${name}`)
  act(() => {
    button.click()
  })
}

function readState() {
  const imageRequests = vi
    .mocked(fetch)
    .mock.calls.map(([input]) =>
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url,
    )
  return {
    preview: host?.querySelector('output')?.textContent,
    imageRequests,
  }
}

function expectState<T>(actual: T, expected: T) {
  expect(actual).toEqual(expected)
}

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  host?.remove()
  host = undefined
  vi.unstubAllGlobals()
})

describe('useArticleInfoImagePreviews', () => {
  it('reuses an image list across filename changes and refreshes it on request', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(() =>
        Promise.resolve(
          Response.json({
            directory: 'images',
            images: [
              { name: 'sample-one.svg', url: '/images/sample-one.svg' },
              { name: 'sample-two.svg', url: '/images/sample-two.svg' },
            ],
          }),
        ),
      ),
    )
    renderHarness()
    await flushReactUpdates()
    const initial = readState()

    clickButton('Change filename')
    await flushReactUpdates()
    const afterFilenameChange = readState()

    clickButton('Toggle target')
    await flushReactUpdates()
    clickButton('Toggle target')
    await flushReactUpdates()
    const afterTargetReturns = readState()

    clickButton('Refresh image list')
    await flushReactUpdates()
    const afterRefresh = readState()

    expectState(
      { initial, afterFilenameChange, afterTargetReturns, afterRefresh },
      {
        initial: {
          preview: 'ready:sample-one.svg',
          imageRequests: [
            '/api/export/sample-site/frontmatter-fields/sample-image/images',
          ],
        },
        afterFilenameChange: {
          preview: 'ready:sample-two.svg',
          imageRequests: [
            '/api/export/sample-site/frontmatter-fields/sample-image/images',
          ],
        },
        afterTargetReturns: {
          preview: 'ready:sample-two.svg',
          imageRequests: [
            '/api/export/sample-site/frontmatter-fields/sample-image/images',
          ],
        },
        afterRefresh: {
          preview: 'ready:sample-two.svg',
          imageRequests: [
            '/api/export/sample-site/frontmatter-fields/sample-image/images',
            '/api/export/sample-site/frontmatter-fields/sample-image/images',
          ],
        },
      },
    )
  })
})
