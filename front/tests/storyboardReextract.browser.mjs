import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'
import { chooseMemberReference, selectObjectGroup } from './storyboardObjectMenu.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-reextract-members-', port: 4990, apiPort: 8990, env: { CANVAS_TEST_CONTEXT: '1' },
})
const page = await device({ viewport: { width: 1440, height: 900 } })
try {
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/review/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const control = api + '/test/runtime-controls'
  const request = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const review = path + '/cross-scene-objects' + query
  const a = '乙组。阿霞。老李。'
  const b = '甲组。小张。老王。小李。阿霞。前台的小李来到门口。'
  const text = a + b
  await request(studio + '/chapters', { id: 'review', project_id: project, index: 0, title: '换批', raw_text: text })
  await request(path + query, { revision: 0, stage: 'configure',
    scenes: [{ id: 'a', title: '乙组', span: { start: 0, end: a.length } },
      { id: 'b', title: '甲组', span: { start: a.length, end: text.length } }],
    source_version: createHash('sha256').update(text).digest('hex') }, 'PUT')
  for (const scene of ['a', 'b']) {
    if (scene === 'b') await request(control, { group_members: ['小张', '老王', '小李'] })
    await request(path + '/objects' + query + '&scene_id=' + scene + '&request_id=' + crypto.randomUUID(), {})
    for (let i = 0; i < 80 && (await request(path + query)).object_task_statuses[scene] !== 'succeeded'; i++) await delay(150)
  }
  const initial = await request(review)
  const [, owner, actor, member, gone] = initial.items
  const story_id = owner.candidate.id
  const linked = await request(path + '/candidate-edits' + query, { revision: initial.revision, changes: {
    a: { task_id: owner.task_id, items: { [story_id]: { story_id } } },
    b: { task_id: member.task_id, items: { [member.candidate.id]: { story_id, description: '旧输入' },
      [gone.candidate.id]: { story_id: gone.candidate.id } } },
  } }, 'PUT')
  await request(review, { revision: linked.revision, decisions: {
    [actor.candidate.id]: { task_id: actor.task_id, story_id: actor.candidate.id },
  } })
  const button = name => page.getByRole('button', { name, exact: true })
  const card = name => page.getByRole('article', { name, exact: true })
  const person = card('甲组 · 老王')
  const goToScene = async () => {
    await person.getByText('老王', { exact: true }).click()
    await button('甲组 · 老王的更多操作').click()
    await page.getByRole('menuitem', { name: '前往本场' }).click()
  }
  await page.goto(origin + '/projects/' + project + '?tab=chapters&canvases=review&draft=' + id + '&step=configure')
  await button('全场对象管理').click()
  await selectObjectGroup(page, '老李')
  await goToScene()
  await request(control, { hold_reference_update: true, group_members: ['小张', '老王', '阿霞',
    { kind: 'character', name: '小李', excerpt: '前台的小李来到门口。', description: '前台' }] })
  await button('重新提取').click()
  const dialog = page.getByRole('dialog', { name: '更新对象' })
  await dialog.getByText(/无法匹配.*1 场.*甲组/).waitFor()
  await dialog.getByRole('button', { name: '确认提取' }).click()
  await button('重新提取中').waitFor()
  await page.reload()
  await button('全场对象管理').click()
  await person.getByText('重提中 · 只读').waitFor()
  assert.equal((await request(review)).items.find(row => row.candidate.id === member.candidate.id).read_only, true)
  await selectObjectGroup(page, '小张')
  const detail = page.getByRole('region', { name: '对象详情' })
  assert.ok(await detail.getByRole('button', { name: /^选 *用$/ }).isEnabled())
  await selectObjectGroup(page, '老李')
  await person.getByRole('button', { name: /^老王 / }).click()
  const description = detail.getByRole('textbox', { name: '本场描述' })
  assert.ok(await description.isDisabled())
  assert.equal(await description.inputValue(), '旧输入')
  await request(control, { hold_reference_update: false })
  await page.waitForFunction(() => [...document.querySelectorAll('textarea')].some(input =>
    input.value === '旧输入' && !input.disabled), null, { timeout: 5000 })
  assert.equal(await description.inputValue(), '旧输入')
  await detail.getByText(/新描述.*甲组服装/).waitFor()
  await detail.getByRole('heading').getByRole('button').click()
  await person.getByText('旧输入').waitFor()
  assert.equal((await request(review)).items.find(row => row.candidate.id === member.candidate.id).read_only, false)
  await page.reload()
  await person.getByText('旧输入').waitFor()
  const latest = (await request(review)).items
  const retained = latest.find(row => row.candidate.id === member.candidate.id)
  assert.notEqual(retained.task_id, member.task_id)
  assert.equal(retained.story_id, story_id)
  assert.equal(latest.find(row => row.candidate.id === story_id).story_id, story_id)
  assert.ok(!latest.some(row => row.candidate.id === gone.candidate.id))
  assert.equal(latest.find(row => row.scene_id === 'b' && row.candidate.name === '阿霞').reason_code, 'identity_unconfirmed')
  const newcomer = latest.find(row => row.candidate.name === '小李')
  assert.equal(newcomer.reason_code, 'identity_unconfirmed')
  assert.equal(newcomer.story_id, null)
  // 在旧批次只读期间编辑已采用对象，新描述到达时必须同时保留未提交的参考选择供核对。
  await goToScene()
  await request(control, { hold_reference_update: true, group_description: '雨天大衣' })
  await button('重新提取').click()
  await dialog.getByRole('button', { name: '确认提取' }).click()
  await button('重新提取中').waitFor()
  await button('全场对象管理').click()
  await selectObjectGroup(page, '小张')
  await chooseMemberReference(page, '甲组 · 小张', '已有角色')
  await description.fill('旧批次上修改的服装')
  await request(control, { hold_reference_update: false })
  await button('核对未保存输入').click({ timeout: 7000 })
  await page.getByText(/甲组 · 小张.*旧批次上修改的服装.*已有角色/).waitFor()
  await button('核对未保存输入').click()
  await detail.getByText('新描述 · 雨天大衣').waitFor()
  const original = (await request(path + query)).contexts.b.objects[0]
  assert.equal(original.description, '甲组服装')
  assert.equal(original.asset_id, null)
  await selectObjectGroup(page, '老李')
  assert.equal((await request(review)).items.find(row => row.candidate.id === member.candidate.id).read_only, false)
} catch (error) {
  console.error(await page.locator('body').innerText())
  throw error
} finally { await cleanup() }
