// 隔离环境和受控主体见 backend/tests/support/file_media_access.py。
import { fileLayoutSizes } from './fileReviewLayouts.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile, rename } from 'node:fs/promises'
import { createImageProvider } from './fileGeneration.helpers.mjs'
import { chromium, request } from 'playwright'

const { SYNTH_GRANTS: grants, S12A_FRONT: web, S12A_API: baseURL } = process.env
assert.match(web, /^http:\/\/127\.0\.0\.1:412\d{2}$/)
assert.match(baseURL, /^http:\/\/127\.0\.0\.1:512\d{2}$/)
assert.match(grants, /^(?:\/private)?\/tmp\/(?:s12a-env\/)?(?:t\d{2}\.\w+|s12a\d{2})\/grants\.json$/)
const studio = '/api/v1/studio'
const files = studio + '/files'
const run = randomUUID().slice(0, 8)
const [a, b] = ['-a', '-b'].map(s => run + s)
const admin = await request.newContext({ baseURL })
const headers = { 'X-Synth-User': 'operator' }
const member = await request.newContext({ baseURL, extraHTTPHeaders: headers })
async function grant(source, target) {
  await writeFile(grants + '.new', JSON.stringify({ default: { operator: { [a]: source, [b]: target } } }))
  await rename(grants + '.new', grants)
}
async function data(response) {
  assert.ok(response.ok(), await response.text())
  return (await response.json()).data
}
const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
async function upload(name) {
  const file = { name: run + name + '.png', mimeType: 'image/png', buffer }
  return data(await admin.post(files + '/upload', { multipart: { project_id: a, file } }))
}
const saved = await readFile(grants)
const browser = await chromium.launch()
let provider
try {
  provider = await createImageProvider(admin)
  for (const id of [a, b]) await data(await admin.post(studio + '/projects', { data: { id, name: id, style: '真人都市' } }))
  await grant('operate', 'none')
  const image = await upload('-' + 'architecture'.repeat(10) + '-收尾')
  const path = files + '/' + image.id
  await data(await admin.put(path + '/projects/' + b + '?request_id=' + randomUUID()))
  const actors = studio + '/entities/actor'
  const uses = []
  for (const project_id of [a, a, a, a, b]) {
    const id = project_id + '-' + uses.length
    await data(await admin.post(actors, { data: { id, name: id + '-角色'.repeat(12), project_id } }))
    const item = await data(await admin.post(actors + '/' + id + '/images', { data: { file_id: image.id } }))
    uses.push(item.id)
  }
  console.log(run, image.id, uses)
  const verify = async () => {
    const [full, partial] = await Promise.all([admin.get(path).then(data), member.get(path).then(data)])
    assert.deepEqual(Object.keys(full.projects).sort(), [a,b])
    assert.equal(full.usage_count, 5)
    assert.equal(partial.visible_usage_count, 4)
    assert.equal(partial.usage_count, null)
    assert.deepEqual(Object.keys(partial.projects), [a])
    assert.deepEqual(await (await member.get(path + '/download')).body(), buffer)
  }
  await verify()
  await new Promise(resolve => setTimeout(resolve, 1100))
  for (let i = 0; i < 20; i++) await upload('-extra-' + i)
  await upload('excluded')
  const check = async (locale, theme) => {
    const zh = locale === 'zh-CN'
    const page = await browser.newPage({ locale, extraHTTPHeaders: headers, hasTouch: true })
    page.setDefaultTimeout(10000)
    await page.addInitScript(({ locale, theme }) => {
      localStorage.setItem('jellyfish_language', locale)
      localStorage.setItem('jellyfish_appearance', theme)
    }, { locale, theme })
    const search = page.getByLabel(zh ? '搜索文件名或标签' : 'Search filenames or tags')
    const preview = page.getByRole('button', { name: (zh ? '预览' : 'Preview ') + image.name, exact: true })
    const modal = page.getByRole('dialog')
    const focus = async locator => page.waitForFunction(el => document.activeElement === el, await locator.elementHandle())
    for (const [width, height] of fileLayoutSizes) {
      await page.setViewportSize({ width, height })
      const mode = width === 375 || width === 1440 ? (zh ? theme === 'mist' ? 'keyboard' : 'tap' : 'click') : width < 768 ? 'tap' : 'click'
      const activate = async locator => {
        if (mode === 'keyboard') {
          await locator.focus()
          await page.keyboard.press('Enter')
        } else await locator[mode]()
      }
      for (const project of [true, false]) {
        console.log('START', width, height, locale, theme, mode, project ? 'project' : 'global')
        await page.goto(web + (project ? '/projects/' + a + '?tab=files' : '/files'))
        await search.fill(run + '-')
        await search.press('Enter')
        const complete = page.getByText(zh ? /已显示全部 21 个文件/ : /Files shown .*21/).first()
        await complete.waitFor()
        await focus(search)
        assert.equal(await page.locator('.app-shell').getAttribute('data-appearance'), theme)
        if (!project) {
          const refreshed = page.waitForResponse(res => new URL(res.url()).pathname === files && res.request().method() === 'GET')
          await page.getByRole('button', { name: zh ? /刷\s*新/ : /Refresh/ }).click()
          await search.focus()
          await data(await refreshed)
          await complete.waitFor()
          await focus(search)
        }
        await complete.scrollIntoViewIfNeeded()
        await preview.scrollIntoViewIfNeeded()
        // A cover can be taller than the panel. Measure when activation happens, after browser scrolling.
        const offset = preview.evaluate(el => new Promise(resolve => el.addEventListener('click',
          () => resolve(el.closest('.app-workspace-scroll').scrollTop), { once: true })))
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && !scrollY))
        await activate(preview)
        const top = await offset
        assert.ok(top > 0)
        await modal.getByText('#' + image.id, { exact: true }).waitFor()
        await modal.getByText(zh ? /可见位置 4 处/ : /4 visible locations/).waitFor()
        assert.ok(!(await modal.innerText()).includes(b))
        assert.ok((await modal.innerText()).includes(image.name))
        assert.ok(await modal.evaluate(el => [el, ...el.querySelectorAll('.ant-modal-body, .ant-modal-title')]
          .every(node => node.scrollWidth <= node.clientWidth + 1)))
        const link = modal.getByRole('link').filter({ hasText: a + '-3' })
        if (width === 375 || width === 1440) {
          const [tab] = await Promise.all([page.waitForEvent('popup'), activate(link)])
          await tab.getByRole('button', { pressed: true, name: new RegExp(' ' + uses[3] + '$') }).waitFor()
          await tab.close()
          await page.bringToFront()
          await focus(link)
        }
        const remove = modal.getByRole('button', { name: zh ? '从项目移除' : 'Remove from project', exact: true })
        await activate(remove)
        if (!project) await modal.getByLabel(zh ? '移除归属的项目' : 'Project to remove this file from').selectOption(a)
        const warning = modal.getByText(zh ? /可能失去/ : /may lose access/)
        await warning.scrollIntoViewIfNeeded()
        await modal.getByRole('button', { name: zh ? '确认移除' : 'Confirm removal' }).click({ trial: true })
        await activate(modal.getByRole('button', { name: zh ? /取\s*消/ : 'Cancel' }))
        await remove.waitFor()
        if (mode === 'keyboard') await page.keyboard.press('Escape')
        else await activate(modal.locator('.ant-modal-close'))
        await modal.waitFor({ state: 'hidden' })
        await focus(preview)
        assert.equal(await search.inputValue(), run + '-')
        assert.equal(await preview.evaluate(el => el.closest('.app-workspace-scroll').scrollTop), top)
        console.log('PASS', width, height, locale, theme, mode, project ? 'project' : 'global', top)
      }
      await verify()
    }
    await page.close()
  }
  await Promise.all(['mist','solid'].flatMap(theme => ['zh-CN','en-US'].map(locale => check(locale, theme))))
  assert.equal(provider.calls.length, 0)
} finally {
  provider?.close()
  await browser.close()
  await writeFile(grants + '.new', saved)
  await rename(grants + '.new', grants)
  await member.dispose()
  await admin.dispose()
}
