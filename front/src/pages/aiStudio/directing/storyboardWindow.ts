import { ApiError } from '../../../services/generated'

/** 当前文档离开时才交还窗口身份。新开或复制的标签页无法沿用活动窗口的凭据。 */
function storyboardWindow() {
  const handoff = 'storyboard-window-handoff:v1'
  try {
    const id = sessionStorage.getItem(handoff) || crypto.randomUUID()
    sessionStorage.removeItem(handoff)
    window.addEventListener('pagehide', () => sessionStorage.setItem(handoff, id))
    window.addEventListener('pageshow', () => sessionStorage.removeItem(handoff))
    return id
  } catch { return crypto.randomUUID() }
}

export const xStoryboardWindow = storyboardWindow()

/** 网关超时可能发生在提交之后，仍需按原修订核实回执。 */
export function storyboardWriteRejected(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408
}
