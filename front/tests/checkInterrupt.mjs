import { approveRelease } from './characterApproval.mjs'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { promisify } from 'node:util'
import { editLook } from './lookConfirmations.mjs'

export async function checkInterrupt({ samples, api, send, project_id, role, baseline, page, files, controls, studio, release }) {
  const [{ member, bytes }, pending] = samples
  const url = files + member.file_id
  const read = async () => {
    for (const sample of samples) {
      assert.deepEqual(await (await page.request.get(files + sample.member.file_id + '/download')).body(), sample.bytes)
    }
    return [await send(role + '/images'), await send(url), await send(files + pending.member.file_id)]
  }
  const before = await read()
  const input = baseline()
  // 前后两次核权均转发真实 API。在指定核权点切断维护进程，不增加生产故障开关。
  let interrupt, operation
  const proxy = createServer(async (req, res) => {
    const response = await fetch(api + req.url)
    if (req.url === '/api/v1/users/me' && --interrupt === 0) operation.child.kill('SIGKILL')
    res.writeHead(response.status, { 'Content-Type': response.headers.get('content-type') })
    res.end(Buffer.from(await response.arrayBuffer()))
  })
  proxy.listen(25974, '127.0.0.1')
  await once(proxy, 'listening')
  const run = async (action, data, extra = {}) => {
    operation = promisify(execFile)(process.env.CANVAS_TEST_PYTHON, [
      '-m', 'app.scripts.character_image_retirement', action, '--tenant-id', 'default', '--project-id', project_id,
      '--api-port', '25974', '--member-id', String(member.id),
    ], { cwd: new URL('../../backend/', import.meta.url), timeout: 30000,
      env: { ...process.env, JELLYFISH_CHARACTER_RETIREMENT_URL: process.env.CANVAS_BROWSER_DATABASE_URL, ...extra } })
    operation.child.stdin.end(JSON.stringify(data))
    return JSON.parse((await operation).stdout)
  }
  try {
    const plan = await run('plan', input)
    const rehearsal = await run('rehearse', { ...input, plan }, { JELLYFISH_REHEARSAL_APPROVAL: plan.digest })
    const request = { ...input, plan, rehearsal, operator: 'admin' }
    const backup = process.env.JELLYFISH_BROWSER_OUTPUT + '/interrupt.json'
    const approval = approveRelease(plan, backup)
    for (const point of [1, 2]) {
      interrupt = point
      await assert.rejects(run('release', request, approveRelease(plan, backup + point)),
        e => e.signal === 'SIGKILL')
      assert.deepEqual(baseline(), input)
      assert.deepEqual(await read(), before)
    }
    assert.equal((await run('release', request, approval)).removed_member, member.id)
    assert.ok(!baseline().inventory.members.some(item => item.member_id === member.id))
    const after = await read()
    assert.deepEqual(after[0].items, before[0].items.filter(item => item.id !== member.id))
    assert.deepEqual(after[1].projects, before[1].projects)
    assert.deepEqual(after[2], before[2])
    await assert.rejects(run('release', request, { ...approval, JELLYFISH_RELEASE_BACKUP: backup + 'retry' }), { code: 2 })
    const restore = (path = backup) => run('restore', request, {
      JELLYFISH_RESTORE_APPROVAL: 'restore:admin:' + plan.digest + ':' + path, JELLYFISH_RELEASE_BACKUP: path,
    })
    await send(controls, { subject: ['default', 'admin'], denied_actions: ['delete'] })
    await assert.rejects(restore(), { code: 2 })
    await send(controls, { subject: ['default', 'admin'], denied_actions: [] })
    assert.deepEqual(await read(), after)
    assert.equal((await restore()).restored_member, member.id)
    await assert.rejects(restore(), { code: 2 })
    assert.deepEqual(await read(), before)
    assert.deepEqual(baseline(), input)
    const next = backup + '.new'
    await assert.rejects(run('release', request, approval), { code: 2 })
    await assert.rejects(run('release', request, { ...approval, JELLYFISH_RELEASE_BACKUP: next }), { code: 2 })
    assert.deepEqual(await read(), before)
    assert.equal((await run('release', request, approveRelease(plan, next))).removed_member, member.id)
    assert.deepEqual(await read(), after)
    assert.equal((await restore(next)).restored_member, member.id)
    assert.deepEqual(await read(), before)
    await release()
    const [look] = await send(role + '/looks')
    await editLook(send, role + '/looks/' + look.id, { description: '保留后续编辑' })
    const actors = studio + '/entities/actor'
    const actor = await send(actors, { id: crypto.randomUUID(), project_id, name: '新使用' })
    await assert.rejects(send(actors, { id: crypto.randomUUID(), project_id, name: actor.name }), /409.*同名对象/)
    const twin = await send(actors, { id: crypto.randomUUID(), name: actor.name })
    assert.equal(twin.project_id ?? null, null)
    assert.notEqual(twin.id, actor.id)
    const twinAlbum = actors + '/' + twin.id + '/images'
    const untouched = await send(twinAlbum)
    const photo = await send(actors + '/' + actor.id + '/images', { file_id: member.file_id, view_angle: 'BACK' })
    const changed = await read()
    assert.ok(changed[1].asset_locations.some(item => item.asset_id === actor.id && item.image_id === photo.id))
    await assert.rejects(restore(), { code: 2 })
    assert.deepEqual(await read(), changed)
    assert.deepEqual(await send(twinAlbum), untouched)
    assert.equal((await send(actors + '/' + twin.id)).name, actor.name)
    process.stdout.write(['restore blocked', member.id, member.file_id, actor.id, twin.id, look.id].join(' ') + '\n')
    assert.equal((await send(role + '/looks'))[0].description, '保留后续编辑')
    assert.deepEqual(bytes, await (await page.request.get(url + '/download')).body())
  } finally {
    proxy.close()
  }
}
