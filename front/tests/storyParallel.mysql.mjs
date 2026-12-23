import { createServer } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

// CANVAS_BROWSER_DATABASE_URL must point at a new isolated MySQL database.
assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/?#]+\/jellyfish_check_\w+$/)
// Refuse to drive another test run's backend, including a worker left by a timeout.
for (const port of [4931, 8931]) {
  const server = createServer().listen(port, '127.0.0.1')
  await once(server, 'listening')
  await new Promise(resolve => server.close(resolve))
}
const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-parallel-', port: 4931, apiPort: 8931,
})
try {
  const page = await device({ hasTouch: true })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const send = async (url, data) => {
    const response = await page.request.fetch(studio + url, { method: data ? 'POST' : 'GET', data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const project = async () => (await send('/projects', { id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市' })).id
  const id = await project()
  const path = '/projects/' + id + '/story-relations'
  const person = (display_name, identification) => send('/projects/' + id + '/story-identities', {
    request_id: crypto.randomUUID(), expected_revision: 0, attributes: { display_name, identification, kind: 'person' },
  })
  const jiang = await person('江涛', '剧作家')
  const lin = await person('林渡', '工程师')
  for (const semantic of ['older_sibling', 'partner', 'mentor']) {
    const reverse = semantic === 'mentor'
    await send(path, {
      source_id: reverse ? lin.id : jiang.id, target_id: reverse ? jiang.id : lin.id, semantic,
      term: semantic === 'older_sibling' ? '哥哥' : null, scope: '全剧', evidence: '依据' + semantic,
      condition: '条件' + semantic, expected_revision: 0, confirmed_setting: true, request_id: crypto.randomUUID(),
    })
  }
  const rows = (await send(path + '/' + jiang.id)).items
  assert.equal(rows.length, 3)
  const button = name => page.getByRole('button', { name })
  const plot = page.locator('.story-graph')
  const info = page.getByRole('region', { name: '图谱详情' })
  await page.goto(origin + '/projects/' + id)
  await page.getByText('故事资料', { exact: true }).first().click()
  await button(/江涛.*剧作家/).click()
  await button('打开关系图谱').click()
  // Sample the three strokes below the labels in the rendered canvas.
  async function selectStrokes() {
    const positions = await (await page.waitForFunction(() => {
      const starts = []
      for (const canvas of document.querySelectorAll('.story-graph canvas')) {
        const pixels = canvas.getContext('2d').getImageData(0, 195, canvas.width, 1).data
        for (let x = 0; x < canvas.width; x++) {
          if (pixels[x * 4 + 3] > 100 && !(pixels[x * 4 - 1] > 100)) starts.push(x)
        }
      }
      return starts.length === 3 && starts
    })).jsonValue()
    const selected = []
    for (const x of positions) {
      await plot.click({ position: { x, y: 195 } })
      const pressed = page.locator('.story-relations > button.story-source[aria-pressed=true]')
      const text = await pressed.innerText()
      const item = rows.find(row => text.includes(row.condition))
      await info.getByText(item.id).waitFor()
      selected.push(item.id)
    }
    assert.equal(new Set(selected).size, 3)
    return selected
  }
  const before = await selectStrokes()
  const rowButton = row => button(new RegExp(row.condition))
  for (const row of rows) {
    await rowButton(row).press('Enter')
    await info.getByText(row.id).waitFor()
    assert.ok(await info.evaluate(el => el.contains(document.activeElement)))
    assert.ok(await info.evaluate(el => getComputedStyle(el).outlineStyle !== 'none'))
    await page.keyboard.press('Escape')
    assert.ok(await rowButton(row).evaluate(el => el === document.activeElement && el.getBoundingClientRect().height >= 44))
  }
  await page.getByLabel('具体含义', { exact: true }).selectOption('partner')
  await rowButton(rows.find(row => row.semantic === 'mentor')).waitFor({ state: 'detached' })
  await page.getByLabel('具体含义', { exact: true }).selectOption('')
  await rowButton(rows.find(row => row.semantic === 'mentor')).waitFor()
  assert.deepEqual(await selectStrokes(), before)
  await page.setViewportSize({ width: 390, height: 844 })
  await plot.hover()
  await page.mouse.wheel(0, 1200)
  const readings = {
    older_sibling: '江涛 → 林渡 · 年长手足',
    partner: jiang.id < lin.id ? '江涛 ↔ 林渡 · 合伙人' : '林渡 ↔ 江涛 · 合伙人',
    mentor: '林渡 → 江涛 · 导师',
  }
  for (const row of rows) {
    await rowButton(row).tap()
    await info.getByText(row.id).waitFor()
    const text = await info.innerText()
    for (const field of [readings[row.semantic], row.condition, row.scope, row.evidence, row.term, '工程师', '剧作家']) {
      if (field) assert.ok(text.includes(field), text)
    }
    await info.getByRole('button', { name: '返回' }).tap()
    assert.ok(await rowButton(row).evaluate(el => el === document.activeElement && el.getBoundingClientRect().height >= 44))
  }
  const mentor = rows.find(row => row.semantic === 'mentor')
  await rowButton(mentor).tap()
  await page.getByRole('textbox', { name: '适用范围', exact: true }).fill('师徒时期')
  await page.getByLabel('确认独立社会关系设定').check()
  await Promise.all([
    page.waitForResponse(r => r.url().endsWith(path) && r.ok()),
    button('保存关系').tap(),
  ])
  const after = (await send(path + '/' + jiang.id)).items
  const others = items => items.filter(row => row.id !== mentor.id)
  assert.deepEqual(others(after), others(rows))
  assert.equal(after.find(row => row.id === mentor.id).scope, '师徒时期')
  const fresh = await device()
  await fresh.goto(origin + '/projects/' + id)
  await fresh.getByText('故事资料', { exact: true }).first().click()
  await fresh.getByRole('button', { name: /江涛.*剧作家/ }).click()
  await fresh.getByRole('button', { name: '打开关系图谱' }).click()
  await fresh.getByRole('button', { name: /师徒时期/ }).click()
  await fresh.getByRole('region', { name: '图谱详情' }).getByText(mentor.id).waitFor()
  assert.deepEqual(errors, [])
  console.log('parallel relations passed')
} finally { await cleanup() }
