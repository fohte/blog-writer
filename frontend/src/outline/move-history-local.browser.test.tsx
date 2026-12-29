import { afterEach, describe, expect, it } from 'vitest'

import {
  cleanupHistoryEditors,
  createHistoryEditor,
  edit,
  step,
} from '#outline/move-history.test-support.test'

afterEach(cleanupHistoryEditors)

describe('MoveHistory local operations', () => {
  it('undoes and redoes local text changes and moves newest first', () => {
    const initial = `# Redwood

Amber meadow.

# Indigo

Cobalt shore.
`
    const editor = createHistoryEditor(initial)
    const titleEnd = initial.indexOf('Indigo') + 'Indigo'.length
    edit(editor, titleEnd, titleEnd, '!', 'input.type')
    const beforeMove = editor.body.toJSON()
    const move = editor.history.move(
      {
        from: beforeMove.indexOf('# Indigo'),
        destination: 0,
      },
      editor.view,
    )
    const afterMove = editor.body.toJSON()
    const documentEnd = editor.view.state.doc.length
    edit(editor, documentEnd, documentEnd, ' Draft.', 'input.type')
    const afterSecondEdit = editor.body.toJSON()

    const undoResults = [
      step(editor, 'undo'),
      step(editor, 'undo'),
      step(editor, 'undo'),
    ]
    const afterUndo = editor.body.toJSON()
    const redoResults = [
      step(editor, 'redo'),
      step(editor, 'redo'),
      step(editor, 'redo'),
    ]
    const afterRedo = editor.body.toJSON()

    const readOutput = () => ({
      moveSucceeded: move.isOk(),
      beforeMove,
      afterMove,
      afterSecondEdit,
      undoResults,
      afterUndo,
      redoResults,
      afterRedo,
      editor: editor.view.state.doc.toString(),
    })
    expect(readOutput()).toEqual({
      moveSucceeded: true,
      beforeMove: `# Redwood

Amber meadow.

# Indigo!

Cobalt shore.
`,
      afterMove: `# Indigo!

Cobalt shore.

# Redwood

Amber meadow.
`,
      afterSecondEdit: `# Indigo!

Cobalt shore.

# Redwood

Amber meadow.
 Draft.`,
      undoResults: [true, true, true],
      afterUndo: initial,
      redoResults: [true, true, true],
      afterRedo: `# Indigo!

Cobalt shore.

# Redwood

Amber meadow.
 Draft.`,
      editor: `# Indigo!

Cobalt shore.

# Redwood

Amber meadow.
 Draft.`,
    })
  })

  it('undoes and redoes a paragraph move without changing its text', () => {
    const initial = `First paragraph.

Second paragraph.

Third paragraph.
`
    const editor = createHistoryEditor(initial)
    const move = editor.history.move(
      { from: 0, destination: initial.length },
      editor.view,
    )
    const afterMove = editor.body.toJSON()
    const undo = step(editor, 'undo')
    const afterUndo = editor.body.toJSON()
    const redo = step(editor, 'redo')
    const afterRedo = editor.body.toJSON()
    const secondUndo = step(editor, 'undo')
    const afterSecondUndo = editor.body.toJSON()

    const readOutput = () => ({
      moveSucceeded: move.isOk(),
      afterMove,
      undo,
      afterUndo,
      redo,
      afterRedo,
      secondUndo,
      afterSecondUndo,
      editor: editor.view.state.doc.toString(),
    })
    expect(readOutput()).toEqual({
      moveSucceeded: true,
      afterMove: `Second paragraph.

Third paragraph.

First paragraph.
`,
      undo: true,
      afterUndo: initial,
      redo: true,
      afterRedo: `Second paragraph.

Third paragraph.

First paragraph.
`,
      secondUndo: true,
      afterSecondUndo: initial,
      editor: initial,
    })
  })

  it('restores split paragraphs after undoing a later move', () => {
    const initial = `# Loom

First sentence. Next sentence.

Following paragraph.
`
    const editor = createHistoryEditor(initial)
    const splitAt = initial.indexOf('Next sentence') - 1
    edit(editor, splitAt, splitAt, '\n\n', 'input.type', 1_000)
    const afterFirstSplit = editor.body.toJSON()
    edit(editor, splitAt + 2, splitAt + 2, '\n\n', 'input.type', 2_000)
    const afterSecondSplit = editor.body.toJSON()
    const move = editor.history.move(
      {
        from: afterSecondSplit.indexOf('Next sentence'),
        destination: editor.view.state.doc.length,
      },
      editor.view,
    )
    const afterMove = editor.body.toJSON()
    const undoResults = [
      step(editor, 'undo'),
      step(editor, 'undo'),
      step(editor, 'undo'),
    ]

    const readOutput = () => ({
      afterFirstSplit,
      afterSecondSplit,
      moveSucceeded: move.isOk(),
      afterMove,
      undoResults,
      finalText: editor.body.toJSON(),
      editor: editor.view.state.doc.toString(),
    })
    expect(readOutput()).toEqual({
      afterFirstSplit: `# Loom

First sentence.

 Next sentence.

Following paragraph.
`,
      afterSecondSplit: `# Loom

First sentence.



 Next sentence.

Following paragraph.
`,
      moveSucceeded: true,
      afterMove: `# Loom

First sentence.



 Following paragraph.

Next sentence.
`,
      undoResults: [true, true, true],
      finalText: initial,
      editor: initial,
    })
  })

  it('restores separated edits around a moved paragraph', () => {
    const initial = `# Maple

pqr

# Ocean

first memo

# Stone

last line
`
    const editor = createHistoryEditor(initial)
    const removedPrefix = initial.indexOf('pq')
    edit(editor, removedPrefix, removedPrefix + 2, '', 'delete.selection')
    const afterFirstEdit = editor.body.toJSON()
    const move = editor.history.move(
      {
        from: afterFirstEdit.indexOf('first memo'),
        destination: afterFirstEdit.indexOf('last line'),
      },
      editor.view,
    )
    const afterMove = editor.body.toJSON()
    const lastLine = afterMove.indexOf('last line')
    edit(editor, lastLine, lastLine + 4, '', 'delete.selection')
    const afterLastEdit = editor.body.toJSON()
    const undoResults = [
      step(editor, 'undo'),
      step(editor, 'undo'),
      step(editor, 'undo'),
    ]

    const readOutput = () => ({
      afterFirstEdit,
      moveSucceeded: move.isOk(),
      afterMove,
      afterLastEdit,
      undoResults,
      finalText: editor.body.toJSON(),
      editor: editor.view.state.doc.toString(),
    })
    expect(readOutput()).toEqual({
      afterFirstEdit: `# Maple

r

# Ocean

first memo

# Stone

last line
`,
      moveSucceeded: true,
      afterMove: `# Maple

r

# Ocean

# Stone

first memo

last line
`,
      afterLastEdit: `# Maple

r

# Ocean

# Stone

first memo

 line
`,
      undoResults: [true, true, true],
      finalText: initial,
      editor: initial,
    })
  })

  it('undoes and redoes a replacement around a later move', () => {
    const initial = `# Cedar

before target after

# Flint

second
`
    const editor = createHistoryEditor(initial)
    const targetFrom = initial.indexOf('target')
    edit(
      editor,
      targetFrom,
      targetFrom + 'target'.length,
      'replacement',
      'input.replace',
    )
    const afterReplacement = editor.body.toJSON()
    const move = editor.history.move(
      {
        from: afterReplacement.indexOf('# Cedar'),
        destination: editor.body.length,
      },
      editor.view,
    )
    const afterMove = editor.body.toJSON()
    const undoResults = [step(editor, 'undo'), step(editor, 'undo')]
    const afterUndo = editor.body.toJSON()
    const redoResults = [step(editor, 'redo'), step(editor, 'redo')]

    const readOutput = () => ({
      afterReplacement,
      moveSucceeded: move.isOk(),
      afterMove,
      undoResults,
      afterUndo,
      redoResults,
      afterRedo: editor.body.toJSON(),
      editor: editor.view.state.doc.toString(),
    })
    expect(readOutput()).toEqual({
      afterReplacement: `# Cedar

before replacement after

# Flint

second
`,
      moveSucceeded: true,
      afterMove: `# Flint

second

# Cedar

before replacement after
`,
      undoResults: [true, true],
      afterUndo: initial,
      redoResults: [true, true],
      afterRedo: `# Flint

second

# Cedar

before replacement after
`,
      editor: `# Flint

second

# Cedar

before replacement after
`,
    })
  })
})
