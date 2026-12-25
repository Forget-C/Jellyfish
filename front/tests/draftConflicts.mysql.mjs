import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
import { assignActor } from './lookConfirmations.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t23-', port: 28123, apiPort: 29123, env: { CHAPTER_IDENTITY_TEST: '1' },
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
  const a = await role('青年林渡')
  await assignActor(send, a, actor.id)
  const peer = await device({ viewport: { width: 1440, height: 900 } })
  const english = process.argv.includes('--english')
  const t = (zh, en) => english ? en : zh
  if (english) {
    for (const client of [page, peer]) await client.addInitScript(() => localStorage.setItem('jellyfish_language', 'en-US'))
  }
  const button = (name, client = page) => client.getByRole('button', { name, exact: true })
  const open = async (client, name = '青年林渡') => {
    await client.goto(origin + '/projects/' + id + '?tab=roles')
    await button(name, client).click()
  }
  const text = client => client.getByRole('textbox', { name: t('角色设定', 'Character settings'), exact: true })
  const save = async client => {
    const response = client.waitForResponse(r => r.url().endsWith(new URL(a).pathname) && r.request().method() === 'PATCH')
    await button(t('保存设定', 'Save settings'), client).click()
    assert.ok((await response).ok())
  }
  const tasks = api + '/api/v1/film/tasks'
  const identities = studio + '/projects/' + id + '/story-identities'
  const before = await Promise.all([send(tasks), send(identities)])
  await page.setContent('<body style="background:orange">张晨</body>')
  const original = await page.screenshot()
  await page.goto(origin + '/projects/' + id + '?tab=actors')
  await button('张晨').click()
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button(t('上传档案照', 'Upload portrait')).click()])
  await chooser.setFiles({ name: 'orange.png', mimeType: 'image/png', buffer: original })
  const attached = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
  await button(t('确认加入档案', 'Add to profile')).click()
  const { data: photo } = await (await attached).json()
  assert.equal(photo.actor_id, second.id)
  const file = studio + '/files/' + photo.file_id
  await open(page)
  await text(page).fill('二十岁')
  await button(t('管理江涛的档案照', 'Manage photos for 江涛')).click()
  await open(peer)
  await text(peer).fill('四十岁')
  await save(peer)
  await button(t('默认演员 · 江涛', 'Default actor · 江涛'), peer).click()
  await peer.getByRole('radio', { name: second.name, exact: true }).check()
  await button(t('保存选角', 'Save casting'), peer).click()
  await button(t('默认演员 · 张晨', 'Default actor · 张晨'), peer).waitFor()
  await page.getByRole('dialog', { name: '江涛', exact: true }).getByRole('button', { name: t('返回', 'Back'), exact: true }).click()
  await button(t('默认演员 · 张晨', 'Default actor · 张晨')).waitFor()
  const conflict = page.getByRole('alert').filter({ hasText: '四十岁' })
  await conflict.waitFor({ timeout: 5000 })
  assert.match(await conflict.innerText(), /二十岁/)
  const image = page.locator('img[src*="' + photo.file_id + '"]:visible').first()
  await image.waitFor()
  await image.evaluate(node => node.decode())
  const snapshot = () => Promise.all([a, studio + '/entities/actor?project_id=' + id,
    studio + '/entities/actor/' + second.id + '/images', file].map(url => send(url)))
  const latest = await snapshot()
  const controls = api + '/test/runtime-controls'
  await send(controls, { unavailable_media_key: 'files/' + photo.file_id + '.png' })
  await open(page)
  await button(t('恢复本机草稿', 'Restore local draft')).waitFor()
  await peer.getByRole('textbox', { name: t('名称', 'Name'), exact: true }).fill('青年林渡改名')
  await save(peer)
  await button(t('恢复本机草稿', 'Restore local draft')).click()
  await page.getByText(t('部分档案照不可用', 'Some profile photos are unavailable. Choose another image.'), { exact: false }).waitFor()
  assert.equal(await image.count(), 0)
  await send(controls, { unavailable_media_key: null })
  await page.locator('input[value="青年林渡改名"]').waitFor()
  assert.deepEqual((await snapshot()).slice(1), latest.slice(1))
  await conflict.waitFor({ timeout: 5000 })
  assert.equal((await send(a)).description, '四十岁')
  await button(t('保存设定', 'Save settings')).click()
  await page.getByText(t('请先核对冲突的设定', 'Review conflicting settings first')).waitFor()
  assert.equal((await send(a)).description, '四十岁')
  await button(t('保留我的修改', 'Keep my changes')).click()
  await save(page)
  assert.equal((await send(a)).description, '二十岁')
  assert.equal((await send(a)).default_actor_id, second.id)
  await open(page, '青年林渡改名')
  await image.waitFor()
  assert.equal(await text(page).inputValue(), '二十岁')
  await text(page).fill('本机草稿')
  await open(page, '青年林渡改名')
  await button(t('恢复本机草稿', 'Restore local draft')).waitFor()
  await open(peer, '青年林渡改名')
  await text(peer).fill('五十岁')
  await save(peer)
  await button(t('恢复本机草稿', 'Restore local draft')).click()
  await button(t('采用最新资料', 'Use latest details')).click()
  assert.equal(await text(page).inputValue(), '五十岁')
  assert.equal((await send(a)).description, '五十岁')
  const firstActor = studio + '/entities/actor/' + actor.id
  const change = (client, hair) => client.request.patch(firstActor, { data: { hair, expected_settings: { hair: null } } })
  const result = await Promise.all([change(page, '短发'), change(peer, '长发')])
  assert.deepEqual(result.map(r => r.status()).sort(), [200, 409])
  assert.equal((await send(firstActor)).hair, result[0].ok() ? '短发' : '长发')
  console.log('同字段并发', result.map(r => r.status()))
  await text(page).fill('撤权前的角色稿')
  await button(t('管理张晨的档案照', 'Manage photos for 张晨')).click()
  const back = page.getByRole('dialog', { name: '张晨', exact: true }).getByRole('button', { name: t('返回', 'Back'), exact: true })
  await back.waitFor()
  await send(controls, { subject: ['other', 'admin'] })
  try {
    await back.click()
    await page.getByText(t('暂时无法核对资料，请重新打开', 'Could not verify details. Reopen to try again.')).waitFor({ timeout: 5000 })
    assert.equal(await text(page).count(), 0)
    assert.doesNotMatch(await page.locator('body').innerText(), /撤权前的角色稿/)
    assert.equal((await page.request.get(file + '/download')).status(), 404)
  } finally {
    await send(controls, { subject: ['default', 'admin'] })
  }
  await open(page, '青年林渡改名')
  await button(t('恢复本机草稿', 'Restore local draft')).click()
  await page.getByText('撤权前的角色稿', { exact: true }).waitFor()
  assert.equal(await text(page).inputValue(), '撤权前的角色稿')
  assert.equal((await send(a)).description, '五十岁')
  assert.equal((await send(file)).usage_count, 1)
  assert.deepEqual(await (await page.request.get(file + '/download')).body(), original)
  const library = await create('actor', '库江涛', null)
  const libraryPath = studio + '/entities/actor/' + library.id
  const openLibrary = async client => {
    await client.goto(origin + '/assets?tab=actor')
    await client.getByRole('link', { name: library.name, exact: true }).click()
    await client.locator('input[value="库江涛"]').waitFor()
  }
  const editAge = client => client.getByRole('textbox', { name: t('外观年龄', 'Apparent age') })
  const saveActor = async (client, expected) => {
    const reply = client.waitForResponse(r => r.url().endsWith(library.id) && r.request().method() === 'PATCH')
    await button(t('保存设定', 'Save settings'), client).click()
    assert.equal((await reply).status(), expected)
  }
  await openLibrary(page)
  await openLibrary(peer)
  await editAge(page).fill('二十五岁')
  await editAge(peer).fill('三十岁')
  await saveActor(peer, 200)
  await saveActor(page, 409)
  await page.getByRole('alert').filter({ hasText: '三十岁' }).filter({ hasText: '二十五岁' }).waitFor()
  await button(t('保留我的修改', 'Keep my changes')).click()
  await saveActor(page, 200)
  assert.equal((await send(libraryPath)).age_appearance, '二十五岁')
  assert.deepEqual(await Promise.all([send(tasks), send(identities)]), before)
  console.log({ project: id, role: a, file: photo.file_id, actor: second.id })
} finally {
  await cleanup()
}
