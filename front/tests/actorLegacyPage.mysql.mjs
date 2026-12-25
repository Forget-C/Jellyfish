// 取仍展示库图建角按钮的旧客户端，连接当前隔离后端。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, device, output, cleanup } = await storyRuntime({
  prefix: 's05a2_t18-', port: 38418, apiPort: 39418, env: { CHAPTER_IDENTITY_TEST: '1' },
})
let old
try {
  const revision = 'ae730b2b1c7fc72d93eac06e96d3ba6ea71f865e'
  const archive = join(output, 'legacy.tar')
  execFileSync('git', ['archive', '-o', archive, revision, 'front'], { cwd: fileURLToPath(new URL('../..', import.meta.url)) })
  execFileSync('tar', ['-xf', archive, '-C', output])
  const root = join(output, 'front')
  await symlink(fileURLToPath(new URL('../node_modules', import.meta.url)), join(root, 'node_modules'), 'dir')
  old = await createServer({ root, cacheDir: join(output, 'old-vite'),
    server: { host: '127.0.0.1', port: 38419, strictPort: true, proxy: { '/api': api } } })
  await old.listen()
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const { id } = await send(studio + '/projects', { id: crypto.randomUUID(), name: '旧页面', style: '真人都市' })
  const actors = studio + '/entities/actor'
  const roles = studio + '/entities/character'
  const role = await send(roles, { id: crypto.randomUUID(), project_id: id, name: '林渡' })
  const library = await send(actors, { id: crypto.randomUUID(), name: '江涛' })
  const pictures = actors + '/' + library.id + '/images'
  await page.setContent('<body style="background:blue">江涛</body>')
  const file = { name: '旧页面.png', mimeType: 'image/png', buffer: await page.screenshot() }
  const upload = await page.request.post(studio + '/files/upload', { multipart: { file } })
  const file_id = (await upload.json()).data.id
  await send(pictures, { file_id, view_angle: 'FRONT' })
  const snapshot = () => Promise.all([actors, actors + '?project_id=' + id, pictures, roles + '?project_id=' + id,
    roles + '/' + role.id, studio + '/files/' + file_id, api + '/api/v1/film/tasks'].map(url => send(url)))
  const before = await snapshot()
  const url = old.resolvedUrls.local[0] + 'projects/' + id + '?tab=roles'
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(url)
  await button(role.name).click()
  await button('进入资产库').click()
  await page.getByText('角色档案照已停写，请前往演员详情维护档案照。').waitFor()
  assert.ok(await button('确认入库').isDisabled())
  await page.goto(url)
  await button('新建制作角色').first().click()
  await page.getByRole('button', { name: /^从资产库导入/ }).click()
  const form = page.getByRole('dialog', { name: '从资产库导入', exact: true })
  await form.getByRole('button', { name: '选择江涛', exact: true }).click()
  await form.getByRole('textbox', { name: '名称', exact: true }).fill('旧请求')
  for (let i = 0; i < 2; i++) {
    const pending = page.waitForResponse(r => r.url().endsWith('/character/image-source') && r.request().method() === 'POST')
    await form.getByRole('button', { name: '导入', exact: true }).click()
    const result = await pending
    assert.equal(result.status(), 409, await result.text())
    assert.equal(result.request().postDataJSON().source_id, library.id)
    assert.deepEqual(await snapshot(), before)
    console.log(revision, role.id, library.id, file_id, result.status())
  }
} finally {
  await old?.close()
  await cleanup()
}
