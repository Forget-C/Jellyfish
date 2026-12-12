/** 仅保存未收到回执的请求标识。刷新后重试同一计划时不再次调用模型。 */
export async function submitCheck<T extends { requestBody: object }, R>(send: (options: T & { requestBody: { request_id: string } }) => PromiseLike<R>, options: T) {
  const bytes = new TextEncoder().encode(JSON.stringify(options))
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const key = 'canvas-check:' + Array.from(digest, value => value.toString(16).padStart(2, '0')).join('')
  const id = sessionStorage.getItem(key) || crypto.randomUUID()
  sessionStorage.setItem(key, id)
  const response = await send({ ...options, requestBody: { ...options.requestBody, request_id: id } })
  sessionStorage.removeItem(key)
  return response
}
