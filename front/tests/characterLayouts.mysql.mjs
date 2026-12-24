import { assignActor } from './lookConfirmations.mjs'
import english from '../src/locales/en-US/ui.json' with { type: 'json' }
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, output, device, cleanup } = await storyRuntime({
  prefix: 's05a40-', port: 15140, apiPort: 18140, env: { PORTRAIT_BROWSER_FIXTURE: '1' },
})
try {
  const setup = await device()
  const { send } = storyboardRequests(setup, api + '/test/runtime-controls')
  const project_id = crypto.randomUUID()
  await send(studio + '/projects', { id: project_id, name: '布局核对', style: '真人都市' })
  const create = (kind, name) => send(studio + '/entities/' + kind, {
    id: crypto.randomUUID(), project_id, name, description: kind === 'actor' ? undefined : '短发，绿色衬衣',
  })
  const actor = await create('actor', '江涛')
  const current = await create('actor', '吴凡')
  const role = await create('character', '林渡' + 'LongName'.repeat(6))
  await create('character', '无图角色')
  const entity = studio + '/entities/character/' + role.id
  await assignActor(send, entity, current.id)
  const looks = entity + '/looks'
  const image = async (color, target = looks + '/uploads') => {
    await setup.setContent('<body style="background:' + color + '">' + color)
    const file = { name: color + '.png', mimeType: 'image/png',
      buffer: await setup.screenshot({ clip: { x: 0, y: 0, width: 128, height: 128 } }) }
    const response = await setup.request.post(target, { multipart: { file } })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const portrait = await send(entity + '/images', {
    file_id: (await image('cyan', studio + '/files/upload')).id, view_angle: 'FRONT',
  })
  const look = async (name, colors) => {
    const images = []
    for (const [color, view_angle] of colors) images.push({ upload_id: await image(color), view_angle })
    return send(looks + '/confirm-uploads', { request_id: crypto.randomUUID(), name, images })
  }
  const work = await look('工装' + 'UnbrokenLongLook'.repeat(5), [['gold', 'FRONT'], ['pink', 'FRONT'], ['lime', 'LEFT']])
  const other = await look('晚宴', [['orange', 'BACK']])
  await send(looks + '/' + work.id + '/images/' + work.images[0].id + '/actor', { actor_id: actor.id }, 'PUT')
  console.log(output, project_id)
  const failures = []
  async function check(width, height, language, theme, mode) {
    const key = [width + 'x' + height, language, theme, mode ?? 'layout'].join('-')
    const touch = mode ? mode === 'touch' : width < 800
    const page = await device({ viewport: { width, height }, hasTouch: touch })
    const t = key => language === 'en-US' ? english[key] ?? key : key
    const button = key => page.getByRole('button', { name: t(key), exact: true })
    const field = key => page.getByLabel(t(key), { exact: true })
    const act = async item => {
      if (mode === 'keyboard') {
        await item.click({ trial: true })
        return item.press('Enter')
      }
      return touch ? item.tap() : item.click()
    }
    const hit = key => act(button(key))
    const fit = async () => {
      await page.locator('.ant-modal-container:visible').last().waitFor()
      await page.locator('.ant-modal-container:visible').last().scrollIntoViewIfNeeded()
      for (const modal of await page.locator('.ant-modal-container:visible').all()) {
        const box = await modal.boundingBox()
        assert.ok(box.y >= 0 && box.y + box.height <= height + 1, JSON.stringify(box))
        const title = await modal.locator('.ant-modal-title').boundingBox()
        const close = await modal.locator('.ant-modal-close').boundingBox()
        assert.ok(title.x + title.width <= close.x + 1, JSON.stringify({ title, close }))
      }
      const overflow = await page.locator('.project-asset-detail-view,.ant-modal-body,.ant-modal-container,.ant-modal-title,.ant-modal-body button span,.actor-picture-heading,.resource-editor-body,.ant-modal-footer,.ant-modal-body button').evaluateAll(nodes =>
        nodes.filter(n => n.clientWidth && n.scrollWidth > n.clientWidth + 2)
          .map(n => [n.className, n.clientWidth, n.scrollWidth, n.innerText.slice(0, 30)]))
      assert.deepEqual(overflow, [])
    }
    await page.addInitScript(({ theme, language }) => {
      localStorage.setItem('jellyfish_appearance', theme)
      localStorage.setItem('jellyfish_language', language)
    }, { theme, language })
    try {
      await page.goto(origin + '/projects/' + project_id + '?tab=roles')
      // 两份资料可能同秒建档，窄屏每页只有一张卡，不能假设哪位排在首页。
      await button('无图角色').or(button(role.name)).first().waitFor({ timeout: 45000 })
      const returnToFirst = !await button('无图角色').isVisible()
      if (returnToFirst) await hit('下一页')
      await button('无图角色').waitFor()
      await page.getByText(t('暂无封面'), { exact: true }).first().waitFor()
      if (returnToFirst) await hit('上一页')
      else if (!await button(role.name).isVisible()) await hit('下一页')
      await hit(role.name)
      page.setDefaultTimeout(18000)
      assert.equal(await page.locator('.app-shell').getAttribute('data-appearance'), theme)
      await hit(t('默认演员 · {{name}}').replace('{{name}}', current.name))
      await page.getByRole('radio', { name: actor.name }).check()
      assert.ok(await button('保存选角').isEnabled())
      await page.keyboard.press('Escape')
      await page.getByRole('dialog').waitFor({ state: 'hidden' })
      const tab = page.getByRole('tab', { name: t('图片'), exact: true })
      if (await tab.isVisible()) await act(tab)
      await button('查看多角度图片').waitFor()
      await hit('定妆照')
      const choose = look => act(button(look.name).and(page.locator('button[aria-pressed]')))
      await choose(other)
      await choose(work)
      await button('保留此图用于当前选角').waitFor()
      await fit()
      const photo = page.getByRole('group').getByRole('button', { name: work.name, exact: true }).first()
      await act(photo)
      const preview = page.locator('img.ant-image-preview-img')
      await preview.waitFor()
      const src = await preview.getAttribute('src')
      if (mode === 'keyboard') await page.keyboard.press('ArrowRight')
      else await act(page.locator('.ant-image-preview-switch-next'))
      await page.waitForFunction(old => {
        const img = document.querySelector('img.ant-image-preview-img')
        return img?.naturalWidth && img.getAttribute('src') !== old
      }, src)
      if (mode === 'keyboard') await page.keyboard.press('Escape')
      else await act(page.locator('.ant-image-preview-close'))
      await preview.waitFor({ state: 'hidden' })
      assert.ok(await photo.evaluate(node => document.activeElement === node))
      if (mode) {
        const controls = api + '/test/runtime-controls'
        const saved = (await send(looks)).find(row => row.id === work.id)
        const target = saved.images.find(i => i.view_angle === 'FRONT' && !i.is_view_default)
        const row = page.getByRole('group').filter({ has: page.locator('img[src*="' + target.file_id + '"]') })
        const setDefault = row.getByRole('button', { name: t('设为{{label}}默认图').replace('{{label}}', t('正面')) })
        const change = async status => {
          await setDefault.and(page.locator(':enabled')).waitFor()
          const response = page.waitForResponse(r => r.url().endsWith('/selection/view-default'))
          await act(setDefault)
          assert.equal((await response).status(), status)
          const fresh = (await send(looks)).find(item => item.id === work.id)
          assert.equal(fresh.images.find(i => i.id === target.id).is_view_default, status === 200)
        }
        await send(controls, { unavailable_media_key: 'files/' + target.file_id + '.png' })
        try {
          await change(409)
          await page.getByRole('alert').first().waitFor()
        } finally { await send(controls, { unavailable_media_key: null }) }
        await change(200)
        await row.getByText(t('视角默认'), { exact: true }).waitFor()
        await hit('编辑定妆照')
        const name = field('套名')
        await name.fill('未保存的套名')
        await choose(other)
        await hit('继续编辑')
        await button('继续编辑').waitFor({ state: 'hidden' })
        assert.equal(await name.inputValue(), '未保存的套名')
        await hit('取消编辑')
        await hit('放弃修改并离开')
        await button('放弃修改并离开').waitFor({ state: 'hidden' })
      }
      await act(button('移除图片').first())
      await button('确认移除').waitFor()
      const readable = async key => {
        if (language === 'en-US') assert.ok(english[key], key)
        const notice = page.getByText(t(key), { exact: true })
        await notice.scrollIntoViewIfNeeded()
        const box = await notice.boundingBox()
        assert.ok(box && box.x >= 0 && box.x + box.width <= width + 1 && box.y >= 0 && box.y + box.height <= height + 1, key)
        assert.ok(await notice.evaluate(node => node.scrollHeight <= node.clientHeight + 1 && node.scrollWidth <= node.clientWidth + 1))
      }
      await readable('仅从本套移除，缺失的默认图在同一视角内补选。原件保留在项目文件中。')
      await hit('取消')
      await hit('生成定妆照')
      const angle = page.getByRole('checkbox', { name: t('侧面'), exact: true })
      if (mode === 'keyboard') {
        await angle.click({ trial: true })
        await angle.press('Space')
      } else await act(angle)
      assert.ok(await angle.isChecked())
      await hit('预览提示词')
      const instruction = field('本次附加要求')
      await instruction.fill('红色背景')
      const side = page.getByRole('tab', { name: t('侧面'), exact: true })
      await side.waitFor()
      assert.ok(await instruction.evaluate(input => input === document.activeElement))
      await act(side)
      const prompt = await page.getByRole('textbox', { name: t('最终提示词') }).inputValue()
      assert.ok(prompt.includes(work.name) && prompt.includes('红色背景'))
      assert.equal(await instruction.inputValue(), '红色背景')
      await fit()
      await hit('取消')
      await hit('进入资产库')
      await page.getByAltText(t('入库图片 {{id}}').replace('{{id}}', portrait.id)).waitFor()
      await readable('将角色转为独立演员，只复制下列档案照并保留主图和各视角默认图。定妆照、角色设定、选角和生成记录留在项目中。')
      assert.ok(await button('确认入库').isEnabled())
      await hit('返回编辑')
      await hit('返回')
      await button(role.name).waitFor()
      await page.waitForSelector('[data-project-asset-id="' + role.id + '"]:focus')
      assert.equal((await send(entity)).default_actor_id, current.id)
      console.log('PASS', key)
    } catch (e) {
      console.log((await page.locator('body').innerText()).slice(-450))
      await page.screenshot({ path: output + '/' + key + '.png' })
      console.error('FAIL', key, e)
      failures.push(key)
    } finally { await page.close() }
  }
  const sizes = [
    [683, 384], [375, 768], [390, 844], [767, 800], [768, 800],
    [1024, 440], [1024, 768], [1366, 768], [1440, 900], [1920, 1080],
  ]
  const original = await send(looks)
  for (const [width, height] of sizes) {
    await Promise.all(['mist', 'solid'].flatMap(theme =>
      ['zh-CN', 'en-US'].map(language => check(width, height, language, theme))))
  }
  assert.deepEqual(await send(looks), original)
  for (const [width, height] of [[375, 768], [1440, 900]]) {
    for (const mode of ['keyboard', 'touch', 'mouse']) await check(width, height, 'zh-CN', 'mist', mode)
  }
  assert.deepEqual((await send(api + '/test/runtime-controls')).media_calls, [])
  assert.deepEqual(failures, [])
} finally { await cleanup() }
