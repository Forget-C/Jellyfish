import assert from 'node:assert/strict'

export const replay = process.argv.includes('--replay')

// Duplicate the browser submission, discard both replies and recover through the same public operation.
export async function verifyReplay(page, pattern, method, change) {
  if (!replay) return
  await page.route(pattern, async route => {
    if (route.request().method() !== method) return route.continue()
    const body = route.request().postDataJSON()
    const changed = change(body)
    if (!changed) return route.continue()
    const pair = await Promise.all([route.fetch(), route.fetch()])
    const recovered = await route.fetch()
    const rejected = await route.fetch({ postData: changed })
    process.stdout.write(JSON.stringify([method, ...pair.map(r => r.status()), recovered.status(), rejected.status()]) + '\n')
    assert.equal(rejected.status(), 409)
    assert.equal(recovered.status(), 200, await recovered.text())
    const receipt = (await recovered.json()).data
    for (const response of pair) {
      assert.equal(response.status(), 200, await response.text())
      const original = (await response.json()).data
      if (method === 'POST') assert.equal(original.task_id, receipt.task_id)
      else assert.deepEqual(original, receipt)
    }
    await route.fulfill({ response: recovered })
  })
}
