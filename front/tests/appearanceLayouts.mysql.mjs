// 每组使用独立项目和浏览器上下文，同一时间只有一个页面操作受控服务。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { assignActor } from './lookConfirmations.mjs'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const english = JSON.parse(readFileSync(new URL('../src/locales/en-US/ui.json', import.meta.url), 'utf8'))
const { api, origin, studio, output, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t50-', port: 28350, apiPort: 29350,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', CANDIDATE_VIEWS: '1', CANDIDATE_PARTIAL: '1' },
})
const sizes = [[375, 768], [683, 384], [1024, 440], [1920, 1080], [1440, 900],
  [1366, 768], [1024, 768], [390, 844], [767, 800], [768, 800]]
const selected = new Set(process.env.S05A3_LAYOUTS?.split(',').filter(Boolean))
const controls = api + '/test/runtime-controls'
const check = async (width, height, language, theme, key) => {
  const touch = width < 800
  const page = await device({ viewport: { width, height }, hasTouch: touch })
  const { send } = storyboardRequests(page, controls)
  const t = text => language === 'en-US' ? english[text] ?? text : text
  const button = (name, root = page) => root.getByRole('button', { name: t(name), exact: true })
  const act = async item => {
    if (!touch) return item.click()
    await item.scrollIntoViewIfNeeded()
    await item.evaluate(async node => {
      const modal = node.closest('.ant-modal')
      if (modal) await Promise.allSettled(modal.getAnimations().map(animation => animation.finished))
    })
    await item.tap()
  }
  const hit = (name, root) => act(button(name, root))
  const dialog = page.getByRole('dialog', { name: t('智能创建'), exact: true })
  const step = async name => {
    await button(name, dialog).and(page.locator('[aria-current="step"]')).waitFor()
    await page.waitForFunction(node => node.scrollWidth <= node.clientWidth, await dialog.elementHandle())
    await page.waitForFunction(node => node.scrollWidth <= node.clientWidth, await dialog.locator('.ant-drawer-body').elementHandle())
  }
  await page.addInitScript(({ theme, language }) => {
    localStorage.setItem('jellyfish_appearance', theme)
    localStorage.setItem('jellyfish_language', language)
  }, { theme, language })
  try {
    const before = (await send(controls)).media_calls.length
    const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: key, style: '真人都市' })
    const url = origin + '/projects/' + project.id
    for (const library of [true, false]) {
      const create = button(library ? t('新建{{label}}').replace('{{label}}', t('演员')) : '新建').first()
      await page.goto(library ? origin + '/assets?tab=actor' : url + '?tab=actors')
      await create.waitFor({ timeout: 45000 })
      page.setDefaultTimeout(6000)
      assert.equal(await page.locator('.app-shell').getAttribute('data-appearance'), theme)
      await act(create)
      await act(page.getByRole('button', { name: new RegExp('^' + t('填写设定')) }))
      await page.getByRole('textbox', { name: t('名称'), exact: true }).fill('普通建档')
      assert.equal(await button('生成候选').count(), 0)
      await page.reload()
      await act(create)
      await act(page.getByRole('button', { name: new RegExp('^' + t('智能创建')) }))
      await step('外貌要求')
      const generate = button('生成候选', dialog)
      await generate.scrollIntoViewIfNeeded()
      const bounds = await generate.boundingBox()
      assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= height)
      await dialog.getByText(library ? t('资产库') : project.name, { exact: false }).first().waitFor()
      await hit('返回', dialog)
      await dialog.waitFor({ state: 'hidden' })
      await create.and(page.locator(':focus')).waitFor({ timeout: 1500 })
    }
    const role = await send(studio + '/entities/character', {
      id: crypto.randomUUID(), project_id: project.id, name: '林渡', description: '青年角色',
    })
    await page.goto(url + '?tab=roles')
    await hit(role.name)
    const current = who => t('默认演员 · {{name}}').replace('{{name}}', who)
    await hit(current(t('未选角')))
    await hit('智能创建演员')
    await step('外貌要求')
    const special = key === '375x768-zh-CN-solid'
    const angle = async (index, name) => {
      await act(dialog.getByRole('combobox', { name: t('视角') + ' ' + index }))
      const option = page.locator('.ant-select-item-option:visible')
      await act(option.getByText(t(name), { exact: true }))
      await option.first().waitFor({ state: 'hidden' })
    }
    const submit = async (description, firstBatch) => {
      await angle(1, firstBatch ? '正面' : '侧面')
      if (special && !firstBatch) {
        await hit('增加一张', dialog)
        await angle(2, '背面')
      }
      if (special && firstBatch) await send(controls, { media_hold: true })
      await dialog.getByRole('textbox', { name: t('外貌要求') }).fill(description)
      const receipt = page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST')
      await hit('生成候选', dialog)
      const response = await receipt
      assert.equal(response.status(), 201, await response.text())
      const { data } = await response.json()
      await step('生成与选择')
      const row = dialog.getByRole('status').filter({ hasText: data.task_id })
      if (special && firstBatch) {
        await row.getByText(/等待生成和归档/).waitFor()
        await send(controls, { media_hold: false })
      }
      if (special && !firstBatch) {
        const failed = dialog.getByRole('status').filter({ hasText: data.task_ids[1] })
        await failed.getByText('外部执行 · 提供方已拒绝').waitFor({ timeout: 15000 })
        await button('仅重试这一张', failed).scrollIntoViewIfNeeded()
        assert.equal(await button('仅重试这一张', dialog).count(), 1)
      }
      await row.getByText(t('已归档，待采用')).waitFor({ timeout: 15000 })
      const result = await send(api + '/api/v1/film/tasks/' + data.task_id + '/result')
      const basis = result.metadata.appearance_candidate
      assert.equal(basis.project_id, project.id)
      assert.equal(basis.source_character_id, role.id)
      assert.equal(basis.appearance, description)
      const file = result.outputs[0].file_id
      assert.ok((await row.getByRole('img', { name: t('外貌候选'), exact: true }).getAttribute('src')).includes(file))
      return { task: data.task_id, group: data.creation_id, file, description }
    }
    const first = await submit('雪夜少年，长发。' + 'DarkBrownEyes'.repeat(14), true)
    await hit('继续调整', dialog)
    const second = await submit('短发少年')
    assert.notEqual(first.file, second.file)
    assert.equal(first.group, second.group)
    await hit('放到右侧', dialog)
    await act(dialog.getByRole('button', { name: new RegExp('^' + t('第 {{number}} 批').replace('{{number}}', '1')) }))
    await hit('放到左侧', dialog)
    const panel = dialog.getByRole('region', { name: t('双图比较') })
    const side = name => panel.getByRole('group', { name: t(name), exact: true })
    const left = side('左侧')
    const right = side('右侧')
    await right.getByRole('img', { name: t('对比照片') }).waitFor()
    await left.getByRole('img', { name: t('对比照片') }).waitFor()
    const a = await left.boundingBox()
    const b = await right.boundingBox()
    assert.ok(a.y === b.y && a.x + a.width <= b.x && b.x + b.width <= width)
    assert.ok(await panel.evaluate(node => node.scrollWidth <= node.clientWidth))
    assert.deepEqual(await panel.locator('button').evaluateAll(items => items.filter(item =>
      item.scrollWidth > item.clientWidth + 1 || item.getBoundingClientRect().right > innerWidth
    ).map(item => item.textContent)), [])
    for (const [item, photo] of [[left, first], [right, second]]) {
      const image = item.getByRole('img', { name: t('对比照片') })
      assert.ok((await image.getAttribute('src')).includes(photo.file))
      const zoom = button('放大', item)
      await zoom.press('Enter')
      const preview = page.locator('.ant-image-preview-img:visible')
      await preview.waitFor()
      assert.ok((await preview.getAttribute('src')).includes(photo.file))
      await page.keyboard.press('Escape')
      await preview.waitFor({ state: 'hidden' })
      await zoom.and(page.locator(':focus')).waitFor({ timeout: 1500 })
      await hit('选用此图', item)
      await step('核对建档')
      await dialog.locator('img[src*="' + photo.file + '"]').waitFor()
      if (item === left) await hit('生成与选择', dialog)
    }
    const actorName = '江涛'
    await dialog.getByRole('textbox', { name: t('演员姓名') }).fill(actorName)
    await button('外貌要求', dialog).press('Enter')
    await step('外貌要求')
    await hit('核对建档', dialog)
    await step('核对建档')
    assert.equal(await dialog.getByRole('textbox', { name: t('演员姓名') }).inputValue(), actorName)
    for (const { file } of [first, second]) await dialog.locator('img[src*="' + file + '"]').waitFor()
    await act(dialog.getByRole('checkbox', { name: t('同时选用为「{{name}}」的默认演员').replace('{{name}}', role.name) }))
    if (special) {
      const other = await send(studio + '/entities/actor', { id: crypto.randomUUID(), project_id: project.id, name: '江河' })
      const entity = studio + '/entities/character/' + role.id
      await assignActor(send, entity, other.id)
      const cast = async (name, status) => {
        const write = page.waitForResponse(r => r.url().endsWith('/default-actor') && r.request().method() === 'PUT')
        await hit(name)
        assert.equal((await write).status(), status)
      }
      await cast('创建并选用', 409)
      const modal = page.getByRole('dialog', { name: '选择本项目演员' })
      await modal.getByText('演员「江涛」已建档，请核对选角结果。').waitFor()
      const subject = ['default', 'admin']
      await send(controls, { subject, denied_actions: ['update'] })
      await cast('核对后保存', 403)
      assert.equal((await send(entity)).default_actor_id, other.id)
      await send(controls, { subject })
      await cast('核对后保存', 200)
    } else await hit('创建并选用', dialog)
    await button(current(actorName)).waitFor()
    const saved = await send(studio + '/entities/character/' + role.id)
    const actor = await send(studio + '/entities/actor/' + saved.default_actor_id)
    assert.equal(actor.name, actorName)
    assert.equal(actor.project_id, project.id)
    const members = (await send(studio + '/entities/actor/' + actor.id + '/images')).items
    assert.deepEqual(members.map(x => x.file_id).sort(), [first.file, second.file].sort())
    await page.goto(origin)
    await hit('任务中心')
    await act(page.getByRole('dialog', { name: t('任务中心') }).getByRole('button', { name: /历\s*史|History/ }))
    const history = page.getByRole('dialog', { name: t('任务历史') })
    const row = history.locator('[data-row-key="' + first.task + '"]').filter({ hasText: t('外貌候选') })
    await hit('查看', row)
    await step('生成与选择')
    assert.ok(page.url().includes(project.id))
    await dialog.getByRole('status').filter({ hasText: first.task }).locator('img[src*="' + first.file + '"]').waitFor()
    assert.equal(await dialog.getByRole('textbox', { name: t('外貌要求') }).inputValue(), first.description)
    const { media_calls, calls } = await send(controls)
    assert.deepEqual(calls, [])
    assert.equal(media_calls.length, before + (special ? 3 : 2))
    assert.ok(media_calls[before].body.prompt.includes(first.description))
    const secondBatch = media_calls.slice(before + 1)
    assert.ok(secondBatch.every(call => call.body.prompt.includes(second.description)))
    assert.ok(media_calls[before].body.prompt.endsWith('视角：正面'))
    assert.deepEqual(secondBatch.map(call => call.body.prompt.slice(-2)).sort(), special ? ['侧面', '背面'].sort() : ['侧面'])
    process.stdout.write(['PASS', key, project.id, role.id, actor.id, first.task, first.file, second.task, second.file, media_calls.length].join('\t') + '\n')
  } catch (error) {
    console.error(key, (await page.locator('body').innerText()).slice(-650))
    await page.screenshot({ path: output + '/' + key + '.png' })
    console.error(error)
    failures.push(key)
  } finally { await page.context().close() }
}
const failures = []
try {
  for (const [w, h] of sizes) for (const theme of ['mist', 'solid']) for (const lang of ['en-US', 'zh-CN']) {
    const key = [w + 'x' + h, lang, theme].join('-')
    if (process.env.S05A3_LAYOUTS && !selected.delete(key)) continue
    await check(w, h, lang, theme, key)
  }
  assert.deepEqual([...selected], [])
  assert.deepEqual(failures, [])
} finally { await cleanup() }
