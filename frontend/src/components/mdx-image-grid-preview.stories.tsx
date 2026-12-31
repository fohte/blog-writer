import type { Meta, StoryObj } from '@storybook/react-vite'
import { useLayoutEffect, useRef } from 'react'

import { createMarkdownImageCaption } from '#components/markdown-image-caption'
import { createMarkdownImagePreview } from '#components/markdown-image-preview'
import { createMdxImageGridPreview } from '#components/mdx-image-grid-preview'

type StoryArgs = {
  state: 'captions' | 'one-empty' | 'editing' | 'html-image'
}

const imageSource =
  'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="240" height="160"%3E%3Crect width="240" height="160" fill="%23dbeafe"/%3E%3C/svg%3E'

function caption(value: string, editing = false) {
  return createMarkdownImageCaption({
    caption: value,
    editing,
    onBlur: () => false,
    onCancel: () => undefined,
    onChange: () => undefined,
    onDetached: () => undefined,
    onFinish: () => undefined,
    onFocus: () => undefined,
    onHistory: () => undefined,
  })
}

function markdownImage(value: string, state: StoryArgs['state']) {
  const figure = createMarkdownImagePreview({
    alt: value,
    source: `![${value}](${imageSource})`,
    src: imageSource,
    withCaption: true,
  })
  figure.classList.remove('py-2')
  figure.append(
    caption(value, state === 'editing' && value.startsWith('変更後')),
  )
  return figure
}

function ImageGridStory({ state }: StoryArgs) {
  const host = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const element = host.current
    if (!element) return
    const images = [markdownImage('変更前: 1 件ずつ送る', state)]
    if (state === 'html-image') {
      images.push(
        createMarkdownImagePreview({
          alt: '',
          source: `<img src="${imageSource}" />`,
          src: imageSource,
        }),
      )
    } else {
      const secondCaption = state === 'one-empty' ? '' : '変更後: まとめて送る'
      images.push(markdownImage(secondCaption, state))
    }
    element.replaceChildren(createMdxImageGridPreview({ images }))
    return () => {
      element.replaceChildren()
    }
  }, [state])

  return <div ref={host} />
}

const meta = {
  title: 'Editor/MdxImageGridPreview',
  render: (props: StoryArgs) => <ImageGridStory {...props} />,
} satisfies Meta<StoryArgs>

export default meta
type Story = StoryObj<typeof meta>

export const Captions: Story = {
  name: 'both images show their captions below.',
  args: { state: 'captions' },
}

export const OneEmptyCaption: Story = {
  name: 'the empty image shows the caption prompt.',
  args: { state: 'one-empty' },
}

export const EditingCaption: Story = {
  name: 'the active caption shows its editing guide.',
  args: { state: 'editing' },
}

export const HtmlImage: Story = {
  name: 'the HTML image has no caption control.',
  args: { state: 'html-image' },
}
