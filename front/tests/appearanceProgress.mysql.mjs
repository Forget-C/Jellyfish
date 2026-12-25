// 样本 M：独立存储拒绝首张写入，第二张先归档。只通过公开任务及界面核对状态。
import assert from 'node:assert/strict'
import { readFile, writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup, output } = await storyRuntime({
  prefix: 's05a3_t29-', port: 28329, apiPort: 29329,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', CANDIDATE_VIEWS: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' })
  const button = name => page.getByRole('button', { name, exact: true })
  await send(controls, { media_hold: true })
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await button('新建').first().click()
  await page.getByRole('button', { name: /^智能创建/ }).click()
  await page.getByRole('textbox', { name: '外貌要求' }).fill('黑发')
  await button('增加一张').click()
  for (const [i, name] of ['正面', '侧面'].entries()) {
    await page.getByRole('combobox', { name: '视角 ' + (i + 1) }).click()
    await page.locator('.ant-select-item-option:visible').getByText(name, { exact: true }).click()
    await page.locator('.ant-select-item-option:visible').first().waitFor({ state: 'hidden' })
  }
  const pending = page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST')
  await button('生成候选').click()
  const initial = await pending
  const { data: { task_ids: [front, side] } } = await initial.json()
  const row = task => page.getByRole('status').filter({ hasText: task })
  const read = task => send(api + '/api/v1/film/tasks/' + task + '/result')
  await row(side).getByText('已归档，待采用').waitFor({ timeout: 16000 })
  for (let i = 0; i < 100 && (await read(side)).status === 'running'; i++) await page.waitForTimeout(100)
  const early = await read(side)
  assert.equal(early.status, 'succeeded')
  assert.equal((await read(front)).status, 'running')
  const block = join(output, 'media', 'generated', front)
  await writeFile(block, '', { flag: 'wx' })
  await send(controls, { media_hold: false })
  for (let i = 0; i < 100 && (await read(front)).status === 'running'; i++) await page.waitForTimeout(100)
  await unlink(block)
  const failed = await read(front)
  const record = data => process.stdout.write(JSON.stringify(data) + '\n')
  record({ request: initial.request().headers()['idempotency-key'], front, side, status: failed.status, error: failed.error_code, outputs: early.outputs })
  assert.equal(failed.status, 'failed')
  assert.deepEqual(failed.outputs, [])
  assert.equal((await page.request.post(studio + '/generation-tasks/appearance-tasks/' + front + '/retry')).status(), 409)
  assert.equal(await row(front).getByRole('button', { name: '仅重试这一张' }).count(), 0)
  await row(front).getByText('外部执行 · 已受理并生成').waitFor({ timeout: 5000 })
  await row(front).getByText('文件归档 · 失败').waitFor({ timeout: 5000 })
  assert.equal(await row(front).getByRole('button', { name: '选用这张图片' }).count(), 0)
  assert.deepEqual(await read(side), early)
  await row(side).getByText('输出 #1 · ' + early.outputs[0].file_id).waitFor({ timeout: 4000 })
  assert.equal(await row(side).getByRole('button', { name: '选用这张图片' }).isEnabled(), true)
  assert.equal((await send(studio + '/entities/actor?project_id=' + project.id)).items.length, 0)
  const { media_calls, calls } = await send(controls)
  assert.deepEqual(calls, [])
  assert.deepEqual(media_calls.map(call => call.body.prompt.slice(-2)).sort(), ['侧面', '正面'])
  // 同步回复没有远端编号。分别验证写入失败和已写入但存储回执丢失。
  const inspect = async id => {
    const receipt = page.waitForResponse(r => r.url().endsWith('/' + id + '/archive'))
    await row(id).getByRole('button', { name: '检查留存并重新归档' }).click({ timeout: 5000 })
    const response = await receipt
    assert.equal(response.status(), 201, await response.text())
    return (await response.json()).data.task_id
  }
  const missing = await inspect(front)
  await page.getByText('没有可用的留存图片或远端编号。未重新生成。').waitFor({ timeout: 12000 })
  assert.deepEqual((await read(missing)).outputs, [])
  assert.deepEqual(await read(side), early)
  await send(controls, { media_upload_loss: true })
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await button('新建').first().click()
  await page.getByRole('button', { name: /^智能创建/ }).click()
  await page.getByRole('textbox', { name: '外貌要求' }).fill('白发青年')
  const posted = page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST')
  await button('生成候选').click()
  const submission = await posted
  const { data: { task_id: stored } } = await submission.json()
  await row(stored).getByText('文件归档 · 失败').waitFor({ timeout: 15000 })
  const temporary = await readFile(join(output, 'media', 'generated', stored, '0'))
  assert.deepEqual((await read(stored)).outputs, [])
  const restored = await inspect(stored)
  await page.getByText('已归档，待采用').waitFor({ timeout: 15000 })
  for (let i = 0; i < 100 && (await read(restored)).status === 'running'; i++) await page.waitForTimeout(100)
  const result = await read(restored)
  assert.equal(result.status, 'succeeded')
  assert.equal(result.outputs.length, 1)
  const download = await page.request.get(studio + '/files/' + result.outputs[0].file_id + '/download')
  assert.equal(download.status(), 200)
  assert.deepEqual(await download.body(), temporary)
  assert.deepEqual((await read(stored)).outputs, [])
  const received = (await send(controls)).media_calls
  assert.equal(received.length, 3)
  const prompts = [failed, early, await read(stored)].map(t => t.metadata.appearance_candidate.execution_prompt)
  assert.deepEqual(received.map(c => c.body.prompt).sort(), prompts.sort())
  assert.deepEqual((await send(controls)).calls, [])
  record({ request: submission.request().headers()['idempotency-key'], missing, stored, restored, output: result.outputs[0] })
} finally { await cleanup() }
