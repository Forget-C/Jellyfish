// 样本 A、I。经由真实创建入口核实往返、浏览和放弃修改的影响。
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
import { defaultPrompt } from './appearancePrompt.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t09-', port: 28309, apiPort: 29309,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1366, height: 768 }, hasTouch: true })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' })
  const dialog = page.getByRole('dialog', { name: '智能创建', exact: true })
  const button = name => dialog.getByRole('button', { name, exact: true })
  const step = async name => {
    await dialog.getByText(/潮汐.*候选.*1 张辨识图/).waitFor()
    await button(name).and(page.locator('[aria-current="step"]')).waitFor({ timeout: 4000 })
    // 步骤变化时等抽屉结束布局，再检查容器和内容区均无横向溢出。
    for (const scope of [dialog, dialog.locator('.ant-drawer-body')]) {
      await page.waitForFunction(node => node.scrollWidth <= node.clientWidth, await scope.elementHandle(), { timeout: 4000 })
    }
  }
  const open = async () => {
    await page.getByRole('button', { name: '新建', exact: true }).first().click()
    await page.getByRole('button', { name: /^智能创建/ }).click()
    await step('外貌要求')
  }
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await open()
  const appearance = '青年短发，鼻梁有一颗小痣'
  const text = dialog.getByRole('textbox', { name: '外貌要求' })
  await text.fill(appearance)
  await send(controls, { media_hold: true })
  const submission = page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST')
  await button('生成候选').press('Enter')
  const response = await submission
  assert.equal(response.status(), 201, await response.text())
  const { data: { task_id } } = await response.json()
  await step('生成与选择')
  for (let i = 0; i < 100 && !(await send(controls)).media_calls.length; i++) await page.waitForTimeout(100)
  assert.equal((await send(controls)).media_calls.length, 1)
  await button('关闭').click()
  await dialog.waitFor({ state: 'hidden' })
  await open()
  await button('找回已提交的候选').click()
  await dialog.getByRole('button').filter({ hasText: task_id }).click()
  await dialog.getByText('等待生成和归档', { exact: false }).waitFor()
  await send(controls, { media_hold: false })
  await dialog.getByText('已归档，待采用').waitFor()
  await button('查看大图').press('Enter')
  await page.locator('.ant-image-preview-img').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.ant-image-preview-img').waitFor({ state: 'hidden' })
  await button('选用这张图片').tap()
  await step('核对建档')
  const name = dialog.getByRole('textbox', { name: '演员姓名' })
  await name.fill('江涛')
  await page.mouse.click(10, 300)
  await page.getByRole('button', { name: '继续编辑' }).click()
  assert.equal(await name.inputValue(), '江涛')
  await page.setViewportSize({ width: 390, height: 844 })
  await step('核对建档')
  await button('外貌要求').press('Enter')
  await step('外貌要求')
  const draft = '加长头发，未提交'
  await text.fill(draft)
  await button('生成与选择').tap()
  await step('生成与选择')
  assert.equal(await text.inputValue(), appearance)
  await dialog.getByText(/外貌要求有未提交的修改/).waitFor()
  await button('核对建档').tap()
  assert.equal(await name.inputValue(), '江涛')
  await button('外貌要求').click()
  assert.equal(await text.inputValue(), draft)
  await button('返回').click()
  await page.getByRole('button', { name: '继续编辑' }).click()
  assert.equal(await text.inputValue(), draft)
  await text.press('Escape')
  await page.getByRole('button', { name: '放弃修改' }).click()
  await dialog.waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 1366, height: 768 })
  await open()
  await button('找回已提交的候选').click()
  await dialog.getByRole('button').filter({ hasText: task_id }).click()
  await dialog.getByText('已归档，待采用').waitFor()
  assert.equal(await text.inputValue(), appearance)
  await button('选用这张图片').tap()
  assert.equal(await name.inputValue(), '')
  await button('返回').click()
  await page.getByRole('button', { name: '继续编辑' }).click()
  await step('核对建档')
  await dialog.getByRole('status').filter({ hasText: task_id }).getByRole('button', { name: '取消选择' }).waitFor()
  assert.equal(await name.inputValue(), '')
  await button('返回').click()
  await page.getByRole('button', { name: '放弃修改' }).click()
  await dialog.waitFor({ state: 'hidden' })
  const result = await send(api + '/api/v1/film/tasks/' + task_id + '/result')
  assert.equal(result.metadata.appearance_candidate.appearance, appearance)
  assert.equal(result.status, 'succeeded')
  const file = await send(studio + '/files/' + result.outputs[0].file_id)
  assert.deepEqual(file.asset_locations, [])
  assert.equal(file.usage_status, 'history')
  assert.deepEqual((await send(studio + '/entities/actor?project_id=' + project.id)).items, [])
  const { media_calls, calls } = await send(controls)
  assert.deepEqual(calls, [])
  assert.deepEqual(media_calls.map(row => row.body.prompt), [defaultPrompt(appearance)])
  process.stdout.write(JSON.stringify({ project: project.id, task_id, file: file.id, media: media_calls.length, calls }) + '\n')
} finally {
  await cleanup()
}
