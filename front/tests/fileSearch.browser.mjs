// Disposable S12a MySQL + private storage only. Requires ffmpeg and synthetic identity support.
import { readFile, writeFile, rename } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright'

const { S12A_FRONT, S12A_API, SYNTH_GRANTS } = process.env
assert.match(S12A_FRONT, /^http:\/\/127\.0\.0\.1:412\d{2}$/)
assert.match(S12A_API, /^http:\/\/127\.0\.0\.1:512\d{2}$/)
assert.match(SYNTH_GRANTS, /^(?:\/private)?\/tmp\/s12a-env\/(?:t\d{2}\.\w+|04-check)\/grants\.json$/)
const grants = JSON.parse(await readFile(SYNTH_GRANTS, 'utf8'))
async function access(level) {
  const initial = grants.default ?? {}
  const next = level ? { ...grants, default: { ...initial, reader: { ...initial.reader, [key]: level } } } : grants
  const temp = SYNTH_GRANTS + '.' + key
  await writeFile(temp, JSON.stringify(next), { flag: 'wx' })
  await rename(temp, SYNTH_GRANTS)
}
const browser = await chromium.launch()
const page = await browser.newPage({ locale: 'zh-CN' })
page.setDefaultTimeout(8000)
const api = S12A_API + '/api/v1/studio'
const key = 'filter-' + Date.now()
const project = S12A_FRONT + '/projects/' + key + '?tab=files'
const globalFiles = S12A_FRONT + '/files'
const button = name => page.getByRole('button', { name, exact: true })
const search = page.getByLabel('搜索文件名或标签')
async function select(label, value) {
  await page.getByRole('combobox', { name: label }).click()
  await page.locator('.ant-select-item-option-content:visible').filter({ hasText: value }).first().click()
}
async function data(response) {
  assert.ok(response.ok(), await response.text())
  return (await response.json()).data
}
const sampleTag = key.replace('filter-', 'tag-')
const samples = [
  ['图片', 'image/png', 'png', 'color=blue:s=64x64', 'image2pipe', 'png'],
  ['视频', 'video/webm', 'webm', 'color=green:s=64x64', 'webm', 'libvpx'],
  ['音频', 'audio/wav', 'wav', 'sine=frequency=440', 'wav', 'pcm_s16le'],
].map(([label, mimeType, ext, source, format, codec]) => ({
  label, mimeType, name: 'sample.' + ext,
  buffer: execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', source, '-t', '0.04', '-c', codec, '-f', format, '-']),
}))
async function upload({ label, ...file }, name, tag, projectId = key) {
  const item = await data(await page.request.post(api + '/files/upload', { multipart: { file, project_id: projectId } }))
  await data(await page.request.patch(api + '/files/' + item.id, { data: { name, tags: [tag] } }))
  return item.id
}
try {
  for (const id of [key, key + 'B']) {
    await data(await page.request.post(api + '/projects', { data: { id, name: id, style: '真人都市' } }))
  }
  for (const sample of samples) {
    await upload(sample, key + sample.label, sampleTag)
    await upload(sample, key + sample.label, sampleTag, key + 'B')
    await upload(sample, key + '排除', '其他')
    await upload(sample, '非命中', sampleTag)
  }
  for (const url of [project, globalFiles]) {
    await page.goto(url)
    await search.fill(key)
    await search.press('Enter')
    await select('按标签筛选', sampleTag)
    for (const { label } of samples) {
      await select('按类型筛选', label)
      const count = url === project ? 1 : 2
      await button('预览' + key + label).first().waitFor()
      const done = page.getByText('已显示全部 ' + count + ' 个文件')
      await done.or(button('继续检索')).first().waitFor()
      while (!await done.isVisible()) {
        await button('继续检索').click()
        await done.or(button('继续检索')).first().waitFor()
      }
      assert.equal(await button('预览' + key + label).count(), count)
    }
  }
  const series = 'long-' + key
  const ids = new Map()
  for (let i = 0; i < 60; i++) {
    const name = series + '-' + i
    ids.set(name, await upload(samples[0], name, '系列'))
  }
  for (const url of [project, globalFiles]) {
    const originals = new Set()
    const record = request => {
      if (request.url().endsWith('/download')) originals.add(request.url())
    }
    page.on('request', record)
    await page.goto(url)
    await search.fill(series)
    await search.press('Enter')
    await button('继续检索').click()
    await button('继续检索').click()
    while (true) {
      const done = page.getByText('已显示全部 60 个文件')
      await done.or(button('继续检索')).first().waitFor()
      if (await done.isVisible()) break
      await button('继续检索').click()
    }
    assert.ok(await page.getByRole('button', { name: /^预览long-/ }).count() < 60)
    assert.ok(originals.size < 60)
    page.off('request', record)
    await page.getByText('已显示全部 60 个文件').scrollIntoViewIfNeeded()
    const last = page.getByRole('button', { name: /^预览long-/ }).last()
    const name = (await last.getAttribute('aria-label')).slice(2)
    await last.click()
    const dialog = page.getByRole('dialog')
    const image = dialog.getByRole('img', { name, exact: true })
    await image.evaluate(element => element.decode())
    assert.equal(new URL(await image.evaluate(element => element.src)).pathname, '/api/v1/studio/files/' + ids.get(name) + '/download')
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    await button('清除筛选').click()
    assert.equal(await search.inputValue(), '')
    await page.getByText(/已加载 .*共 .* 个文件/).waitFor()
  }
  await page.goto(globalFiles)
  await search.fill(series)
  await search.press('Enter')
  await button('继续检索').waitFor()
  await page.context().setOffline(true)
  await page.getByRole('button', { name: /刷新/ }).click()
  await page.getByText('刷新文件失败，仍显示上次结果').waitFor()
  assert.equal(await page.getByRole('button', { name: /^预览long-/ }).count(), 0)
  assert.equal(await search.inputValue(), series)
  await page.context().setOffline(false)
  await page.getByRole('button', { name: /重\s*试/ }).click()
  await page.getByRole('button', { name: /^预览long-/ }).first().waitFor()

  await access('read')
  await page.context().setExtraHTTPHeaders({ 'X-Synth-User': 'reader' })
  await page.goto(project)
  await search.fill('absent-' + key)
  await search.press('Enter')
  await page.getByText('无匹配文件').waitFor()
  await button('清除筛选').click()
  await page.getByRole('button', { name: /^下载long-/ }).first().waitFor()
  await button('批量选择').click()
  await button('选择已加载文件').click()
  await access('none')
  await button('加载更多').click()
  await page.getByText(/当前项目不可访问/).waitFor()
  assert.equal(await page.getByRole('button', { name: /^下载long-|^批量下载/ }).count(), 0)
  await access('read')
  await page.getByRole('button', { name: /重\s*试/ }).click()
  await page.getByRole('button', { name: /^下载long-/ }).first().waitFor()
  await button('批量选择').click()
  await button('选择已加载文件').click()
  await page.context().setOffline(true)
  await button('加载更多').click()
  await page.getByText('读取项目文件失败，请重试').waitFor()
  for (const action of await page.getByRole('button', { name: /^下载long-|^批量下载/ }).all()) assert.ok(await action.isDisabled())
  await page.context().setOffline(false)
  await button('重试读取文件').click()
  await page.getByText('已加载 48 / 共 69 个文件').waitFor()
  await button('加载更多').click()
  await page.getByText('已显示全部 69 个文件').waitFor()
  await page.getByRole('button', { name: /^下载long-/ }).first().waitFor()
} catch (error) {
  console.error((await page.locator('body').innerText()).slice(0, 600))
  throw error
} finally {
  await browser.close()
  await access()
}
