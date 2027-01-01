import * as decoding from 'lib0/decoding'
import * as syncProtocol from 'y-protocols/sync'
import { messageSync, type WebsocketProvider } from 'y-websocket'

/** Called as a connection opens; returns what to call once the server has stored this tab's content. */
export type BeginSaveCheck = () => () => void

/**
 * y-websocket's `synced` only says that the server's state arrived. The server
 * handles frames in order and closes without replying if storing one fails, so
 * the reply to a second step 1, sent after `synced`, confirms that the edits
 * sent before it are stored.
 */
export const checkSavedOnConnect = (
  provider: WebsocketProvider,
  beginSaveCheck: BeginSaveCheck,
) => {
  const handleSync = provider.messageHandlers[messageSync]
  let confirm: (() => void) | undefined
  let requested = false
  provider.messageHandlers[messageSync] = (
    encoder,
    decoder,
    target,
    emitSynced,
    messageType,
  ) => {
    // `emitSynced` is false for messages from other tabs.
    const type = emitSynced ? decoding.peekVarUint(decoder) : undefined
    // The server sends step 1 once, as the connection opens.
    if (type === syncProtocol.messageYjsSyncStep1) {
      confirm = beginSaveCheck()
      requested = false
    }
    handleSync?.(encoder, decoder, target, emitSynced, messageType)
    if (type !== syncProtocol.messageYjsSyncStep2 || !confirm) return
    if (requested) {
      confirm()
      confirm = undefined
      return
    }
    requested = true
    // Handling a step 2 writes no reply, and y-websocket sends what is written here.
    syncProtocol.writeSyncStep1(encoder, target.doc)
  }
}
