import assert from 'node:assert/strict'
import { closeCanvasDetails } from './generationCanvasWorkbench.browser-helpers.mjs'

export const fileLayoutSizes = [[683,384], [375,768], [1024,440], [1920,1080], [1440,900], [1366,768],
  [1024,768], [390,844], [767,800], [768,800]]

export async function verifyLayouts({ page, versions, read, file, reports, download, b }) {
  assert.match(process.env.CANVAS_BROWSER_DATABASE_URL, /@127\.0\.0\.1:33267\/jellyfish_check_s12b67_\d+$/)
  assert.equal(process.env.S3_ENDPOINT_URL, 'http://127.0.0.1:39367')
  assert.equal(process.env.CANVAS_BROWSER_PRIVATE_BUCKET, '1')
  const [report, used, note, current] = versions.map(v => v.file_id)
  const canvas = await read(b())
  const snapshot = () => Promise.all([read(file(report)), read(file(used)), read(file(note)), reports()])
  const initial = await snapshot()
  const bytes = await download(note)
  const copies = []
  for (let i = 0; i < 18; i++) {
    const upload = await page.request.post(file('upload'), { multipart: {
      file: { name: 'duplicate-'.repeat(10) + '.mp4', mimeType: 'video/mp4', buffer: bytes },
    } })
    assert.ok(upload.ok(), await upload.text())
    copies.push((await upload.json()).data.id)
  }
  const origin = new URL(page.url()).origin
  const source = page.url()
  console.log('matrix', source, report, used, note, current)

  // 对照公开目录的全量结果，排除一个同名副本后精确比对跨页清单。
  const list = await read(new URL('../files?page_size=100', file(report)).href)
  const expected = list.items.map(item => item.id).sort()
  assert.ok(expected.length > 24)
  console.log('originals', expected.length)
  async function check(locale, theme) {
    const zh = locale === 'zh-CN'
    const context = await page.context().browser().newContext({ locale, hasTouch: true })
    await context.addInitScript(({locale, theme}) => {
      window.__ENV = { BACKEND_URL: window.location.origin }
      localStorage.setItem('jellyfish_language', locale)
      localStorage.setItem('jellyfish_appearance', theme)
    }, {locale, theme})
    const tab = await context.newPage()
    tab.setDefaultTimeout(20000)
    const button = name => tab.getByRole('button', { name, exact: true })
    const dialog = tab.getByRole('dialog')
    const row = id => dialog.locator('[data-review-id="' + id + '"]')
    for (const [width, height] of fileLayoutSizes) {
      const mode = width < 768 ? 'tap' : width === 768 ? 'keyboard' : 'click'
      const act = locator => mode === 'keyboard' ? locator.press('Enter') : locator[mode]()
      console.log('start', locale, theme, width, height)
      await tab.setViewportSize({ width, height })
      await tab.goto(source)
      await button(zh ? '画布成果' : 'Canvas results').waitFor()
      await closeCanvasDetails(tab)
      await act(button(zh ? '画布成果' : 'Canvas results'))
      await act(tab.getByRole('button', { name: zh ? /^预览 / : /^Preview / }).first())
      const link = tab.getByRole('link', { name: zh ? '在文件管理中查看当前画布' : 'View this canvas in File Manager' })
      const [popup] = await Promise.all([tab.waitForEvent('popup'), act(link)])
      await popup.setViewportSize({ width, height })
      const params = new URL(popup.url()).searchParams
      assert.deepEqual(['project','chapter','canvas'].map(key => params.get(key)),
        ['canvas-project', initial[1].canvas_locations[0].chapter_id, canvas.id])
      const id = params.get('file')
      assert.ok(id)
      await popup.getByRole('dialog').getByText('#' + id, { exact: true }).waitFor()
      await popup.keyboard.press('Escape')
      await popup.locator('[data-file-id="' + id + '"] button:focus').waitFor()
      await popup.close()
      await tab.bringToFront()
      await link.waitFor()
      await tab.goto(origin + '/files')
      await tab.locator('[data-file-id]').first().waitFor()
      await act(button(zh ? '批量管理' : 'Manage multiple projects'))
      const all = button(zh ? '全选筛选结果' : 'Select all results')
      await all.click({ trial: true })
      const selection = tab.waitForResponse(res => new URL(res.url()).pathname.endsWith('/files/selection'))
      await all.press('Enter')
      assert.deepEqual((await (await selection).json()).data.sort(), expected)
      const first = tab.locator('[data-file-id]').first()
      const excluded = await first.getAttribute('data-file-id')
      assert.ok(copies.includes(excluded))
      const box = first.getByRole('checkbox')
      await first.locator('input[type=checkbox]:checked').waitFor({ state: 'attached' })
      await box.uncheck()
      await tab.locator('.file-load-status').scrollIntoViewIfNeeded()
      await tab.getByText(zh ? /已显示全部 .* 个文件/ : /Files shown .*\d+/).first().scrollIntoViewIfNeeded()
      await act(button(zh ? '删除文件' : 'Delete file'))
      await dialog.getByRole('status').waitFor()
      assert.equal(await dialog.locator('[data-review-id]').count(), 0)
      await act(button(zh ? '查看明细' : 'View details'))
      await row(report).waitFor()
      const observed = await dialog.locator('[data-review-id]').evaluateAll(rows => rows.map(el => el.dataset.reviewId).sort())
      assert.deepEqual(observed, expected.filter(id => id !== excluded))
      assert.equal(await row(report).getByRole('checkbox').isChecked(), false)
      assert.equal(await row(used).getByRole('checkbox').isDisabled(), true)
      assert.equal(await row(note).getByRole('checkbox').isChecked(), false)
      assert.equal(await row(copies.find(key => key !== excluded)).getByRole('checkbox').isChecked(), true)
      await dialog.getByText(zh ? /原件不可恢复/ : /cannot be restored or reviewed/).scrollIntoViewIfNeeded()
      const impacts = row(report).getByRole('button', { name: zh ? /查看验收报告/ : /View review report/ })
      assert.equal(await impacts.count(), 2)
      await act(impacts.first())
      await row(report).locator('button[aria-expanded="true"]').waitFor()
      await row(report).getByRole('checkbox').check()
      assert.equal(await row(note).getByRole('checkbox').isChecked(), false)
      await act(row(used).locator('summary'))
      const location = row(used).locator('a[href*="/canvases/"]').first()
      await location.scrollIntoViewIfNeeded()
      if (width === 1440) {
        const [shot] = await Promise.all([tab.waitForEvent('popup'), act(location)])
        await shot.setViewportSize({ width, height })
        const card = initial[1].canvas_locations[0].card_id
        assert.equal(new URL(shot.url()).searchParams.get('card'), card)
        await shot.locator('[data-card-id="' + card + '"]').waitFor()
        await shot.close()
        await tab.bringToFront()
        assert.ok(await row(report).getByRole('checkbox').isChecked())
      }
      assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      assert.equal(await tab.locator('.app-shell').getAttribute('data-appearance'), theme)
      await act(button(zh ? '取消整单' : 'Cancel batch'))
      await dialog.waitFor({ state: 'hidden' })
      assert.deepEqual(await snapshot(), initial)
      console.log('PASS', locale, theme, width, height, mode, id, excluded)
    }
    await context.close()
  }
  await Promise.all(['mist','solid'].flatMap(theme => ['zh-CN','en-US'].map(locale => check(locale, theme))))
}
