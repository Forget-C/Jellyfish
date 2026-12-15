import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, output, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-pending-groups-', port: 4953, apiPort: 8953, env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1' },
})
const page = await device({ viewport: { width: 1560, height: 750 } })
try {
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/costume/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const cross = path + '/cross-scene-objects' + query
  const control = api + '/test/runtime-controls'
  let windowId
  page.on('request', req => { windowId = req.headers()['x-storyboard-window'] || windowId })
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data, headers: windowId ? { 'X-Storyboard-Window': windowId } : {} })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const read = () => send(path + query)
  const names = Array.from({ length: 10 }, (_, i) => (i < 3 ? '林' : '杨') + i)
  const part = '甲组。' + names.join('。') + '。' + '风起。'.repeat(700)
  const scenes = ['a', 'b'].map((id, i) => ({ id, title: id + '组', span: { start: part.length * i, end: part.length * (i + 1) } }))
  const text = part.repeat(2)
  await send(studio + '/chapters', { id: 'costume', project_id: project, title: '换装', index: 0, raw_text: text })
  await send(path + query, { revision: 0, stage: 'configure',
    source_version: createHash('sha256').update(text).digest('hex'),
    scenes }, 'PUT')
  const extract = async targets => {
    const state = await read()
    await send(path + '/object-batch' + query, { revision: state.revision, request_id: crypto.randomUUID(),
      targets: Object.fromEntries(targets.map(key => [key, state.object_task_ids?.[key] ?? null])) })
    for (let i = 0; i < 100; i++) {
      const current = await read()
      if (targets.every(key => current.object_task_statuses[key] === 'succeeded' &&
        current.object_task_ids[key] !== state.object_task_ids?.[key])) return current
      await delay(150)
    }
    assert.fail('等待对象提取超时')
  }
  await send(control, { group_members: names })
  await extract(['a', 'b'])
  const before = await send(cross)
  const changes = {}
  for (const row of before.items) {
    const story = before.items.find(item => item.candidate.name === row.candidate.name)
    const change = changes[row.scene_id] ??= { task_id: row.task_id, items: {} }
    change.items[row.candidate.id] = { story_id: story.candidate.id }
    if (row.candidate.name === '林0') Object.assign(change.items[row.candidate.id], {
      reference_changed: true, asset_id: 'object-browser-character', image_file_id: 'object-browser-image',
    })
  }
  await send(path + '/candidate-edits' + query, { revision: before.revision, changes }, 'PUT')
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/' + project + '?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  await button('查看场次 · b组').click()
  await button('原文与解释').click()
  const source = page.getByRole('region', { name: '原文正文' })
  const scroll = (locator, top) => locator.evaluate((node, value) => new Promise(resolve => {
    node.addEventListener('scroll', () => resolve(node.scrollTop), { once: true })
    node.scrollTop = value
    if (!node.scrollTop) resolve(0)
  }), top)
  assert.equal(await scroll(source, 160), 160)
  const trigger = button('全场对象管理')
  await trigger.click()
  const nav = page.getByRole('navigation', { name: '对象分组' })
  const search = page.getByRole('textbox', { name: '搜索对象' })
  const next = button('下一组')
  const count = value => page.getByText('待确认 ' + value + ' 组', { exact: true }).waitFor({ timeout: 4500 })
  await count(10)
  await search.fill('无命中')
  await count('0/10')
  assert.ok(await next.isDisabled())
  assert.match(await next.getAttribute('aria-description'), /当前筛选/)
  await search.fill('林')
  await button('筛选').click()
  const filters = page.getByRole('group', { name: '筛选', exact: true })
  await filters.getByLabel('确认状态', { exact: true }).click()
  await page.getByText('待确认', { exact: true }).filter({ visible: true }).last().click()
  await button('筛选（1）').click()
  const position = await next.boundingBox()
  const group = name => nav.locator('.storyboard-object-group').filter({ hasText: name })
  const action = (name, label = '确认本组') => group(name).getByRole('button', { name: label, exact: true })
  await count('3/10')
  assert.equal(await search.inputValue(), '林')
  assert.equal(await nav.locator('button[aria-current]').count(), 3)
  for (const name of ['林1', '林2', '林0']) {
    await next.click()
    assert.match(await nav.locator('button[aria-current=true]').innerText(), new RegExp(name))
    assert.equal(await search.inputValue(), '林')
    assert.equal(await page.getByRole('article').count(), 2)
  }
  assert.equal(await nav.getByRole('button', { name: '收起成员' }).count(), 3)
  await action('林0').click()
  await count('2/9')
  const currentName = () => nav.locator('button[aria-current=true] strong').allInnerTexts()
  assert.deepEqual(await currentName(), ['林0'])
  await next.click()
  assert.match(await nav.locator('button[aria-current=true]').innerText(), /林1/)
  assert.equal(await nav.locator('button[aria-current]').count(), 2)
  // 真实服务器完成确认后丢失响应。客户端应重读已生效决定，不能重复提交。
  const prior = await send(cross)
  await page.route('**/cross-scene-objects?*', async route => {
    const response = await route.fetch()
    assert.ok(response.ok())
    await route.abort()
  }, { times: 1 })
  await action('林1').click()
  await count('1/8')
  assert.deepEqual(await currentName(), ['林1'])
  const recovered = await send(cross)
  assert.equal(recovered.revision, prior.revision + 1)
  assert.equal(recovered.items.filter(item => item.adopted).length, 4)
  await next.click()
  assert.deepEqual(await currentName(), ['林2'])
  assert.ok(await next.isDisabled())
  assert.deepEqual(await next.boundingBox(), position)
  await search.clear()
  await count('8/8')
  const top = await scroll(nav, 96)
  assert.ok(top > 0)
  await button('返回').click()
  await trigger.and(page.locator(':focus')).waitFor({ timeout: 4000 })
  assert.equal(await button('查看场次 · b组').getAttribute('aria-current'), 'true')
  assert.equal(await source.evaluate(node => node.scrollTop), 160)
  const images = studio + '/entities/character/object-browser-character/images'
  await send(images + '/' + (await send(images)).items[0].id, { file_id: 'costume-image' }, 'PATCH')
  await trigger.click()
  await count('8/8')
  assert.deepEqual(await currentName(), ['林2'])
  assert.equal(await nav.evaluate(node => node.scrollTop), top)
  await button('筛选（1）').click()
  await button('重置筛选').click()
  await button('筛选').click()
  await count(8)
  await action('林1', '林1 · 分组操作').click()
  await page.getByRole('menuitem', { name: '修改故事身份名称' }).click()
  await page.getByLabel('故事身份名称', { exact: true }).fill('未提交的称呼')
  const other = await device({ hasTouch: true })
  await other.goto(page.url())
  await other.getByRole('button', { name: '接管编辑' }).click()
  await button('接管编辑').waitFor()
  assert.equal(await nav.getByRole('button', { name: '确认本组', exact: true }).count(), 0)
  await group('林2').locator('button[aria-current]').click()
  assert.match(await nav.locator('[aria-current=true]').innerText(), /林2/)
  assert.equal(await nav.getByRole('button', { name: '移动到分组' }).count(), 0)
  assert.equal(await page.getByRole('checkbox', { disabled: false }).count(), 0)
  await other.getByText('待确认 8 组').waitFor()
  const touchConfirm = other.locator('.storyboard-object-group').filter({ hasText: '林2' }).getByRole('button', { name: '确认本组' })
  await touchConfirm.getByText('可确认 2 个').waitFor()
  await touchConfirm.tap({ trial: true })
  const target = await touchConfirm.boundingBox()
  assert.ok(target.width >= 36 && target.height >= 36)
  await touchConfirm.tap()
  await other.getByText('待确认 7 组').waitFor()
  await button('核对未保存输入').click()
  await page.getByText(/未提交的称呼/).last().waitFor()
  assert.equal((await send(cross)).revision, prior.revision + 2)
  console.log(output)
} finally {
  await cleanup()
}
