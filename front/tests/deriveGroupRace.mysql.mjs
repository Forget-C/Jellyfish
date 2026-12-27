import { recordEvidence } from './appearance-evidence.mjs'
import assert from 'node:assert/strict'
import { assignActor } from './lookConfirmations.mjs'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { studio, origin, api, device, cleanup } = await storyRuntime({
  prefix: 'jellyfish-s05a4-t48-', port: 25482, apiPort: 25483,
})
try {
  const options = { viewport: { width: 1440, height: 900 } }
  const page = await device(options)
  const peer = await device(options)
  const { send } = storyboardRequests(peer, api + '/test/runtime-controls')
  page.setDefaultTimeout(10000)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '江边', style: '真人都市' })
  const create = (kind, name) => send(studio + '/entities/' + kind, {
    id: crypto.randomUUID(), project_id: project.id, name,
  })
  const role = await create('character', '林渡')
  const target = await create('character', '替身')
  const actor = await create('actor', '江涛')
  const other = await create('actor', '张晨')
  const entity = studio + '/entities/character/' + role.id
  const destination = studio + '/entities/character/' + target.id
  await assignActor(send, entity, actor.id)
  await assignActor(send, destination, other.id)
  const url = entity + '/looks'
  const upload = async color => {
    await peer.setContent('<body style="background:' + color + '"></body>')
    const buffer = await peer.screenshot({ clip: { x: 0, y: 0, width: 100, height: 100 } })
    const response = await peer.request.post(url + '/uploads', {
      multipart: { file: { name: color + '.png', mimeType: 'image/png', buffer } },
    })
    assert.equal(response.status(), 200)
    return (await response.json()).data
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const checkbox = name => page.getByRole('checkbox', { name })
  for (const cross of [false, true]) {
    const name = cross ? '冬装' : '工装'
    const first = await upload(cross ? 'red' : 'pink')
    const second = await upload(cross ? 'blue' : 'cyan')
    const source = await send(url + '/confirm-uploads', {
      name, request_id: crypto.randomUUID(),
      images: [{ upload_id: first, view_angle: 'FRONT' }, { upload_id: second, view_angle: 'LEFT' }],
    })
    const base = url + '/' + source.id
    const files = [first, second].map(id => source.images.find(item => item.id === id).file_id)
    const counts = () => Promise.all(files.map(async file => (await send(studio + '/files/' + file)).usage_count))
    await send(base + '/images/' + first + '/actor', { actor_id: actor.id }, 'PUT')
    await page.goto(origin + '/projects/' + project.id + '?tab=roles')
    await button('林渡').click()
    await button('定妆照').click()
    await page.locator('button[aria-pressed]').getByText(name, { exact: true }).click()
    await button('衍生新套').click()
    if (cross) {
      await button('选择目标角色').click()
      await page.getByRole('button', { name: new RegExp(target.id) }).click()
    }
    await page.getByRole('textbox', { name: '新套名称' }).fill(name + '副本')
    const front = checkbox(/正面图片/)
    const side = checkbox(/侧面图片/)
    await front.check()
    await side.check()
    await send(base + '/images/' + second + '/actor', { actor_id: other.id }, 'PUT')
    const both = () => Promise.all([send(url), send(destination + '/looks')])
    const before = await both()
    const submit = async (label, status) => {
      const pending = page.waitForResponse(r => r.url().endsWith('/derive') && r.request().method() === 'POST')
      await button(label).click()
      const response = await pending
      assert.equal(response.status(), status, await response.text())
      return (await response.json()).data
    }
    await submit('保存新套', 409)
    assert.deepEqual(await both(), before)
    assert.deepEqual(await counts(), [1, 1])
    await page.getByText('实际演员 · 张晨', { exact: true }).waitFor()
    assert.ok(await front.isChecked())
    assert.ok(await side.isChecked())
    assert.ok(await button('核对后保存').isDisabled())
    await page.getByText('图片或实际演员已变化，请取消选择或重新勾选。').waitFor()
    await side.uncheck()
    const saved = await submit('核对后保存', 200)
    assert.equal(saved.character_id, cross ? target.id : role.id)
    assert.deepEqual(saved.images.map(i => [i.file_id, i.actual_actor.id]), [[files[0], actor.id]])
    assert.deepEqual(await counts(), [2, 1])
    await send(base + '/images/' + first, undefined, 'DELETE')
    const after = await both()
    assert.deepEqual(after[Number(cross)].find(i => i.id === saved.id), saved)
    assert.deepEqual(after[0].find(i => i.id === source.id).images.map(i => i.id), [second])
    assert.deepEqual(await counts(), [1, 1])
    assert.equal((await send(entity)).default_actor_id, actor.id)
    assert.equal((await send(destination)).default_actor_id, other.id)
    recordEvidence({ cross, source: source.id, saved: saved.id, files, actor: actor.id, other: other.id })
  }
} finally {
  await cleanup()
}
