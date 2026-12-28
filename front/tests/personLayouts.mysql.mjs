import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const english = JSON.parse(readFileSync(new URL('../src/locales/en-US/ui.json', import.meta.url), 'utf8'))
process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, output, device, cleanup } = await storyRuntime({
  env: { CHAPTER_IDENTITY_TEST: '1' },
  prefix: 'jellyfish-s05a1_t41-', port: 28141, apiPort: 29141,
})
try {
  const page = await device({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const tasks = await send(api + '/api/v1/film/tasks')
  const entities = studio + '/entities/'
  const project = async () => (await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })).id
  const create = async (kind, name, project_id) => {
    const item = await send(entities + kind, {
      id: crypto.randomUUID(), name, project_id,
      ...(kind === 'actor' ? { facial_features: '高鼻梁' } : { description: '青年' }),
    })
    return entities + kind + '/' + item.id
  }
  const originals = new Map()
  const add = async (url, color, view_angle, project_id) => {
    const png = await page.evaluate(color => {
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = color
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      return canvas.toDataURL().split(',')[1]
    }, color)
    const response = await page.request.post(studio + '/files/upload', { multipart: {
      ...(project_id ? { project_id } : {}),
      file: { name: color + '.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') },
    } })
    assert.ok(response.ok(), await response.text())
    const file_id = (await response.json()).data.id
    originals.set(file_id, Buffer.from(png, 'base64'))
    return send(url + '/images', { file_id, view_angle })
  }
  const library = await create('actor', '江涛', null)
  const libId = (await send(library)).id
  const main = await add(library, 'purple', 'FRONT', null)
  const photo = await add(library, 'green', 'FRONT', null)
  const failures = []
  const selected = process.argv.slice(2)
  const check = async (width, height, language, theme) => {
    const key = [width + 'x' + height, language, theme].join('-')
    if (selected.length && !selected.includes(key)) return
    const touch = width < 800
    const view = await device({ viewport: { width, height }, hasTouch: touch })
    const t = k => language === 'en-US' ? english[k] ?? k : k
    const button = name => view.getByRole('button', { name: t(name), exact: true })
    const act = async item => {
      if (!touch) return item.click()
      await item.scrollIntoViewIfNeeded()
      await item.evaluate(async node => {
        const modal = node.closest('.ant-modal')
        if (modal) await Promise.allSettled(modal.getAnimations().map(animation => animation.finished))
      })
      await item.tap()
    }
    const hit = name => act(button(name))
    await view.addInitScript(({ theme, language }) => {
      localStorage.setItem('jellyfish_appearance', theme)
      localStorage.setItem('jellyfish_language', language)
    }, { theme, language })
    try {
      const id = await project()
      const actor = await create('actor', '张晨', id)
      const front = await add(actor, 'cyan', 'FRONT', id)
      const name = '林渡' + 'LongName'.repeat(6)
      const role = await create('character', name, id)
      const url = origin + '/projects/' + id
      await view.goto(origin + '/assets?tab=actor')
      const link = view.getByRole('link', { name: '江涛', exact: true })
      await link.waitFor({ timeout: 45000 })
      view.setDefaultTimeout(12000)
      assert.equal(await view.locator('.app-shell').getAttribute('data-appearance'), theme)
      for (const [entry, file] of [[link, main], [button('张晨'), front]]) {
        if (file === front) await view.goto(url + '?tab=actors')
        await act(entry)
        await view.locator('input[value="' + (file === front ? '张晨' : '江涛') + '"]').waitFor()
        const tab = view.getByRole('tab', { name: t('图片'), exact: true })
        if (await tab.isVisible()) await act(tab)
        await hit('查看多角度图片')
        const card = view.locator('.actor-picture-card').filter({ has: view.locator('img[src*="' + file.file_id + '"]') })
        await card.locator('.actor-picture-actions').waitFor()
        assert.deepEqual(await card.evaluate(node => [...node.querySelectorAll('.ant-tag, button')].flatMap(item => {
          const box = item.getBoundingClientRect()
          const bounds = node.getBoundingClientRect()
          return box.left < bounds.left - 1 || box.right > bounds.right + 1 || item.scrollWidth > item.clientWidth + 2
            ? [item.innerText] : []
        })), [])
        await act(card.getByRole('button', { name: /放大|Zoom|Enlarge/i }).first())
        const preview = view.locator('.ant-image-preview-img[src*="' + file.file_id + '"]')
        await preview.waitFor()
        await act(view.locator('.ant-image-preview-close'))
        await preview.waitFor({ state: 'hidden' })
        await act(view.locator('.ant-modal-close:visible').last())
        await hit('返回')
        await entry.waitFor()
      }
      const open = async () => {
        await view.goto(url + '?tab=roles')
        await hit(name)
      }
      await open()
      const cast = who => t('默认演员 · {{name}}').replace('{{name}}', who)
      await hit(cast(t('未选角')))
      await act(view.getByRole('radio', { name: '张晨' }))
      await hit('保存选角')
      await button(cast('张晨')).waitFor()
      const draft = view.getByRole('textbox', { name: t('角色设定'), exact: true })
      await draft.fill('放弃此稿')
      await act(view.getByRole('button', { name: /选择参考主体|Select reference subject/i }))
      await hit(t('选择参考资源 {{name}}').replace('{{name}}', '江涛'))
      await act(view.locator('.reference-picture').filter({ has: view.locator('img[src*="' + photo.file_id + '"]') }).getByRole('button', { name: new RegExp('#' + photo.id + '$') }))
      await hit('保存长期参考')
      await button('保存长期参考').waitFor({ state: 'hidden' })
      await hit('返回')
      await hit('继续编辑')
      assert.equal(await draft.inputValue(), '放弃此稿')
      await hit('返回')
      await hit('放弃修改并离开')
      await view.waitForSelector('[data-project-asset-id="' + (await send(role)).id + '"]:focus')
      await open()
      await button(cast('张晨')).waitFor()
      assert.equal(await draft.inputValue(), '青年')
      const saved = await send(role)
      assert.equal(saved.default_actor_id, (await send(actor)).id)
      assert.deepEqual(saved.references, [{ role: 'identity', source_kind: 'actor', source_id: libId,
        source_image_id: photo.id, file_id: photo.file_id, view_angle: 'FRONT' }])
      assert.ok((await send(studio + '/files/' + photo.file_id)).asset_locations.some(row => row.asset_id === saved.id && row.project_id === id))
      console.log('PASS', key, id, saved.id)
    } catch (error) {
      failures.push(key)
      console.error(key, error, (await view.locator('body').innerText()).slice(-450))
      await view.screenshot({ path: output + '/' + key + '.png' })
    } finally { await view.close() }
  }
  const sizes = [[683, 384], [1440, 900], [375, 768], [390, 844], [767, 800], [768, 800],
    [1024, 440], [1024, 768], [1366, 768], [1920, 1080]]
  // 窄屏键盘操作及异常交错单独复验，不与主矩阵共享可变权限。
  const states = async () => {
    await page.setViewportSize({ width: 375, height: 768 })
    const button = name => page.getByRole('button', { name, exact: true })
    const enter = name => button(name).press('Enter')
    const id = await project()
    const empty = await create('actor', '无图演员', id)
    const url = origin + '/projects/' + id
    const identities = studio + '/projects/' + id + '/story-identities'
    const before = await send(identities)
    await page.goto(url + '?tab=actors')
    await button('无图演员').waitFor({ timeout: 45000 })
    await page.getByText('暂无封面', { exact: true }).waitFor()
    await enter('无图演员')
    await page.getByRole('tab', { name: '图片', exact: true }).press('Enter')
    await button('上传档案照').and(page.locator(':enabled')).waitFor()
    await page.getByText('暂无档案照，请补充图片').waitFor()
    await enter('返回')
    await page.waitForSelector('[data-project-asset-id="' + (await send(empty)).id + '"]:focus')
    await button('无图演员').waitFor()
    const actor = await create('actor', '张晨', id)
    const role = await create('character', '林渡', id)
    const peer = await device()
    const { send: other } = storyboardRequests(peer, controls)
    await page.goto(url + '?tab=roles')
    await enter('林渡')
    await enter('默认演员 · 未选角')
    await page.getByRole('radio', { name: '张晨' }).press('Space')
    const winner = (await other(empty)).id
    await other(role + '/default-actor', { actor_id: winner, expected_actor_id: null }, 'PUT')
    const release = Promise.withResolvers()
    await page.route(empty, async route => {
      await release.promise
      await route.continue()
    })
    const commit = async (name, status) => {
      const result = page.waitForResponse(r => r.url().endsWith('/default-actor') && r.request().method() === 'PUT')
      await enter(name)
      assert.equal((await result).status(), status)
    }
    try {
      await commit('保存选角', 409)
      await button('核对后保存').waitFor()
      assert.ok(await button('核对后保存').isDisabled())
      assert.equal((await other(role)).default_actor_id, winner)
    } finally { release.resolve() }
    await page.getByRole('alert').getByText('默认演员 · 无图演员').waitFor()
    await commit('核对后保存', 200)
    await button('默认演员 · 张晨').waitFor()
    assert.equal((await other(role)).default_actor_id, (await other(actor)).id)
    await peer.close()
    // 窄屏每页一人。同秒创建的排序不固定，从实际第二页进入再返回。
    await page.goto(url + '?tab=actors')
    await button('下一页').and(page.locator(':enabled')).waitFor()
    await enter('下一页')
    await button('上一页').and(page.locator(':enabled')).waitFor()
    const row = page.locator('[data-project-asset-id]')
    const target = await row.getAttribute('data-project-asset-id')
    await row.press('Enter')
    await page.locator('input[value="' + (await send(entities + 'actor/' + target)).name + '"]:enabled').waitFor()
    await enter('返回')
    await page.waitForSelector('[data-project-asset-id="' + target + '"]:focus')
    assert.ok(await button('上一页').isEnabled())
    assert.ok(await button('下一页').isDisabled())
    await send(controls, { unavailable_media_key: 'files/' + main.file_id + '.png' })
    try {
      await page.goto(origin + '/assets?tab=actor')
      await page.getByText('部分档案照不可用').waitFor()
      await page.getByText('1 张档案照').waitFor()
    } finally { await send(controls, { unavailable_media_key: null }) }
    await page.reload()
    await page.getByRole('link', { name: '江涛', exact: true }).press('Enter')
    await page.getByRole('tab', { name: '图片', exact: true }).press('Enter')
    await enter('查看多角度图片')
    await enter('批量操作')
    const selected = page.getByRole('checkbox', { name: '选择档案照 ' + photo.id, exact: true })
    await selected.press('Space')
    assert.ok(await selected.isChecked())
    await enter('退出批量')
    await enter('批量操作')
    assert.ok(!await selected.isChecked())
    await page.keyboard.press('Escape')
    await send(controls, { subject: ['other', 'admin'] })
    try {
      await page.goto(url + '?tab=roles')
      await page.getByText('项目不存在', { exact: true }).waitFor()
      assert.doesNotMatch(await page.locator('body').innerText(), /林渡|张晨/)
      assert.equal((await page.request.get(studio + '/files/' + main.file_id + '/download')).status(), 404)
    } finally { await send(controls, { subject: ['default', 'admin'] }) }
    assert.deepEqual(await send(identities), before)
    console.log('PASS states', id, role)
  }
  if (!selected.length || selected.includes('states')) await states().catch(async error => {
    console.error(error, (await page.locator('body').innerText()).slice(-450))
    failures.push('states')
  })
  for (const [w, h] of sizes) {
    await Promise.all(['solid', 'mist'].flatMap(theme => ['zh-CN', 'en-US'].map(lang => check(w, h, lang, theme))))
  }
  for (const [file, bytes] of originals) {
    assert.deepEqual(await (await page.request.get(studio + '/files/' + file + '/download')).body(), bytes)
  }
  assert.deepEqual(await send(api + '/api/v1/film/tasks'), tasks)
  assert.deepEqual(failures, [])
} finally { await cleanup() }
