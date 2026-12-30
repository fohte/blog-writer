import { useLayoutEffect, useRef } from 'react'

import {
  createMdxCardLinkPreview,
  type MdxCardLinkPreviewProps,
} from '#components/mdx-card-link-preview'

export function MdxCardLinkPreviewView(props: MdxCardLinkPreviewProps) {
  const host = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const element = host.current
    if (!element) return
    element.replaceChildren(createMdxCardLinkPreview(props))
    return () => {
      element.replaceChildren()
    }
  }, [props])

  return <div className="contents" ref={host} />
}
