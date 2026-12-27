import assert from 'node:assert/strict'
import { execFile, execFileSync, spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

const python = process.env.CANVAS_TEST_PYTHON
const cwd = new URL('../../backend/', import.meta.url)

// The gate only takes locks. Require an actual InnoDB wait before unblocking either operation.
async function overlap(first, key, use, release, approve) {
  const gate = spawn(python, ['tests/character_release_gate.py', first, key], { cwd, stdio: ['pipe', 'pipe', 'inherit'] })
  const lines = createInterface({ input: gate.stdout })[Symbol.asyncIterator]()
  const times = {}
  const timed = async (name, operation) => {
    times[name] = [Date.now()]
    const value = await operation()
    times[name].push(Date.now())
    return value
  }
  const pending = first === 'release' && timed('release', release)
  try {
    assert.equal((await lines.next()).value, 'ready')
    const write = timed('use', use)
    const wait = async () => {
      const line = await Promise.race([lines.next(), write.then(() => assert.fail('no lock wait'))])
      assert.ok(line.value)
      return line.value
    }
    if (first === 'use') assert.equal(await wait(), 'files')
    const maintenance = pending || timed('release', release)
    const lock = await wait()
    if (first === 'release') approve()
    gate.stdin.end()
    const results = await Promise.all([write, maintenance])
    process.stdout.write(JSON.stringify({ first, times, lock }) + '\n')
    return results
  } finally {
    gate.stdin.end()
  }
}

export async function checkReleaseRace({ send, studio, page, api, project_id, role, samples, inventory, hashes }) {
  const looks = role + '/looks'
  const [base] = await send(looks)
  const characters = studio + '/entities/character'
  const make = async name => (await send(characters, { id: crypto.randomUUID(), project_id, name })).id
  const actors = studio + '/entities/actor'
  const create = (path, file_id, name) => send(path + '/confirm-uploads', {
    name, request_id: crypto.randomUUID(), images: [{ file_id, upload_id: crypto.randomUUID(), view_angle: 'LEFT' }],
  })
  for (const [index, kind] of ['reference', 'borrow', 'derive', 'actor'].entries()) {
    const { member, bytes } = samples[index]
    const { file_id } = member
    const url = studio + '/files/' + file_id
    const work = await create(looks, file_id, '雨衣' + index)
    const image_id = work.images[0].id
    const checks = [async () => assert.deepEqual((await send(looks)).find(row => row.id === work.id).images, work.images)]
    for (const first of ['use', 'release']) {
      const actor = kind === 'actor' && (await send(actors, { id: crypto.randomUUID(), project_id, name: '江涛' + first })).id
      const target = await make('叶青' + index + first)
      const path = characters + '/' + target + '/looks'
      const ref = await create(path, base.images[0].file_id, '工装')
      const before = await send(url)
      const input = { inventory: JSON.parse(inventory()), hashes }
      const args = action => ['-m', 'app.scripts.character_image_retirement', action, '--tenant-id', 'default',
        '--project-id', project_id, '--api-port', new URL(api).port, '--member-id', String(member.id)]
      const env = { ...process.env, JELLYFISH_CHARACTER_RETIREMENT_URL: process.env.CANVAS_BROWSER_DATABASE_URL }
      const run = action => JSON.parse(execFileSync(python, args(action), { cwd, env, input: JSON.stringify(input) }))
      input.plan = run('plan')
      env.JELLYFISH_REHEARSAL_APPROVAL = input.plan.digest
      input.rehearsal = run('rehearse')
      env.JELLYFISH_RELEASE_APPROVAL = 'release:admin:' + input.plan.digest
      env.JELLYFISH_RELEASE_BACKUP = process.env.JELLYFISH_BROWSER_OUTPUT + '/' + kind + first + '.json'
      let child
      const approve = () => {
        if (!child.stdin.writableEnded) child.stdin.end(JSON.stringify({ ...input, operator: 'admin' }))
      }
      const release = () => new Promise(resolve => {
        child = execFile(python, args('release'), { cwd, env, timeout: 20000 }, (err, out) => resolve(err ? err.code : JSON.parse(out)))
        if (first === 'use') approve()
      })
      const save = source => send(path + '/' + ref.id, { expected: { references: [] },
        references: [{ file_id, role: 'identity', ...source }] }, 'PATCH')
      const use = async () => {
        if (kind === 'borrow') return send(path + '/borrowed', {
          source_character_id: work.character_id, look_id: work.id, image_id, file_id, purpose: '袖口',
        })
        if (kind === 'derive') return send(looks + '/' + work.id + '/derive', {
          name: '夜班', target_character_id: target, request_id: crypto.randomUUID(), images: [{ image_id, file_id }],
        })
        if (kind === 'actor') return send(actors + '/' + actor + '/images', { file_id, view_angle: 'RIGHT' })
        if (first === 'release') {
          await assert.rejects(save({ source_kind: 'character', source_image_id: member.id,
            source_id: work.character_id, view_angle: member.view_angle }), /400.*重新选择/)
        }
        return save({})
      }
      const [receipt, result] = await overlap(first, file_id, use, release, approve)
      if (first === 'use') assert.equal(result, 2)
      else assert.deepEqual(result, { removed_member: member.id, digest: input.plan.digest })
      assert.equal((await send(role + '/images')).items.some(row => row.id === member.id), first === 'use')
      const after = await send(url)
      assert.deepEqual(after.projects, before.projects)
      assert.equal(after.usage_count, before.usage_count + Number(first === 'use'))
      const endpoint = kind === 'actor' ? actors + '/' + actor + '/images' : kind === 'borrow' ? path + '/borrowed' : path
      const reopened = await send(endpoint)
      if (kind === 'actor') assert.ok(reopened.items.some(item => item.id === receipt.id && item.file_id === file_id))
      if (kind === 'borrow') {
        assert.equal(receipt, true)
        assert.equal(reopened.length, 1)
        assert.deepEqual(reopened[0], { ...reopened[0], source_character_id: work.character_id, character_id: target,
          look_id: work.id, image_id, file_id, purpose: '袖口' })
      }
      if (kind === 'derive') assert.equal(reopened.find(row => row.id === receipt.id).images[0].file_id, file_id)
      if (kind === 'reference') {
        const [fixed] = reopened.find(row => row.id === ref.id).references
        assert.equal(fixed.file_id, file_id)
        assert.equal(fixed.source_image_id, null)
      }
      checks.push(async () => assert.deepEqual(await send(endpoint), reopened))
      assert.ok(after.asset_locations.some(item => item.asset_id === (kind === 'actor' ? actor : target)
        && (kind === 'actor' ? item.image_id === receipt.id : kind === 'borrow' ? item.borrowed && item.look_image_id === image_id
          : kind === 'derive' ? item.look_id === receipt.id : item.look_id === ref.id && item.reference_role === 'identity')))
      for (const check of checks) await check()
      assert.deepEqual(await (await page.request.get(url + '/download')).body(), bytes)
      assert.equal((await page.request.delete(url)).status(), 409)
      const controls = api + '/test/runtime-controls'
      await send(controls, { subject: ['default', 'reader'], denied_projects: [project_id] })
      assert.ok([403, 404].includes((await page.request.get(url + '/download')).status()))
      await send(controls, { subject: ['default', 'admin'], denied_projects: [] })
      process.stdout.write(JSON.stringify({ kind, file_id, result, target: actor || target, count: after.usage_count }) + '\n')
    }
  }
}
