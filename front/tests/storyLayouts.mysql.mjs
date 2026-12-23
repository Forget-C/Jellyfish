import english from '../src/locales/en-US/ui.json' with { type: 'json' }
import { createServer } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

// CANVAS_BROWSER_DATABASE_URL must point at a new isolated MySQL database.
assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/?#]+\/jellyfish_check_\w+$/)
// Refuse to drive another test run's backend, including a worker left by a timeout.
for (const port of [4836, 8836]) {
  const server = createServer().listen(port, '127.0.0.1')
  await once(server, 'listening')
  await new Promise(resolve => server.close(resolve))
}
const { studio, origin, device, output, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-story-layouts-', port: 4836, apiPort: 8836,
})
try {
  const page = await device()
  const send = async (url, data) => {
    const response = await page.request.fetch(studio + url, { method: data ? 'POST' : 'GET', data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const { id } = await send('/projects', { id: crypto.randomUUID(), name: '任职年谱', style: '真人都市' })
  const path = '/projects/' + id + '/story-relations'
  const person = (display_name, identification) => send('/projects/' + id + '/story-identities', {
    request_id: crypto.randomUUID(), expected_revision: 0, attributes: { display_name, identification, kind: 'person' },
  })
  const name = '江涛' + 'UnbrokenLongName'.repeat(4)
  const jiang = await person(name, '剧作家')
  const lin = await person(name, '工程师')
  const evidence = '早期聘书' + 'TheAppointmentLetter'.repeat(10)
  const team = await send('/projects/' + id + '/story-identities', {
    request_id: crypto.randomUUID(), expected_revision: 0, attributes: { display_name: '救援队', kind: 'group' },
  })
  const link = (source_id, start_year, end_year, evidence) => send(path, {
    request_id: crypto.randomUUID(), expected_revision: 0, source_id, target_id: team.id, evidence,
    semantic: 'employed', scope: '全剧', confirmed_setting: true, position: '队长', start_year, end_year,
  })
  const early = await link(jiang.id, 1, 2, evidence)
  await link(jiang.id, 5, 8, '复聘通知')
  await link(lin.id, 3, 6, '救援队名册')
  async function check(width, height, theme, language) {
    const key = [width + 'x' + height, theme, language].join('-')
    console.log('START', key)
    const view = await device({ viewport: { width, height }, hasTouch: true })
    view.setDefaultTimeout(30000)
    const shot = stage => view.screenshot({ path: output + '/' + key + '-' + stage + '.png', animations: 'disabled' })
    await view.addInitScript(({ theme, language }) => {
      localStorage.setItem('jellyfish_appearance', theme)
      localStorage.setItem('jellyfish_language', language)
    }, { theme, language })
    const t = key => language === 'en-US' ? english[key] : key
    const button = key => view.getByRole('button', { name: t(key), exact: true })
    const field = key => view.getByLabel(t(key), { exact: true })
    const activate = item => width < 800 ? item.tap() : item.click()
    const fit = async () => {
      const overflow = await view.locator('.story-grid, .story-grid *, .project-workbench-content, .ant-modal-content, .ant-modal-content *').evaluateAll(nodes =>
        nodes.filter(n => n.clientWidth && n.scrollWidth > n.clientWidth + 2 && !n.matches('input, textarea, select'))
          .map(n => [n.tagName, n.className, n.clientWidth, n.scrollWidth, n.innerText?.slice(0, 30)]))
      assert.deepEqual(overflow, [])
    }
    await view.goto(origin + '/projects/' + id)
    const entry = view.getByText(t('故事资料'), { exact: true })
    await entry.first().waitFor({ state: 'attached' })
    if (!await entry.first().isVisible()) await activate(button('打开项目导航'))
    await activate(entry.filter({ visible: true }).first())
    const row = view.getByRole('button', { name: /江涛.*剧作家/ })
    await row.waitFor()
    assert.equal(await view.locator('.app-shell').getAttribute('data-appearance'), theme)
    await fit()
    const dialog = view.getByRole('dialog')
    await activate(view.getByRole('button', { name: t('待核对') + ' · 1' }))
    await activate(dialog.getByRole('button', { name: new RegExp(t('疑似重复')) }))
    await button('返回待核对列表').waitFor()
    await fit()
    await view.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    if (width >= 1024) await row.press('Enter')
    else await activate(row)
    await button('打开关系图谱').waitFor()
    await fit()
    await activate(button('打开关系图谱'))
    await view.locator('.story-graph canvas').first().waitFor({ timeout: 45000 })
    await activate(button('适应视图'))
    const edge = view.getByRole('button', { name: /救援队.*队长.*1 – 2/ })
    await activate(edge)
    const info = view.getByRole('region', { name: t('图谱详情') })
    await info.getByText(early.id, { exact: true }).waitFor()
    assert.ok((await info.innerText()).includes(evidence))
    await fit()
    await info.scrollIntoViewIfNeeded()
    await shot('graph')
    await info.press('Escape')
    assert.ok(await edge.evaluate(node => node === document.activeElement))
    assert.equal(await field('独立设定依据').inputValue(), evidence)
    await button('保存关系').scrollIntoViewIfNeeded()
    assert.ok(await button('保存关系').evaluate(node => {
      const box = node.getBoundingClientRect()
      return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight &&
        node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
    }))
    await activate(button('移除身份'))
    await dialog.getByText(new RegExp(early.id)).scrollIntoViewIfNeeded()
    assert.ok(await button('确认移除').isDisabled())
    await fit()
    await shot('preview')
    await activate(button('取消移除'))
    await dialog.waitFor({ state: 'hidden' })
    if (await button('返回列表').isVisible()) await activate(button('返回列表'))
    else await view.goBack()
    await row.waitFor()
    if (width === 375 && theme === 'mist' && language === 'zh-CN') {
      await activate(row)
      const updated = '剧作家 · 长篇小说作者'
      await field('辨识说明').fill(updated)
      const identities = '/projects/' + id + '/story-identities'
      const [response] = await Promise.all([
        view.waitForResponse(r => r.url().endsWith(identities) && r.request().method() === 'POST'),
        activate(button('保存设定')),
      ])
      const receipt = (await response.json()).data
      assert.equal(receipt.attributes.identification, updated)
      assert.deepEqual(await send(identities + '/' + jiang.id), receipt)
      await view.reload()
      assert.equal(await field('辨识说明').inputValue(), updated)
    }
    await view.context().close()
    console.log('PASS', width, height, theme, language)
  }
  const sizes = [
    [767, 800], [768, 800], [683, 384], [1024, 440], [390, 844],
    [1024, 768], [1366, 768], [1440, 900], [1920, 1080], [375, 768],
  ]
  console.log(output)
  const before = await send(path + '/' + jiang.id)
  for (const [width, height] of sizes) {
    await Promise.all(['solid', 'mist'].flatMap(theme =>
      ['en-US', 'zh-CN'].map(language => check(width, height, theme, language))))
  }
  // Editing the identity refreshes the query basis but leaves both employment periods intact.
  const after = await send(path + '/' + jiang.id)
  assert.deepEqual(after.items, before.items)
  assert.notEqual(after.basis, before.basis)
} finally { await cleanup() }
