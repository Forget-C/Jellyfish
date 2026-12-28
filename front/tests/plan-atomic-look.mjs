import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

// 使用位置直接投影自方案 _look_photos。分别在修订写入前和位置写入后拒绝事务。
function fault(stage) {
  assert.match(process.env.CANVAS_BROWSER_DATABASE_URL, /^mysql\+aiomysql:\/\/[^/]+@127\.0\.0\.1:\d+\/jellyfish_check_s05b_t48_\w+$/)
  execFileSync(process.env.CANVAS_TEST_PYTHON, ['-c', `
import os, pymysql, sys
from urllib.parse import urlsplit, unquote
url = urlsplit(os.environ['CANVAS_BROWSER_DATABASE_URL'])
with pymysql.connect(host=url.hostname, port=url.port, user=url.username,
                     password=unquote(url.password or ''), database=url.path[1:]) as db:
    with db.cursor() as cur:
        if sys.argv[1] == "clear":
            cur.execute("DROP TRIGGER reject_look_write")
        else:
            stage, condition = {
                "plan": ("BEFORE", "NEW.revision <> OLD.revision"),
                "location": ("AFTER", "NOT (NEW.direction->'$._look_photos' <=> OLD.direction->'$._look_photos')"),
            }[sys.argv[1]]
            cur.execute(f"""CREATE TRIGGER reject_look_write {stage} UPDATE ON shooting_plans
                FOR EACH ROW BEGIN IF {condition} THEN
                SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'rejected_{sys.argv[1]}';
                END IF; END""")
`, stage], { stdio: 'inherit' })
}

export async function checkAtomic({
  page, read, send, studio, controls, target, url, base, second, third, buffers, response, saved, capture, button,
}) {
  const { task_id } = await send(base + '/tasks', {
    request_id: crypto.randomUUID(), view_angle: 'RIGHT', model_id: 'story-image-model',
    mode: 'edit', look_image_id: third.id, edit_instruction: '增加银扣',
  })
  const result = new URL(controls).origin + '/api/v1/film/tasks/' + task_id + '/result'
  const project = () => read(url + '?include_pending=true')
  const current = rows => rows.find(row => base.endsWith(row.id))
  for (let i = 0; i < 150; i++) {
    if (current(await project()).tasks.some(t => t.task_id === task_id && t.status === 'succeeded')) break
    await page.waitForTimeout(200)
  }
  const archive = await read(result)
  assert.equal(archive.status, 'succeeded')
  const looks = await project()
  const task = current(looks).tasks.find(t => t.task_id === task_id)
  const generated = current(looks).images.find(row => row.file_id === task.generation.file_id)
  const file = image => studio + '/files/' + image.file_id
  const bytes = async image => (await page.request.get(file(image) + '/download')).body()
  const original = await bytes(generated)
  assert.ok(original.length)
  const before = await send(controls)
  assert.equal(before.media_calls.length, 1)
  assert.deepEqual(Buffer.from(before.media_calls[0].body.images[0].image_url.split(',')[1], 'base64'), buffers.get(third.id))
  const body = response.request().postDataJSON()
  const write = async (revision, photo, item_id = 'i1', status = 200) => {
    const receipt = await page.request.put(target, { data: {
      ...body, revision, look_photo: { ...body.look_photo, item_id, photo },
    } })
    assert.equal(receipt.status(), status, await receipt.text())
    if (status === 200) {
      const plan = (await receipt.json()).data
      assert.deepEqual(await read(target), plan)
      return plan
    }
  }
  const old = body.look_photo.photo
  const plan = await write(saved.revision, old, 'i2')
  const decisions = value => value.production_objects.flatMap(row => row.uses)
    .filter(use => use.look_photo).map(use => [use.item_id, use.look_photo]).sort()
  assert.deepEqual(decisions(plan), [['i1', old], ['i2', old]])
  const next = { ...old, look_image_id: generated.id, file_id: generated.file_id, purpose: '银扣立绘' }
  const details = () => Promise.all([second, generated].map(image => read(file(image))))
  const baseline = await details()
  const positions = detail => detail.plan_locations.map(row => [row.item_id, row.look_image_id]).sort()
  assert.deepEqual(positions(baseline[0]), [['i1', second.id], ['i2', second.id]])
  assert.deepEqual(positions(baseline[1]), [])
  const checkArchive = async () => {
    assert.deepEqual(await read(result), archive)
    assert.deepEqual(await project(), looks)
    assert.deepEqual(await bytes(second), buffers.get(second.id))
    assert.deepEqual(await bytes(generated), original)
    const after = await send(controls)
    for (const key of ['analysis_calls', 'direction_calls', 'media_calls']) assert.deepEqual(after[key], before[key])
  }
  for (const stage of ['plan', 'location']) {
    fault(stage)
    try {
      for (const photo of [next, null]) {
        process.stdout.write(JSON.stringify({ stage, photo }) + '\n')
        await write(plan.revision, photo, 'i1', 500)
        assert.deepEqual(await read(target), plan)
        assert.deepEqual(await details(), baseline)
        await checkArchive()
      }
    } finally { fault('clear') }
  }
  const applied = await write(plan.revision, next)
  assert.equal(applied.revision, plan.revision + 1)
  assert.deepEqual(decisions(applied), [['i1', next], ['i2', old]])
  const [previous, chosen] = await details()
  assert.deepEqual(previous.plan_locations, baseline[0].plan_locations.filter(row => row.item_id === 'i2'))
  assert.deepEqual(chosen.plan_locations, [{ ...baseline[0].plan_locations.find(row => row.item_id === 'i1'), ...next }])
  assert.deepEqual(positions(previous), [['i2', second.id]])
  assert.deepEqual(positions(chosen), [['i1', generated.id]])
  assert.equal(previous.usage_count, baseline[0].usage_count - 1)
  assert.equal(chosen.usage_count, baseline[1].usage_count + 1)
  await checkArchive()
  await button('返回画布列表').click()
  await button(applied.name).click()
  await page.getByText(/银扣立绘/).first().waitFor({ state: 'attached' })
  await capture('applied')
  process.stdout.write(JSON.stringify({ task_id, plan: plan.id, revision: applied.revision, previous, chosen }) + '\n')
}
