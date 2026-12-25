import english from '../src/locales/en-US/ui.json' with { type: 'json' }
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { CHAPTER_IDENTITY_TEST: '1' },
  prefix: 'jellyfish-s05a2_t45-', port: 38445, apiPort: 39445,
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
  const name = '江涛LongNameLongNameLongName'
  const { id: libId } = await send(entities + 'actor', {
    id: crypto.randomUUID(), name, facial_features: '高鼻梁',
  })
  const library = entities + 'actor/' + libId
  const originals = new Map()
  const add = async color => {
    const png = await page.evaluate(color => {
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = color
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      return canvas.toDataURL().split(',')[1]
    }, color)
    const response = await page.request.post(studio + '/files/upload', { multipart: {
      file: { name: color + '.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') },
    } })
    assert.ok(response.ok(), await response.text())
    const file_id = (await response.json()).data.id
    originals.set(file_id, Buffer.from(png, 'base64'))
    return send(library + '/images', { file_id, view_angle: 'FRONT' })
  }
  await add('purple')
  const photo = await add('green')
  const source = await send(library)
  const sourceImages = await send(library + '/images')
  const failures = []
  const selected = process.argv.slice(2)
  const check = async (width, height, language, theme) => {
    const key = [width + 'x' + height, language, theme].join('-')
    if (selected.length && !selected.includes(key)) return
    const touch = width < 800
    const view = await device({ viewport: { width, height }, hasTouch: touch })
    const t = k => {
      if (language !== 'en-US') return k
      assert.ok(english[k], k)
      return english[k]
    }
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
    const role = (type, name) => view.getByRole(type, { name, exact: true })
    const menu = async name => {
      await hit('更多操作')
      await act(role('menuitem', t(name)))
    }
    try {
      const project_id = await project()
      const local = await send(entities + 'actor/image-source', {
        id: crypto.randomUUID(), project_id, source_id: libId, name: '江涛乙二',
        expected_actor_fields: { facial_features: '高鼻梁' }, expected_profile_images: [],
      })
      const url = entities + 'actor/' + local.id
      const changed = await page.request.patch(url, { data: {
        facial_features: '圆脸', expected_settings: { facial_features: '高鼻梁' },
      } })
      assert.ok(changed.ok(), await changed.text())
      await view.goto(origin + '/assets?tab=actor')
      await act(role('link', name))
      assert.equal(await view.locator('.app-shell').getAttribute('data-appearance'), theme)
      await menu('衍生演员')
      const dialog = role('dialog', t('衍生演员'))
      const photoChoice = role('checkbox', t('复制档案照 {{id}}').replace('{{id}}', photo.id))
      await act(photoChoice)
      assert.ok(!await photoChoice.isChecked())
      await dialog.getByText(t('将复制 {{count}} 张档案照').replace('{{count}}', 1), { exact: false }).waitFor()
      const back = dialog.getByRole('button', { name: t('返回') })
      const representative = [1440, 390, 1024].includes(width) && language === 'zh-CN' && theme === 'mist'
      if (representative) {
        await photoChoice.evaluate(node => node.scrollIntoView({ block: 'center' }))
        const offsets = await dialog.evaluate(node => [
          document.scrollingElement.scrollTop,
          Math.max(...Array.from(node.querySelectorAll('*'), child => child.scrollTop)),
        ])
        assert.equal(offsets[0], 0)
        assert.ok(offsets[1] > 0)
        await act(back)
        await act(role('button', t('继续编辑')))
        await role('button', t('继续编辑')).waitFor({ state: 'hidden' })
        await back.and(view.locator(':focus')).waitFor({ timeout: 3000 })
        assert.ok(!await photoChoice.isChecked())
        await view.keyboard.press('Tab')
        assert.ok(await dialog.evaluate(node => node.contains(document.activeElement)))
        await view.keyboard.press('Shift+Tab')
        await back.and(view.locator(':focus')).waitFor({ timeout: 3000 })
        console.log('FOCUS', key, offsets)
      }
      await act(back)
      await act(role('button', t('放弃修改并离开')))
      await dialog.waitFor({ state: 'hidden' })
      await view.goto(origin + '/projects/' + project_id + '?tab=actors')
      await act(role('button', local.name))
      await menu('从导入来源更新项目')
      await view.getByText(t('资产库') + ' · ' + name + ' → ' + t('项目资源') + ' · ' + local.name, { exact: true }).waitFor()
      await act(role('region', t('五官特征')).getByRole('button', { name: t('采用库端值'), exact: true }))
      const choice = label => role('checkbox', t(label) + ' #' + photo.id)
      await act(choice('设为主图'))
      assert.ok(await choice('追加档案照').isChecked())
      if (width < 768) {
        await hit('紧凑布局')
        assert.ok(await choice('追加档案照').isChecked())
      }
      await hit('预览更新')
      await view.getByText(t('设为主图') + ' · — → ' + t('追加档案照') + ' #' + photo.id, { exact: false }).waitFor()
      await hit('取消预览')
      assert.equal((await send(url)).facial_features, '圆脸')
      await hit('预览更新')
      const response = view.waitForResponse(r => r.url().endsWith('/' + libId + '/update-library-copy'))
      await hit('确认更新')
      const res = await response
      assert.ok(res.ok(), await res.text())
      assert.equal((await res.json()).data.target_id, local.id)
      assert.equal((await send(url)).facial_features, '高鼻梁')
      const rows = (await send(url + '/images')).items.filter(row => row.file_id)
      assert.equal(rows.length, 1)
      assert.ok(rows[0].is_primary && rows[0].file_id !== photo.file_id)
      console.log('PASS', key, local.id)
    } catch (error) {
      failures.push(key)
      console.error(key, error.message.slice(0, 600), (await view.locator('body').innerText()).slice(-520))
    } finally { await view.close() }
  }
  if (!selected.length || selected.includes('states')) {
    const project_id = await project()
    const local = await send(entities + 'actor/image-source', {
      id: crypto.randomUUID(), project_id, source_id: libId, name: '无图演员',
      expected_actor_fields: { facial_features: '高鼻梁' }, expected_profile_images: [],
    })
    const path = entities + 'actor/' + local.id
    const patch = async (from, to) => {
      const result = await page.request.patch(path, { data: {
        facial_features: to, expected_settings: { facial_features: from },
      } })
      assert.ok(result.ok(), await result.text())
    }
    await patch('高鼻梁', '圆脸')
    const url = origin + '/projects/' + project_id + '?tab=actors'
    const button = name => page.getByRole('button', { name, exact: true })
    const enter = async name => {
      const item = button(name)
      await item.and(page.locator(':enabled')).waitFor()
      await item.focus()
      assert.ok(await item.evaluate(node => document.activeElement === node))
      await item.press('Enter')
    }
    await page.goto(url)
    await enter(local.name)
    await page.locator('input[value="无图演员"]').waitFor()
    await enter('更多操作')
    const release = Promise.withResolvers()
    await page.route('**/actor/' + libId, async route => {
      await release.promise
      await route.continue()
    }, { times: 1 })
    try {
      await page.getByRole('menuitem', { name: '从导入来源更新项目', exact: true }).press('Enter')
      await page.getByRole('status').filter({ hasText: '加载中' }).first().waitFor()
    } finally { release.resolve() }
    await page.getByText('无匹配档案照', { exact: true }).waitFor()
    await page.keyboard.press('PageDown')
    const choice = page.getByRole('checkbox', { name: '设为主图 #' + photo.id, exact: true })
    await choice.press('Space')
    assert.ok(await choice.isChecked())
    await enter('预览更新')
    await enter('取消预览')
    await page.getByRole('region', { name: '五官特征', exact: true }).getByRole('button', { name: '采用库端值' }).press('Enter')
    await enter('预览更新')
    await patch('圆脸', '长脸')
    const pending = page.waitForResponse(r => r.url().endsWith('/update-library-copy'))
    await enter('确认更新')
    assert.equal((await pending).status(), 409)
    const warning = page.getByText(/资料已变化，请重新核对/).first()
    await warning.waitFor()
    await warning.scrollIntoViewIfNeeded()
    assert.ok(await warning.evaluate(node => {
      const box = node.getBoundingClientRect()
      return node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
    }))
    await enter('返回编辑')
    assert.equal((await send(path)).facial_features, '长脸')
    await enter('更多操作')
    await page.route('**/actor/' + libId, route => route.abort())
    await page.getByRole('menuitem', { name: '从导入来源更新项目', exact: true }).press('Enter')
    await page.getByRole('alert').filter({ hasText: '加载失败' }).waitFor()
    await enter('返回编辑')
    await send(controls, { subject: ['other', 'admin'] })
    try {
      await page.goto(url)
      await page.getByText('项目不存在', { exact: true }).waitFor()
      assert.doesNotMatch(await page.locator('body').innerText(), /无图演员|江涛/)
    } finally { await send(controls, { subject: ['default', 'admin'] }) }
    console.log('PASS states', local.id)
  }
  const sizes = [[683, 384], [1440, 900], [375, 768], [390, 844], [767, 800], [768, 800],
    [1024, 440], [1024, 768], [1366, 768], [1920, 1080]]
  for (const [w, h] of sizes) {
    await Promise.all(['solid', 'mist'].flatMap(theme => ['zh-CN', 'en-US'].map(lang => check(w, h, lang, theme))))
  }
  assert.deepEqual(await send(library), source)
  assert.deepEqual(await send(library + '/images'), sourceImages)
  for (const [file, bytes] of originals) {
    assert.deepEqual(await (await page.request.get(studio + '/files/' + file + '/download')).body(), bytes)
  }
  assert.deepEqual(await send(api + '/api/v1/film/tasks'), tasks)
  assert.deepEqual(failures, [])
} finally { await cleanup() }
