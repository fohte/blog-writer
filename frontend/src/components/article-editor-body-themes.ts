import { EditorView } from '@codemirror/view'

export const nonMobileBodyTheme = EditorView.theme({
  '.cm-suggestion-marker': {
    right: 'calc(100% + 0.125rem)',
    fontSize: '12px',
    lineHeight: '16px',
    padding: '0 2px',
  },
})
// Keep the focus target at 16px because iOS Safari zooms smaller text on focus.
export const mobileBodyTheme = EditorView.theme({
  '.cm-content.cm-content': { padding: '1rem 9px 4rem' },
  '.cm-line': { fontSize: '15px', lineHeight: '1.75' },
  '.cm-line.cm-md-heading-1': { fontSize: '20px', lineHeight: '1.45' },
  '.cm-line.cm-md-heading-2': { fontSize: '18px', lineHeight: '1.45' },
  '.cm-line.cm-md-heading-3': { fontSize: '16px', lineHeight: '1.45' },
  '.cm-suggestion-block': { fontSize: '15px', lineHeight: '1.75' },
  '.cm-suggestion-marker': {
    position: 'static',
    right: 'auto',
    top: 'auto',
    transform: 'none',
  },
  '.cm-suggestion-marker-block': { paddingBottom: '8px' },
  '.cm-suggestion-marker-block .cm-suggestion-marker': {
    display: 'block',
  },
})
