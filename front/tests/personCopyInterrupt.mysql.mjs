import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
const { api, studio, origin, device, output, cleanup } = await storyRuntime({
  prefix: 's05a6_t13-', port: 31313, apiPort: 31314, env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(15000)
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '项目甲', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  const local = await send(actors, {
    id: crypto.randomUUID(), name: '江涛', project_id: project.id,
    hair: '短发', age_appearance: '青年', supplementary_info: '左手', build: '高挑',
  })
  const images = actor => actors + '/' + actor.id + '/images'
  const rows = async actor => {
    const { items } = await send(images(actor))
    for (const slot of items.filter(item => !item.file_id)) assert.ok(!slot.is_primary && !slot.is_view_default)
    return items.filter(item => item.file_id)
  }
  const reopen = async ({ project_id, name }) => {
    await page.goto(origin + (project_id ? '/projects/' + project_id + '?tab=actors' : '/assets?tab=actor'))
    await page.getByRole(project_id ? 'button' : 'link', { name, exact: true }).click()
    await page.locator('input[value="' + name + '"]').waitFor()
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const originals = new Map()
  const png = color => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
  const add = async (color, label, actor = local) => {
    await reopen(actor)
    const buffer = png(color)
    const chooser = page.waitForEvent('filechooser')
    await button('上传档案照').click()
    await (await chooser).setFiles({ name: '同名.png', mimeType: 'image/png', buffer })
    await page.getByRole('dialog').filter({ has: button('确认加入档案') }).last().getByText(label, { exact: true }).click()
    const confirmed = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
    await button('确认加入档案').click()
    const response = await confirmed
    assert.ok(response.ok(), await response.text())
    const { data } = await response.json()
    originals.set(color, buffer)
    return data
  }
  await add('red', '正面')
  const back = await add('yellow', '背面')
  const excluded = await add('blue', '侧面')
  const target = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '项目乙', style: '真人都市',
  })
  const sql = statement => execFileSync(process.env.CANVAS_TEST_PYTHON, ['-c', `
import os, sys, pymysql
from urllib.parse import urlsplit, unquote
url = urlsplit(os.environ["CANVAS_BROWSER_DATABASE_URL"])
with pymysql.connect(host=url.hostname, port=url.port, user=url.username,
                     password=unquote(url.password or ""), database=url.path[1:]) as db:
    with db.cursor() as cursor:
        cursor.execute(sys.argv[1])
        print(cursor.fetchone()[0] if cursor.description else "")
`, statement], { encoding: 'utf8' })
  const records = () => sql('SELECT JSON_ARRAY((SELECT COUNT(*) FROM files), (SELECT COUNT(*) FROM file_usages), (SELECT COUNT(*) FROM actor_images), (SELECT COUNT(*) FROM actors))')
  const media = join(output, 'media')
  const files = () => readdirSync(media, { recursive: true }).sort()
  const projects = [project.id, null, target.id]
  const snapshot = async () => {
    const profiles = []
    const ids = new Set()
    for (const projectId of projects) {
      const list = await send(actors + (projectId ? '?project_id=' + projectId : ''))
      for (const { id } of list.items) {
        const actor = await send(actors + '/' + id)
        assert.equal(actor.project_id, projectId)
        const photos = (await rows(actor)).sort((a, b) => a.id - b.id)
        const colors = []
        for (const row of photos) {
          const file = studio + '/files/' + row.file_id
          const info = await send(file)
          assert.ok(info.asset_locations.some(loc => loc.project_id === projectId && loc.asset_id === id && loc.image_id === row.id))
          assert.ok(!ids.has(row.id))
          ids.add(row.id)
          const bytes = await (await page.request.get(file + '/download')).body()
          const [color] = [...originals].find(([, png]) => png.equals(bytes))
          colors.push(color)
          assert.equal(row.is_primary, color === 'red')
          assert.equal(row.is_view_default, color !== 'green')
        }
        profiles.push({ actor, photos, colors })
      }
    }
    return { profiles, storage: files(), counts: records() }
  }
  // MEMORY 表记录回滚前已写入的文件编号，配合目录快照独立核实清理结果。
  sql('CREATE TABLE copy_probe (file_id VARCHAR(64)) ENGINE=MEMORY')
  sql('CREATE TRIGGER observe_copy AFTER INSERT ON files FOR EACH ROW INSERT INTO copy_probe VALUES (NEW.id)')
  const interrupt = async (label, suffix, second, projectId, name, expected) => {
    const before = await snapshot()
    sql('DELETE FROM copy_probe')
    const path = join(media, second.file_id + '.png')
    const pending = page.waitForResponse(r => r.url().endsWith(suffix) && r.request().method() === 'POST')
    const original = readFileSync(path)
    // 在浏览器收到拒绝前恢复源图，避免自动重读也受到同一故障影响。
    await page.route('**' + suffix, async route => {
      writeFileSync(path, 'truncated')
      let response
      try {
        response = await route.fetch()
      } finally {
        writeFileSync(path, original)
      }
      await route.fulfill({ response })
    }, { times: 1 })
    const [denied] = await Promise.all([pending, button(label).click()])
    const feedback = async () => {
      const alert = page.locator('.ant-message-error, .ant-alert-error, .ant-alert-warning').first()
      await alert.waitFor({ timeout: 4000 })
      process.stdout.write(label + ' ' + await alert.innerText() + '\n')
    }
    process.stdout.write(label + ' ' + denied.status() + ' ' + await denied.text() + '\n')
    assert.equal(denied.status(), 409)
    await feedback()
    assert.equal(Number(sql('SELECT COUNT(*) FROM copy_probe')), suffix === '/derive' ? 0 : 1)
    assert.deepEqual(await snapshot(), before)
    if (suffix === '/update-library-copy') {
      for (const row of [excluded, second]) await page.getByRole('checkbox', { name: '追加档案照 #' + row.id, exact: true }).check()
      await button('预览更新').click()
      await page.getByText('追加档案照 · 2', { exact: true }).waitFor()
    }
    let data
    const url = denied.url()
    // 按已确认范围恢复，后端成功后截断发往页面的回执。
    let result
    await page.route('**' + suffix, async route => {
      data = route.request().postDataJSON()
      result = await route.fetch()
      await route.abort()
    }, { times: 1 })
    const lost = page.waitForEvent('requestfailed', req => req.url().endsWith(suffix))
    await Promise.all([lost, button(label).click()])
    assert.ok(result.ok(), await result.text())
    await page.getByText(/Failed to fetch|未收到更新回执/).first().waitFor()
    await feedback()
    const after = await snapshot()
    const matches = after.profiles.filter(p => p.actor.project_id === projectId && p.actor.name === name)
    assert.equal(matches.length, 1)
    const [{ actor, colors, photos }] = matches
    assert.deepEqual(colors, expected)
    assert.equal(after.profiles.length, before.profiles.length + Number(suffix !== '/update-library-copy'))
    for (const profile of before.profiles) {
      const current = after.profiles.find(p => p.actor.id === profile.actor.id)
      assert.deepEqual(current.photos.slice(0, profile.photos.length), profile.photos)
      if (profile.actor.id !== actor.id) assert.equal(current.photos.length, profile.photos.length)
    }
    const targetFiles = photos.map(p => p.file_id)
    const prior = before.profiles.flatMap(p => p.photos.map(photo => photo.file_id))
    if (suffix === '/derive') {
      // 同项目衍生复用原件，新增成员和使用位置。
      assert.deepEqual(targetFiles, before.profiles.find(p => p.actor.project_id === projectId).photos.map(p => p.file_id))
    } else {
      const added = targetFiles.slice(suffix === '/update-library-copy' ? 2 : 0)
      assert.equal(new Set(added).size, 2)
      assert.ok(added.every(id => !prior.includes(id)))
    }
    await send(url, data)
    assert.deepEqual(await snapshot(), after)
    await reopen(actor)
    process.stdout.write(JSON.stringify([label, actor.id, photos.map(p => [p.id, p.file_id]), colors]) + '\n')
    return actor
  }
  const menu = async name => {
    await button('更多操作').click()
    await page.getByRole('menuitem', { name, exact: true }).click()
  }
  const pair = ['red', 'yellow']
  await reopen(local)
  await menu('进入资产库')
  await page.getByRole('checkbox', { name: '复制档案照 ' + excluded.id, exact: true }).uncheck()
  const library = await interrupt('确认入库', '/publish-to-library', back, null, local.name, pair)
  const second = async actor => (await rows(actor)).find(row => row.view_angle === back.view_angle)
  await page.goto(origin + '/projects/' + target.id + '?tab=actors')
  await button('新建').first().click()
  await page.getByRole('button', { name: /^从资产库导入/ }).click()
  await button('选择江涛').click()
  await page.getByText('将复制 2 张档案照').waitFor()
  const imported = await interrupt('导入', '/actor/image-source', await second(library), target.id, local.name, pair)
  await menu('衍生演员')
  await page.getByRole('dialog', { name: '衍生演员', exact: true }).getByRole('textbox', { name: '名称', exact: true }).fill('江海')
  await interrupt('确认衍生', '/derive', await second(imported), target.id, '江海', pair)
  const green = await add('green', '正面')
  await reopen(local)
  await menu('更新入库副本')
  for (const row of [excluded, green]) await page.getByRole('checkbox', { name: '追加档案照 #' + row.id, exact: true }).check()
  await button('预览更新').click()
  await page.getByText('追加档案照 · 2', { exact: true }).waitFor()
  await interrupt('确认更新', '/update-library-copy', green, null, local.name, [...pair, 'blue', 'green'])
  const final = await snapshot()
  process.stdout.write(JSON.stringify(final.profiles.map(p => [p.actor.name, p.actor.id, p.photos.map(row => [row.id, row.file_id])])) + '\n')
  const { calls, media_calls } = await send(controls)
  assert.deepEqual([calls, media_calls], [[], []])
} finally {
  await cleanup()
}
