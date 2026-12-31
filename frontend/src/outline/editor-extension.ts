import { dropTargetForElements } from '@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter'
import { type Extension, Prec } from '@codemirror/state'
import { EditorView, keymap, ViewPlugin } from '@codemirror/view'

import { adjacentMove, bodyDropInput } from '#outline/block-ranges'
import type { MoveHistory } from '#outline/move-history'

function createCompositionTrackingExtension(
  composingViews: WeakSet<EditorView>,
): Extension {
  return EditorView.domEventHandlers({
    compositionstart: (_event, view) => {
      composingViews.add(view)
      return false
    },
    compositionend: (_event, view) => {
      composingViews.delete(view)
      return false
    },
  })
}

function createDragPlugin(
  history: MoveHistory,
  composingViews: WeakSet<EditorView>,
) {
  return ViewPlugin.fromClass(
    class {
      private readonly cleanupDropTarget: () => void
      private readonly preventCompositionShortcut = (event: KeyboardEvent) => {
        // Capture these before CodeMirror skips keymaps during composition.
        if (
          composingViews.has(this.view) &&
          event.altKey &&
          (event.key === 'ArrowUp' || event.key === 'ArrowDown')
        ) {
          event.preventDefault()
        }
      }

      constructor(readonly view: EditorView) {
        view.contentDOM.addEventListener(
          'keydown',
          this.preventCompositionShortcut,
          true,
        )
        this.cleanupDropTarget = dropTargetForElements({
          element: view.dom,
          canDrop: ({ source, input }) =>
            source.data['kind'] === 'block' &&
            typeof source.data['from'] === 'number' &&
            view.posAtCoords({ x: input.clientX, y: input.clientY }) !== null,
          getData: ({ input }) => ({
            position: view.posAtCoords({
              x: input.clientX,
              y: input.clientY,
            }),
            clientY: input.clientY,
          }),
          onDrop: ({ source, self }) => {
            const from = source.data['from']
            const position = self.data['position']
            const clientY = self.data['clientY']
            if (
              typeof from !== 'number' ||
              typeof position !== 'number' ||
              typeof clientY !== 'number'
            ) {
              return
            }
            const input = bodyDropInput(view, position, clientY, from)
            if (input) {
              const succeeded = history.move(input, view).match(
                () => true,
                () => false,
              )
              if (!succeeded) return
            }
          },
        })
      }

      destroy(): void {
        this.view.contentDOM.removeEventListener(
          'keydown',
          this.preventCompositionShortcut,
          true,
        )
        this.cleanupDropTarget()
      }
    },
  )
}

function moveAdjacent(
  history: MoveHistory,
  composingViews: WeakSet<EditorView>,
  direction: 'up' | 'down',
) {
  return (view: EditorView) => {
    if (view.composing || composingViews.has(view)) return true
    const input = adjacentMove(
      view.state,
      view.state.selection.main.head,
      direction,
    )
    if (input) {
      history.move(input, view).match(
        () => true,
        () => true,
      )
    }
    return true
  }
}

export function createOutlineEditorExtension(history: MoveHistory): Extension {
  const composingViews = new WeakSet<EditorView>()
  return [
    Prec.highest(
      keymap.of([
        {
          key: 'Alt-ArrowUp',
          run: moveAdjacent(history, composingViews, 'up'),
        },
        {
          key: 'Alt-ArrowDown',
          run: moveAdjacent(history, composingViews, 'down'),
        },
      ]),
    ),
    createCompositionTrackingExtension(composingViews),
    createDragPlugin(history, composingViews),
    EditorView.baseTheme({
      '.cm-markdown-block-widget': {
        display: 'flow-root',
      },
    }),
  ]
}
