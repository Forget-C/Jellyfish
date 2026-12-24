import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await storyRuntime({
  prefix: 'jellyfish-look-management-', port: 15108, apiPort: 18108,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page)
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const role = async name => {
    const character = await send(studio + '/entities/character', {
      id: crypto.randomUUID(), project_id: project.id, name,
    })
    return studio + '/entities/character/' + character.id + '/looks'
  }
  const first = await role('林渡')
  const other = await role('周青')
  const create = async (url, name, color) => {
    await page.setContent('<body style="background:' + color + '"></body>')
    const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 80, height: 100 } })
    const response = await page.request.post(url, { multipart: {
      request_id: crypto.randomUUID(), name, view_angle: 'FRONT',
      file: { name: 'look.png', mimeType: 'image/png', buffer },
    } })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const work = await create(first, '工装', 'blue')
  const dinner = await create(first, '晚宴', 'red')
  const second = await create(other, '工装', 'green')
  const patch = async (url, id, data, status = 200) => {
    const response = await page.request.patch(url + '/' + id, { data: { ...data, expected: 'description' in data ? { description: null } : {} } })
    assert.equal(response.status(), status, await response.text())
    return (await response.json()).data
  }
  const evening = await patch(first, dinner.id, { description: '宴会礼服' })
  assert.deepEqual(evening, { ...dinner, description: '宴会礼服' })
  await patch(other, work.id, { name: '越界' }, 404)
  await patch(first, work.id, { name: '  ' }, 422)
  await patch(first, work.id, { name: null }, 422)
  await patch(first, work.id, { character_id: second.character_id }, 422)
  assert.deepEqual(await send(other), [second])
  page.setDefaultTimeout(10000)
  const home = origin + '/projects/' + project.id + '?tab=roles'
  await page.goto(home)
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const input = name => page.getByRole('textbox', { name, exact: true })
  const select = name => page.locator('button[aria-pressed]').getByText(name, { exact: true }).click()
  const show = async (name, fileId) => {
    await select(name)
    await page.locator('img[alt="' + name + '"][src*="' + fileId + '"]').waitFor()
  }
  await click('林渡')
  await click('定妆照')
  await show('晚宴', dinner.images[0].file_id)
  await page.getByText('宴会礼服', { exact: true }).waitFor()
  await show('工装', work.images[0].file_id)
  await click('编辑定妆照')
  await input('套名').fill('雨天工装')
  await input('妆发').fill('短发')
  await input('服装').fill('蓝色工服')
  await input('道具与配饰').fill('腕表')
  await input('其他要求').fill('淋湿')
  await click('保存定妆照')
  await page.getByRole('button', { name: '雨天工装', pressed: true }).waitFor()
  await page.locator('img[alt="雨天工装"][src*="' + work.images[0].file_id + '"]').waitFor()
  const updated = { ...work, name: '雨天工装', hair_makeup: '短发', costume: '蓝色工服', props: '腕表', requirements: '淋湿' }
  const read = async id => (await send(first)).find(item => item.id === id)
  assert.deepEqual(await read(work.id), updated)
  await page.getByRole('dialog', { name: '林渡 · 定妆照' }).waitFor()
  await click('编辑定妆照')
  await input('其他要求').fill('淋湿、微笑、临时伤妆')
  await input('道具与配饰').clear()
  const written = page.waitForRequest(r => r.method() === 'PATCH')
  await click('保存定妆照')
  assert.deepEqual((await written).postDataJSON(), { props: null, requirements: '淋湿、微笑、临时伤妆', expected: { props: '腕表', requirements: '淋湿' } })
  await page.getByText('淋湿、微笑、临时伤妆', { exact: true }).waitFor()
  await click('返回档案照')
  await page.goto(home)
  await click('周青')
  await click('定妆照')
  await show('工装', second.images[0].file_id)
  await page.reload()
  await click('林渡')
  await click('定妆照')
  await show('雨天工装', work.images[0].file_id)
  await page.getByText('淋湿、微笑、临时伤妆', { exact: true }).waitFor()
  assert.equal((await send(first)).length, 2)
  assert.deepEqual(await read(work.id), { ...updated, props: null, requirements: '淋湿、微笑、临时伤妆', expected: { props: '腕表', requirements: '淋湿' } })
  assert.deepEqual(await read(dinner.id), evening)
  assert.deepEqual(await send(other), [second])
  // Keep a real download in flight while moving back to the previous look.
  const network = await page.context().newCDPSession(page)
  await network.send('Network.enable')
  await network.send('Network.setCacheDisabled', { cacheDisabled: true })
  await network.send('Network.emulateNetworkConditions', {
    offline: false, latency: 1200, downloadThroughput: -1, uploadThroughput: -1,
  })
  const isDinner = request => request.url().includes(dinner.images[0].file_id)
  const pending = page.waitForRequest(isDinner)
  await select('晚宴')
  const download = await pending
  let completed = false
  const response = download.response().then(result => {
    completed = true
    return result
  })
  await select('雨天工装')
  assert.equal(completed, false)
  const late = await response
  if (late) assert.equal(late.status(), 200)
  else assert.match(download.failure().errorText, /ABORTED/)
  console.log('Previous download:', late?.status() ?? download.failure().errorText)
  await page.locator('img[alt="雨天工装"]').waitFor()
  await page.getByText('淋湿、微笑、临时伤妆', { exact: true }).waitFor()
  assert.equal(await page.locator('img[alt="晚宴"]').count(), 0)
  console.log({ work: work.id, dinner: dinner.id, other: second.id })
} finally {
  await cleanup()
}
