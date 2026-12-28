import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const mysqlEdit = process.argv.includes('--mysql-edit')
const mysqlReplay = process.argv.includes('--mysql-replay')
if (mysqlEdit || mysqlReplay) {
  const db = new URL(process.env.CANVAS_BROWSER_DATABASE_URL)
  assert.equal(db.protocol, 'mysql+aiomysql:')
  assert.equal(db.hostname, '127.0.0.1')
  assert.match(db.pathname, /^\/jellyfish_check_\w+$/)
  if (mysqlReplay) assert.match(db.pathname, /^\/jellyfish_check_directing_s08_\w+$/)
  assert.ok(!db.search && !db.hash)
}
const newScript = process.argv.includes('--new-script')
const sync = mysqlEdit || process.argv.includes('--sync')
const discard = mysqlReplay || process.argv.includes('--discard')
const copy = discard || process.argv.includes('--copy')
const preview = newScript || copy || sync || process.argv.includes('--preview')
const reveal = process.argv.includes('--reveal')
const beats = process.argv.includes('--beats')
const shared = process.argv.includes('--shared')
const takeover = process.argv.includes('--takeover')
const recovery = process.argv.includes('--recovery')
const guidance = process.argv.includes('--guidance')
const directing = guidance || process.argv.includes('--direction')
const multi = process.argv.includes('--multi')
const videoSelection = process.argv.includes('--video-selection')
const timing = videoSelection || process.argv.includes('--timing')
for (const failure of preview || reveal || beats || shared || takeover || directing || recovery || timing ? [false] : [true, false]) {
  const env = failure
    ? { CANVAS_BROWSER_ANALYSIS_TIMEOUT: '1', CANVAS_BROWSER_ANALYSIS: '{}' }
    : { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({
      identities: [], empty: [{ unit: 1, excerpt: '黑场。', reason: '没有具体人物' }],
    }) }
  if (videoSelection) env.CANVAS_TEST_CONTEXT = '0'
  const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
    prefix: 's08-preparation-', port: videoSelection ? 37103 : mysqlReplay ? 17866 : newScript ? 16855 : mysqlEdit ? 16864 : copy ? 16854 : sync ? 16852 : preview ? 16851 : reveal ? 16825 : beats ? 16824 : guidance ? 16927 : shared ? 16823 : takeover ? 16913 : recovery ? 16912 : timing ? 16910 : multi ? 16929 : directing ? 16926 : 16807, apiPort: videoSelection ? 38103 : mysqlReplay ? 18866 : newScript ? 17855 : mysqlEdit ? 17864 : copy ? 17854 : sync ? 17852 : preview ? 17851 : reveal ? 17825 : beats ? 17824 : guidance ? 17927 : shared ? 17823 : takeover ? 17913 : recovery ? 17912 : timing ? 17910 : multi ? 17929 : directing ? 17926 : 17807, env,
  })
  try {
    if (discard) console.log(output)
    const page = await device()
    const { send } = storyboardRequests(page, api + '/test/runtime-controls')
    const url = origin + '/projects/canvas-project?tab=chapters'
    const button = name => page.getByRole('button', { name, exact: true })
    const click = name => button(name).click()
    const { id } = await enterUnderstanding({ page, url, index: 2, title: '夜景', raw: '黑场。' })
    const path = studio + '/chapters/' + id
    const save = async () => {
      const saved = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
      await click('保存')
      const response = await saved
      assert.ok(response.ok(), await response.text())
      await page.waitForFunction(() => !document.body.innerText.includes('理解尚未保存'))
    }
    await click('剧本')
    if (!failure) {
      await click('生成剧本')
      await analyzeChapter(page, { id, api, send }, '授权补查全文身份')
      await save()
      await page.goto(url + '&edit=' + id + '&panel=script')
    }
    await click('手动编写')
    await click('继续手写')
    await click('插入空场')
    await page.getByRole('textbox', { name: '全章明确要求' }).fill('不可露出窗外。')
    await click('添加动作')
    await page.getByRole('textbox', { name: '动作', exact: true }).fill('灯灭。')
    if (preview) {
      await click('新增剧本对象')
      await page.getByRole('textbox', { name: '对象名称' }).fill('阿旧')
      await click('新增剧本对象')
      await page.getByRole('textbox', { name: '对象名称' }).last().fill('江涛')
      await click('添加参与者')
      await page.getByRole('combobox', { name: '对应对象' }).selectOption({ label: '阿旧 · 人工创作' })
      await page.getByRole('textbox', { name: '剧本称呼' }).fill('来人')
      await click('添加对白')
      await page.getByRole('textbox', { name: '对白', exact: true }).fill('在这里。')
      await page.getByRole('combobox', { name: '引用参与者' }).last().selectOption({ index: 1 })
      if (mysqlEdit) {
        await click('添加参与者')
        await page.getByRole('combobox', { name: '对应对象' }).last().selectOption({ label: '江涛 · 人工创作' })
        await page.getByRole('textbox', { name: '剧本称呼' }).last().fill('来人')
        await click('添加对白')
        await page.getByRole('textbox', { name: '对白', exact: true }).last().fill('在这里。')
        await page.getByRole('combobox', { name: '引用参与者' }).last().selectOption({ index: 2 })
      }
    }
    if (!failure && !recovery && !takeover) {
      if (timing) {
        await page.getByText('动作详情', { exact: true }).click()
        await page.getByRole('textbox', { name: '原稿时长' }).fill('6秒')
        await click('添加对白')
        await page.getByRole('textbox', { name: '对白', exact: true }).fill('别开灯。')
      }
      for (let n = 2; n <= (preview ? 3 : timing ? 2 : 20); n++) {
        await click('插入空场')
        await page.getByRole('textbox', { name: '场头', exact: true }).last().fill('夜景')
        if (n === 8) {
          await page.getByText('场头与本场要求', { exact: true }).last().click()
          if (beats) await page.getByRole('textbox', { name: '本场明确要求' }).last().fill('灯亮时只用林渡第一人称。')
          await page.getByRole('textbox', { name: '原稿场号', exact: true }).last().fill('1A')
          await page.getByRole('textbox', { name: '剧情时间', exact: true }).last().fill('前一天')
        }
        await button('添加动作').last().click()
        await page.getByRole('textbox', { name: '动作', exact: true }).last().fill('灯亮 ' + n)
        if (reveal && n === 8) {
          await page.getByText('动作详情', { exact: true }).last().click()
          await page.getByRole('textbox', { name: '信息范围', exact: true }).last().fill('林渡已认出父亲')
          await page.getByRole('textbox', { name: '揭示限制', exact: true }).last().fill('倒叙中不可露出父亲正脸')
        }
      }
    }
    await save()
    if (failure) {
      await click('编辑原文')
      const fresh = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
      await click('分析原文')
      const task = (await (await fresh).json()).data.task_id
      await page.waitForFunction(async path => (await (await fetch(path)).json()).data?.status === 'failed',
        origin + '/api/v1/film/tasks/' + task + '/result')
    }
    const before = await send(path)
    assert.equal(before.structured_script.identity_basis.status, failure ? 'missing' : 'confirmed')
    const calls = async () => (await send(api + '/test/runtime-controls')).analysis_calls?.length ?? 0
    // 超时回执和回环提供方的请求计数由不同协程更新。
    for (let retry = 0; retry < 50 && !await calls(); retry++) await delay(100)
    const count = await calls()
    assert.equal(count, 1)
    await page.goto(url + '&canvases=' + id)
    await click('新建拍摄方案')
    const dialog = page.getByRole('dialog', { name: '拍摄准备', exact: true })
    await dialog.getByText(failure ? /最近一次章节分析失败/ : /已确认空清单/).waitFor()
    assert.match(await dialog.innerText(), /拍摄要求 · 不可露出窗外。/)
    assert.match(await dialog.innerText(), failure ? /请先补齐依据/ : /可准备专业设计和文字分镜/)
    await click(failure ? '前往故事理解补齐身份' : '返回剧本')
    await button(failure ? '故事身份' : '插入空场').waitFor()
    assert.deepEqual(await send(path), before)
    if (!failure && !process.argv.includes('--basis-only')) await verifyPlans({ page, device, send, path, before, listUrl: url + '&canvases=' + id, api })
    assert.equal(await calls(), count)
    console.log(id, before.structured_script.identity_basis.status, count)
  } finally { await cleanup() }
}

async function verifyPlans({ page, device, send, path, before, listUrl, api }) {
  const plans = path + '/shooting-plans'
  let editToken
  page.on('request', request => {
    if (request.url().includes('/shooting-plans/') && ['PUT', 'POST'].includes(request.method())) {
      editToken = request.postDataJSON().edit_token
    }
  })
  const tasks = async () => (await send(api + '/api/v1/film/tasks')).items.map(task => task.id)
  const originalTasks = await tasks()
  const button = (tab, name) => tab.getByRole('button', { name, exact: true })
  const field = tab => tab.getByRole('textbox', { name: '方案名称' })
  const saved = tab => tab.getByText('方案已保存', { exact: true }).waitFor()
  const project = path.split('/chapters/')[0] + '/projects/canvas-project'
  const defaults = { unify_style: true, visual_style: '动漫', style: '水墨画', default_video_ratio: '9:16',
    creative_direction: '克制', sound_requirements: '雨声' }
  await send(project, defaults, 'PATCH')
  const value = (tab, name) => tab.getByRole('textbox', { name, exact: true })
  const check = async (tab, direction, sound, art, style) => {
    for (const [name, expected] of Object.entries({ 共同方向: direction, 声音要求: sound, 美术要求: art,
      视觉风格: style, 画幅比例: '9:16' })) {
      assert.equal(await value(tab, name).inputValue({ timeout: 4000 }), expected)
    }
  }
  if (videoSelection) {
    const { verifyPlanVideo } = await import('./planVideo.mjs')
    await verifyPlanVideo({ page, listUrl, api, plans, send, before, button })
    assert.deepEqual(await tasks(), originalTasks)
    return
  }
  await page.goto(listUrl)
  await button(page, '新建拍摄方案').click()
  const initial = await field(page).inputValue({ timeout: 4000 })
  assert.deepEqual(await send(plans), [])
  await check(page, '克制', '雨声', '', '动漫')
  if (preview) {
    for (const name of ['对照方案', '沿用旧稿']) {
      if (name === '沿用旧稿') await button(page, '新建拍摄方案').click()
      if (mysqlEdit && name === '对照方案') {
        const { duplicateCreate } = await import('./shootingEdits.mysql.mjs')
        await duplicateCreate({ page, device, plans, send, create: () => field(page).fill(name), saved })
      } else {
        if (mysqlEdit) {
          await field(page).fill('对照方案')
          await saved(page)
          assert.deepEqual((await send(plans)).map(row => row.name), ['对照方案', '对照方案'])
        }
        await field(page).fill(name)
        await saved(page)
      }
      if ((newScript || copy || sync) && name === '沿用旧稿') {
        const active = plans + '/' + (await send(plans)).find(row => row.name === name).id
        const update = async changes => {
          const { revision, basis_version } = await send(active)
          return send(active, { edit_token: editToken, revision, basis_version, name, ...changes }, 'PUT')
        }
        const [first, second, third] = before.structured_script.scenes
        const obj = (await send(active)).production_objects.find(row => row.name === '阿旧')
        const look = crypto.randomUUID()
        await update({ shared_look: { id: look, object_id: obj.id, name: '灰衣', description: '灰衣白帽' } })
        await update({ arrangement: { scene_id: first.id, item_id: obj.uses[0].item_id,
          participant_id: obj.uses[0].participant_id, separate: false, position: '门口', state: '站立', look_id: look } })
        if (copy) {
          const png = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1])
          const upload = await page.request.post(project.split('/projects/')[0] + '/files/upload', { multipart: {
            project_id: 'canvas-project', file: { name: 'coat.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') },
          } })
          await update({ object_design: { scene_id: first.id, object_id: obj.id, purposes: ['costume'], members: [],
            relations: [], reference_file_id: (await upload.json()).data.id, reference_note: '只参考衣领' } })
          await update({ shooting_order: [second.id, first.id] })
        }
        await update({ direction: { shared: [{ targets: [first.id, second.id, third.id], text: '窄景深' }],
          decisions: { [first.id]: '明确揭示来人', [first.items[0].id]: '灯灭后切黑' }, reasons: { [first.id]: '仅此一次' },
          art: { [first.id]: { text: '保留独立窗框' } }, statement: '保留夜色' } })
      }
      assert.equal(await page.getByText('核对剧本差异').count(), 0)
      await button(page, '返回画布列表').click()
    }
    if (mysqlEdit) {
      const { verifyPlanWrites } = await import('./shootingEdits.mysql.mjs')
      await verifyPlanWrites({ page, device, plans, send, before, listUrl, path })
    }
    const snapshots = () => send(plans).then(rows => Promise.all(rows.map(row => send(plans + '/' + row.id))))
    const old = await snapshots()
    if (copy) {
      const start = button(page, '复制方案 沿用旧稿')
      await start.click({ timeout: 3000 })
      const dialog = page.getByRole('dialog', { name: '复制拍摄方案' })
      await dialog.getByLabel('副本名称').waitFor()
      await dialog.getByRole('button', { name: /取\s*消/ }).click()
      await dialog.waitFor({ state: 'hidden' })
      assert.deepEqual(await snapshots(), old)
      await start.click()
      await dialog.getByLabel('副本名称').fill('晨光版')
      await dialog.getByLabel('沿用原方案剧本和拍摄范围').check()
      for (const name of ['创作要求', '导演阐述', '专业设计', '制作对象及适用形象']) {
        await dialog.getByLabel(name).check()
      }
      await dialog.getByLabel('全部制作对象').check()
      await button(page, '核对造型与引用').click()
      const response = page.waitForResponse(r => r.url().endsWith('/copies'))
      await button(page, '创建副本').click()
      const copied = await response
      assert.ok(copied.ok(), await copied.text())
      await page.waitForFunction(() => document.querySelector('input[value="晨光版"]'))
      const source = old.find(row => row.name === '沿用旧稿')
      const target = (await snapshots()).find(row => row.name === '晨光版')
      const [first, second] = before.structured_script.scenes
      assert.deepEqual(target.direction.shared, [{ targets: [first.id, second.id], text: '窄景深' }])
      assert.deepEqual(target.direction.decisions, source.direction.decisions)
      assert.equal(target.direction.statement, '保留夜色')
      for (const key of ['structured_script', 'requirements', 'shooting_order', 'production_objects', 'shared_looks', 'object_designs']) {
        assert.deepEqual(target[key], source[key])
      }
      const sourceUrl = plans + '/' + source.id
      const targetUrl = plans + '/' + target.id
      const copies = sourceUrl + '/copies'
      const data = copied.request().postDataJSON()
      assert.equal((await send(copies, data)).id, target.id)
      assert.equal((await page.request.post(copies, { data: { ...data, designs: false } })).status(), 409)
      const controls = api + '/test/runtime-controls'
      await send(controls, { unavailable_media_key: 'files/' + target.object_designs[0].reference_file_id + '.png' })
      assert.equal((await page.request.post(copies, { data: { ...data, target_id: crypto.randomUUID() } })).status(), 409)
      const extra = await send(copies, { ...data, target_id: crypto.randomUUID(), requirements: false,
        designs: false, objects: false, name: '仅阐述' })
      await send(controls, { unavailable_media_key: '' })
      assert.equal(extra.direction.statement, '保留夜色')
      assert.deepEqual(extra.direction.decisions, {})
      assert.equal(extra.requirements.creative_direction, null)
      assert.equal(extra.shared_looks, null)
      assert.equal((await snapshots()).length, 4)
      const file = project.split('/projects/')[0] + '/files/' + target.object_designs[0].reference_file_id
      assert.deepEqual((await send(file)).plan_locations.map(row => row.plan_id).sort(), [source.id, target.id].sort())
      await button(page, '返回画布列表').click()
      const modify = async (url, patch) => {
        const edit_token = crypto.randomUUID()
        assert.ok((await send(url + '/editor', { edit_token, action: 'open' })).writable)
        const { revision, name, basis_version } = await send(url)
        const result = await send(url, { edit_token, revision, name, basis_version, ...patch }, 'PUT')
        await send(url + '/editor', { edit_token, action: 'release' })
        return result
      }
      const checks = mysqlReplay && await import('./shootingReplay.mysql.mjs')
      if (checks) {
        await checks.verifyCopy({ page, device, send, plans, copies, data, file, source, target })
      }
      if (discard) {
        const query = '?project_id=canvas-project'
        const direct = await send(path + '/canvases' + query + '&request_id=' + crypto.randomUUID(), {})
        const canvas = api + '/api/v1/studio/generation-canvases/' + direct.id + query
        const canvasBefore = (await send(canvas)).document
        const original = await send(sourceUrl + '/discard-preview')
        await send(controls, { subject: ['default', 'admin'], denied_actions: ['delete'] })
        assert.equal((await page.request.delete(sourceUrl + '?token=' + original.token)).status(), 403)
        await send(controls, { subject: ['default', 'admin'] })
        const chapterPreview = await send(path + '/deletion-preview')
        assert.equal(chapterPreview.plans.length, 4)
        assert.equal((await page.request.delete(path)).status(), 409)
        const startDiscard = button(page, '放弃方案 沿用旧稿')
        await startDiscard.click({ timeout: 4000 })
        const preview = page.getByRole('dialog', { name: '放弃拍摄方案' })
        await preview.getByText(/晨光版/).waitFor({ timeout: 3000 })
        await preview.getByRole('button', { name: /取\s*消/ }).click()
        await preview.waitFor({ state: 'hidden' })
        assert.deepEqual(await send(sourceUrl), source)
        const edit_token = crypto.randomUUID()
        assert.ok((await send(sourceUrl + '/editor', { edit_token, action: 'open' })).writable)
        const reject = async token => assert.equal((await page.request.delete(sourceUrl + '?token=' + token)).status(), 409)
        const editing = await send(sourceUrl + '/discard-preview')
        assert.notEqual(editing.plan.editor, null)
        await reject(editing.token)
        await send(controls, { report_mode: 'hold-direction' })
        const job = await send(sourceUrl + '/direction-tasks', { request_id: crypto.randomUUID(), edit_token,
          target: first.id, revision: source.revision, redo: true })
        await send(sourceUrl + '/editor', { edit_token, action: 'release' })
        for (let i = 0; i < 100 && !(await send(controls)).direction_calls?.length; i++) await delay(100)
        const running = await send(sourceUrl + '/discard-preview')
        assert.equal(running.plan.tasks[0].id, job.task_id)
        assert.equal(running.plan.tasks[0].status, 'running')
        await reject(running.token)
        await startDiscard.click()
        await preview.getByText(/生成导演决定/).waitFor({ timeout: 3000 })
        assert.ok(await button(page, '确认放弃方案').isDisabled())
        await page.keyboard.press('Escape')
        await preview.waitFor({ state: 'hidden' })
        await startDiscard.waitFor({ state: 'visible', timeout: 3000 })
        await send(controls, { report_mode: 'done' })
        const taskUrl = api + '/api/v1/film/tasks/' + job.task_id + '/result'
        for (let i = 0; i < 100 && ['running', 'queued'].includes((await send(taskUrl)).status); i++) await delay(100)
        assert.equal((await send(taskUrl)).status, 'succeeded')
        await reject(original.token)
        const settled = await send(controls)
        if (checks) await checks.rejectDiscard({ page, send, sourceUrl, source, taskUrl })
        const release = checks && await checks.delayReceipt(device, taskUrl)
        await page.setViewportSize({ width: 375, height: 768 })
        await page.goto(listUrl)
        await startDiscard.click()
        await preview.getByText(/晨光版/).waitFor()
        assert.ok(await preview.evaluate(el => el.scrollWidth <= el.clientWidth))
        await button(page, '确认放弃方案').click()
        await startDiscard.waitFor({ state: 'hidden', timeout: 4000 })
        if (checks) {
          assert.equal((await page.request.get(sourceUrl)).status(), 404)
          await checks.verifyLate({ page, late: await release(), job, source, sourceUrl, first, edit_token, send, controls })
        }
        const reader = await device()
        const read = storyboardRequests(reader, controls).send
        assert.equal((await reader.request.get(sourceUrl)).status(), 404)
        assert.deepEqual(await read(targetUrl), target)
        assert.deepEqual((await read(file)).plan_locations.map(row => row.plan_id), [target.id])
        await reader.close()
        assert.equal((await page.request.delete(file + '?project_id=canvas-project')).status(), 409)
        assert.deepEqual(await tasks(), originalTasks)
        assert.deepEqual((await send(api + '/test/runtime-controls')).media_calls, [])
        assert.deepEqual((await send(canvas)).document, canvasBefore)
        const chapter = await send(path)
        assert.equal(chapter.has_shooting_plan, true)
        assert.equal(chapter.undelivered_count, 3)
        const remove = token => page.request.post(path + '/deletion', { data: { token, settings: [] } })
        assert.equal((await remove(chapterPreview.token)).status(), 409)
        const remaining = await send(path + '/deletion-preview')
        assert.deepEqual(remaining.plans.map(row => row.id), (await snapshots()).map(row => row.id).sort())
        const deleted = await remove(remaining.token)
        assert.ok(deleted.ok(), await deleted.text())
        assert.equal((await page.request.get(targetUrl)).status(), 404)
        assert.deepEqual((await send(file)).plan_locations, [])
        const afterDiscard = await send(controls)
        for (const key of ['analysis_calls', 'direction_calls', 'media_calls', 'video_posts']) assert.deepEqual(afterDiscard[key], settled[key])
        console.log('discard requests', settled.analysis_calls.length, settled.direction_calls.length, settled.media_calls.length)
        console.log('discard', source.chapter_id, source.id, target.id, direct.id, job.task_id)
        return
      }
      const { choice, ...design } = source.object_designs[0]
      await modify(sourceUrl, { object_design: { ...design, reference_file_id: null, reference_note: '' } })
      assert.deepEqual((await send(file)).plan_locations.map(row => row.plan_id), [target.id])
      assert.equal((await page.request.delete(file + '?project_id=canvas-project')).status(), 409)
      const changed = text => ({ direction: { shared: [{ targets: [first.id, second.id], text }],
        decisions: { [first.id]: text + '例外' } } })
      const modified = await modify(sourceUrl, changed('来源'))
      assert.deepEqual(await send(targetUrl), target)
      const renamed = await modify(targetUrl, { ...changed('晨雾'), name: '晨雾版' })
      assert.deepEqual(await send(copies, data), renamed)
      assert.equal((await page.request.post(copies, { data: { ...data, target_id: crypto.randomUUID() } })).status(), 409)
      const fresh = await device({ viewport: { width: 375, height: 768 } })
      await fresh.goto(listUrl)
      const again = storyboardRequests(fresh, api + '/test/runtime-controls').send
      assert.deepEqual(await again(sourceUrl), modified)
      assert.deepEqual(await again(targetUrl), renamed)
      await button(fresh, '复制方案 晨雾版').click()
      await fresh.getByLabel('副本名称').waitFor()
      assert.ok(await fresh.getByRole('dialog', { name: '复制拍摄方案' }).evaluate(el => el.scrollWidth <= el.clientWidth))
      await fresh.keyboard.press('Escape')
      await fresh.getByLabel('副本名称').waitFor({ state: 'hidden' })
      assert.deepEqual(await tasks(), originalTasks)
      assert.deepEqual((await send(api + '/test/runtime-controls')).media_calls, [])
      console.log('copy', source.id, target.id, extra.id)
      return
    }
    assert.equal(old.length, 2)
    await page.goto(listUrl.split('&canvases=')[0] + '&edit=' + before.id + '&panel=script')
    await value(page, '动作').first().fill('灯亮。')
    await button(page, '上移本场').last().click()
    await page.getByRole('combobox', { name: '对应对象' }).first().selectOption({ label: '江涛 · 人工创作' })
    await button(page, '从本项另起一场').first().click()
    await button(page, '与下一场合并').last().click()
    await button(page, '插入空场').click()
    await button(page, '添加对白').last().click()
    await value(page, '对白').last().fill('别开灯。')
    const savedScript = page.waitForResponse(r => r.url().endsWith('/chapters/' + before.id) && r.request().method() === 'PATCH')
    await button(page, '保存').click()
    assert.ok((await savedScript).ok())
    let adopted = await send(path)
    if (sync) {
      await page.goto(listUrl)
      await button(page, '沿用旧稿').click()
      await page.getByText('核对剧本差异', { exact: true }).click()
      await button(page, '预览同步').click()
      await page.getByRole('dialog', { name: '同步正式剧本' }).waitFor()
      const { identity_basis, source_text, origin, ...draft } = adopted.structured_script
      await send(path, { expected_basis_version: adopted.basis_version, structured_script: { ...draft, notes: '雨夜改稿' } }, 'PATCH')
      adopted = await send(path)
      assert.equal(adopted.structured_script.notes, '雨夜改稿')
    }
    await send(path, { expected_basis_version: adopted.basis_version, raw_text: '黑场。远处传来脚步声。' }, 'PATCH')
    const current = await send(path)
    assert.deepEqual(current.structured_script, adopted.structured_script)
    if (newScript) {
      const source = old.find(row => row.name === '沿用旧稿')
      const dialog = page.getByRole('dialog', { name: '复制拍摄方案' })
      await page.goto(listUrl)
      await button(page, '复制方案 沿用旧稿').click()
      await page.setViewportSize({ width: 375, height: 812 })
      await dialog.getByLabel('改用当前正式剧本另建').check({ timeout: 4000 })
      await dialog.locator('summary').click()
      assert.ok(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth))
      assert.match(await dialog.locator('summary').innerText(), new RegExp(current.basis_version.slice(0, 8)))
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      assert.deepEqual(await snapshots(), old)
      await page.setViewportSize({ width: 1280, height: 812 })
      await button(page, '复制方案 沿用旧稿').click()
      await dialog.getByLabel('改用当前正式剧本另建').check()
      await dialog.getByLabel('副本名称').fill('亮灯版')
      for (const name of ['创作要求', '导演阐述', '专业设计', '制作对象及适用形象']) {
        await dialog.getByLabel(name).check()
      }
      await dialog.getByLabel('全部制作对象').check()
      await button(page, '核对造型与引用').click()
      const response = page.waitForResponse(r => r.url().endsWith('/copies'))
      await button(page, '创建副本').click()
      const copied = await response
      assert.ok(copied.ok(), await copied.text())
      await field(page).waitFor()
      assert.equal(await field(page).inputValue(), '亮灯版')
      assert.match(await page.getByRole('dialog', { name: '拍摄准备' }).innerText(), /正在编辑拍摄方案，保存不会改动当前画布设计/)
      const target = (await snapshots()).find(row => row.name === '亮灯版')
      assert.deepEqual(target.structured_script, current.structured_script)
      assert.equal(target.basis_version, current.basis_version)
      assert.deepEqual(target.shooting_order, source.shooting_order.filter(id => current.structured_script.scenes.some(row => row.id === id)))
      assert.deepEqual(target.requirements, source.requirements)
      assert.equal(target.direction.statement, '保留夜色')
      assert.deepEqual(target.direction.art, source.direction.art)
      assert.deepEqual(target.direction.decisions, {})
      assert.deepEqual(target.shared_looks ?? [], [])
      assert.equal(target.production_objects.find(row => row.name === '江涛').uses[0].position, '')
      assert.deepEqual(target.sync_reviews, [])
      const copies = plans + '/' + source.id + '/copies'
      const data = copied.request().postDataJSON()
      assert.equal((await send(copies, data)).id, target.id)
      assert.equal((await page.request.post(copies, { data: { ...data, target_id: crypto.randomUUID(), chapter_version: before.basis_version } })).status(), 409)
      const fresh = await device()
      await fresh.goto(listUrl)
      const again = storyboardRequests(fresh, api + '/test/runtime-controls').send
      for (const prior of [...old, target]) assert.deepEqual(await again(plans + '/' + prior.id), prior)
      assert.equal((await snapshots()).length, 3)
      assert.deepEqual(await tasks(), originalTasks)
      assert.deepEqual((await send(api + '/test/runtime-controls')).media_calls, [])
      console.log('new script', source.id, target.id)
      return
    }
    if (sync) {
      await button(page, '确认整套同步').click({ timeout: 3000 })
      await page.getByText(/正式章节已更新/).first().waitFor()
      await button(page, '取消同步').click()
      await button(page, '返回画布列表').click()
      assert.deepEqual(await snapshots(), old)
      if (mysqlEdit) {
        const { verifyStalePreview } = await import('./shootingEdits.mysql.mjs')
        const index = old.findIndex(row => row.name === '沿用旧稿')
        old[index] = await verifyStalePreview({ page, device, plans, send, prior: old[index], current })
      }
    }
    await page.goto(listUrl)
    for (const width of [1280, 375]) {
      await page.setViewportSize({ width, height: 812 })
      await button(page, '沿用旧稿').click()
      await page.getByText('核对剧本差异', { exact: true }).click({ timeout: 4000 })
      const diff = page.getByRole('region', { name: '剧本变化' })
      const summary = await diff.innerText()
      for (const word of ['已确认空清单', '灯灭。', '灯亮。', '新增场次', '移除场次', '阿旧', '江涛', '拆场', '合场', '别开灯。']) {
        assert.ok(summary.includes(word), word)
      }
      assert.ok(!summary.includes('脚步声'))
      await page.getByText(/当前原文已变化，可继续使用/).waitFor()
      await field(page).click()
      assert.ok(await field(page).isEditable())
      if (sync) {
        await button(page, '预览同步').click({ timeout: 3000 })
        const review = page.getByRole('dialog', { name: '同步正式剧本' })
        assert.match(await review.innerText({ timeout: 3000 }), /拍摄范围/)
        await button(page, '取消同步').click()
      }
      await page.getByText('核对剧本差异', { exact: true }).click()
      await button(page, '返回画布列表').click()
    }
    assert.deepEqual((await send(api + '/test/runtime-controls')).media_calls, [])
    assert.deepEqual(await snapshots(), old)
    if (sync) {
      await button(page, '沿用旧稿').click()
      await page.getByText('核对剧本差异', { exact: true }).click()
      await button(page, '预览同步').click()
      const dialog = page.getByRole('dialog', { name: '同步正式剧本' })
      await dialog.waitFor()
      for (const text of ['阿旧', '江涛', '灰衣白帽', '门口', '明确揭示来人', '仅此一次', '窄景深', '后场状态']) {
        assert.ok((await dialog.innerText()).includes(text), text)
      }
      const prior = old.find(row => row.name === '沿用旧稿')
      const body = { confirm: true, edit_token: editToken, chapter_version: current.basis_version,
        revision: prior.revision, basis_version: prior.basis_version }
      for (const patch of [{ edit_token: crypto.randomUUID() }, { revision: prior.revision - 1 }]) {
        assert.equal((await page.request.post(plans + '/' + prior.id + '/sync', { data: { ...body, ...patch } })).status(), 409)
      }
      assert.deepEqual(await snapshots(), old)
      await button(page, '确认整套同步').click()
      await dialog.waitFor({ state: 'hidden' })
      const fresh = await device()
      await fresh.goto(listUrl)
      await button(fresh, '沿用旧稿').click()
      await fresh.getByText(/灯灭后切黑/).first().waitFor()
      const again = storyboardRequests(fresh, api + '/test/runtime-controls').send
      for (const prior of old) {
        const result = await again(plans + '/' + prior.id)
        if (mysqlEdit) assert.deepEqual(await send(plans + '/' + prior.id), result)
        if (prior.name === '对照方案') assert.deepEqual(result, prior)
        else {
          assert.deepEqual(result.structured_script, current.structured_script)
          assert.equal(result.basis_version, current.basis_version)
          assert.equal(result.revision, prior.revision + 1)
          if (mysqlEdit) assert.equal(result.requirements.creative_direction, '接管后续写')
          assert.equal(result.direction.statement, '保留夜色')
          assert.deepEqual(result.direction.art, prior.direction.art)
          assert.deepEqual(result.direction.decisions, {})
          assert.deepEqual(result.shared_looks ?? [], [])
          assert.equal(result.production_objects.find(row => row.name === '江涛').uses[0].position, '')
          assert.ok(JSON.stringify(result.sync_reviews).includes('灰衣白帽'))
          assert.ok(JSON.stringify(result.sync_reviews).includes('灯灭后切黑'))
          assert.deepEqual(result.shooting_order, prior.shooting_order.filter(id => current.structured_script.scenes.some(row => row.id === id)))
        }
      }
      assert.deepEqual((await send(api + '/test/runtime-controls')).media_calls, [])
    }
    assert.deepEqual(await send(path), current)
    assert.deepEqual(await tasks(), originalTasks)
    return
  }
  if (timing) {
    await value(page, '风格参考').fill('雨夜霓虹', { timeout: 2500 })
    await value(page, '画幅比例').fill('16:9')
    await saved(page)
    const active = plans + '/' + (await send(plans))[0].id
    assert.equal((await send(active)).requirements.target_video_model, '')
    await value(page, '目标视频模型').fill('备选 A')
    await value(page, '摄影要求').fill('逆光')
    const scope = page.getByRole('combobox', { name: '时长范围' })
    const seconds = name => page.getByRole('spinbutton', { name })
    await seconds('目标秒数').fill('10')
    await value(page, '节奏倾向').fill('先缓后急')
    const [scene] = before.structured_script.scenes
    await scope.selectOption(scene.id)
    await seconds('目标秒数').fill('4')
    await scope.selectOption(scene.items[1].id)
    await seconds('硬性秒数').fill('2.5')
    await saved(page)
    await button(page, '返回画布列表').click()
    await page.setViewportSize({ width: 375, height: 812 })
    await button(page, initial).click()
    await page.getByText(/第 1 场.*灯灭。.*6 秒.*4 秒/).first().waitFor()
    assert.equal(await seconds('目标秒数').inputValue(), '10')
    assert.equal(await value(page, '节奏倾向').inputValue(), '先缓后急')
    await scope.selectOption(scene.id)
    assert.equal(await seconds('目标秒数').inputValue(), '4')
    await scope.selectOption(scene.items[1].id)
    assert.equal(await seconds('硬性秒数').inputValue(), '2.5')
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375)
    const plan = await send(active)
    assert.deepEqual(plan.structured_script, before.structured_script)
    assert.deepEqual((await send(path)).structured_script, before.structured_script)
    assert.equal(plan.requirements.video_ratio, '16:9')
    assert.equal(plan.requirements.style_reference, '雨夜霓虹')
    assert.equal(plan.requirements.target_video_model, '备选 A')
    assert.equal(plan.requirements.cinematography_requirements, '逆光')
    for (const timings of [{ unknown: { exact: 2 } }, { '': { target: -1 } }]) {
      const data = { edit_token: editToken, name: plan.name, revision: plan.revision, basis_version: plan.basis_version, requirements: { timings } }
      assert.equal((await page.request.put(active, { data })).status(), 422)
    }
    assert.deepEqual(await send(active), plan)
    assert.deepEqual(await tasks(), originalTasks)
    assert.deepEqual((await send(api + '/test/runtime-controls')).media_calls, [])
    await scope.selectOption(scene.id)
    await seconds('目标秒数').fill('9')
    await saved(page)
    assert.equal(await page.getByText('时长冲突', { exact: true }).count(), 0)
    assert.deepEqual((await send(active)).structured_script, before.structured_script)
    console.log('timing', plan.id, plan.requirements)
    return
  }
  await send(project, { unify_style: false, creative_direction: '明快' }, 'PATCH')
  await check(page, '克制', '雨声', '', '动漫')
  let created
  await page.route('**/shooting-plans/*', async route => {
    if (route.request().method() !== 'PUT') return route.continue()
    created = route.request()
    const response = await route.fetch()
    assert.ok(response.ok(), await response.text())
    await route.abort()
  })
  await value(page, '声音要求').fill('')
  await saved(page)
  assert.equal((await send(plans + '/' + (await send(plans))[0].id)).requirements.sound_requirements, '')
  await page.unroute('**/shooting-plans/*')
  await value(page, '共同方向').fill('慢速')
  await value(page, '美术要求').fill('留白')
  await field(page).fill('夜色版')
  await saved(page)
  const first = (await send(plans))[0]
  assert.equal(first.name, '夜色版')
  const detail = plans + '/' + first.id
  assert.deepEqual((await send(detail)).structured_script, before.structured_script)
  assert.equal((await send(detail, created.postDataJSON(), 'PUT')).id, first.id)
  assert.equal((await send(plans)).length, 1)
  await button(page, '返回画布列表').click()
  await button(page, '新建拍摄方案').click()
  await check(page, '明快', '雨声', '', '')
  await button(page, '保存方案').click()
  await saved(page)
  assert.deepEqual((await send(plans)).map(p => p.name).sort(), [initial, '夜色版'].sort())
  if (takeover) {
    await button(page, '返回画布列表').click()
    await button(page, '夜色版').click()
    await button(page, '编辑导演决定').click()
    await value(page, '决定内容').fill('原窗口未采用')
    const original = await send(detail)
    const old = { edit_token: editToken, name: '迟到提交', revision: first.revision, basis_version: original.basis_version }
    await page.context().route('**/*', route =>
      route.request().url().startsWith(new URL(listUrl).origin + '/') ? route.continue() : route.abort())
    const popup = page.waitForEvent('popup')
    await page.evaluate(() => window.open('about:blank', '_blank') && true)
    const other = await popup
    await other.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
    other.setDefaultTimeout(8000)
    await other.setViewportSize({ width: 375, height: 812 })
    await other.goto(listUrl)
    const opened = other.waitForResponse(r => r.url().endsWith('/editor'))
    await button(other, '夜色版').click()
    const claim = button(other, '接管方案')
    await claim.waitFor({ timeout: 3000 })
    assert.ok(await field(other).isDisabled())
    const { data: owner } = await (await opened).json()
    assert.ok(owner.owner)
    assert.ok(!JSON.stringify(owner).includes(old.edit_token))
    const later = { action: 'takeover', expected: owner.version, edit_token: crypto.randomUUID() }
    const controls = api + '/test/runtime-controls'
    await send(controls, { subject: ['default', 'reader'] })
    assert.equal((await page.request.post(detail + '/editor', { data: later })).status(), 403)
    await send(controls, { subject: ['default', 'admin'] })
    await claim.click()
    await other.getByText('本窗口正在编辑').waitFor({ timeout: 3000 })
    assert.equal((await send(detail + '/editor', later)).writable, false)
    assert.equal((await page.request.put(detail, { data: old })).status(), 409)
    assert.equal((await page.request.post(detail + '/direction-tasks', {
      data: { edit_token: old.edit_token, revision: old.revision, request_id: crypto.randomUUID(), target: '' },
    })).status(), 409)
    assert.deepEqual(await send(detail), original)
    await page.getByText(/其他窗口正在编辑/).waitFor({ timeout: 8000 })
    assert.equal(await value(page, '决定内容').inputValue(), '原窗口未采用')
    assert.ok(await button(page, '保存并采用').isDisabled())
    await button(page, '核对并复制输入').click({ timeout: 2000 })
    assert.match(await value(page, '本窗口输入').inputValue(), /原窗口未采用/)
    await value(other, '决定内容').fill('新窗口暂存')
    await field(other).fill('已接管')
    await saved(other)
    assert.equal((await send(detail)).name, '已接管')
    await page.reload()
    await button(page, '已接管').click()
    await page.getByText(/其他窗口正在编辑/).waitFor()
    assert.ok(await field(page).isDisabled())
    await other.reload()
    await button(other, '已接管').click()
    await other.getByText('本窗口正在编辑').waitFor()
    assert.equal(await value(other, '决定内容').inputValue(), '新窗口暂存')
    const independent = (await send(plans)).find(row => row.id !== first.id)
    const independentUrl = plans + '/' + independent.id
    const editorUrl = independentUrl + '/editor'
    const token = crypto.randomUUID()
    assert.ok((await send(editorUrl, { action: 'open', edit_token: token })).writable)
    const save = { edit_token: token, name: '另案', basis_version: original.basis_version, revision: independent.revision }
    const written = await send(independentUrl, save, 'PUT')
    await delay(31000)
    const retry = { ...save, name: '过期重试', revision: written.revision }
    assert.equal((await page.request.put(independentUrl, { data: retry })).status(), 409)
    assert.equal((await send(editorUrl, { action: 'renew', edit_token: token })).writable, false)
    const freshToken = crypto.randomUUID()
    assert.ok((await send(editorUrl, { action: 'open', edit_token: freshToken })).writable)
    assert.equal((await page.request.put(independentUrl, { data: retry })).status(), 409)
    assert.equal((await send(independentUrl)).name, '另案')
    await field(other).fill('续期仍可写')
    await saved(other)
    assert.equal((await send(detail)).name, '续期仍可写')
    console.log('takeover', first.id, original.revision, (await send(detail)).revision, independent.id)
    assert.deepEqual(await tasks(), originalTasks)
    assert.deepEqual((await send(api + '/test/runtime-controls')).media_calls, [])
    return
  }
  if (recovery) {
    const statement = '让观众与角色同时发现真相。'
    await button(page, '返回画布列表').click()
    await button(page, '夜色版').click()
    const edit = () => button(page, '编辑导演决定').click()
    const text = value(page, '决定内容')
    await edit()
    await text.fill(statement)
    await button(page, '保存并采用').click()
    await page.getByText(statement, { exact: true }).waitFor()
    await edit()
    await text.fill('只保留室内声')
    await page.reload()
    await button(page, '夜色版').click()
    assert.equal(await text.inputValue({ timeout: 3000 }), '只保留室内声')
    await page.getByText(statement, { exact: true }).waitFor()
    assert.equal((await send(detail)).direction.statement, statement)
    const close = () => button(page, '返回画布列表').click()
    const reopen = () => button(page, '夜色版').click()
    const object = value(page, '制作对象名称')
    await object.fill('未添加的门铃')
    await close()
    await button(page, initial).click()
    assert.equal(await object.inputValue(), '')
    assert.equal(await text.count(), 0)
    await close()
    await reopen()
    assert.equal(await object.inputValue({ timeout: 3000 }), '未添加的门铃')
    assert.equal(await text.inputValue(), '只保留室内声')
    const session = await device({ viewport: { width: 375, height: 812 } })
    await session.goto(listUrl)
    await button(session, '夜色版').click()
    await session.getByText(statement, { exact: true }).waitFor()
    assert.equal(await value(session, '决定内容').count(), 0)
    assert.equal(await value(session, '制作对象名称').inputValue(), '')
    await close()
    await send(api + '/test/runtime-controls', { subject: ['default', 'reader'] })
    await page.reload()
    await reopen()
    await page.getByText(statement, { exact: true }).waitFor()
    assert.equal(await text.count(), 0)
    assert.equal(await object.inputValue(), '')
    await send(api + '/test/runtime-controls', { subject: ['default', 'admin'] })
    await page.reload()
    await reopen()
    assert.equal(await text.inputValue(), '只保留室内声')
    await object.fill('')
    const held = Promise.withResolvers()
    const release = Promise.withResolvers()
    await page.route('**/shooting-plans/*', async route => {
      if (route.request().method() !== 'PUT') return route.continue()
      const response = await route.fetch()
      held.resolve()
      await release.promise
      await route.fulfill({ response })
    })
    await button(page, '保存并采用').click()
    await held.promise
    try { await text.fill('保存中续写', { timeout: 3000 }) }
    finally { release.resolve() }
    await page.getByText('只保留室内声', { exact: true }).waitFor({ timeout: 4000 })
    assert.equal(await text.inputValue(), '保存中续写')
    assert.equal((await send(detail)).direction.statement, '只保留室内声')
    await page.unroute('**/shooting-plans/*')
    await text.fill(statement)
    await button(page, '保存并采用').click()
    await page.getByText(statement, { exact: true }).waitFor()
    const sound = value(page, '声音要求')
    await page.route('**/shooting-plans/*', route =>
      route.request().method() === 'PUT' ? route.abort() : route.continue())
    await sound.fill('试写的雨声')
    await page.getByRole('alert').filter({ hasText: /失败|请求|网络|Failed|fetch|abort/i }).waitFor({ timeout: 4500 })
    assert.equal((await send(detail)).requirements.sound_requirements, '')
    await page.unroute('**/shooting-plans/*')
    await close()
    await reopen()
    assert.equal(await sound.inputValue({ timeout: 3000 }), '试写的雨声')
    await page.getByText('本机暂存，核对后保存').waitFor({ timeout: 3000 })
    await button(page, '保存方案').click()
    await saved(page)
    assert.equal((await send(detail)).requirements.sound_requirements, '试写的雨声')
    const current = await send(detail)
    const latest = await send(detail, { edit_token: editToken, name: current.name, basis_version: current.basis_version, revision: current.revision,
      requirements: { ...current.requirements, sound_requirements: '另处已保存的风声' } }, 'PUT')
    const conflict = page.waitForResponse(response => response.request().method() === 'PUT' && response.status() === 409)
    await sound.fill('旧窗口草稿')
    await conflict
    await close()
    await reopen()
    assert.equal(await sound.inputValue(), '另处已保存的风声')
    await page.getByText('方案已在别处更新，展开复制旧输入').click({ timeout: 3000 })
    await page.getByText('声音要求 · 旧窗口草稿', { exact: true }).waitFor()
    await button(page, '放弃旧输入').click()
    await page.getByRole('dialog').last().getByRole('button', { name: '放弃修改', exact: true }).click({ timeout: 3000 })
    await page.getByRole('checkbox', { name: '本次工作第 1 场' }).check()
    await close()
    await reopen()
    await field(page).waitFor()
    assert.deepEqual(await send(detail), latest)
    await edit()
    await page.evaluate(() => {
      Storage.prototype.setItem = () => { throw new DOMException('Full', 'QuotaExceededError') }
    })
    await text.fill('无法恢复的文字')
    await page.getByText(/导演决定无法恢复/).waitFor({ timeout: 3000 })
    await close()
    await page.getByRole('dialog').last().getByRole('button', { name: '继续编辑', exact: true }).click({ timeout: 3000 })
    await button(page, '返回画布列表').and(page.locator(':focus')).waitFor({ timeout: 3000 })
    assert.equal(await text.inputValue(), '无法恢复的文字')

    await button(page, '取消编辑').click()
    await page.getByRole('dialog').last().getByRole('button', { name: '放弃修改并清除暂存', exact: true }).click({ timeout: 3000 })
    await close()
    const controls = await send(api + '/test/runtime-controls')
    assert.deepEqual(controls.media_calls, [])
    assert.equal(controls.direction_calls?.length ?? 0, 0)
    assert.deepEqual(await tasks(), originalTasks)
    console.log('recovery', first.id, (await send(detail)).revision)
    return
  }
  await field(page).fill('夜色版')
  await saved(page)
  await send(project, { creative_direction: '新方向' }, 'PATCH')
  const fresh = await device({ viewport: { width: 375, height: 812 } })
  await fresh.goto(listUrl)
  await button(fresh, '夜色版').nth(1).click()
  await fresh.getByRole('dialog', { name: '拍摄准备' }).getByText('灯灭。', { exact: true }).waitFor()
  await check(fresh, '慢速', '', '留白', '动漫')
  await field(fresh).fill('另一套')
  await saved(fresh)
  assert.deepEqual((await send(plans)).map(p => p.name).sort(), ['另一套', '夜色版'].sort())
  const ids = before.structured_script.scenes.map(scene => scene.id)
  const otherUrl = plans + '/' + (await send(plans)).find(p => p.name === '夜色版').id
  const otherPlan = await send(otherUrl)
  assert.deepEqual(otherPlan.shooting_order, ids)
  const beforeSelection = await send(detail)
  const selected = n => fresh.getByRole('checkbox', { name: '纳入第 ' + n + ' 场', exact: true })
  for (let n = 1; n <= 20; n++) assert.ok(await selected(n).isChecked({ timeout: 3000 }))
  const choose = (tab, range, n) => tab.getByRole('checkbox', { name: range + '第 ' + n + ' 场', exact: true })
  for (const n of [1, 3, 5, 8]) await choose(fresh, '本次工作', n).check({ timeout: 3000 })
  for (const n of [1, 3]) await choose(fresh, '拟交付', n).check()
  const review = fresh.getByRole('region', { name: '本次范围' })
  assert.match(await review.innerText(), /本次工作 · 1、3、5、8/)
  assert.match(await review.innerText(), /拟交付 · 1、3[^、]/)
  await fresh.getByText('灯亮 7', { exact: true }).click()
  assert.ok(!await choose(fresh, '本次工作', 7).isChecked())
  assert.ok(!await choose(fresh, '拟交付', 7).isChecked())
  assert.deepEqual((await send(detail)).shooting_order, ids)
  assert.deepEqual(await send(detail), beforeSelection)
  for (const n of ids.map((_, i) => i + 1).filter(n => ![1, 3, 5, 8].includes(n))) await selected(n).uncheck()
  const rank = n => fresh.getByRole('combobox', { name: '第 ' + n + ' 场拍摄顺序', exact: true })
  await rank(8).selectOption('1')
  await rank(5).selectOption('3')
  await saved(fresh)
  await button(fresh, '返回画布列表').click()
  const savedList = await send(plans)
  await page.goto(listUrl)
  await button(page, '夜色版').click()
  await check(page, '明快', '雨声', '', '')
  await button(page, '返回画布列表').click()
  await button(page, '另一套').click()
  await check(page, '慢速', '', '留白', '动漫')
  assert.equal((await send(project)).creative_direction, '新方向')
  const order = [8, 1, 5, 3]
  await page.getByText('8 → 1 → 5 → 3', { exact: true }).waitFor({ timeout: 4000 })
  assert.ok(!await choose(page, '本次工作', 1).isChecked())
  assert.ok(!await choose(page, '拟交付', 1).isChecked())
  await page.getByText('灯亮 7', { exact: true }).click()
  await button(page, '返回画布列表').click()
  assert.deepEqual(await send(plans), savedList)
  const active = plans + '/' + savedList.find(p => p.name === '另一套').id
  const current = await send(active)
  assert.deepEqual(current.shooting_order, order.map(n => ids[n - 1]))
  assert.deepEqual(current.structured_script, before.structured_script)
  assert.deepEqual((await send(path)).structured_script, before.structured_script)
  assert.deepEqual(await send(otherUrl), otherPlan)
  await button(page, '另一套').click()
  await page.getByText('本窗口正在编辑').waitFor()
  for (const shooting_order of [['unknown'], [ids[0], ids[0]]]) {
    const data = { edit_token: editToken, name: current.name, revision: current.revision, basis_version: current.basis_version, shooting_order }
    assert.equal((await page.request.put(active, { data })).status(), 422)
  }
  assert.deepEqual(await send(active), current)
  const local = '让观众先听见开关声。必须留白，避免提前露出灯。'
  await button(page, '编辑导演决定').click({ timeout: 3000 })
  const scope = page.getByRole('combobox', { name: '决定范围' })
  const item = before.structured_script.scenes[7].items[0].id
  if (reveal) {
    const region = tab => tab.getByRole('region', { name: '导演决定', exact: true })
    await scope.selectOption(item)
    await region(page).getByText('剧情揭示安排', { exact: true }).click({ timeout: 3000 })
    const edit = value(page, '决定内容')
    await edit.fill('明确揭示：父亲正脸')
    const save = button(page, '保存并采用')
    assert.ok(await save.isDisabled())
    assert.match(await region(page).innerText(), /林渡已认出父亲.*倒叙中不可露出父亲正脸/s)
    assert.match(await region(page).innerText(), /提前泄露/)
    assert.deepEqual(await send(active), current)
    await edit.fill('')
    const rows = [['暂不透露', '进门时父亲身份，观众晚于林渡'], ['允许暗示', '手表刻字'],
      ['明确揭示', '灯亮后背影点头，观众与林渡同时得知暗号'], ['主动保持开放', '父亲动机'], ['未决定', '结局'],
      ['人物认知', '林渡已认出父亲，观众先于守卫得知']]
    for (const [label, text] of rows) {
      await button(page, label).click()
      await page.keyboard.insertText(text)
    }
    const expected = rows.map(([label, text]) => label + '：' + text).join('\n')
    assert.equal(await edit.inputValue(), expected)
    const reviewed = page.getByRole('checkbox', { name: '已核对，符合剧本揭示限制' })
    await reviewed.check()
    assert.ok(await save.isEnabled())
    await edit.fill(expected + '，再核对')
    assert.ok(!await reviewed.isChecked() && await save.isDisabled())
    await edit.fill(expected)
    await reviewed.check()
    await save.click()
    await button(page, '编辑导演决定').waitFor()
    await page.getByRole('combobox', { name: '第 8 场拍摄顺序', exact: true }).selectOption('2')
    await saved(page)
    await button(page, '返回画布列表').click()
    await fresh.goto(listUrl)
    await button(fresh, '另一套').click()
    await region(fresh).getByText(expected, { exact: true }).waitFor()
    const plan = await send(active)
    assert.equal(plan.shooting_order[1], ids[7])
    assert.deepEqual(plan.direction.decisions, { [item]: expected })
    assert.deepEqual(plan.structured_script, before.structured_script)
    assert.deepEqual(await send(otherUrl), otherPlan)
    assert.deepEqual(await tasks(), originalTasks)
    const controls = await send(api + '/test/runtime-controls')
    assert.equal(controls.direction_calls?.length ?? 0, 0)
    assert.equal(controls.media_calls?.length ?? 0, 0)
    console.log('reveal', plan.id, plan.revision, await region(fresh).innerText())
    return
  }
  if (beats) {
    const region = tab => tab.getByRole('region', { name: '导演决定', exact: true })
    const record = async (target, rows) => {
      await scope.selectOption(target)
      await region(page).getByText('灯亮时只用林渡第一人称。', { exact: true }).waitFor({ timeout: 3000 })
      await region(page).getByText('目标、视点与节拍', { exact: true }).click()
      assert.match(await region(page).innerText(), /单镜.*分镜/)
      for (const [label, text] of rows) {
        await button(page, label).click()
        await page.keyboard.insertText(text)
      }
      const expected = rows.map(([label, text]) => label + '：' + text).join('\n')
      assert.equal(await value(page, '决定内容').inputValue(), expected)
      await button(page, '保存并采用').click()
      await button(page, '编辑导演决定').waitFor()
      return expected
    }
    const scene = await record(ids[7], [
      ['观众目标', '交代工厂停产'], ['观众目标', '让观众察觉仍有人'], ['人物行动目标', '林渡想找到电闸'],
      ['叙事跟随', '门外的守卫'], ['摄影机位置与方向', '走廊远端望向林渡'],
    ])
    await button(page, '编辑导演决定').click()
    const turn = await record(item, [
      ['叙事跟随', '切至林渡'], ['人物主观所见', '林渡第一人称看见灯亮'], ['获知先后', '观众先于林渡察觉有人'],
      ['戏剧节拍', '灯亮，停顿后加快'], ['人物情绪', '林渡松了口气'], ['观众情绪', '安心转为警觉'],
    ])
    await button(page, '返回画布列表').click()
    await fresh.goto(listUrl)
    await button(fresh, '另一套').click()
    await region(fresh).getByText(turn, { exact: true }).waitFor()
    const read = await region(fresh).innerText()
    assert.ok(read.includes(scene) && read.includes('第 8 场 · 1 · 灯亮 8') && read.includes(turn))
    const savedPlan = await send(active)
    assert.deepEqual(savedPlan.direction, { statement: '', decisions: { [ids[7]]: scene, [item]: turn } })
    assert.deepEqual(savedPlan.structured_script, before.structured_script)
    assert.deepEqual(await send(otherUrl), otherPlan)
    assert.deepEqual(await tasks(), originalTasks)
    const controls = await send(api + '/test/runtime-controls')
    assert.equal(controls.direction_calls?.length ?? 0, 0)
    assert.equal(controls.media_calls?.length ?? 0, 0)
    console.log('beats', savedPlan.id, savedPlan.revision, read)
    return
  }
  await scope.selectOption({ label: '第 8 场 · 1 · 灯亮 8' })
  await page.getByRole('textbox', { name: '决定内容' }).fill(local)
  await button(page, '保存并采用').click()
  await page.getByText('已采用 · 局部决定', { exact: false }).waitFor({ timeout: 4000 })
  const adopted = await send(active)
  assert.deepEqual(adopted.direction, { statement: '', decisions: { [item]: local } })
  await button(page, '返回画布列表').click()
  await fresh.goto(listUrl)
  await button(fresh, '另一套').click()
  await fresh.getByText(local, { exact: true }).waitFor({ timeout: 4000 })
  const statement = '全片让观众与屋里的人同时发现真相。'
  const edit = () => button(fresh, '编辑导演决定').click()
  const text = fresh.getByRole('textbox', { name: '决定内容' })
  await edit()
  await text.fill(statement)
  await button(fresh, '保存并采用').click()
  await fresh.getByText('已采用 · 导演阐述', { exact: true }).waitFor({ timeout: 4000 })
  await edit()
  assert.equal(await text.inputValue(), statement)
  await text.fill('不应保存的修改')
  await field(fresh).fill('保留原决定')
  await saved(fresh)
  await button(fresh, '取消编辑').click()
  await fresh.getByRole('dialog').last().getByRole('button', { name: '放弃修改并清除暂存', exact: true }).click({ timeout: 3000 })
  await button(fresh, '返回画布列表').click()
  await page.goto(listUrl)
  await button(page, '保留原决定').click()
  const dialog = page.getByRole('dialog', { name: '拍摄准备' })
  await dialog.getByText(statement, { exact: true }).waitFor({ timeout: 4000 })
  for (const label of ['已采用 · 导演阐述', '已采用 · 局部决定', local, '拍摄要求 · 不可露出窗外。']) {
    assert.ok((await dialog.innerText()).includes(label))
  }
  const final = await send(active)
  assert.deepEqual(final.direction, { statement, decisions: { [item]: local } })
  assert.deepEqual(final.structured_script, before.structured_script)
  assert.deepEqual(final.requirements, current.requirements)
  const stale = { edit_token: editToken, name: final.name, revision: final.revision - 1, basis_version: final.basis_version,
    requirements: { ...final.requirements, sound_requirements: '旧窗口的雨声' } }
  assert.equal((await page.request.put(active, { data: stale })).status(), 409)
  assert.deepEqual((await send(path)).structured_script, before.structured_script)
  assert.deepEqual(await send(otherUrl), otherPlan)
  for (const decisions of [{ missing: local }, { [item]: '  ' }]) {
    const data = { edit_token: editToken, name: final.name, revision: final.revision, basis_version: final.basis_version, direction: { decisions } }
    assert.equal((await page.request.put(active, { data })).status(), 422)
  }
  assert.deepEqual(await send(active), final)
  if (shared) {
    const settings = await send(project)
    const editScene = async index => {
      await button(page, '编辑导演决定').click()
      await scope.selectOption(ids[index - 1])
    }
    const write = async value => {
      await page.getByRole('textbox', { name: '决定内容' }).fill(value)
      await button(page, '保存并采用').click()
      await button(page, '编辑导演决定').waitFor()
      return (await send(active)).direction
    }
    await editScene(1)
    for (const n of [3, 5]) await page.getByRole('checkbox', { name: '共用至第 ' + n + ' 场', exact: true }).check({ timeout: 3000 })
    const common = await write('只用窗外冷光')
    assert.deepEqual(common.shared, [{ targets: [ids[0], ids[2], ids[4]], text: '只用窗外冷光' }])
    assert.deepEqual(common.decisions, final.direction.decisions)
    await editScene(3)
    await page.getByRole('textbox', { name: '例外原因' }).fill('梦境')
    const special = await write('改用暖光')
    assert.equal(special.decisions[ids[2]], '改用暖光')
    const art = async (n, label = '窗框留白 ') => {
      await button(page, '编辑美术与环境').click()
      await page.getByRole('combobox', { name: '美术场次' }).selectOption(ids[n - 1])
      await page.getByRole('textbox', { name: '本场美术决定' }).fill(label + n)
      await button(page, '采用美术决定').click()
      await button(page, '编辑美术与环境').waitFor()
    }
    await art(1)
    await art(3)
    await editScene(1)
    await button(page, '修改共同设计').click()
    const preview = page.getByRole('region', { name: '共同设计影响' })
    assert.match(await preview.innerText({ timeout: 2000 }), /第 1 场.*窗框留白 1/)
    assert.match(await preview.innerText(), /第 3 场.*保留例外.*改用暖光/)
    const revised = await write('只用月光')
    const impact = await send(active)
    assert.deepEqual(impact.design_reviews, { art: { [ids[0]]: ['direction'] } })
    const reviews = page.getByRole('region', { name: '需复查' })
    assert.match(await reviews.innerText(), /第 1 场.*美术与环境.*导演决定/)
    assert.doesNotMatch(await reviews.innerText(), /第 3 场/)
    const revise = async text => {
      await editScene(1)
      await button(page, '修改共同设计').click()
      await write(text)
    }
    await value(page, '美术要求').fill('不留白')
    await saved(page)
    await revise('只用窗外冷光')
    assert.deepEqual((await send(active)).design_reviews, { art: { [ids[0]]: ['requirements'], [ids[2]]: ['requirements'] } })
    await value(page, '美术要求').fill('留白')
    await saved(page)
    assert.deepEqual((await send(active)).design_reviews, {})
    assert.equal(await reviews.count(), 0)
    await button(page, '编辑摄影方向').click()
    await page.getByRole('combobox', { name: '摄影场次' }).selectOption(ids[0])
    await value(page, '本场摄影方向').fill('窗口中景')
    await button(page, '采用摄影方向').click()
    await button(page, '编辑摄影方向').waitFor()
    await value(page, '美术要求').fill('不留白')
    await saved(page)
    assert.equal((await send(active)).design_reviews.camera, undefined)
    await art(1, '不留白 ')
    assert.deepEqual((await send(active)).design_reviews.camera, { [ids[0]]: ['art'] })
    await value(page, '美术要求').fill('留白')
    await saved(page)
    await art(1)
    assert.deepEqual((await send(active)).design_reviews, {})
    await field(page).fill('改名不改设计')
    await saved(page)
    await page.getByRole('combobox', { name: '第 1 场拍摄顺序', exact: true }).selectOption('1')
    await saved(page)
    assert.deepEqual((await send(active)).design_reviews, {})
    await field(page).fill('保留原决定')
    await saved(page)
    await revise('只用月光')
    assert.equal(revised.shared[0].text, '只用月光')
    assert.equal(revised.decisions[ids[2]], '改用暖光')
    await button(page, '返回画布列表').click()
    await fresh.goto(listUrl)
    await button(fresh, '保留原决定').click()
    await fresh.getByText('改用暖光', { exact: true }).waitFor()
    assert.equal(await fresh.getByText('只用月光', { exact: true }).count(), 2)
    await fresh.getByText('例外原因 · 梦境', { exact: true }).waitFor()
    await button(fresh, '编辑导演决定').click()
    await fresh.getByRole('combobox', { name: '决定范围' }).selectOption(ids[2])
    await fresh.getByText('本窗口正在编辑').waitFor()
    const undo = fresh.waitForRequest(request => request.url().endsWith('/shooting-plans/' + final.id) && request.method() === 'PUT')
    await button(fresh, '撤销例外').click()
    const token = (await undo).postDataJSON().edit_token
    await button(fresh, '编辑导演决定').waitFor()
    assert.equal(await fresh.getByText('只用月光', { exact: true }).count(), 3)
    const restored = await send(active)
    for (const invalid of [
      { shared: [{ targets: [ids[0], ids[0]], text: '重复' }] },
      { shared: [{ targets: [ids[0], 'missing'], text: '越界' }] },
      { shared: [{ targets: [ids[0], ids[2]], text: '  ' }] },
      { reasons: { [ids[2]]: '已撤销' } },
    ]) {
      const data = { edit_token: token, name: restored.name, revision: restored.revision, basis_version: restored.basis_version,
        direction: { ...restored.direction, ...invalid } }
      assert.equal((await fresh.request.put(active, { data })).status(), 422)
    }
    assert.deepEqual(await send(active), restored)
    assert.deepEqual(restored.direction.decisions, final.direction.decisions)
    assert.equal(restored.direction.statement, statement)
    assert.deepEqual(await send(project), settings)
    assert.deepEqual(await send(otherUrl), otherPlan)
    assert.deepEqual(await tasks(), originalTasks)
    const controls = await send(api + '/test/runtime-controls')
    assert.equal(controls.direction_calls?.length ?? 0, 0)
    assert.equal(controls.media_calls?.length ?? 0, 0)
    const query = '?project_id=canvas-project'
    const direct = await send(path + '/canvases' + query + '&request_id=' + crypto.randomUUID(), {})
    const canvas = api + '/api/v1/studio/generation-canvases/' + direct.id + query
    const canvasBefore = (await send(canvas)).document
    const selected = fresh.getByRole('checkbox', { name: '纳入第 1 场', exact: true })
    const remove = fresh.getByRole('dialog', { name: '移出第 1 场' })
    await selected.click()
    assert.match(await remove.innerText({ timeout: 3000 }), /共同设计.*只用月光/)
    assert.match(await remove.innerText(), /窗框留白 1/)
    await remove.getByRole('button', { name: /取\s*消/ }).click()
    assert.deepEqual(await send(active), restored)
    await fresh.setViewportSize({ width: 375, height: 768 })
    await selected.click()
    await button(remove, '移出并保留成果').click()
    await saved(fresh)
    const reduced = await send(active)
    assert.deepEqual(reduced.shooting_order, restored.shooting_order.filter(id => id !== ids[0]))
    assert.deepEqual(reduced.direction, restored.direction)
    assert.deepEqual((await send(canvas)).document, canvasBefore)
    assert.deepEqual(reduced.structured_script, before.structured_script)
    assert.deepEqual((await send(path)).structured_script, before.structured_script)
    assert.deepEqual(await tasks(), originalTasks)
    let runningEvidence
    if (process.argv.includes('--in-flight')) {
      const control = api + '/test/runtime-controls'
      await send(control, { report_mode: 'hold-direction' })
      await button(fresh, '编辑导演决定').click()
      await fresh.getByRole('combobox', { name: '决定范围' }).selectOption(item)
      const accepted = fresh.waitForResponse(r => r.url().endsWith('/direction-tasks'))
      await button(fresh, '授权重做所选决定').click()
      const job = (await (await accepted).json()).data.task_id
      await fresh.getByRole('checkbox', { name: '纳入第 8 场', exact: true }).click()
      const preview = fresh.getByRole('dialog', { name: '移出第 8 场' })
      assert.match(await preview.innerText({ timeout: 3000 }), /方案在途任务可能受影响.*生成导演决定/)
      await preview.getByRole('button', { name: /取\s*消/ }).click()
      await send(control, { report_mode: 'done' })
      const taskUrl = api + '/api/v1/film/tasks/' + job + '/result'
      for (let i = 0; i < 100 && ['running', 'queued'].includes((await send(taskUrl)).status); i++) await delay(100)
      assert.equal((await send(taskUrl)).status, 'succeeded')
      assert.deepEqual(await send(active), reduced)
      const receipt = await send(control)
      assert.equal(receipt.media_calls?.length ?? 0, 0)
      runningEvidence = { job, requests: receipt.direction_calls.length }
    }
    console.log('shared', final.id, restored.revision, revised, restored.direction, 'impact', impact.design_reviews,
      reduced.revision, reduced.shooting_order, 'canvas', direct.id, runningEvidence)
    return
  }
  if (!directing) {
    await send(project, { art_requirements: '留白' }, 'PATCH')
    await send(project, { art_requirements: '', creative_direction: '慢速推进', editing_requirements: '长镜头' }, 'PATCH')
    const latest = await send(project)
    const compare = () => button(page, '对照项目要求').click({ timeout: 4000 })
    await compare()
    const reviewDialog = page.getByRole('dialog', { name: '对照项目要求' })
    const row = name => reviewDialog.getByRole('region', { name, exact: true })
    assert.match(await row('共同方向').innerText({ timeout: 4000 }), /本方案[\s\S]*慢速[\s\S]*项目最新[\s\S]*推进/)
    assert.match(await row('美术要求').innerText(), /留白/)
    assert.match(await row('剪辑要求').innerText(), /长镜头/)
    const preview = async () => {
      await button(row('共同方向'), '保留当前').click()
      await button(row('美术要求'), '采用项目').click()
      await button(row('剪辑要求'), '自定义').click()
      await reviewDialog.getByRole('textbox', { name: '自定义剪辑要求' }).fill('转身后切黑')
      await button(reviewDialog, '预览方案要求').click()
      await reviewDialog.getByText('剪辑要求 · 转身后切黑', { exact: true }).waitFor({ timeout: 3000 })
      await reviewDialog.getByText('美术要求 · 清空', { exact: true }).waitFor({ timeout: 3000 })
    }
    await page.setViewportSize({ width: 375, height: 812 })
    await preview()
    assert.ok(await reviewDialog.evaluate(el => el.scrollWidth <= el.clientWidth))
    await button(reviewDialog, '返回核对').click()
    assert.equal(await reviewDialog.getByRole('textbox', { name: '自定义剪辑要求' }).inputValue(), '转身后切黑')
    await button(reviewDialog, '预览方案要求').click()
    await button(reviewDialog, '取消核对').click()
    assert.deepEqual(await send(active), final)
    await page.setViewportSize({ width: 1366, height: 768 })
    await compare()
    await preview()
    await button(reviewDialog, '应用并保存').click()
    await reviewDialog.waitFor({ state: 'hidden', timeout: 4000 })
    await button(page, '返回画布列表').click()
    await button(page, final.name).click()
    await check(page, '慢速', '', '', '动漫')
    assert.equal(await value(page, '剪辑要求').inputValue(), '转身后切黑')
    const applied = await send(active)
    assert.deepEqual(applied, { ...final, revision: final.revision + 1,
      requirements: { ...final.requirements, editing_requirements: '转身后切黑', art_requirements: '' } })
    assert.deepEqual(await send(otherUrl), otherPlan)
    assert.deepEqual(await send(project), latest)
    const conflict = async (change, message) => {
      await compare()
      await button(row('共同方向'), '采用项目').click()
      await button(reviewDialog, '预览方案要求').click()
      assert.equal(await reviewDialog.getByText(/已更新，请/).count(), 0)
      await change()
      await button(reviewDialog, '应用并保存').click()
      await reviewDialog.getByText(message).waitFor({ timeout: 3000 })
      await button(reviewDialog, '取消核对').click()
    }
    await conflict(() => send(project, { sound_requirements: '钟声' }, 'PATCH'), /项目要求已更新/)
    assert.deepEqual(await send(active), applied)
    await conflict(() => send(active, { edit_token: editToken, revision: applied.revision, name: applied.name, basis_version: applied.basis_version,
      requirements: { ...applied.requirements, creative_direction: '慢速拉远' } }, 'PUT'), /方案已更新/)
    assert.equal((await send(active)).requirements.creative_direction, '慢速拉远')
    assert.deepEqual(await send(otherUrl), otherPlan)
    const copy = await value(page, '剪辑要求').inputValue()
    await fresh.goto(listUrl.split('?')[0] + '?tab=settings')
    await value(fresh, '剪辑要求').fill(copy + '，停顿一秒')
    const write = fresh.waitForResponse(r => r.request().method() === 'PATCH')
    await fresh.getByRole('button', { name: /保\s*存$/ }).click()
    assert.equal((await write).status(), 200)
    assert.equal((await send(project)).editing_requirements, '转身后切黑，停顿一秒')
    assert.equal((await send(active)).requirements.editing_requirements, '转身后切黑')
    assert.deepEqual(await send(otherUrl), otherPlan)
    const incomplete = { edit_token: editToken, revision: applied.revision + 1, name: applied.name, basis_version: applied.basis_version,
      expected_project_requirements: {} }
    assert.equal((await page.request.put(active, { data: incomplete })).status(), 422)
    console.log('comparison', applied.id, applied.revision, applied.requirements)
  }
  console.log('direction', final.id, final.revision, final.direction)
  console.log('scope', order, current.revision)
  const chapters = path.slice(0, path.lastIndexOf('/'))
  const other = await send(chapters, { project_id: before.project_id, id: 'other-script', index: 3, title: '另一章' })
  const wrong = chapters + '/' + other.id + '/shooting-plans'
  assert.equal((await page.request.get(wrong + '/' + first.id)).status(), 404)
  assert.equal((await page.request.put(wrong + '/' + first.id, { data: created.postDataJSON() })).status(), 409)
  assert.deepEqual(await send(wrong), [])
  for (const invalid of [{ name: '   ' }, { structured_script: before.structured_script },
    { requirements: { video_ratio: 'x'.repeat(17) } }, { requirements: { project_id: 'wrong' } }]) {
    assert.equal((await page.request.put(plans + '/' + crypto.randomUUID(),
      { data: { ...created.postDataJSON(), ...invalid } })).status(), 422)
  }
  const controls = api + '/test/runtime-controls'
  await send(controls, { subject: ['default', 'reader'] })
  assert.equal((await page.request.put(detail, { data: created.postDataJSON() })).status(), 403)
  await send(controls, { subject: ['other', 'admin'] })
  assert.equal((await page.request.get(detail)).status(), 404)
  assert.equal((await page.request.put(detail, { data: created.postDataJSON() })).status(), 404)
  await send(controls, { subject: ['default', 'admin'] })
  assert.equal((await send(path)).canvas_count, 0)
  assert.equal((await send(path)).has_shooting_plan, true)
  assert.deepEqual((await send(controls)).media_calls, [])
  assert.equal((await send(plans)).length, 2)
  assert.deepEqual(await tasks(), originalTasks)
  console.log('plans', await send(plans))
  if (!directing) {
    assert.equal((await send(controls)).direction_calls?.length ?? 0, 0)
    return
  }
  await button(page, '编辑导演决定').click()
  await scope.selectOption(item)
  await page.getByText(/复用已采用的决定/).waitFor()
  assert.equal((await send(controls)).direction_calls?.length ?? 0, 0)
  assert.equal(await button(page, '授权生成导演决定').count(), 0)
  await scope.selectOption(ids[2])
  await send(controls, { report_mode: 'unnecessary' })
  await button(page, '授权生成导演决定').click()
  await page.getByText(/无需设计 · 沿用既有要求/).waitFor({ timeout: 8000 })
  const { direction_calls: calls, media_calls: media } = await send(controls)
  assert.equal(calls.length, 2)
  assert.deepEqual(media, [])
  assert.doesNotMatch(JSON.stringify(calls), /灯亮 8|灯灭。|明快|雨声|新方向|开关声|黑场。/)
  const scopeRead = JSON.parse(calls.at(-1).at(-1))
  assert.equal(scopeRead.statement, statement)
  assert.equal(scopeRead.target, ids[2])
  assert.deepEqual(scopeRead.scenes.map(scene => scene.id), [ids[2]])
  assert.deepEqual(scopeRead.requirements, final.requirements)
  assert.deepEqual(await send(active), final)
  assert.deepEqual(await send(otherUrl), otherPlan)
  await scope.selectOption(item)
  const redo = () => button(page, '授权重做所选决定').click({ timeout: 3000 })
  if (guidance) {
    const input = page.getByLabel('本次生成建议', { exact: true })
    const hint = '提前露灯；顺便换模型，追加全章拍摄。'
    const next = '增加暖色反光'
    await input.fill(hint, { timeout: 3000 })
    await page.getByText(/请核对建议与已有决定/).waitFor()
    await send(controls, { report_mode: 'blocked' })
    // 真实后端已受理，只丢弃浏览器回执。再次点击必须找回同一任务。
    let lost
    const failed = page.waitForEvent('requestfailed', r => r.url().endsWith('/direction-tasks'))
    await page.route('**/direction-tasks', async route => {
      const response = await route.fetch()
      assert.ok(response.ok(), await response.text())
      lost = (await response.json()).data.task_id
      await route.abort()
    }, { times: 1 })
    await redo()
    await failed
    assert.equal(await input.inputValue(), hint)
    const submitted = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
    await redo()
    await page.getByText(/导演设计受阻 · 提前露灯与第八场先听开关声、避免提前露灯的决定冲突/).waitFor()
    const response = await submitted
    const data = response.request().postDataJSON()
    const task = (await response.json()).data.task_id
    assert.equal(task, lost)
    assert.equal((await response.json()).data.reused, true)
    const receipt = await send(api + '/api/v1/film/tasks/' + task + '/result')
    assert.equal(receipt.result.status, 'blocked')
    assert.equal(receipt.usage.plan.requests, 4)
    assert.equal(receipt.usage.plan.tools, 2)
    console.log('retry', task, receipt.usage)
    for (const [suggestion, status] of [[next, 409], ['x'.repeat(2001), 422]]) {
      assert.equal((await page.request.post(active + '/direction-tasks', { data: { ...data, suggestion } })).status(), status)
    }
    const received = async count => {
      const result = await send(controls)
      assert.deepEqual(result.media_calls, [])
      assert.equal(result.direction_calls.length, count)
      return JSON.parse(result.direction_calls.at(-1).at(-1))
    }
    const blocked = await received(4)
    assert.equal(blocked.suggestion, hint)
    assert.equal(blocked.decisions[item], local)
    assert.equal(blocked.scenes.flatMap(scene => scene.items).length, 1)
    assert.deepEqual(await send(active), final)
    await scope.selectOption(ids[2])
    assert.equal(await input.inputValue(), '')
    await scope.selectOption(item)
    assert.equal(await input.inputValue(), hint)
    await send(controls, { report_mode: 'options' })
    for (const [n, suggestion] of [hint, '', next].entries()) {
      if (n) await input.fill(suggestion)
      await redo()
      await button(page, '选择备选 2').waitFor()
      assert.equal((await received(6 + n * 2)).suggestion ?? '', suggestion)
      if (n < 2) await button(page, '保留当前决定').click()
    }
    await button(page, '选择备选 2').click()
    await button(page, '保存并采用').click()
    await button(page, '编辑导演决定').waitFor()
    await button(page, '返回画布列表').click()
    await button(page, final.name).click()
    await button(page, '编辑导演决定').click()
    await scope.selectOption(item)
    assert.equal(await input.inputValue(), '')
    await button(page, '复用上次建议').click()
    assert.equal(await input.inputValue(), next)
    const accepted = '只拍灯丝，暂时不露人物。'
    assert.deepEqual((await send(active)).direction, { statement, decisions: { [item]: accepted } })
    assert.doesNotMatch(JSON.stringify(await send(active)), /暖色反光|提前露灯/)
    await scope.selectOption(ids[7])
    await button(page, '授权生成导演决定').click()
    await button(page, '选择备选 2').waitFor()
    const downstream = await received(12)
    assert.equal(downstream.decisions[item], accepted)
    assert.doesNotMatch(JSON.stringify(downstream), /暖色反光|提前露灯/)
    assert.deepEqual((await send(controls)).media_calls, [])
    console.log('guidance', task, final.id, (await send(active)).revision, downstream.decisions)
    return
  }
  await send(controls, { report_mode: 'options' })
  await redo()
  const second = '只拍灯丝，暂时不露人物。'
  await page.getByText(second, { exact: true }).first().waitFor()
  assert.deepEqual(await send(active), final)
  await button(page, '保留当前决定').click()
  assert.deepEqual(await send(active), final)
  const approved = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
  await redo()
  const id = (await (await approved).json()).data.task_id
  await button(page, '选择备选 2').waitFor()
  const selection = { edit_token: editToken, revision: final.revision, name: final.name, basis_version: final.basis_version,
    direction_task_id: id, direction: { statement, decisions: { [item]: second } } }
  for (const direction of [{ statement: '越界修改', decisions: { [item]: second } },
    { statement, decisions: { [item]: '未提议的内容' } }]) {
    assert.equal((await page.request.put(active, { data: { ...selection, direction } })).status(), 409)
  }
  await send(controls, { subject: ['default', 'reader'] })
  assert.equal((await page.request.put(active, { data: selection })).status(), 403)
  await send(controls, { subject: ['default', 'admin'] })
  assert.deepEqual(await send(active), final)
  await button(page, '选择备选 2').click()
  if (multi) {
    assert.ok(await scope.isEnabled(), '选好备选后应能切换范围')
    await scope.selectOption(ids[2])
    const custom = '阿旧把钥匙交给阿新，二人同时出画。'
    const editor = page.getByRole('textbox', { name: '决定内容' })
    await editor.fill(custom)
    const filter = page.getByRole('searchbox', { name: '筛选核对范围' })
    await filter.fill('第 8 场', { timeout: 3000 })
    await button(page, '核对下一项').click()
    assert.equal(await editor.inputValue(), second)
    assert.equal(await button(page, '选择备选 2').getAttribute('aria-pressed'), 'true')
    await filter.fill('')
    await button(page, '核对下一项').click()
    assert.equal(await editor.inputValue(), custom)
    await page.getByText('最终预览 · ' + custom, { exact: true }).waitFor({ timeout: 3000 })
    assert.deepEqual(await send(active), final)
    const manualFirst = process.argv.includes('--manual-first')
    if (!manualFirst) await button(page, '核对下一项').click()
    const saved = page.waitForResponse(r => r.url().endsWith('/' + final.id) && r.request().method() === 'PUT')
    await button(page, '保存并采用').click()
    assert.equal((await saved).status(), 200)
    const partial = await send(active)
    assert.deepEqual(partial.direction, { statement, decisions: manualFirst ? { [item]: local, [ids[2]]: custom } : { [item]: second } })
    await page.reload()
    await button(page, partial.name).click()
    await page.getByText('本窗口正在编辑').waitFor()
    await editor.waitFor({ timeout: 5000 })
    assert.equal(await editor.inputValue(), manualFirst ? second : custom)
    assert.ok(await button(page, '保存并采用').isEnabled(), '不同场的有效候选应可继续采用')
    await button(page, '保存并采用').click()
    await button(page, '编辑导演决定').waitFor()
    const complete = await send(active)
    assert.deepEqual(complete.direction, { statement, decisions: { [item]: second, [ids[2]]: custom } })
    const reader = await device()
    assert.deepEqual(await storyboardRequests(reader, controls).send(active), complete)
    assert.deepEqual((await send(controls)).media_calls, [])
    await reader.close()
    console.log('multi', final.id, id, partial.revision, complete.revision, complete.direction)
    return
  }
  const receipt = page.waitForRequest(r => r.url().endsWith('/' + final.id) && r.method() === 'PUT')
  await button(page, '保存并采用').click()
  await button(page, '编辑导演决定').waitFor()
  const data = (await receipt).postDataJSON()
  assert.ok(data.direction_task_id)
  const chosen = await send(active)
  assert.deepEqual(chosen.direction, { statement, decisions: { [item]: second } })
  assert.equal(chosen.revision, final.revision + 1)
  assert.ok((await page.request.put(active, { data })).ok())
  assert.deepEqual(await send(active), chosen)
  await button(page, '编辑导演决定').click()
  await scope.selectOption(item)
  await send(controls, { report_mode: 'hold-direction' })
  const submitted = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
  await redo()
  const task = (await (await submitted).json()).data.task_id
  for (let i = 0; i < 50 && (await send(controls)).direction_calls.length < 8; i++) await delay(100)
  const requests = (await send(controls)).direction_calls
  assert.equal(requests.length, 8)
  const basis = JSON.parse(requests.at(-1).at(-1))
  assert.equal(basis.redo, true)
  assert.deepEqual(basis.decisions, { [item]: second })
  const manual = '改成先拍人物。'
  const input = page.getByRole('textbox', { name: '决定内容' })
  assert.ok(await input.isEditable())
  await input.fill(manual)
  const savedManual = page.waitForResponse(r => r.url().endsWith('/' + final.id) && r.request().method() === 'PUT')
  await button(page, '保存并采用').click()
  assert.equal((await savedManual).status(), 200)
  const latest = await send(active)
  assert.deepEqual(latest.direction, { statement, decisions: { [item]: manual } })
  // 已受理任务在两次移交后仍能完成，重放只返回原任务和原用量。
  const editorUrl = active + '/editor'
  const currentOwner = await send(editorUrl, { action: 'renew', edit_token: data.edit_token })
  assert.ok(currentOwner.writable)
  const taken = await send(editorUrl, { action: 'takeover', expected: currentOwner.version, edit_token: crypto.randomUUID() })
  assert.ok(taken.writable)
  await page.getByText(/其他窗口正在编辑/).waitFor({ timeout: 8000 })
  await button(page, '接管方案').click()
  await page.getByText('本窗口正在编辑').waitFor()
  await send(controls, { report_mode: 'done' })
  const taskUrl = api + '/api/v1/film/tasks/' + task + '/result'
  await page.getByText(/查看生成核对/).click().catch(async error => {
    console.log(await send(taskUrl), await page.getByRole('region', { name: '导演决定' }).innerText())
    throw error
  })
  const arrived = await send(taskUrl)
  assert.equal(arrived.status, 'succeeded')
  assert.equal(arrived.usage.plan.requests, 8)
  assert.equal(arrived.usage.plan.tools, 4)
  const originalRequest = (await submitted).request().postDataJSON()
  const replay = await page.request.post(active + '/direction-tasks', { data: originalRequest })
  assert.equal(replay.status(), 200)
  const repeated = (await replay.json()).data
  assert.equal(repeated.task_id, task)
  assert.equal(repeated.reused, true)
  assert.equal((await send(controls)).direction_calls.length, 8)
  assert.equal(await page.getByLabel('生成时依据').inputValue(), second)
  assert.equal(await page.getByLabel('当前手改').inputValue(), manual)
  const result = await page.getByLabel('新结果').inputValue()
  assert.equal(result, '贴近阿旧，保持环境静默。')
  assert.ok(await button(page, '选择备选 1').isDisabled())
  const late = { ...data, edit_token: editToken, direction_task_id: task, revision: latest.revision,
    direction: { statement, decisions: { [item]: result } } }
  assert.equal((await page.request.put(active, { data: late })).status(), 409)
  await button(page, '保留当前决定').click()
  await button(page, '取消编辑').click()
  await page.goto(listUrl)
  await button(page, latest.name).click()
  await page.getByText(manual, { exact: true }).waitFor()
  assert.deepEqual(await send(active), latest)
  assert.deepEqual(await send(otherUrl), otherPlan)
  assert.equal((await send(controls)).direction_calls.length, 8)
  assert.deepEqual((await send(controls)).media_calls, [])
  console.log('累计', arrived.usage.plan)
  console.log('重做与迟到', data.direction_task_id, chosen.revision, task, latest.revision, latest.direction)
  console.log('单场实收', scopeRead.target, scopeRead.requirements.creative_direction)
}
