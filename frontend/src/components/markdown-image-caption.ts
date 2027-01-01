export interface MarkdownImageCaptionProps {
  caption: string
  editing: boolean
  onCancel: () => void
  onChange: (value: string) => void
  onBlur: (input: HTMLTextAreaElement) => boolean
  onDetached: () => void
  onFinish: (returnFocus?: boolean, preserveSelection?: boolean) => void
  onFocus: () => void
  onHistory: (action: 'redo' | 'undo') => void
  onSelectionChange?: (input: HTMLTextAreaElement) => void
}

type CaptionElementState = {
  detachObserver: MutationObserver | null
  input: HTMLTextAreaElement
  props: MarkdownImageCaptionProps
}

const states = new WeakMap<HTMLElement, CaptionElementState>()

function updateCaption(element: HTMLElement, props: MarkdownImageCaptionProps) {
  const state = states.get(element)
  if (!state) return
  state.props = props
  if (!props.editing) {
    state.detachObserver?.disconnect()
    state.detachObserver = null
  }
  const { input } = state
  updateInputValue(input, props.caption)
  input.className = props.editing
    ? 'box-border block w-full resize-none overflow-hidden border border-foreground bg-muted px-2.5 py-1.5 text-center text-base leading-relaxed outline-none field-sizing-content sm:text-sm'
    : 'markdown-image-caption-input box-border block w-full resize-none overflow-hidden border-0 bg-transparent p-0 text-center text-sm leading-relaxed text-muted-foreground-strong outline-none field-sizing-content'
  input.placeholder = props.editing ? '' : '+ キャプションを書く'
  input.setAttribute('aria-label', 'キャプション')
  input.rows = 1
  input.spellcheck = true
  guide(element, props.editing)
}

function observeCaptionDetach(element: HTMLElement) {
  const state = states.get(element)
  if (!state || state.detachObserver) return
  const editor = element.closest('.cm-editor')
  if (!editor) return
  const observer = new MutationObserver(() => {
    if (element.isConnected) return
    observer.disconnect()
    state.detachObserver = null
    state.props.onDetached()
  })
  observer.observe(editor, { childList: true, subtree: true })
  state.detachObserver = observer
}

function updateInputValue(
  input: HTMLTextAreaElement,
  value: string,
  selection?: Readonly<{ start: number; end: number }>,
) {
  const focused = document.activeElement === input
  const valueChanged = input.value !== value
  if (valueChanged || selection) {
    const start = selection?.start ?? input.selectionStart
    const end = selection?.end ?? input.selectionEnd
    const direction = input.selectionDirection
    if (valueChanged) input.value = value
    if (focused)
      input.setSelectionRange(
        Math.min(start, value.length),
        Math.min(end, value.length),
        direction,
      )
  }
}

export function updateMarkdownImageCaptionValue(
  element: HTMLElement,
  caption: string,
  selection?: Readonly<{ start: number; end: number }>,
) {
  const state = states.get(element)
  if (!state) return
  state.props = { ...state.props, caption }
  updateInputValue(state.input, caption, selection)
}

function guide(element: HTMLElement, editing: boolean) {
  const keys = element.querySelector<HTMLElement>('[data-caption-guide]')
  if (!keys) return
  keys.hidden = !editing
}

export function createMarkdownImageCaption(
  props: MarkdownImageCaptionProps,
): HTMLElement {
  const element = document.createElement('figcaption')
  element.className = 'flex flex-col gap-1 text-center text-sm leading-relaxed'
  const input = document.createElement('textarea')
  const help = document.createElement('span')
  help.dataset['captionGuide'] = 'true'
  help.className = 'text-[11px] leading-relaxed text-muted-foreground-strong'
  help.innerHTML =
    '<span class="hidden sm:inline"><kbd class="rounded-[2px] border border-border bg-muted px-1 font-mono text-[11px]">⏎</kbd> 決定 <kbd class="rounded-[2px] border border-border bg-muted px-1 font-mono text-[11px]">Esc</kbd> 取り消し</span><span class="sm:hidden">改行で決定</span>'
  element.append(input, help)
  states.set(element, { detachObserver: null, input, props })
  input.addEventListener('focus', () => {
    observeCaptionDetach(element)
    states.get(element)?.props.onFocus()
  })
  input.addEventListener('input', () =>
    states.get(element)?.props.onChange(input.value),
  )
  const rememberSelection = () =>
    states.get(element)?.props.onSelectionChange?.(input)
  input.addEventListener('select', rememberSelection)
  input.addEventListener('keyup', rememberSelection)
  input.addEventListener('pointerup', rememberSelection)
  input.addEventListener('blur', () => {
    const deferFinish = states.get(element)?.props.onBlur(input) === true
    if (deferFinish) return
    // CodeMirror can replace the widget during an edit; wait for the next frame
    // to distinguish a temporary blur from leaving the editor.
    requestAnimationFrame(() => {
      const current = states.get(element)?.props
      if (!current) return
      if (!element.isConnected) {
        current.onDetached()
        return
      }
      if (document.activeElement === input) return
      const editor = element.closest('.cm-editor')
      const preserveSelection =
        editor !== null &&
        document.activeElement instanceof Node &&
        editor.contains(document.activeElement)
      current.onFinish(false, preserveSelection)
    })
  })
  input.addEventListener('keydown', (event) => {
    // Safari can report the key that ends a composition with isComposing false.
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- keyCode 229 identifies that composition-ending key.
    if (event.isComposing || event.keyCode === 229) return
    const current = states.get(element)?.props
    if (!current) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      current.onCancel()
      return
    }
    const redo =
      (event.metaKey || event.ctrlKey) &&
      ((event.shiftKey && event.key.toLowerCase() === 'z') ||
        (!event.metaKey && event.key.toLowerCase() === 'y'))
    const undo =
      (event.metaKey || event.ctrlKey) &&
      !event.shiftKey &&
      event.key.toLowerCase() === 'z'
    if (redo || undo) {
      event.preventDefault()
      event.stopPropagation()
      current.onHistory(redo ? 'redo' : 'undo')
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      event.stopPropagation()
      current.onFinish(true)
    }
  })
  element.addEventListener('click', (event) => {
    event.stopPropagation()
  })
  element.addEventListener('mousedown', (event) => {
    event.stopPropagation()
  })
  updateCaption(element, props)
  return element
}

export function updateMarkdownImageCaption(
  element: HTMLElement,
  props: MarkdownImageCaptionProps,
) {
  updateCaption(element, props)
}
