import type { KeyboardEvent } from 'react'

export function isCompositionKey(
  event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
) {
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- Safari reports the key that ends a composition with isComposing false, and only keyCode 229 identifies it.
  return event.nativeEvent.isComposing || event.keyCode === 229
}
