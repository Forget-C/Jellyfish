/** A closed SSE response cannot change its HTTP status after the first frame. */
export const accessDeniedFrame = ': access-denied'

export class EventAccessDenied extends Error {
  constructor() {
    super('Event access denied')
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('jellyfish-access-denied'))
  }
}

/** Includes generated API errors and direct fetch responses for canvas events. */
export function accessDenied(error: unknown) {
  return error instanceof EventAccessDenied || (typeof error === 'object' && error !== null &&
    'status' in error && (error.status === 401 || error.status === 403 || error.status === 404))
}
