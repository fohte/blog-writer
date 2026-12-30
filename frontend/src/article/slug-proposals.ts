import * as Y from 'yjs'

export function clearSlugProposals(doc: Y.Doc): void {
  doc.getMap('slugProposals').clear()
}
