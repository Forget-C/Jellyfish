import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { openCardList } from './generationCanvasWorkbench.browser-helpers.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

// 只用同库会话暂停一个方案的行锁。业务结果由两处窗口公开重读。
async function whileSaving(chapter, id, save, independent) {
  const gate = spawn(process.env.CANVAS_TEST_PYTHON, ['-u', '-c', `
import os, pymysql, sys, time
from urllib.parse import urlsplit, unquote
url = urlsplit(os.environ['CANVAS_BROWSER_DATABASE_URL'])
with pymysql.connect(host=url.hostname, port=url.port, user=url.username,
                     password=unquote(url.password or ''), database=url.path[1:]) as db:
    with db.cursor() as cur:
        cur.execute("SELECT id FROM shooting_plans WHERE chapter_id=%s AND id=%s FOR UPDATE", sys.argv[1:])
        assert cur.fetchone()
        print("locked")
        for _ in range(300):
            cur.execute("SHOW FULL PROCESSLIST")
            if any(row[3] == url.path[1:] and 'FROM shooting_plans' in (row[7] or '')
                   and 'FOR UPDATE' in row[7] for row in cur):
                print("saving")
                input()
                break
            time.sleep(.02)
`, chapter, id], { stdio: ['pipe', 'pipe', 'inherit'] })
  const lines = createInterface({ input: gate.stdout })[Symbol.asyncIterator]()
  let pending
  try {
    assert.equal((await lines.next()).value, 'locked')
    pending = save()
    assert.equal((await lines.next()).value, 'saving')
    await independent()
  } finally {
    gate.stdin.end('\n')
    await pending
  }
}

export async function verifyPlanWrites({ page, device, plans, send, before, listUrl, path }) {
  const peer = await device()
  const other = storyboardRequests(peer).send
  const rows = await send(plans)
  const left = rows.find(row => row.name === '沿用旧稿')
  const right = rows.find(row => row.name === '对照方案')
  const body = async (request, row) => {
    const edit_token = crypto.randomUUID()
    const result = await request(plans + '/' + row.id + '/editor', { action: 'open', edit_token })
    assert.ok(result.writable)
    return { revision: row.revision, edit_token, name: row.name, basis_version: before.basis_version }
  }
  const a = await body(send, left)
  const b = await body(other, right)
  await whileSaving(before.id, left.id,
    () => send(plans + '/' + left.id, { ...a, name: '同名' }, 'PUT'),
    async () => {
      const result = await peer.request.put(plans + '/' + right.id, { data: { ...b, name: '同名' }, timeout: 4000 })
      assert.ok(result.ok(), await result.text())
    })
  for (const [row, data] of [[left, a], [right, b]]) {
    const detail = plans + '/' + row.id
    const saved = await send(detail)
    assert.equal(saved.name, '同名')
    assert.equal(saved.revision, row.revision + 1)
    assert.deepEqual(await other(detail), saved)
    await send(detail, { ...data, revision: saved.revision }, 'PUT')
    await send(detail + '/editor', { action: 'release', edit_token: data.edit_token })
  }
  const canvas = await send(path + '/canvases?project_id=canvas-project&request_id=' + crypto.randomUUID(), {})
  const work = await device({ viewport: { width: 1440, height: 900 } })
  await work.goto(new URL(listUrl).origin + '/projects/canvas-project/chapters/' + before.id + '/canvases/' + canvas.id)
  await openCardList(work)
  const click = name => work.getByRole('button', { name, exact: true }).click()
  await click('文本卡')
  await work.getByRole('textbox', { name: '文本内容', exact: true }).fill('画布独立输入')
  await click('关闭详情')

  const url = plans + '/' + left.id
  const editor = url + '/editor'
  const prior = await send(url)
  const owner = await send(editor, { action: 'open', edit_token: crypto.randomUUID() })
  const candidates = [send, other].map(request => ({ request, edit_token: crypto.randomUUID() }))
  const claims = await Promise.all(candidates.map(({ request, edit_token }) =>
    request(editor, { action: 'takeover', expected: owner.version, edit_token })))
  assert.deepEqual(claims.map(row => row.writable).sort(), [false, true])
  const winner = claims.findIndex(row => row.writable)
  const use = name => prior.production_objects.find(row => row.name === name).uses[0]
  const arrangement = name => {
    const { scene_id, participant_id, item_id, look_id } = use(name)
    return { scene_id, participant_id, item_id, look_id, position: '门口', state: '静候', separate: false }
  }
  assert.notEqual(use('江涛').participant_id, use('阿旧').participant_id)
  assert.ok(use('阿旧').look_id && !use('江涛').look_id)
  const writes = await Promise.all(candidates.map(async ({ edit_token }, index) => {
    const data = { ...a, revision: prior.revision, edit_token, arrangement: arrangement(index === winner ? '阿旧' : '江涛') }
    return (index ? peer : page).request.put(url, { data })
  }))
  assert.equal(writes[winner].status(), 200)
  assert.equal(writes[1 - winner].status(), 409)
  const stale = { ...a, revision: prior.revision, edit_token: candidates[winner].edit_token, arrangement: arrangement('江涛') }
  assert.equal((await (winner ? peer : page).request.put(url, { data: stale })).status(), 409)
  const current = await other(url)
  assert.deepEqual(await send(url), current)
  assert.equal(current.revision, prior.revision + 1)
  assert.equal(current.production_objects.find(row => row.name === '阿旧').uses[0].state, '静候')
  assert.deepEqual(current.production_objects.find(row => row.name === '江涛').uses[0], use('江涛'))
  await click('保存画布')
  await work.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  const saved = await send(path.split('/chapters/')[0] + '/generation-canvases/' + canvas.id + '?project_id=canvas-project')
  assert.match(JSON.stringify(saved.document.cards), /画布独立输入/)
  await candidates[winner].request(editor, { action: 'release', edit_token: candidates[winner].edit_token })
  await work.close()
  await peer.close()
  console.log('independent saves', left.id, right.id, canvas.id, winner)
}

export async function duplicateCreate({ page, device, plans, send, create, saved }) {
  const peer = await device()
  const other = storyboardRequests(peer).send
  const match = '**/shooting-plans/*'
  let replay
  await page.route(match, async route => {
    const body = route.request().postDataJSON()
    const url = plans + '/' + route.request().url().split('/').at(-1)
    const [first, second] = await Promise.all([route.fetch(), other(url, body, 'PUT')])
    assert.deepEqual((await first.json()).data, second)
    replay = () => other(url, body, 'PUT')
    await route.abort()
  }, { times: 1 })
  await create()
  await saved(page)
  const result = await replay()
  assert.equal(result.revision, 1)
  assert.deepEqual((await send(plans)).map(row => row.id), [result.id])
  await peer.close()
}

// 正式剧本已变化。分别让方案续写和接管使两次预览失效，再交给页面重新同步。
export async function verifyStalePreview({ page, device, plans, send, prior, current }) {
  const peer = await device()
  const other = storyboardRequests(peer).send
  const url = plans + '/' + prior.id
  const editor = url + '/editor'
  const edit_token = crypto.randomUUID()
  const owner = await send(editor, { action: 'open', edit_token })
  assert.ok(owner.writable)
  const preview = { edit_token, revision: prior.revision, basis_version: prior.basis_version,
    chapter_version: current.basis_version, confirm: false }
  await send(url + '/sync', preview)
  const save = { edit_token, revision: prior.revision, basis_version: prior.basis_version, name: prior.name }
  const written = await send(url, { ...save, requirements: { ...prior.requirements, creative_direction: '接管前续写' } }, 'PUT')
  const confirm = async body => (await page.request.post(url + '/sync', { data: { ...body, confirm: true } })).status()
  assert.equal(await confirm(preview), 409)
  const next = { ...preview, revision: written.revision }
  await send(url + '/sync', next)
  const token = crypto.randomUUID()
  assert.ok((await other(editor, { action: 'takeover', expected: owner.version, edit_token: token })).writable)
  const [stale, accepted] = await Promise.all([
    confirm(next),
    other(url, { ...save, revision: written.revision, edit_token: token,
      requirements: { ...written.requirements, creative_direction: '接管后续写' } }, 'PUT'),
  ])
  assert.equal(stale, 409)
  assert.equal(accepted.revision, prior.revision + 2)
  assert.equal(accepted.requirements.creative_direction, '接管后续写')
  assert.deepEqual(accepted.structured_script, prior.structured_script)
  assert.deepEqual(accepted.production_objects, prior.production_objects)
  assert.deepEqual(accepted.direction, prior.direction)
  assert.equal((await page.request.put(url, { data: { ...save, revision: written.revision, name: '迟到' } })).status(), 409)
  assert.deepEqual(await send(url), accepted)
  assert.deepEqual(await other(url), accepted)
  await other(editor, { action: 'release', edit_token: token })
  await peer.close()
  console.log('stale preview', prior.id, prior.revision, accepted.revision)
  return accepted
}
