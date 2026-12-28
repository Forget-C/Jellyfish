import assert from 'node:assert/strict'
import { appendFileSync } from 'node:fs'

export async function checkRecovery({ page, dialog, read, send, target, button, open, capture, controls, before, second, third, studio }) {
  const purpose = dialog.getByLabel('参考用途')
  const description = dialog.getByLabel('共同描述')
  const submit = dialog.getByRole('button', { name: '保存到本次出镜' })
  const path = '**' + new URL(target).pathname
  const receipt = async (action, expectedRevision) => {
    const wait = page.waitForResponse(r => r.url().endsWith(new URL(target).pathname) && r.request().method() === 'PUT' &&
      r.request().postDataJSON().revision === expectedRevision)
    await action.click()
    const response = await wait
    const saved = (await response.json()).data
    const reread = await read(target)
    appendFileSync(process.env.JELLYFISH_BROWSER_OUTPUT + '/receipts.jsonl', JSON.stringify({ saved, reread }) + '\n')
    assert.deepEqual(reread, saved)
    return saved
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  const received = Promise.withResolvers()
  const release = Promise.withResolvers()
  await dialog.getByLabel('带入方案形象').check()
  await page.route(path, async route => {
    const response = await route.fetch()
    const saved = (await response.json()).data
    appendFileSync(process.env.JELLYFISH_BROWSER_OUTPUT + '/receipts.jsonl', JSON.stringify({ saved, request: route.request().postDataJSON() }) + '\n')
    received.resolve(saved)
    await release.promise
    await route.fulfill({ response }).catch(console.error)
  }, { times: 1 })
  await submit.click()
  const first = await received.promise
  try {
    assert.deepEqual(await read(target), first)
    await description.fill('续写蓝色工装')
    await purpose.fill('递水续写')
    await dialog.getByRole('radio', { name: /工装.*右侧.*#3/ }).check()
    await capture('editing')
  } finally { release.resolve() }
  const continued = await receipt(dialog.getByRole('button', { name: '保存续写形象' }), first.revision)
  assert.equal(continued.shared_looks[0].description, '续写蓝色工装')
  await receipt(submit, continued.revision)
  await dialog.waitFor({ state: 'hidden' })
  const latest = await read(target)
  assert.equal(latest.shared_looks[0].description, '续写蓝色工装')
  assert.equal(latest.shared_looks.length, 1)
  const locations = async image => (await read(studio + '/files/' + image.file_id)).plan_locations
  assert.deepEqual(await locations(second), [])
  assert.equal((await locations(third))[0].purpose, '递水续写')
  const cancel = dialog.getByRole('button', { name: /取.*消/ })
  await open()
  await dialog.getByRole('radio', { name: /工装.*右侧.*#2/ }).check()
  await cancel.click()
  await dialog.waitFor({ state: 'hidden' })
  await open()
  await purpose.fill('未存参考')
  await cancel.click()
  await button('继续编辑').click()
  assert.equal(await purpose.inputValue(), '未存参考')
  await cancel.click()
  await button('放弃修改').click()
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(await read(target), latest)
  await open()
  await purpose.fill('重开参考')
  let request
  await page.route(path, route => {
    request = route.request().postDataJSON()
    return route.abort()
  }, { times: 1 })
  await submit.click()
  await dialog.getByText(/项目定妆照已保存，本次出镜选用未确认/).waitFor()
  await capture('failure')
  assert.deepEqual(await read(target), latest)
  request.look_photo.photo.purpose = '另一份正式用途'
  const changed = await send(target, request, 'PUT')
  assert.deepEqual(await read(target), changed)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await button(latest.name).click()
  await page.route('**/looks?include_pending=true', route => route.abort(), { times: 1 })
  await open()
  await dialog.getByText('定妆照无法核实，请重新选择').waitFor()
  assert.equal(await purpose.inputValue(), '重开参考')
  assert.ok(await submit.isDisabled())
  await capture('unavailable')
  await page.reload()
  await button(latest.name).click()
  await open()
  assert.equal(await purpose.inputValue(), '重开参考')
  await dialog.getByText(/另一份正式用途/).waitFor()
  assert.ok(await submit.isDisabled())
  await capture('restored')
  await dialog.getByRole('button', { name: '已核对正式稿，继续编辑' }).click()
  await receipt(submit, changed.revision)
  await dialog.waitFor({ state: 'hidden' })
  assert.equal((await locations(third))[0].purpose, '重开参考')
  const after = await send(controls)
  for (const key of ['analysis_calls', 'direction_calls', 'media_calls']) assert.deepEqual(after[key], before[key])
  console.log({ plan: first.id, revision: latest.revision, second, third })
}
