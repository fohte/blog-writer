import { type EditorView, WidgetType } from '@codemirror/view'

const estimatedHeights = new Map<string, number>()

const maxEstimatedHeights = 128

function rememberEstimatedHeight(identity: string, dom: HTMLElement) {
  if (!dom.classList.contains('cm-markdown-block-widget')) return
  const height = dom.offsetHeight
  if (height <= 0) return
  estimatedHeights.delete(identity)
  estimatedHeights.set(identity, height)
  if (estimatedHeights.size > maxEstimatedHeights) {
    const oldest = estimatedHeights.keys().next().value
    if (oldest !== undefined) estimatedHeights.delete(oldest)
  }
}

interface DomWidgetOptions {
  destroyElement?: ((dom: HTMLElement) => void) | undefined
  equalityKey?: unknown
  shouldIgnoreEvent?: ((event: Event) => boolean) | undefined
  updateElement?: ((dom: HTMLElement, view: EditorView) => boolean) | undefined
}

export class DomWidget extends WidgetType {
  private readonly destroyElement: ((dom: HTMLElement) => void) | undefined
  private readonly equalityKey: unknown
  private readonly shouldIgnoreEvent: ((event: Event) => boolean) | undefined
  private readonly updateElement:
    ((dom: HTMLElement, view: EditorView) => boolean) | undefined

  constructor(
    private readonly createElement: (view: EditorView) => HTMLElement,
    private readonly identity: string,
    options: DomWidgetOptions = {},
  ) {
    super()
    this.destroyElement = options.destroyElement
    this.equalityKey = options.equalityKey ?? identity
    this.shouldIgnoreEvent = options.shouldIgnoreEvent
    this.updateElement = options.updateElement
  }

  override eq(other: WidgetType): boolean {
    return (
      other instanceof DomWidget &&
      other.identity === this.identity &&
      other.equalityKey === this.equalityKey
    )
  }

  override updateDOM(dom: HTMLElement, view: EditorView, from: this): boolean {
    rememberEstimatedHeight(from.identity, dom)
    return (
      from.identity === this.identity &&
      (this.updateElement?.(dom, view) ?? false)
    )
  }

  override get estimatedHeight(): number {
    return estimatedHeights.get(this.identity) ?? -1
  }

  override ignoreEvent(event: Event): boolean {
    return this.shouldIgnoreEvent?.(event) ?? false
  }

  override toDOM(view: EditorView): HTMLElement {
    return this.createElement(view)
  }

  override destroy(dom: Node): void {
    if (dom instanceof HTMLElement) {
      rememberEstimatedHeight(this.identity, dom)
      this.destroyElement?.(dom)
    }
  }
}
