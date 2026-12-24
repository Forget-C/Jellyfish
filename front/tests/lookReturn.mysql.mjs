import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await storyRuntime({
  prefix: 'jellyfish-s05a20-', port: 15120, apiPort: 18120,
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
    const canvas = await device({ viewport: { width: 80, height: 100 } })
    await canvas.setContent('<body style="background:' + color + '"></body>')
    const buffer = await canvas.screenshot({ clip: { x: 0, y: 0, width: 80, height: 100 } })
    await canvas.close()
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
  page.setDefaultTimeout(10000)
  const home = origin + '/projects/' + project.id + '?tab=roles'
  await page.goto(home.replace('roles', 'actors'))
  await page.getByRole('link', { name: '角色', exact: true }).click()
  const button = name => page.getByRole('button', { name, exact: true })
  const click = name => button(name).click()
  const input = name => page.getByRole('textbox', { name, exact: true })
  await click('林渡')
  await click('定妆照')
  await page.locator('button[aria-pressed]').getByText('工装').click()
  await click('编辑定妆照')
  await input('造型说明').fill('雨天')
  await page.getByRole('button', { name: '晚宴', pressed: false }).press('Enter')
  await click('继续编辑')
  await button('继续编辑').waitFor({ state: 'hidden' })
  assert.equal(await input('造型说明').inputValue(), '雨天')
  await input('套名').clear()
  await page.getByRole('button', { name: '晚宴', pressed: false }).press('Enter')
  await click('保存并离开')
  await page.getByText('保存未完整完成，请处理页面提示后重试。').waitFor()
  await click('继续编辑')
  await button('继续编辑').waitFor({ state: 'hidden' })
  assert.equal(await input('造型说明').inputValue(), '雨天')
  await input('套名').fill('工装')
  await page.getByRole('button', { name: '晚宴', pressed: false }).press('Enter')
  await click('保存并离开')
  await page.locator('img[src*="' + dinner.images[0].file_id + '"]').waitFor()
  assert.deepEqual((await send(first)).find(item => item.id === work.id), { ...work, description: '雨天' })
  await click('编辑定妆照')
  await input('套名').fill('未保存的晚宴')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('tab', { name: '图片' }).waitFor()
  assert.equal(await input('套名').inputValue(), '未保存的晚宴')
  const native = new Promise(resolve => page.once('dialog', async dialog => {
    await dialog.dismiss()
    resolve(dialog.type())
  }))
  const reload = page.reload({ timeout: 3000 }).catch(() => null)
  assert.equal(await Promise.race([native, reload]), 'beforeunload')
  await page.keyboard.press('Escape')
  await click('放弃修改并离开')
  await click('返回档案照')
  assert.deepEqual((await send(first)).find(item => item.id === dinner.id), dinner)
  await click('返回')
  await click('周青')
  await page.getByRole('tab', { name: '图片' }).click()
  await click('定妆照')
  await page.getByRole('dialog', { name: '周青 · 定妆照' }).waitFor()
  await click('新建定妆照')
  await input('套名').fill('大衣')
  await click('取消新建')
  await click('放弃修改并离开')
  assert.deepEqual(await send(other), [second])
  await click('编辑定妆照')
  await input('套名').fill('周青的工装')
  await page.goBack({ waitUntil: 'commit' })
  await page.getByRole('button', { name: /保存并离开|保存后继续/ }).click()
  await page.waitForURL(/tab=actors/)
  assert.deepEqual(await send(other), [{ ...second, name: '周青的工装' }])
  for (let i = 0; i < 14; i++) await role('群演' + i)
  await page.setViewportSize({ width: 683, height: 384 })
  await page.goto(home)
  const search = page.getByLabel('搜索项目资源', { exact: true })
  await search.fill('群演')
  await search.press('Enter')
  await button('林渡').waitFor({ state: 'hidden' })
  const cards = page.locator('.project-resource-name')
  const old = await cards.first().innerText()
  await click('下一页')
  await button(old).waitFor({ state: 'hidden' })
  const target = cards.first()
  const id = await target.getAttribute('data-project-asset-id')
  const name = await target.innerText()
  const url = studio + '/entities/character/' + id + '/looks'
  const looks = [await create(url, '同名', 'purple'), await create(url, '同名', 'yellow')]
  const panel = page.locator('.project-resource-scroll')
  await target.focus()
  await target.scrollIntoViewIfNeeded()
  const top = await panel.evaluate(node => node.scrollTop)
  assert.ok(top > 0)
  await target.press('Enter')
  await page.getByRole('tab', { name: '图片' }).click()
  await click('定妆照')
  await page.getByRole('dialog', { name: name + ' · 定妆照' }).waitFor()
  const tabs = page.locator('button[aria-pressed]').filter({ hasText: '同名' })
  const selected = page.locator('button[aria-pressed=true]').filter({ hasText: '同名' })
  await selected.waitFor()
  const initial = await page.locator('img[alt="同名"]').getAttribute('src')
  const previous = looks.find(item => !initial.includes(item.images[0].file_id))
  const network = await page.context().newCDPSession(page)
  await network.send('Network.enable')
  await network.send('Network.setCacheDisabled', { cacheDisabled: true })
  await network.send('Network.emulateNetworkConditions', {
    offline: false, latency: 1500, downloadThroughput: -1, uploadThroughput: -1,
  })
  const pending = page.waitForRequest(r => r.url().includes(previous.images[0].file_id))
  await tabs.nth(1).click()
  const request = await pending
  let done = false
  const response = request.response().then(result => { done = true; return result })
  await tabs.first().click()
  assert.equal(done, false)
  const body = page.locator('.ant-modal-body:visible')
  const position = await body.evaluate(node => node.scrollTop)
  const late = await response
  if (late) assert.equal(late.status(), 200)
  else assert.match(request.failure().errorText, /ABORTED/)
  await page.locator('img[alt="同名"]').evaluate(img => img.decode())
  assert.equal(await page.locator('img[alt="同名"]').getAttribute('src'), initial)
  assert.equal(await selected.evaluate(node => document.activeElement === node), true)
  assert.equal(await body.evaluate(node => node.scrollTop), position)
  await network.detach()
  await click('返回档案照')
  await click('返回')
  await page.locator('.project-resource-name:focus').waitFor()
  assert.equal(await target.innerText(), name)
  assert.equal(await target.evaluate(node => document.activeElement === node), true)
  assert.equal(await search.inputValue(), '群演')
  assert.equal(await panel.evaluate(node => node.scrollTop), top)
  console.log({ name, id, top, late: late?.status() ?? request.failure().errorText, work: work.id, dinner: dinner.id })
} finally {
  await cleanup()
}
