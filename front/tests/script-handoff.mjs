import assert from 'node:assert/strict'
import { storyboardRequests } from './browser-runtime.mjs'

// 从无本机稿的会话核对正式版本。补确认只面向剧本留存依据。
export async function checkPreparation(page, send, path, expectedWaits = []) {
  const button = name => page.getByRole('button', { name, exact: true })
  const before = await send(path)
  const script = before.structured_script
  if (script.identity_basis.status === 'pending') {
    assert.equal(await button('进入拍摄准备').count(), 0)
    await page.getByText('核对正式剧本与当前原文的身份依据').click()
    const saved = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith('/chapters/' + before.id))
    await button('按剧本留存依据确认身份').click({ timeout: 4000 })
    const response = await saved
    assert.ok(response.ok(), await response.text())
  }
  const current = await send(path)
  assert.equal(current.structured_script.identity_basis.status, 'confirmed')
  assert.deepEqual(current.structured_script.scenes, script.scenes)
  assert.deepEqual(current.understanding, before.understanding)
  await button('进入拍摄准备').click({ timeout: 4000 })
  const modal = page.getByRole('dialog', { name: '拍摄准备', exact: true })
  await modal.waitFor()
  assert.equal(await modal.getByRole('heading').count(), script.scenes.length)
  assert.deepEqual(await modal.getByText(/仅依赖未决判断的操作需等待/).allInnerTexts(),
    expectedWaits.map(text => '仅依赖未决判断的操作需等待 · ' + text))
  await button('返回剧本').click()
  await modal.waitFor({ state: 'hidden' })
  assert.deepEqual(await send(path), current)
}

export async function deliver({ device, url, api, studio, path, expected, limited }) {
  const controls = api + '/test/runtime-controls'
  const page = await device()
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  const read = () => send(path)
  const count = async () => (await send(controls)).analysis_calls.length
  const original = await read()
  assert.deepEqual(original.understanding, expected.understanding)
  assert.deepEqual(original.structured_script.scenes.flatMap(scene => scene.items.map(item => item.text)).join(''), expected.raw_text)
  const before = await count()
  await page.goto(url)
  await button(/车间 · 编辑章节/).click()
  await button('剧本').click()
  await checkPreparation(page, send, path)
  assert.equal(await count(), before)

  const project = studio + '/projects/canvas-project'
  const snapshot = () => Promise.all([project, project + '/directing/chapters/' + expected.id, path + '/history', studio + '/entities/character?project_id=canvas-project'].map(endpoint => send(endpoint)))
  const subject = ['default', 'admin']
  const submit = async () => {
    if (!await button('生成大纲').isVisible()) await button('分析设置').click()
    await button('生成大纲').waitFor({ timeout: 4000 })
    const [receipt] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/analysis/tasks')),
      button('生成大纲').press('Enter', { timeout: 6000 }),
    ])
    return receipt
  }
  const run = async (revoked) => {
    if (revoked) {
      await page.goto(url)
      await button(/车间 · 编辑章节/).click()
    }
    await button('故事理解').click()
    const saved = await snapshot()
    const basis = await read()
    const calls = await count()
    if (revoked) {
      await send(controls, { subject, denied_actions: ['execute'] })
      assert.equal((await submit()).status(), 403)
      await page.getByText(/无权生成本章大纲。请联系项目管理员/).first().waitFor({ timeout: 3000 })
      assert.equal(await count(), calls)
      assert.deepEqual(await snapshot(), saved)
      assert.deepEqual(await read(), basis)
      await send(controls, { subject, denied_actions: [] })
    }
    const response = await submit()
    assert.ok(response.ok(), await response.text())
    const task = (await response.json()).data.task_id
    await button('取消分析').waitFor({ state: 'hidden' })
    const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
    console.log('outline', expected.id, task, result.status, result.error, result.result?.budget?.task?.used)
    assert.equal(result.status, limited ? 'failed' : 'succeeded')
    assert.equal(result.result.budget.task.used.requests, 1)
    assert.equal(result.result.budget.task.used.tools, 0)
    assert.equal(await count(), calls + 1)
    const payload = JSON.parse((await send(controls)).analysis_calls.at(-1))
    assert.deepEqual(payload.events, expected.understanding.events)
    assert.deepEqual(payload.relations, expected.understanding.relations)
    for (const key of ['raw_text', 'structured_script', 'units', 'outline']) assert.ok(!(key in payload))
    // 受限稿漏交听闻判断，重复请求必须仍被拒绝。仅任务计数随失败增加。
    const expectedSnapshot = structuredClone(saved)
    if (limited) {
      assert.match(result.error, /阿旧没有听见/)
      expectedSnapshot[0].facts.failed++
      expectedSnapshot[0].facts.pending++
    }
    assert.deepEqual(await snapshot(), expectedSnapshot)
    const current = await read()
    assert.deepEqual(current.structured_script, basis.structured_script)
    assert.deepEqual(current.understanding.events, basis.understanding.events)
    assert.deepEqual(current.understanding.relations, basis.understanding.relations)
    assert.deepEqual(current.understanding.references, basis.understanding.references)
    assert.equal(current.raw_text, basis.raw_text)
    console.log('交付', expected.id, basis.basis_version, saved[2].map(record => record.id), Object.keys(payload))
  }
  await run(false)
  await run(true)
  await page.close()
}
