import { readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, output, cleanup } = await storyRuntime({
  prefix: 's05a2_t35-', port: 38435, apiPort: 39435, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '选图项目', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  for (const publish of [true, false]) {
    const name = publish ? '甲演员' : '乙演员'
    const create = project_id => send(actors, { id: crypto.randomUUID(), name, project_id, age_appearance: publish ? undefined : '青年' })
    const local = await create(publish ? project.id : null)
    const images = actor => actors + '/' + actor.id + '/images'
    const rows = async actor => {
      const { items } = await send(images(actor))
      for (const slot of items.filter(item => !item.file_id)) assert.ok(!slot.is_primary && !slot.is_view_default)
      return items.filter(item => item.file_id)
    }
    const reopen = async ({ project_id }) => {
      await page.goto(origin + (project_id ? '/projects/' + project_id + '?tab=actors' : '/assets?tab=actor'))
      await page.getByRole(project_id ? 'button' : 'link', { name, exact: true }).click()
      await page.locator(`input[value="${name}"]`).waitFor()
    }
    const button = name => page.getByRole('button', { name, exact: true })
    const tasks = api + '/api/v1/film/tasks'
    const before = await send(tasks)
    const originals = new Map()
    async function add(color, label, actor = local) {
      await reopen(actor)
      const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
      const chooser = page.waitForEvent('filechooser')
      await button('上传档案照').click()
      await (await chooser).setFiles({ name: '绝密任务' + color + '.png', mimeType: 'image/png', buffer })
      if (label) await page.getByText(label, { exact: true }).last().click()
      const confirmed = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
      await button('确认加入档案').click()
      const response = await confirmed
      assert.ok(response.ok(), await response.text())
      const { data } = await response.json()
      originals.set(data.file_id, buffer)
      console.log(color, data.id, data.file_id, data.view_angle)
      return data
    }
    const front = await add('red', '正面')
    const other = await add('green', '正面')
    const side = await add('blue', '侧面')
    const media = join(output, 'media')
    const file = row => studio + '/files/' + row.file_id
    const sources = await rows(local)
    const details = () => Promise.all(sources.map(row => send(file(row))))
    const usage = await details()
    const path = actors + '/' + local.id
    const list = async () => (await send(actors + (publish ? '' : '?project_id=' + project.id))).items
    const saved = await send(path)
    const previous = await list()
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
    const baseline = records()
    const openImport = async () => {
      await page.goto(origin + '/projects/' + project.id + '?tab=actors')
      await button('新建').first().click()
      await page.getByRole('button', { name: /^从资产库导入/ }).click()
      await button('选择' + name).click()
    }
    if (publish) {
      await reopen(local)
      await button('更多操作').click()
      await page.getByRole('menuitem', { name: '进入资产库' }).click()
    } else await openImport()
    const confirm = button(publish ? '确认入库' : '导入')
    await page.getByText('将复制 3 张档案照').waitFor()
    const original = row => join(media, row.file_id + '.png')
    let data
    const url = publish ? path + '/publish-to-library' : actors + '/image-source'
    const submit = async () => {
      if (data) return page.request.post(url, { data })
      const response = page.waitForResponse(r => new URL(r.url()).pathname === new URL(url).pathname && r.request().method() === 'POST')
      await confirm.click()
      const result = await response
      data = result.request().postDataJSON()
      return result
    }
    // 仅在隔离库保留上传后写入文件记录的次数，事务回滚也能核实到达的故障点。
    sql('CREATE TABLE copy_probe (file_id VARCHAR(64)) ENGINE=MEMORY')
    sql('CREATE TRIGGER observe_copy AFTER INSERT ON files FOR EACH ROW INSERT INTO copy_probe VALUES (NEW.id)')
    for (const fault of ['offline', 'partial', 'association']) {
      sql('DELETE FROM copy_probe')
      const existing = readdirSync(media)
      if (fault === 'offline') renameSync(original(front), original(front) + '.offline')
      if (fault === 'partial') writeFileSync(original(other), 'truncated')
      if (fault === 'association') sql(`
        CREATE TRIGGER reject_side BEFORE INSERT ON actor_images FOR EACH ROW
        BEGIN
          IF NEW.view_angle = 'LEFT' THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='side rejected';
          END IF;
        END`)
      try {
        const denied = await submit()
        console.log(name, fault, denied.status(), (await denied.text()).slice(0, 200))
        assert.equal(denied.status(), fault === 'association' ? 500 : 409)
      } finally {
        if (fault === 'offline') renameSync(original(front) + '.offline', original(front))
        if (fault === 'partial') writeFileSync(original(other), originals.get(other.file_id))
        if (fault === 'association') sql('DROP TRIGGER reject_side')
      }
      const extra = readdirSync(media).filter(key => !existing.includes(key))
      console.log('media', extra)
      const written = sql('SELECT COUNT(*) FROM copy_probe')
      console.log('uploaded', written)
      assert.equal(Number(written), fault === 'offline' ? 0 : fault === 'partial' ? 1 : 3)
      assert.deepEqual(extra, [])
      assert.deepEqual(await list(), previous)
      assert.deepEqual(await send(path), saved)
      assert.deepEqual(await rows(local), sources)
      assert.deepEqual(await details(), usage)
      assert.equal(records(), baseline)
      for (const row of sources) assert.deepEqual(await (await page.request.get(file(row) + '/download')).body(), originals.get(row.file_id))
    }
    sql('DROP TRIGGER observe_copy')
    sql('DROP TABLE copy_probe')
    const result = await submit()
    assert.ok(result.ok(), await result.text())
    const copy = (await result.json()).data
    assert.equal((await list()).length, previous.length + 1)
    if (publish) assert.equal((await send(path)).library_copy_id, copy.id)
    else assert.equal((await send(actors + '/' + copy.id)).source_id, local.id)
    const chosen = sources
    assert.equal(copy.project_id, publish ? null : project.id)
    await reopen(copy)
    const copied = await rows(copy)
    assert.equal(copied.length, chosen.length)
    const matched = new Set()
    for (const row of copied) {
      const bytes = await (await page.request.get(file(row) + '/download')).body()
      const src = chosen.find(item => originals.get(item.file_id).equals(bytes))
      assert.ok(src && !matched.has(src.id))
      matched.add(src.id)
      assert.equal(row.view_angle, src.view_angle)
      assert.equal(row.is_primary, src.id === front.id)
      assert.equal(row.is_view_default, src.id === side.id || src.id === front.id)
      console.log(name, src.id, row.id, row.file_id, row.is_primary, row.is_view_default)
      assert.ok(!originals.has(row.file_id))
      const detail = await send(file(row))
      assert.ok(detail.asset_locations.some(loc => loc.project_id === copy.project_id && loc.asset_id === copy.id && loc.image_id === row.id))
    }
    assert.deepEqual(await details(), usage)
    assert.deepEqual(await rows(local), sources)
    assert.deepEqual(await send(tasks), before)
  }
} finally {
  await cleanup()
}
