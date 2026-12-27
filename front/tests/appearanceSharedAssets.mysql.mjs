// 样本 K。各类型的槽位编号即使相同，仍应按真实资产及类型交付。
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t48-', port: 28349, apiPort: 29349,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', LOOK_ANGLE_FIXTURE: '1', RECORD_IMAGE_DIGEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(8000)
  page.setDefaultNavigationTimeout(30000)
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '渡口', style: '真人都市' })
  const tasks = api + '/api/v1/film/tasks'
  const button = name => page.getByRole('button', { name, exact: true })
  const snapshots = new Map()
  let received = 0
  for (const [kind, name] of [['scene', '河岸'], ['prop', '银扣'], ['costume', '蓝衣']]) {
    const base = studio + '/entities/' + kind
    const asset = await send(base, { project_id: project.id, id: crypto.randomUUID(), name, supplementary_info: name + '暗纹' })
    const gallery = base + '/' + asset.id + '/images'
    const photos = async () => (await send(gallery)).items.filter(row => row.file_id)
    const open = async () => {
      await page.goto(origin + '/projects/' + project.id + '?tab=' + kind + 's')
      await button(name).first().click()
      await button('生成图片').waitFor()
      assert.equal(await page.getByRole('button', {
        name: /默认演员|选角|定妆照|上传档案照|用此演员新建制作角色/,
      }).count(), 0, kind)
    }
    await open()
    await button('生成图片').click()
    const extra = page.getByRole('textbox', { name: '本次附加要求' })
    await extra.fill(name + '蓝色背景')
    await button('取消').last().click()
    assert.equal((await send(controls)).media_calls.length, received)
    await button('生成图片').click()
    await extra.fill(name + '蓝色背景')
    const submit = async source => {
      await button('预览提示词').click()
      const preview = await page.getByRole('textbox', { name: '最终提示词' }).inputValue()
      if (source) await send(controls, { media_hold: true })
      const [response] = await Promise.all([
        page.waitForResponse(r => r.url().includes('/generation-tasks/assets/' + kind + '/' + asset.id + '/slots/') && r.request().method() === 'POST'),
        button('生成').last().click(),
      ])
      assert.ok(response.ok(), await response.text())
      const id = (await response.json()).data.task_id
      const slot = response.url().split('/slots/')[1].split('/')[0]
      if (source) {
        // 让局改在用户已离开图库后完成，验证仍投递给原资源。
        try {
          for (let i = 0; i < 100 && (await send(controls)).media_calls.length === received; i++) {
            await page.waitForTimeout(100)
          }
          assert.equal((await send(controls)).media_calls.length, received + 1)
          await page.goto(origin + '/assets?tab=' + kind)
          assert.equal((await send(tasks + '/' + id + '/status')).status, 'running')
        } finally {
          await send(controls, { media_hold: false })
        }
      }
      const url = tasks + '/' + id + '/result'
      let result = await send(url)
      for (let i = 0; i < 100 && ['queued', 'running'].includes(result.status); i++) {
        await page.waitForTimeout(100)
        result = await send(url)
      }
      assert.equal(result.status, 'succeeded', JSON.stringify(result))
      assert.equal(result.outputs.length, 1)
      const [output] = result.outputs
      assert.equal(output.delivery_status, 'published')
      const task = (await send(tasks + '?project_id=' + project.id)).items.find(t => t.task_id === id)
      assert.equal(task.target_type, kind + '_image_slot')
      assert.equal(task.target_id, slot)
      const photo = (await photos()).find(row => row.file_id === output.file_id)
      assert.equal(String(photo.id), slot)
      assert.equal(photo[kind + '_id'], asset.id)
      const file = studio + '/files/' + output.file_id
      const download = await page.request.get(file + '/download')
      assert.equal(download.status(), 200)
      const bytes = await download.body()
      assert.equal(bytes.readUInt32BE(16), 80 + ++received)
      assert.equal((await page.request.delete(file)).status(), 409)
      const { media_calls, calls } = await send(controls)
      assert.equal(media_calls.length, received)
      assert.deepEqual(calls, [])
      const { body, digest } = media_calls.at(-1)
      const request = response.request().postDataJSON()
      assert.equal(request.execution_prompt, preview)
      assert.equal(request.model_id, 'story-image-model')
      assert.deepEqual(request.operation_input, { kind: 'image_generation', count: 1, save_as_candidate: false })
      assert.deepEqual(request.asset_references, source ? [{ file_id: source.photo.file_id, role: 'design' }] : [])
      assert.deepEqual(request.media.references, source
        ? [{ file_id: source.photo.file_id, media_kind: 'image', ordinal: 0 }] : [])
      assert.deepEqual(body, {
        model: 'gpt-image-1', n: 1, prompt: request.execution_prompt,
        ...(source ? { images: [{ image_url: 'data:image/png;base64,' + source.bytes.toString('base64') }] }
          : { response_format: 'url' }),
      })
      assert.equal(createHash('sha256').update(bytes).digest('hex'), digest)
      process.stdout.write(JSON.stringify({ kind, id, slot, photo }) + "\n")
      return { id, photo, body, bytes }
    }
    const first = await submit()
    assert.ok(first.body.prompt.includes(name + '蓝色背景'))
    assert.ok(first.photo.is_primary && first.photo.is_view_default)
    // 实收后切换租户核对图库和原件，恢复原身份再继续局改。
    await send(controls, { subject: ['other', 'admin'] })
    try {
      assert.equal((await page.request.get(gallery)).status(), 404)
      assert.equal((await page.request.get(studio + '/files/' + first.photo.file_id + '/download')).status(), 404)
    } finally {
      await send(controls, { subject: ['default', 'admin'] })
    }
    await open()
    await button('查看全部（1）').click()
    await button('局部修改正面图片 1').click()
    await page.getByRole('textbox', { name: '修改要求' }).fill('左上角增加一束光')
    const edit = await submit(first)
    assert.match(edit.body.prompt, /左上角增加一束光/)
    assert.equal(edit.photo.view_angle, first.photo.view_angle)
    assert.ok(!edit.photo.is_primary && !edit.photo.is_view_default)
    assert.notEqual(edit.photo.file_id, first.photo.file_id)
    assert.deepEqual((await photos()).find(row => row.id === first.photo.id), first.photo)
    await open()
    await button('生成图片').click()
    const angles = page.getByRole('group', { name: '本次生成角度' })
    await angles.getByRole('checkbox', { name: '侧面' }).check()
    await angles.getByRole('checkbox', { name: '正面' }).uncheck()
    await extra.fill(name + '侧面补图')
    const side = await submit()
    assert.ok(side.body.prompt.includes(name + '侧面补图'))
    assert.equal(side.photo.view_angle, 'LEFT')
    assert.ok(side.photo.is_view_default && !side.photo.is_primary)
    assert.equal((await photos()).length, 3)
    snapshots.set(gallery, { first, edit, side })
    await page.goto(origin)
    await button('任务中心').click()
    await page.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
    const history = page.getByRole('dialog', { name: '任务历史' })
    await history.locator('[data-row-key="' + side.id + '"]').waitFor()
    await history.locator('[data-row-key="' + first.id + '"]').waitFor()
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/tasks/' + edit.id + '/result')),
      history.locator('[data-row-key="' + edit.id + '"]').getByRole('button', { name: '查看结果' }).click(),
    ])
    assert.equal((await response.json()).data.outputs[0].file_id, edit.photo.file_id)
  }
  // 通用资产通过原有公开接口移除单个非默认成员，旧槽位任务随其退休，原件仍可按项目资格读取。
  for (const [url, { first, edit, side }] of snapshots) {
    const records = async () => (await send(url)).items.filter(row => row.file_id).sort((a, b) => a.id - b.id)
    assert.deepEqual(await records(), [first.photo, edit.photo, side.photo])
    for (const { photo, bytes } of [first, edit, side]) {
      const original = await page.request.get(studio + '/files/' + photo.file_id + '/download')
      assert.deepEqual(await original.body(), bytes)
    }
    await send(url + '/' + edit.photo.id, undefined, 'DELETE')
    assert.deepEqual(await records(), [first.photo, side.photo])
    assert.equal((await page.request.get(tasks + '/' + edit.id + '/result')).status(), 404)
    const original = await page.request.get(studio + '/files/' + edit.photo.file_id + '/download')
    assert.deepEqual(await original.body(), edit.bytes)
  }
  const current = (await send(tasks + '?project_id=' + project.id)).items
  const remaining = [...snapshots.values()].flatMap(({ first, side }) => [first.id, side.id])
  assert.deepEqual(current.map(row => row.task_id).sort(), remaining.sort())
  assert.deepEqual((await send(studio + '/entities/actor?project_id=' + project.id)).items, [])
  assert.equal((await send(controls)).media_calls.length, 9)
  assert.deepEqual((await send(controls)).calls, [])
} finally { await cleanup() }
