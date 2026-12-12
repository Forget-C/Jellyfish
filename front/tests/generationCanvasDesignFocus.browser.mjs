import { createStoryboardCanvas, storyboardCanvasApi, storyboardCanvasPath, withFixedSource } from './storyboard-canvas-fixture.mjs'
import { openCanvasCard, closeCanvasDetails } from './generationCanvasWorkbench.browser-helpers.mjs'
import { browserOutput, browserCleanup, captureBackend } from './browser-runtime.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))
const output = await browserOutput('jellyfish-design-focus-audit-')
const api = 'http://127.0.0.1:8694', base = `${api}/api/v1/studio/generation-canvases`
const backend = spawn('uv', ['run', '--no-sync', 'python', '-m', 'tests.generation_canvas_images_browser_server'], {
  cwd: join(root, '../backend'), env: { ...process.env, PYTHONPATH: join(root, '../backend'), UV_CACHE_DIR: '/tmp/jellyfish-uv-cache', CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'), CANVAS_BROWSER_PORT: '8694' }, stdio: ['ignore', 'pipe', 'pipe'],
})
captureBackend(backend, output)
let server, browser, page
const cleanup = browserCleanup(() => ({ browser, server, backend }))
try {
  let ready = false
  for (let attempt = 0; attempt < 80; attempt++) {
    if (backend.exitCode !== null) throw new Error('isolated backend exited')
    try { if ((await fetch(base)).ok) { ready = true; break } } catch {}
    await delay(250)
  }
  assert.ok(ready, 'isolated backend ready')
  server = await createServer({ root, cacheDir: join(output, 'vite-cache'), server: { host: '127.0.0.1', port: 4694, strictPort: true, open: false, proxy: { '/api': api } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL })
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  page.setDefaultTimeout(12000)
  page.on('pageerror', error => console.log('PAGE ERROR', error.message))
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const canvas = await createStoryboardCanvas(base, '全部设计卡焦点轮廓检查')
  const definitions = (await (await fetch(storyboardCanvasApi(base, canvas.id, `/catalog`))).json()).data.cards.filter(card => card.type.startsWith('direction.'))
  assert.deepEqual(definitions.map(card => card.type).sort(), ['direction.criterion', 'direction.shot'])
  const document = { ...canvas.document, cards: definitions.map(({ type }) => ({ id: type.split('.')[1], type, ...(type === 'direction.criterion' ? { acceptance_requirements: [{ id: 'key', content: '钥匙可见' }] } : {}) })) }
  const seeded = await fetch(storyboardCanvasApi(base, canvas.id), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ request_id: 'seed', expected_revision: 0, document: withFixedSource(canvas, document) }) })
  assert.ok(seeded.ok, await seeded.text())
  await page.goto(`http://127.0.0.1:4694${storyboardCanvasPath(canvas)}`)
  const failures = []
  let checked = 0
  const inspectFocus = async (control, kind, viewport) => {
    await control.scrollIntoViewIfNeeded()
    await control.focus()
    await control.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const paint = await control.evaluate(node => {
      const target = node.closest('.ant-select') || node.closest('.ant-input-number') || node
      const css = getComputedStyle(target), box = target.getBoundingClientRect()
      const outline = css.outlineStyle !== 'none' ? Math.max(0, parseFloat(css.outlineOffset) + parseFloat(css.outlineWidth)) : 0
      const shadow = css.boxShadow.replace(/rgba?\([^)]*\)/g, '').match(/-?[\d.]+px/g)?.map(parseFloat) || []
      const outset = Math.max(outline, shadow.length >= 4 ? shadow[2] + shadow[3] : 0)
      const clipped = []
      for (let parent = target.parentElement; parent; parent = parent.parentElement) {
        const style = getComputedStyle(parent), rect = parent.getBoundingClientRect()
        const left = rect.left + parent.clientLeft, top = rect.top + parent.clientTop
        const right = left + parent.clientWidth, bottom = top + parent.clientHeight
        const sides = []
        if (['auto', 'scroll', 'hidden', 'clip'].includes(style.overflowX)) {
          if (box.left - outset < left - 0.5) sides.push('left')
          if (box.right + outset > right + 0.5) sides.push('right')
        }
        if (['auto', 'scroll', 'hidden', 'clip'].includes(style.overflowY)) {
          if (box.top - outset < top - 0.5) sides.push('top')
          if (box.bottom + outset > bottom + 0.5) sides.push('bottom')
        }
        if (sides.length) clipped.push({ ancestor: parent.className, sides, overflow: { top: top - (box.top - outset), bottom: box.bottom + outset - bottom } })
      }
      const root = node.closest('.design-preset-editor')
      const font = getComputedStyle(node), placeholder = getComputedStyle(node, '::placeholder')
      return { label: node.getAttribute('aria-label') || node.id, clipped, font: { size: font.fontSize, weight: font.fontWeight, family: font.fontFamily }, family: (() => { const probe = document.createElement('span'); probe.style.fontFamily = root && getComputedStyle(root).getPropertyValue('--design-input-font') || ''; root?.append(probe); const family = getComputedStyle(probe).fontFamily; probe.remove(); return family })(), placeholder: { size: placeholder.fontSize, weight: placeholder.fontWeight } }
    })
    if (!await control.evaluate(node => !!node.closest('.design-title-row'))) {
      const size = '14px'
      assert.deepEqual(paint.font, { size, weight: '400', family: paint.family }, `${kind} ${paint.label}: consistent input typography`)
      if (await control.evaluate(node => node.matches('input, textarea'))) assert.deepEqual(paint.placeholder, { size, weight: '400' })
    }
    checked++
    if (paint.clipped.length) failures.push({ kind, viewport, ...paint })
  }
  for (const definition of definitions) {
    const id = definition.type.slice('direction.'.length)
    const detail = await openCanvasCard(page, id)
    assert.equal(await detail.getByText(/revision \d+|编辑沿用画布自动保存/).count(), 0)
    assert.equal(await detail.getByRole('button', { name: '整理布局', exact: true }).count(), 0)
    assert.equal(await detail.locator('summary').filter({ hasText: '查看已保存完整' }).count(), 0, `${id}: no redundant output preview`)
    assert.equal(await detail.getByRole('button', { name: /预设|高级设置|对比|应用|示例/ }).count(), 0)
    if (id === 'shot') {
      const labels = await detail.getByRole('textbox', { name: /内容$/ }).evaluateAll(fields => fields.map(field => field.getAttribute('aria-label')))
      assert.deepEqual(labels, ['可见结果内容', '叙事作用内容', '预计时长内容'])
      assert.equal(await detail.getByRole('region', { name: '镜头制作' }).evaluate(node => !!(node.compareDocumentPosition(document.querySelector('[aria-label="预计时长内容"]')) & Node.DOCUMENT_POSITION_PRECEDING)), true)
    }
    if (id === 'shot') {
      const box = await detail.boundingBox()
      assert.ok(box.width >= 760 && box.width <= 800 && box.height < 580, JSON.stringify(box))
      const [result, role, duration] = await detail.getByRole('textbox', { name: /内容$/ }).all()
      const [first, left, right] = await Promise.all([result, role, duration].map(field => field.boundingBox()))
      assert.ok(first.height <= 40 && first.y < left.y && left.y === right.y)
      assert.ok(left.width / right.width > 1.9 && left.width / right.width < 2.1)
      assert.ok(Math.abs(first.width - (right.x + right.width - left.x)) < 1)
      assert.match(await duration.getAttribute('aria-placeholder'), /3～5 秒/)
      assert.equal(await detail.getByText('设计参数', { exact: true }).count(), 0)
      await page.setViewportSize({ width: 390, height: 844 })
      await page.locator('.generation-card-editor:visible[data-narrow="true"]').waitFor()
      assert.ok((await role.boundingBox()).y < (await duration.boundingBox()).y)
      await page.setViewportSize({ width: 1440, height: 1000 })
      await page.locator('.generation-card-editor:visible[data-narrow="false"]').waitFor()
    }
    const heading = detail.locator('.design-preset-advanced-heading')
    assert.equal(await heading.evaluate(node => !!node.closest('.design-preset-advanced')), false, `${definition.title}: heading stays outside scrolling content`)
    const headingBox = await heading.boundingBox()
    await detail.locator('.design-preset-advanced').evaluate(node => { node.scrollTop = node.scrollHeight })
    assert.deepEqual(await heading.boundingBox(), headingBox, `${definition.title}: scrolling preserves the heading`)
    await detail.locator('.design-preset-advanced').evaluate(node => { node.scrollTop = 0 })
    assert.equal(await detail.locator('summary').filter({ hasText: /正向示例与反例|固定证据与前后态素材|参考素材与图片标记|直接素材参考/ }).count(), 0, `${id}: local references use candidate popovers`)
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 1440 ? 1000 : 844 })
      for (const token of await detail.locator('.generation-prompt-token').all()) assert.deepEqual(await token.evaluate(node => { const style = getComputedStyle(node); return [style.fontSize, style.fontWeight] }), ['14px', '400'])
      for (const metadata of await detail.locator('.design-field-metadata').all()) assert.deepEqual(await metadata.evaluate(node => { const style = getComputedStyle(node); return [style.fontSize, style.fontWeight, style.whiteSpace] }), [id === 'shot' ? '12px' : '11px', '400', 'nowrap'])
      const undo = detail.getByRole('button', { name: '撤销', exact: true })
      assert.equal(await undo.evaluate(node => { const box = node.getBoundingClientRect(), parent = node.closest('.generation-editor-actions').getBoundingClientRect(); return box.left >= parent.left && box.right <= parent.right && box.top >= parent.top && box.bottom <= parent.bottom }), true, `${id}: footer undo fits ${width}px`)
      const scopeButton = detail.getByRole('button', { name: /整卡适用限制/ })
      await scopeButton.click()
      for (const input of await detail.locator('.design-scope-panel input').all()) if (await input.isEnabled()) await inspectFocus(input, id, width)
      await scopeButton.click()
      await detail.locator('.design-scope-panel').waitFor({state:'hidden'})
      const before = checked
      const controls = detail.locator('[role="textbox"], input:not([type="hidden"]), textarea')
      for (const control of await controls.all()) {
        if (await control.isVisible() && await control.isEnabled()) await inspectFocus(control, id, width)
      }
      assert.ok(checked > before, `${id}: focused editor at ${width}px`)
      await detail.screenshot({ path: join(output, `${id}-focus-${width}.png`) })
      const editName = detail.getByRole('button', { name: /^编辑.*名称$/ })
      if (await editName.count()) {
        await editName.click()
        const input = detail.locator('.design-title-row input')
        await inspectFocus(input, id, width)
        await input.press('Escape')
      }
    }
    await closeCanvasDetails(page)
    await page.setViewportSize({ width: 1440, height: 1000 })
    console.log('CHECKED focus', definition.type)
  }
  const shot = await openCanvasCard(page, 'shot')
  const duration = shot.getByRole('textbox', { name: '预计时长内容' })
  await duration.fill('3～5 秒')
  const visible = shot.getByRole('textbox', { name: '可见结果内容' })
  const initial = await shot.boundingBox()
  await visible.fill('从窗外望向室内，人物沿墙慢慢前行。'.repeat(18))
  const expanded = await shot.boundingBox()
  assert.equal(expanded.y, initial.y)
  assert.ok(expanded.height > initial.height + 60)
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 480 })
    const bounds = await shot.boundingBox()
    assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 480)
    await duration.scrollIntoViewIfNeeded()
    const box = await duration.boundingBox()
    assert.ok(box.y >= bounds.y && box.y + box.height <= bounds.y + bounds.height)
  }
  await page.getByLabel('画布保存状态').getByText('已保存', { exact: true }).waitFor()
  await page.reload()
  await openCanvasCard(page, 'shot')
  assert.equal(await duration.innerText(), '3～5 秒')
  console.log('Focus controls checked:', checked)
  assert.deepEqual(failures, [], 'focused controls must retain their entire outline on all four sides')
} finally { await cleanup() }
