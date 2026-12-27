import assert from 'node:assert/strict'

// 两个独立上下文同时提交，记录响应到达顺序。仅将后续原样重试的响应交给页面。
export async function raceReceipt(route, peer, api, expected, identify) {
  const request = route.request()
  const { pathname, search } = new URL(request.url())
  const url = pathname + search
  const key = request.headers()['idempotency-key']
  const options = { method: request.method(), data: request.postDataJSON(),
    headers: key ? { 'Idempotency-Key': key } : {} }
  const observe = async (side, pending) => {
    const response = await pending
    const body = await response.json()
    const result = response.status() === expected ? identify(body.data) : body.message
    process.stdout.write(JSON.stringify({ url, side, status: response.status(), result }) + '\n')
    assert.equal(response.status(), expected, await response.text())
    assert.ok(result)
    return result
  }
  const [first, second] = await Promise.all([
    observe('page', route.fetch()), observe('peer', peer.request.fetch(api + url, options)),
  ])
  assert.deepEqual(first, second)
  return first
}

export async function retryReceipt(page, peer, api, path, identify) {
  await page.route(path, async route => {
    const original = await raceReceipt(route, peer, api, 201, identify)
    const response = await route.fetch()
    assert.equal(response.status(), 201, await response.text())
    assert.deepEqual(identify((await response.json()).data), original)
    await route.fulfill({ response })
  }, { times: 1 })
}
