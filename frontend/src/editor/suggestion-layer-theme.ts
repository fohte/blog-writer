import { EditorView } from '@codemirror/view'

export const suggestionLayerTheme = EditorView.baseTheme({
  '.cm-suggestion-widget': {
    whiteSpace: 'normal',
  },
  '.cm-suggestion-target': {
    textDecoration: 'underline dotted var(--tint-green-foreground)',
    textUnderlineOffset: '5px',
  },
  '.cm-content > .cm-suggestion-widget, .cm-content > .cm-suggestion-actions': {
    marginInlineStart: 'var(--cm-line-inset, 0px)',
  },
  '.cm-suggestion-focused-line, .cm-suggestion-block': {
    outline: '1px solid var(--border)',
    outlineOffset: '8px',
  },
  '.cm-suggestion-marker-line': {
    position: 'relative',
  },
  // Keep the marker outside the text line so it does not cover line content.
  '.cm-suggestion-marker': {
    position: 'absolute',
    right: 'calc(100% + 0.25rem)',
    top: '50%',
    transform: 'translateY(-50%)',
    border: '1px solid var(--tint-green-foreground)',
    background: 'transparent',
    color: 'var(--tint-green-foreground)',
    cursor: 'pointer',
    fontFamily: 'var(--font-mono)',
    fontSize: '11px',
    lineHeight: '18px',
    padding: '0 4px',
    whiteSpace: 'nowrap',
  },
})
