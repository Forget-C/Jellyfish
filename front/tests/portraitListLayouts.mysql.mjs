import { personLayouts, tabTo } from './personLayouts.mjs'
import { assignActor } from './lookConfirmations.mjs'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const english = JSON.parse(readFileSync(new URL('../src/locales/en-US/ui.json', import.meta.url), 'utf8'))
const selected = process.env.S05A3_LAYOUTS ? process.env.S05A3_LAYOUTS.split(',') : []
for (const key of selected) {
  assert.ok(personLayouts.some(layout => layout.key === key), 'Unknown S05A3_LAYOUTS key: ' + key)
}
const requested = personLayouts.filter(layout => !selected.length || selected.includes(layout.key))

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { CHAPTER_IDENTITY_TEST: '1' },
  prefix: 's05a6_t36-', port: 28636, apiPort: 29636,
})
try {
  const page = await device({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const tasks = await send(api + '/api/v1/film/tasks')
  const entities = studio + '/entities/'
  const project = async () => (await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '青山剧组', style: '真人都市',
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
  const id = await project()
  const name = '江涛' + 'LongName'.repeat(6)
  const roleName = '林渡' + 'LongName'.repeat(6)
  const role = await create('character', roleName, id)
  const url = origin + '/projects/' + id
  const entries = []
  for (const scope of [null, id]) {
    const actor = await create('actor', name, scope)
    const main = await add(actor, scope ? 'blue' : 'red', 'FRONT', scope)
    const side = await add(actor, scope ? 'gold' : 'green', 'RIGHT', scope)
    const other = await add(actor, scope ? 'purple' : 'pink', 'RIGHT', scope)
    entries.push({ scope, actor, main, side, other, before: await send(actor + '/images') })
    if (scope) await assignActor(send, role, actor.split('/').at(-1))
  }
  const completed = []
  const failures = []
  // 同名夹具以 entries[1] 为默认演员。只读核对所选组合的档案、来源和角色。
  const check = async ({ width, height, language, theme, key }) => {
    const touch = width < 800
    const view = await device({ viewport: { width, height }, hasTouch: touch })
    const t = k => language === 'en-US' ? english[k] ?? k : k
    const button = name => view.getByRole('button', { name: t(name), exact: true })
    const act = async item => {
      if (width === 1440) {
        // 仅从前一动作的焦点继续，定位器只观察，不以直接聚焦替代键盘可达。
        await item.waitFor()
        if (await item.evaluate(node => node.matches('.ant-image-preview-close, .ant-modal-close'))) {
          return view.keyboard.press('Escape')
        }
        await tabTo(view, item)
        return view.keyboard.press('Enter')
      }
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
      view.setDefaultTimeout(8000)
      view.setDefaultNavigationTimeout(60000)
      const checkBody = async () => assert.ok(await view.evaluate(() =>
        document.documentElement.scrollWidth <= innerWidth && scrollY === 0))
      for (const { scope, main, side, other } of entries) {
        const path = scope ? url + '?tab=actors' : origin + '/assets?tab=actor'
        await view.goto(path)
        const entry = scope ? button(name) : view.getByRole('link', { name, exact: true })
        await entry.waitFor({ timeout: 45000 })
        assert.equal(await view.locator('.app-shell').getAttribute('data-appearance'), theme)
        assert.deepEqual(await view.evaluate(() => [innerWidth, innerHeight]), [width, height])
        await view.getByText(t('设定创建'), { exact: true }).first().waitFor()
        await checkBody()
        await view.getByText(scope ? '青山剧组' : t('资产库'), { exact: false }).and(view.locator(':visible')).first().waitFor()
        await act(entry)
        await view.locator('input[value="' + name + '"]').waitFor()
        const tab = view.getByRole('tab', { name: t('图片'), exact: true })
        if (await tab.isVisible()) await act(tab)
        await view.locator('.actor-feature-trigger img[src*="' + main.file_id + '"]').waitFor()
        await checkBody()
        const compact = await tab.isVisible()
        if (!compact) {
          const [left, right] = await view.locator('.actor-detail-layout > section').evaluateAll(
            nodes => nodes.map(n => n.getBoundingClientRect()))
          assert.ok(left.right <= right.left)
        }
        await hit('查看多角度图片')
        const card = file => view.locator('.actor-picture-card').filter({ has: view.locator('img[src*="' + file.file_id + '"]') })
        await card(main).getByText(t('主图'), { exact: true }).waitFor()
        await card(main).getByText(t('视角默认'), { exact: true }).waitFor()
        await act(view.getByRole('tab', { name: t('右侧') }))
        await card(side).getByText(t('视角默认'), { exact: true }).waitFor()
        await act(card(other).getByRole('button', { name: /放大|Zoom|Enlarge/i }).first())
        const preview = view.locator('.ant-image-preview-img[src*="' + other.file_id + '"]')
        await preview.waitFor()
        await preview.evaluate(img => img.decode())
        await act(view.locator('.ant-image-preview-close'))
        await preview.waitFor({ state: 'hidden' })
        await act(view.locator('.ant-modal-close:visible').last())
        await view.locator('.ant-modal:visible').waitFor({ state: 'hidden' })
        const focus = await button('查看多角度图片').evaluate(node => node === document.activeElement)
        if (width === 1440) assert.ok(focus)
        await checkBody()
        await hit('返回')
        await entry.waitFor()
        console.log(key, scope ? 'project' : 'library', compact ? 'tabs' : 'columns', { focus }, view.url())
      }
      await view.goto(url + '?tab=roles')
      await view.getByText(t('{{count}} 套造型').replace('{{count}}', '0')).waitFor()
      await view.locator('.project-resource-description').getByText(name, { exact: true }).waitFor()
      await checkBody()
      await hit(roleName)
      await button(t('默认演员 · {{name}}').replace('{{name}}', name)).waitFor()
      await hit('返回')
      await button(roleName).waitFor()
      await checkBody()
      for (const { actor, before } of entries) assert.deepEqual(await send(actor + '/images'), before)
      assert.equal((await send(role)).default_actor_id, entries[1].actor.split('/').at(-1))
      completed.push(key)
      console.log('PASS', key, view.url())
    } catch (error) {
      console.error(key, error, (await view.locator('body').innerText()).slice(-500))
      failures.push(key)
    } finally { await view.close() }
  }
  for (const layout of requested) await check(layout)
  for (const [file, bytes] of originals) {
    assert.deepEqual(await (await page.request.get(studio + '/files/' + file + '/download')).body(), bytes)
  }
  assert.deepEqual(await send(api + '/api/v1/film/tasks'), tasks)
  assert.deepEqual(failures, [])
  assert.deepEqual(completed, requested.map(layout => layout.key))
} finally { await cleanup() }
