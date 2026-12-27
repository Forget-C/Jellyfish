// 复用同一张受控交付，逐组重置选角，隔离浏览器上下文。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const english = JSON.parse(readFileSync(new URL('../src/locales/en-US/ui.json', import.meta.url), 'utf8'))
const { api, origin, studio, output, device, cleanup } = await storyRuntime({
  prefix: 's05a4_t54-', port: 25542, apiPort: 25543,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', LOOK_ANGLE_FIXTURE: '1' },
})
const sizes = [[375, 768], [683, 384], [1024, 440], [1920, 1080], [1440, 900],
  [1366, 768], [1024, 768], [390, 844], [767, 800], [768, 800]]
const selected = new Set(process.env.S05A4_LAYOUTS?.split(',').filter(Boolean))
const controls = api + '/test/runtime-controls'
async function seed() {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市' })
  const create = (kind, name) => send(studio + '/entities/' + kind, {
    id: crypto.randomUUID(), project_id: project.id, name, ...(kind === 'character' ? { description: '短发，绿色衬衣' } : {}),
  })
  const role = await create('character', '林渡' + 'MountainExplorer'.repeat(3))
  const entity = studio + '/entities/character/' + role.id
  const url = entity + '/looks'
  const actor = await create('actor', '江涛')
  const other = await create('actor', '张晨')
  const prepare = name => send(url + '/prepare', { name, request_id: crypto.randomUUID() })
  await prepare('雨夜')
  const look = await prepare('工装' + 'WinterFestival'.repeat(3))
  const before = (await send(controls)).media_calls.length
  const task = await send(url + '/' + look.id + '/tasks', {
    request_id: crypto.randomUUID(), model_id: 'story-image-model', view_angle: 'FRONT',
  })
  for (let i = 0; i < 120; i++) {
    const result = (await send(url)).find(row => row.id === look.id)
    if (result?.images.length) {
      const { media_calls } = await send(controls)
      assert.equal(media_calls.length, before + 1)
      process.stdout.write(JSON.stringify({ project, role, task, result, receipt: media_calls.at(-1) }) + '\n')
      const images = []
      for (const [person, color] of [[actor, 'coral'], [other, 'cyan']]) {
        await page.setContent('<body style="background:' + color + '">')
        const file = { name: color + '.png', mimeType: 'image/png',
          buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 100, height: 100 } }) }
        const response = await page.request.post(url + '/uploads', { multipart: { file } })
        assert.ok(response.ok(), await response.text())
        images.push({ upload_id: (await response.json()).data, actual_actor_id: person.id, view_angle: 'LEFT' })
      }
      const multi = await send(url + '/confirm-uploads', { name: '礼服', images, request_id: crypto.randomUUID() })
      await page.context().close()
      return { project, role, actor, other, entity, multi, look: result, task, before }
    }
    await page.waitForTimeout(250)
  }
  assert.fail('未交付定妆照')
}
const failures = []
try {
  process.stdout.write(output + '\n')
  const { project, role, actor, other, entity, multi, look, task, before } = await seed()
  for (const [width, height] of sizes) for (const theme of ['mist', 'solid']) for (const language of ['en-US', 'zh-CN']) {
    const key = [width + 'x' + height, language, theme].join('-')
    if (process.env.S05A4_LAYOUTS && !selected.delete(key)) continue
    const touch = width < 800
    const keyboard = width === 1366
    const page = await device({ viewport: { width, height }, hasTouch: touch })
    const { send } = storyboardRequests(page, controls)
    const t = text => language === 'en-US' ? english[text] ?? text : text
    const button = name => page.getByRole('button', { name: t(name), exact: true })
    const act = async item => {
      if (keyboard) {
        // 加载期间控件可见但尚未启用，键盘与鼠标同样等待可操作。
        await item.and(page.locator(':not(:disabled)')).press('Enter')
      } else if (touch) await item.tap()
      else await item.click()
    }
    const hit = name => act(button(name))
    const cast = name => t('默认演员 · {{name}}').replace('{{name}}', name)
    await page.addInitScript(({ theme, language }) => {
      localStorage.setItem('jellyfish_appearance', theme)
      localStorage.setItem('jellyfish_language', language)
    }, { theme, language })
    try {
      const current = (await send(entity)).default_actor_id
      const assign = (actor_id, expected_actor_id) => send(entity + '/default-actor', { actor_id, expected_actor_id }, 'PUT')
      if (current) await assign(null, current)
      await page.goto(origin + '/projects/' + project.id + '?tab=roles', { timeout: 60000 })
      await button(role.name).waitFor({ timeout: 45000 })
      page.setDefaultTimeout(10000)
      assert.equal(await page.locator('.app-shell').getAttribute('data-appearance'), theme)
      assert.deepEqual(await page.evaluate(() => [innerWidth, innerHeight]), [width, height])
      await hit(role.name)
      if (width === 1024 && height === 440) {
        await page.route('**/entities/actor?*', route => route.abort('failed'), { times: 1 })
        await hit(cast(t('未选角')))
        const alert = page.locator('.ant-modal .ant-alert-error')
        await alert.scrollIntoViewIfNeeded()
        assert.equal((await alert.innerText()).trim(), language === 'en-US'
          ? 'Could not load actors. Check your connection and reopen the actor picker to retry.'
          : '无法加载演员列表，请检查网络后重新打开选角窗口重试。')
        process.stdout.write(key + ' load error ' + await alert.innerText() + '\n')
        await page.keyboard.press('Escape')
        await alert.waitFor({ state: 'hidden' })
        assert.equal((await send(entity)).default_actor_id, null)
      }
      const denied = key === '683x384-en-US-mist'
      if (denied) {
        // 只延迟一次真实请求，不改写响应。
        await page.route('**/entities/actor?*', async route => {
          await page.waitForTimeout(1200)
          await route.continue()
        }, { times: 1 })
      }
      await hit(cast(t('未选角')))
      if (denied) await page.locator('.ant-modal .ant-spin-spinning').first().waitFor()
      const choice = page.getByRole('radio', { name: actor.name, exact: true })
      if (keyboard) await choice.press('Space')
      else await act(choice)
      const conflict = key === '375x768-zh-CN-solid'
      if (conflict) await assign(other.id, null)
      if (denied) {
        await send(controls, { subject: ['default', 'admin'], denied_actions: ['update'] })
        try {
          const response = page.waitForResponse(r => r.url().endsWith('/default-actor'))
          await hit('保存选角')
          assert.equal((await response).status(), 403)
          const alert = page.locator('.ant-modal .ant-alert-error')
          await alert.scrollIntoViewIfNeeded()
          assert.equal((await alert.innerText()).trim(), 'You do not have access to this project.')
          process.stdout.write(key + ' 403 ' + await alert.innerText() + '\n')
          assert.ok(await choice.isChecked())
        } finally { await send(controls, { subject: ['default', 'admin'] }) }
      }
      await hit('保存选角')
      if (conflict) {
        await page.getByText(t('当前选角已变化，请核对后重试。')).waitFor()
        await hit('核对后保存')
      }
      await button(cast(actor.name)).waitFor()
      assert.equal((await send(entity)).default_actor_id, actor.id)
      const pictures = page.getByRole('tab', { name: t('图片'), exact: true })
      const compact = await pictures.isVisible()
      if (width >= 1440) assert.equal(compact, false)
      if (width < 800 || height < 450) assert.equal(compact, true)
      if (compact) await act(pictures)
      else assert.ok((await button('定妆照').boundingBox()).x > (await button(cast(actor.name)).boundingBox()).x)
      await hit('雨夜')
      await page.getByText(t('尚无可用图片')).waitFor()
      await hit(multi.name)
      await page.getByText(t('多人'), { exact: true }).first().waitFor()
      if (height < 450) {
        await hit('双图比较')
        for (const [side, member] of [['左侧', multi.images[0]], ['右侧', look.images[0]]]) {
          await page.getByRole('combobox', { name: t(side), exact: true }).selectOption(member.id)
          const img = page.getByRole('img', { name: t(side), exact: true })
          await img.evaluate(node => node.decode())
          assert.ok((await img.getAttribute('src')).includes(member.file_id))
        }
        await hit('退出比较')
        await hit('定妆照')
        await hit('按新人重制')
        await button('在原套试做').waitFor()
        await hit('取消衍生')
        await hit('放弃修改并离开')
        await hit('返回档案照')
        await button('定妆照').and(page.locator(':focus')).waitFor()
      }
      await hit(look.name)
      await hit('定妆照')
      const zoom = page.getByRole('button', { name: new RegExp('^' + t('放大')) }).first()
      await zoom.scrollIntoViewIfNeeded()
      const body = page.locator('.ant-modal-body').filter({ has: button('本图生成记录') })
      const layout = await body.evaluate(node => [node.scrollWidth, node.clientWidth, node.scrollHeight, node.clientHeight])
      assert.ok(layout[0] <= layout[1] + 1 && layout[3] > 0)
      if (height < 450) assert.ok(layout[2] > layout[3])
      await act(zoom)
      const image = page.locator('.ant-image-preview-img')
      await image.waitFor()
      assert.ok((await image.getAttribute('src')).includes(look.images[0].file_id))
      if (keyboard) await page.keyboard.press('Escape')
      else await act(page.locator('.ant-image-preview-close'))
      await image.waitFor({ state: 'hidden' })
      await hit('本图生成记录')
      await page.getByText(task.task_id, { exact: true }).waitFor()
      const record = page.getByRole('dialog', { name: t('生成记录'), exact: true })
      assert.ok((await record.innerText()).includes('gpt-image-1'))
      if (keyboard) await page.keyboard.press('Escape')
      else await act(record.locator('.ant-modal-close'))
      await record.waitFor({ state: 'hidden' })
      await hit('返回档案照')
      await button('定妆照').and(page.locator(':focus')).waitFor()
      await page.getByRole('button', { name: look.name, pressed: true }).waitFor()
      await hit('返回')
      await page.locator('[data-project-asset-id="' + role.id + '"]:focus').waitFor()
      const receipts = await send(controls)
      assert.equal(receipts.media_calls.length, before + 1)
      assert.deepEqual(receipts.calls, [])
      process.stdout.write(['PASS', key, touch ? 'touch' : keyboard ? 'keyboard' : 'mouse',
        compact ? 'tabs' : 'columns', ...layout, task.task_id].join('\t') + '\n')
    } catch (error) {
      console.error(key, (await page.locator('body').innerText()).slice(-650), error)
      await page.screenshot({ path: output + '/' + key + '.png' })
      failures.push(key)
    } finally { await page.context().close() }
  }
  assert.deepEqual([...selected], [])
  assert.deepEqual(failures, [])
} finally { await cleanup() }
