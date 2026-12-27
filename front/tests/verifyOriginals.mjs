import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, renameSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export async function verifyOriginals({ report, project_id, page, send, api, file, side, front, original, digest, hashes }) {
  const database = process.env.CANVAS_BROWSER_DATABASE_URL
  const verify = (expected = hashes) => JSON.parse(execFileSync(process.env.CANVAS_TEST_PYTHON, [
    '-m', 'app.scripts.character_image_retirement', 'verify', '--tenant-id', 'default',
    '--project-id', project_id, '--api-port', new URL(api).port,
  ], { cwd: new URL('../../backend/', import.meta.url), encoding: 'utf8', input: JSON.stringify({ inventory: JSON.parse(report), hashes: expected }),
    env: { ...process.env, JELLYFISH_CHARACTER_RETIREMENT_URL: database } }))
  const find = (result, member = side) => result.members.find(item => item.member_id === member.id)
  const good = verify()
  assert.ok(good.originals_verified)
  assert.equal(Object.keys(good.files).length, 3)
  assert.equal(good.positions.length, 5)
  assert.equal(find(verify({})).original.error, 'digest')
  assert.equal(find(good).original.sha256, digest(original))
  assert.equal(find(good).decision, 'candidate')
  assert.deepEqual(verify(), good)
  const media = join(process.env.JELLYFISH_BROWSER_OUTPUT, 'media')
  const path = readdirSync(media).map(name => join(media, name)).find(name => readFileSync(name).equals(original))
  assert.ok(path)
  const modified = Buffer.from(original)
  modified[100] ^= 1
  writeFileSync(path, modified)
  try {
    const result = verify()
    assert.equal(find(result).decision, 'blocked')
    assert.equal(find(result).original.error, 'digest')
    assert.deepEqual(find(result, front), find(good, front))
  } finally { writeFileSync(path, original) }
  writeFileSync(path, original.subarray(0, -1))
  try { assert.equal(find(verify()).original.error, 'size') }
  finally { writeFileSync(path, original) }
  const controls = api + '/test/runtime-controls'
  await send(controls, { subject: ['default', 'reader'], denied_projects: [project_id] })
  try { assert.equal(find(verify()).original.error, 'access') }
  finally { await send(controls, { subject: ['default', 'admin'] }) }
  const db = database.split('/').at(-1)
  assert.match(db, /^jellyfish_check_s05a5_t23_\w+$/)
  assert.match(side.file_id + front.file_id, /^[a-f0-9]{64}$/)
  assert.ok(Number.isInteger(side.id))
  const inject = statement => execFileSync('docker', ['exec', 'jellyfish-s05a5-t23', 'mysql',
    '-uroot', '-pfixture', db, '-e', statement])
  const replace = value => inject("UPDATE character_images SET file_id='" + value + "' WHERE id=" + side.id)
  replace(front.file_id)
  try {
    const result = verify()
    assert.equal(result.originals_verified, false)
    assert.equal(result.removed_positions[0].file_id, side.file_id)
    assert.equal(result.added_positions[0].file_id, front.file_id)
    const changed = find(result)
    assert.equal(changed.decision, 'blocked')
    assert.equal(changed.expected_file_id, side.file_id)
    assert.equal(changed.file_id, front.file_id)
  } finally { replace(side.file_id) }
  const preview = await page.request.get(file + '/download')
  const image = await page.evaluate(async encoded => {
    const picture = new Image()
    picture.src = 'data:image/png;base64,' + encoded
    await picture.decode()
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 32
    canvas.getContext('2d').drawImage(picture, 0, 0, 32, 32)
    return canvas.toDataURL().split(',')[1]
  }, (await preview.body()).toString('base64'))
  writeFileSync(join(media, 'preview.png'), Buffer.from(image, 'base64'), { flag: 'wx' })
  const thumbnail = key => inject('UPDATE files SET thumbnail_key=' + key + " WHERE id='" + side.file_id + "'")
  thumbnail("'files/preview.png'")
  renameSync(path, path + '.hold')
  try {
    assert.deepEqual(await (await page.request.get(file + '/thumbnail')).body(), Buffer.from(image, 'base64'))
    assert.ok(!(await page.request.get(file + '/download')).ok())
    const result = verify()
    assert.equal(result.files[side.file_id].has_preview, true)
    assert.equal(find(result).original.error, 'download')
  } finally {
    renameSync(path + '.hold', path)
    thumbnail('NULL')
  }
  assert.deepEqual(verify(), good)
}
