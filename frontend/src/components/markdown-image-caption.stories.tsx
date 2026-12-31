import type { Meta, StoryObj } from '@storybook/react-vite'
import { useLayoutEffect, useRef } from 'react'

import {
  createMarkdownImageCaption,
  type MarkdownImageCaptionProps,
} from '#components/markdown-image-caption'
import { createMarkdownImagePreview } from '#components/markdown-image-preview'

type StoryProps = MarkdownImageCaptionProps & { failed?: boolean }

function DOMPreview({ failed, ...props }: StoryProps) {
  const container = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const element = container.current
    if (!element) return
    const figure = createMarkdownImagePreview({
      alt: 'A sample chart',
      source: '![A sample chart](https://images.example.test/chart.svg)',
      src: 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 240 126%22%3E%3Crect width=%22240%22 height=%22126%22 fill=%22%23141414%22/%3E%3Cpath d=%22M30 100h180M60 100V72m40 28V46m40 54V60m40 40V30%22 stroke=%22%23fafafa%22 stroke-width=%223%22/%3E%3C/svg%3E',
      ...(failed === undefined ? {} : { failed }),
      withCaption: true,
    })
    figure.append(createMarkdownImageCaption(props))
    element.replaceChildren(figure)
    return () => {
      element.replaceChildren()
    }
  }, [props])

  return <div className="w-full max-w-105" ref={container} />
}

const meta = {
  title: 'Editor/MarkdownImageCaption',
  render: (props: StoryProps) => <DOMPreview {...props} />,
} satisfies Meta<StoryProps>

export default meta
type Story = StoryObj<typeof meta>

const noop = () => false

export const Empty: Story = {
  name: 'the empty caption invites the writer to add one.',
  args: {
    caption: '',
    editing: false,
    onCancel: noop,
    onBlur: noop,
    onChange: noop,
    onDetached: noop,
    onFinish: noop,
    onFocus: noop,
    onHistory: noop,
  },
}

export const Filled: Story = {
  name: 'the caption wraps beneath the image.',
  args: {
    ...Empty.args,
    caption:
      'A sample caption wraps across the available space while staying centered.',
  },
}

export const Editing: Story = {
  name: 'the focused caption shows keyboard guidance.',
  args: {
    ...Filled.args,
    editing: true,
  },
}

export const FailedImage: Story = {
  name: 'the caption remains below the failed image preview.',
  args: {
    ...Filled.args,
    failed: true,
  },
}
