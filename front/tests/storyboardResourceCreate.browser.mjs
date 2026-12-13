import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, output, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-card-create-', port: 4978, apiPort: 8978, env: { CANVAS_TEST_CONTEXT: '1' },
})
const page = await device()
try {
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/group/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const url = origin + '/projects/' + project + '?tab=chapters&canvases=group&draft=' + id + '&step=configure'
  const send = async (url, method = 'GET', data) => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const first = '🌧小张。'
  const text = first + '甲组。小张。老李。阿霞。'
  await send(studio + '/chapters', 'POST', { id: 'group', project_id: project, title: '合影', index: 0, raw_text: text })
  await send(path + query, 'PUT', { revision: 0, stage: 'configure',
    source_version: createHash('sha256').update(text).digest('hex'),
    scenes: [{ id: 'opening', title: '片头', selected: false, span: { start: 0, end: Array.from(first).length } },
      { id: 'group', title: '甲组', span: { start: Array.from(first).length, end: Array.from(text).length } }] })
  const button = name => page.getByRole('button', { name, exact: true })
  const entities = studio + '/entities/'
  await send(entities + 'actor', 'POST', { id: 'library-xia', name: '阿霞' })
  await send(entities + 'actor/library-xia/images', 'POST', { file_id: 'object-browser-image', is_primary: true })
  let resume
  const held = new Promise(resolve => { resume = resolve })
  await page.route(url => url.pathname.endsWith('/entities/actor') && url.searchParams.get('exact_name') === '小张',
    async route => { await held; await route.abort() }, { times: 1 })
  await page.goto(url)
  await button('批量提取对象').click()
  await button('提取所选（1 场）').click()
  const create = name => page.getByRole('article', { name: name + ' · 待采用' }).getByRole('button', { name: '创建', exact: true })
  const name = page.getByRole('textbox', { name: '名称', exact: true })
  const description = page.getByRole('textbox', { name: '角色设定' })
  const resources = () => send(entities + 'character' + query + '&exact_name=' + encodeURIComponent('项目小张'))
  const zhang = page.getByRole('article', { name: '小张 · 待采用' })
  await zhang.getByRole('button', { name: '选用', exact: true }).waitFor()
  const size = await zhang.boundingBox()
  assert.equal(await create('小张').count(), 0)
  assert.ok(await zhang.getByRole('button', { name: '同名查询中' }).isDisabled())
  resume()
  await zhang.getByRole('button', { name: '重试同名查询' }).click()
  await create('小张').waitFor()
  assert.deepEqual(await zhang.boundingBox(), size)
  const initial = await send(path + query)
  await create('小张').click()
  await page.waitForFunction(el => el.value === '小张', await name.elementHandle())
  const before = await description.inputValue()
  await page.getByLabel('资源类型', { exact: true }).click()
  await page.getByText('道具', { exact: true }).last().click()
  await page.getByText(/无法自动关联/).waitFor()
  await page.getByRole('dialog').filter({ has: name }).getByRole('button', { name: '返回', exact: true }).click()
  await create('小张').and(page.locator(':focus')).waitFor()
  assert.deepEqual((await send(path + query)).contexts, initial.contexts)
  await create('小张').click()
  await page.waitForFunction(el => el.value === '小张', await name.elementHandle())
  await name.fill('项目小张')
  await description.fill('仅写入项目的造型')
  const created = []
  await page.route('**/entities/character', async route => {
    if (route.request().method() !== 'POST') return route.continue()
    const result = await route.fetch()
    const key = (await result.json()).data.id
    created.push(key)
    await send(entities + 'character/' + key + '/images', 'POST', { file_id: 'costume-image', is_primary: true })
    await route.fulfill({ response: result })
  })
  await page.route('**/candidate-edits?*', route => route.abort(), { times: 1 })
  await button('保存设定').click()
  await page.getByText(/不会重复创建对象/).waitFor()
  assert.equal((await resources()).pagination.total, 1)
  assert.equal((await send(path + query)).contexts.group?.objects?.length ?? 0, 0)
  await button('保存设定').click()
  await name.waitFor({ state: 'hidden' })
  await page.reload()
  const card = page.getByRole('article', { name: '小张 · 待采用' })
  await card.getByRole('img', { name: '小张的参考图' }).waitFor()
  assert.equal(created.length, 1)
  assert.equal((await resources()).pagination.total, 1)
  assert.equal((await send(entities + 'character/' + created[0])).description, '仅写入项目的造型')
  await button('查看小张详情').click()
  assert.equal(await page.getByLabel('本场名称').inputValue(), '小张')
  assert.equal(await page.getByLabel('本场描述').inputValue(), before)
  await button('返回分镜配置').click()
  const xia = page.getByRole('article', { name: '阿霞 · 待采用' })
  await xia.getByRole('button', { name: '选用同名' }).click()
  const picker = page.getByRole('dialog', { name: '选用同名资源' })
  await picker.getByRole('button', { name: '选择阿霞', exact: true }).click()
  await page.route('**/candidate-edits?*', route => route.abort(), { times: 1 })
  await button('导入并选用').click()
  await picker.getByText(/不会重复导入/).waitFor()
  await button('导入并选用').click()
  await picker.waitFor({ state: 'hidden' })
  await page.reload()
  await xia.getByRole('img', { name: '阿霞的参考图' }).waitFor()
  assert.equal((await send(entities + 'character' + query + '&exact_name=' + encodeURIComponent('阿霞'))).pagination.total, 1)
  assert.equal((await send(path + query)).contexts.group?.objects?.length ?? 0, 0)
  console.log('Card resource creation passed')
} catch (error) {
  console.error(await page.locator('body').innerText(), output)
  throw error
} finally { await cleanup() }
