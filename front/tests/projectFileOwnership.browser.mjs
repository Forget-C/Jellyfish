// Run only against disposable S12a front/backend instances, with MySQL and private storage.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'

const { S12A_FRONT, S12A_API } = process.env
assert.match(S12A_FRONT, /^http:\/\/127\.0\.0\.1:4\d{4}$/)
assert.match(S12A_API, /^http:\/\/127\.0\.0\.1:5\d{4}$/)
const browser = await chromium.launch()
const page = await browser.newPage({ locale: 'zh-CN' })
page.setDefaultTimeout(10000)
const button = name => page.getByRole('button', { name, exact: true })
const id = 'upload-' + Date.now()
const name = '蓝窗-' + id
const project = suffix => S12A_FRONT + '/projects/' + id + suffix + '?tab=files'
try {
  const buffer = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#147cca'
    ctx.fillRect(15, 15, 200, 120)
    ctx.clearRect(100, 50, 50, 50)
    return canvas.toDataURL().split(',')[1]
  }).then(data => Buffer.from(data, 'base64'))
  for (const suffix of ['A', 'B']) {
    const response = await page.request.post(S12A_API + '/api/v1/studio/projects', {
      data: { id: id + suffix, name: '素材' + id + suffix, style: '真人都市' },
    })
    assert.ok(response.ok(), await response.text())
  }
  await page.goto(project('A'))
  await page.getByRole('heading', { name: '项目文件' }).waitFor()
  const upload = async file => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button('上传文件').click()])
    await chooser.setFiles(file)
  }
  await upload({ name: name + '.png', mimeType: 'image/png', buffer })
  await button('下载' + name).waitFor()
  await page.reload()
  const download = page.waitForEvent('download')
  await button('下载' + name).click()
  assert.deepEqual(await readFile(await (await download).path()), buffer)
  await button('前往文件管理').click()
  await button('预览' + name).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('link', { name: '素材' + id + 'A', exact: true }).waitFor()
  await dialog.getByText('未使用 · 0 处').waitFor()
  await page.goto(project('B'))
  await page.getByText(/暂无文件/).waitFor()
  assert.equal(await button('下载' + name).count(), 0)

  await page.goto(project('A'))
  await button('预览' + name).click()
  await dialog.getByRole('img', { name, exact: true }).evaluate(img => img.decode())
  await dialog.getByRole('button', { name: /关闭|Close/ }).click()
  await dialog.waitFor({ state: 'hidden' })
  await upload({ name: 'invalid.txt', mimeType: 'text/plain', buffer: Buffer.from('invalid') })
  await page.getByText('上传失败').waitFor()
  await page.reload()
  await button('下载' + name).waitFor()
  await page.getByText(/已加载 1 .*共 1 个文件/).waitFor()

  await page.goto(project('A').replace('tab=files', 'tab=settings'))
  await button('设置封面').click()
  await page.getByRole('menuitem', { name: '从文件管理选择' }).click()
  await dialog.getByRole('button', { name }).click()
  await page.getByRole('img', { name: '项目封面预览' }).waitFor()
} catch (error) {
  console.error(await page.locator('body').innerText())
  throw error
} finally {
  await browser.close()
}
