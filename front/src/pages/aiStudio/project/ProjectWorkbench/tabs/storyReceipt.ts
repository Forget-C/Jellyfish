import { ApiError } from '../../../../../services/generated'

/** Only an explicit client error allows discarding the original request. */
export function rejected(reason: unknown): reason is ApiError {
  return reason instanceof ApiError && reason.status >= 400 && reason.status < 500
}
