import assert from 'node:assert/strict'
import { queuedWrites } from './personLockRace.mjs'

export async function raceSelections({ page, files, studio, url, planUrl, first, shot, front, selected, download }) {
  const read = async path => {
    const result = await files.request.get(path)
    assert.equal(result.status(), 200)
    return (await result.json()).data
  }
  const plan = await read(planUrl)
  const buffer = await download(first.file_id)
  const project_id = 'canvas-project'
  for (const kind of ['history', 'use', 'delete']) {
    const current = await read(url)
    const document = structuredClone(current.document)
    const position = document.cards.find(c => c.id === shot.id).production_positions.find(p => p.position_id === front.position_id)
    if (kind === 'history') position.selection = first
    else {
      const upload = await page.request.post(studio + '/files/upload', { multipart: {
        project_id, file: { name: kind + '.mp4', mimeType: 'video/mp4', buffer },
      } })
      assert.ok(upload.ok(), await upload.text())
      const file_id = (await upload.json()).data.id
      const ref = { card_id: kind, file_id }
      document.cards.push({ id: kind, type: 'content.video', file_id })
      position.external_sources = [ref]
      position.selection = { ...ref, modality: 'video' }
    }
    const id = position.selection.file_id
    const path = studio + '/files/' + id
    const data = { expected_revision: current.revision, request_id: crypto.randomUUID(), document }
    const save = () => page.request.put(url, { data })
    const remove = () => files.request.delete(path + '?project_id=' + project_id)
    const deleted = kind === 'delete'
    const results = await queuedWrites('file', id, deleted ? remove : save, deleted ? save : remove)
    const codes = results.map(r => r.status())
    console.log('竞争', kind, id, data.request_id, codes)
    assert.deepEqual(codes, deleted ? [200, 422] : [200, 409])
    const after = await read(url)
    assert.deepEqual(await read(planUrl), plan)
    const file = await read(path)
    if (deleted) {
      assert.deepEqual(after, current)
      assert.equal(file.deletion_status, 'pending')
      assert.deepEqual(file.canvas_locations, [])
      assert.equal((await results[1].json()).data.code, 'INVALID_MEDIA_FILE')
      assert.equal((await remove()).status(), 200)
      assert.equal((await save()).status(), 422)
      assert.deepEqual(await read(url), current)
      assert.deepEqual(await read(path), file)
      assert.equal((await files.request.get(path + '/download')).status(), 410)
      assert.deepEqual(await (await files.request.get(studio + '/files/' + selected(current.document).file_id + '/download')).body(), buffer)
    } else {
      assert.deepEqual(selected(after.document), position.selection)
      assert.equal((await save()).status(), 200)
      assert.deepEqual(await read(url), after)
      assert.ok(file.canvas_locations.some(row => row.kind === 'selection' && row.card_id === shot.id))
      assert.deepEqual(await (await files.request.get(path + '/download')).body(), buffer)
    }
  }
}

// 套内成员本身就会阻止删除。以本镜直接选图隔离“落地手势”这一处新增使用。
export async function raceShotImage({ page, device, studio, target, read, current, restored, canvasUrl, edit_token, buffer }) {
  const other = await device()
  const project_id = 'canvas-project'
  const land = plan => plan.shots.find(s => s.item_ids.includes('land'))
  const { revision, name, basis_version } = current
  for (const deleted of [true, false]) {
    const upload = await page.request.post(studio + '/files/upload', { multipart: {
      project_id, file: { name: 'landing.png', mimeType: 'image/png', buffer },
    } })
    assert.ok(upload.ok(), await upload.text())
    const file_id = (await upload.json()).data.id
    const path = studio + '/files/' + file_id
    const edit_shot = structuredClone(land(current))
    Object.assign(edit_shot.staging.players[0].reference, { source: 'shot', file_id })
    const data = { revision, name, basis_version, edit_token, edit_shot }
    const save = () => page.request.put(target, { data })
    const remove = () => other.request.delete(path + '?project_id=' + project_id)
    const results = await queuedWrites('file', file_id, deleted ? remove : save, deleted ? save : remove)
    const codes = results.map(r => r.status())
    console.log('落地竞争', deleted ? '先删' : '先换', file_id, codes, await results[1].text())
    assert.deepEqual(codes, [200, 409])
    const latest = await read(target)
    const file = await read(path)
    assert.deepEqual(await read(canvasUrl), restored)
    if (deleted) {
      assert.deepEqual(latest, current)
      assert.equal(file.deletion_status, 'pending')
      assert.deepEqual(file.plan_locations, [])
      assert.equal((await other.request.get(path + '/download')).status(), 410)
      assert.equal((await save()).status(), 409)
      assert.deepEqual(await read(target), current)
    } else {
      assert.deepEqual(latest, (await results[0].json()).data)
      assert.deepEqual(land(latest), edit_shot)
      assert.deepEqual(file.plan_locations.map(row => row.shot_id), [edit_shot.id])
      assert.deepEqual(await (await other.request.get(path + '/download')).body(), buffer)
    }
  }
  await other.close()
}
