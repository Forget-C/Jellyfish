/** 当前文档离开时才交还窗口身份。新开或复制的标签页无法沿用活动窗口的凭据。 */
function storyboardWindow() {
  const key = 'storyboard-window'
  const handoff = key + '-handoff'
  try {
    const id = sessionStorage.getItem(handoff) || crypto.randomUUID()
    sessionStorage.removeItem(handoff)
    sessionStorage.setItem(key, id)
    window.addEventListener('pagehide', () => sessionStorage.setItem(handoff, id))
    window.addEventListener('pageshow', () => sessionStorage.removeItem(handoff))
    return id
  } catch { return crypto.randomUUID() }
}

export const xStoryboardWindow = storyboardWindow()
