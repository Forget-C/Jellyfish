import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
import { assignActor } from './lookConfirmations.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t20-', port: 28120, apiPort: 29120, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = async () => (await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })).id
  const id = await project()
  const create = (kind, name, project_id = id) => send(studio + '/entities/' + kind, {
    id: crypto.randomUUID(), name, project_id,
  })
  const role = async (name, scope) => studio + '/entities/character/' + (await create('character', name, scope)).id
  const actor = await create('actor', '江涛')
  const second = await create('actor', '张晨')
  const other = await project()
  await assignActor(send, await role('异地角色', other), (await create('actor', '江涛', other)).id)
  const a = await role('青年林渡')
  const b = await role('林海')
  const peer = await device({ viewport: { width: 1440, height: 900 } })
  const pictures = []
  for (const color of ['cyan', 'gold']) {
    await peer.setContent('<body style="background:' + color + '">' + color + '</body>')
    pictures.push({ name: color + '.png', mimeType: 'image/png', buffer: await peer.screenshot() })
  }
  const button = (name, client = page) => client.getByRole('button', { name, exact: true })
  const open = async (name, client = page) => {
    await client.goto(origin + '/projects/' + id + '?tab=roles')
    await button(name, client).click()
  }
  const cast = async (name, current, target, client = page) => {
    await open(name, client)
    await button('默认演员 · ' + current, client).click()
    await client.getByRole('radio', { name: target.name, exact: true }).check()
    const result = client.waitForResponse(r => r.url().endsWith('/default-actor') && r.request().method() === 'PUT')
    await button('保存选角', client).click()
    assert.ok((await result).ok())
    await button('默认演员 · ' + target.name, client).waitFor()
  }
  const tasks = api + '/api/v1/film/tasks'
  const chapter = await send(studio + '/chapters', {
    id: crypto.randomUUID(), project_id: id, index: 0, title: '归航', raw_text: '林渡回来了。',
  })
  const untouched = () => Promise.all([tasks, studio + '/projects/' + id + '/story-identities',
    studio + '/chapters/' + chapter.id, studio + '/entities/character?project_id=' + other].map(url => send(url)))
  const before = await untouched()
  await cast('林海', '未选角', actor)
  for (const name of ['工装', '便装']) {
    const response = await page.request.post(a + '/looks', { multipart: {
      request_id: crypto.randomUUID(), name, view_angle: 'FRONT', file: pictures[0],
    } })
    assert.ok(response.ok(), await response.text())
  }
  await cast('青年林渡', '未选角', actor)
  const alternate = page.locator('button[aria-pressed="false"]').filter({ hasText: /^(工装|便装)$/ })
  const chosen = (await alternate.innerText()).trim()
  await alternate.click()
  const draft = page.getByRole('textbox', { name: '角色设定', exact: true })
  await draft.fill('二十岁')
  const manage = button('管理江涛的档案照')
  const list = page.getByRole('region', { name: '当前出演' })
  const files = []
  for (const [index, file] of pictures.entries()) {
    await manage.evaluate(node => node.scrollIntoView({ block: 'center' }))
    const top = (await manage.boundingBox()).y
    await manage.click({ timeout: 5000 })
    await page.getByText('正在修改项目演员「江涛」，所有选用该演员的角色都会看到已保存的变更。').waitFor({ timeout: 5000 })
    assert.equal(await draft.isVisible(), false)
    await list.getByText('青年林渡').waitFor()
    await list.getByText('林海').waitFor()
    assert.equal(await list.getByRole('button').count(), 2)
    if (index) await cast('青年林渡', actor.name, second, peer)
    const chooser = page.waitForEvent('filechooser')
    await button('上传档案照').click()
    await (await chooser).setFiles(file)
    const saved = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
    await button('确认加入档案').click()
    const response = await saved
    assert.ok(response.ok(), await response.text())
    const { data } = await response.json()
    assert.equal(data.actor_id, actor.id)
    files.push(data.file_id)
    await page.getByRole('dialog', { name: '江涛', exact: true }).getByRole('button', { name: '返回', exact: true }).click()
    await button('默认演员 · ' + (index ? second.name : actor.name)).waitFor()
    assert.equal(await draft.inputValue(), '二十岁')
    await page.getByRole('button', { name: chosen, pressed: true }).waitFor({ timeout: 5000 })
    if (!index) {
      await manage.waitFor()
      assert.ok(Math.abs((await manage.boundingBox()).y - top) < 160)
      await page.getByRole('img', { name: actor.name, exact: true }).click()
      await page.locator('.ant-image-preview-img').waitFor()
      await page.keyboard.press('Escape')
      await page.locator('.ant-image-preview-img').waitFor({ state: 'hidden' })
      await button('默认演员 · 江涛').click()
      const picker = page.getByRole('dialog', { name: '选择本项目演员' })
      await picker.getByRole('radio', { name: second.name, exact: true }).check()
      await picker.getByRole('button', { name: /^取\s*消$/ }).click()
      assert.equal((await send(a)).default_actor_id, actor.id)
      assert.equal((await send(a)).description || '', '')
      await open('林海', peer)
      for (const view of [page, peer]) {
        const image = view.locator('img[src*="' + data.file_id + '"]:visible').first()
        await image.waitFor()
        assert.ok(await image.evaluate(async node => { await node.decode(); return node.naturalWidth > 0 }))
      }
    } else {
      await page.getByText('默认演员已变更，请核对当前选角。').waitFor({ timeout: 5000 })
    }
  }
  await button('管理张晨的档案照').waitFor()
  await button('返回').click()
  await button('放弃修改并离开').click()
  await open('青年林渡')
  await button('管理张晨的档案照').waitFor()
  assert.equal(await draft.inputValue(), '')
  await open('林海')
  for (const [index, key] of files.entries()) {
    await page.locator('img[src*="' + key + '"]:visible').first().waitFor()
    const path = studio + '/files/' + key
    const detail = await send(path)
    assert.equal(detail.usage_count, 1)
    assert.equal(detail.asset_locations[0].asset_id, actor.id)
    assert.deepEqual(await (await page.request.get(path + '/download')).body(), pictures[index].buffer)
  }
  assert.equal((await send(a)).default_actor_id, second.id)
  assert.equal((await send(b)).default_actor_id, actor.id)
  for (const url of [a, b, studio + '/entities/actor/' + second.id]) {
    assert.deepEqual((await send(url + '/images')).items.filter(row => row.file_id), [])
  }
  const controls = api + '/test/runtime-controls'
  await send(controls, { unavailable_media_key: 'files/' + files[0] + '.png' })
  try {
    await open('林海')
    await page.getByText('部分档案照不可用').waitFor({ timeout: 5000 })
    await manage.click()
    await button('上传档案照').waitFor()
  } finally {
    await send(controls, { unavailable_media_key: null })
  }
  await send(controls, { subject: ['other', 'admin'] })
  try {
    assert.equal((await peer.request.get(b)).status(), 404)
    assert.equal((await peer.request.get(studio + '/files/' + files[0] + '/download')).status(), 404)
    await page.getByRole('dialog', { name: '江涛', exact: true }).getByRole('button', { name: '返回', exact: true }).click()
    await page.getByText('暂时无法核对资料，请重新打开').waitFor({ timeout: 5000 })
    assert.equal(await draft.count(), 0)
    await page.reload()
    await page.getByText('项目不存在', { exact: true }).waitFor()
    assert.doesNotMatch(await page.locator('body').innerText(), /江涛|林海|青年林渡/)
  } finally {
    await send(controls, { subject: ['default', 'admin'] })
  }
  assert.deepEqual(await untouched(), before)
  console.log({ actor: actor.id, second: second.id, files })
} finally {
  await cleanup()
}
