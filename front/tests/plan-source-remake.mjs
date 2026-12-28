import assert from 'node:assert/strict'
import { checkAppend } from './plan-append-look.mjs'
import { remakeSelected } from './plan-remake-look.mjs'

/** 从两种来源已经明确选人的场次继续，补图与重制共享同一套和同一次出镜。 */
export async function checkSourceRemake(context) {
  const { page, api, studio, read, button, first, role, usual, candidate, looks, output, url, actors } = context
  const profiles = () => Promise.all(actors.map(actor => read(studio + '/entities/actor/' + actor.id + '/images')))
  const originals = await profiles()
  const actorUrl = studio + '/entities/actor/' + candidate.id
  const actor = await read(actorUrl)
  assert.equal(actor.name, '江涛')
  const member = originals[actors.indexOf(candidate)].items.find(row => row.file_id === context.photo.file)
  assert.ok(member)
  const switchCast = async plan => {
    assert.equal(plan.plan_cast[role].id, candidate.id)
    await button('方案选角').click()
    const modal = page.getByRole('dialog', { name: '选择本项目演员' })
    await modal.getByPlaceholder('搜索演员').fill(usual.name)
    await modal.getByRole('radio', { name: new RegExp(usual.id) }).check()
    const pending = page.waitForResponse(r => r.request().method() === 'PUT' && r.url() === first.target)
    await button('确认方案选角').click()
    const receipt = (await (await pending).json()).data
    assert.deepEqual(receipt, { ...plan, revision: plan.revision + 1, plan_cast: { [role]: { id: usual.id, name: usual.name } } })
    assert.deepEqual(await read(first.target), receipt)
    await modal.waitFor({ state: 'hidden' })
    first.plan = receipt
    return receipt
  }
  try {
    await checkAppend({ ...context, switchCast })
    const list = () => read(looks + '?include_pending=true')
    const old = (await list()).find(row => row.name === '工装')
    assert.equal(old.images.length, 3)
    for (const image of old.images) assert.equal(image.actual_actor.id, candidate.id)
    const taskUrl = api + '/api/v1/film/tasks/' + old.tasks[0].task_id + '/result'
    const { look_basis: basis } = await read(taskUrl)
    assert.equal(basis.actual_actor.id, candidate.id)
    assert.equal(basis.references[0].source_id, candidate.id)
    assert.equal(basis.references[0].file_id, member.file_id)
    assert.equal(basis.references[0].source_image_id, member.id)
    const renamed = await context.send(actorUrl, { name: '江涛本人', expected_settings: { name: actor.name } }, 'PATCH')
    assert.equal(renamed.id, candidate.id)
    assert.equal(renamed.name, '江涛本人')
    assert.deepEqual(await read(actorUrl), { ...actor, name: renamed.name })
    assert.deepEqual((await list()).find(row => row.id === old.id), old)
    assert.deepEqual(await read(first.target), first.plan)
    assert.deepEqual((await read(taskUrl)).look_basis, basis)
    console.log(JSON.stringify({ actor, renamed, old }))
    const portrait = (await read(studio + '/entities/actor/' + usual.id + '/images')).items.find(row => row.file_id)
    const open = () => button(/选用定妆照.*林渡/).first().click()
    await page.setViewportSize({ width: 1440, height: 900 })
    await remakeSelected({ ...context, old, open, defaultActor: usual, usual: candidate, candidate: usual, photo: { file: portrait.file_id } })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(url.split('?')[0] + '?tab=roles')
    await button('青年林渡').click()
    await button('定妆照').click()
    for (const look of (await list()).filter(row => ['工装', '新版'].includes(row.name))) {
      await page.locator('button[aria-pressed]').getByText(look.name, { exact: true }).click()
      await page.screenshot({ animations: 'disabled', path: output + '/project-' + look.name + '.png' })
      for (const task of look.tasks) {
        const result = await read(api + '/api/v1/film/tasks/' + task.task_id + '/result')
        assert.equal(result.look_basis.look_id, look.id)
        assert.equal(result.outputs[0].file_id, task.archived_file_id)
        const card = page.getByRole('group').filter({ has: page.locator('img[src*="' + task.archived_file_id + '"]') })
        await card.getByText('本图生成记录', { exact: true }).click()
        const record = page.getByRole('dialog', { name: '生成记录' })
        await record.getByText(task.task_id, { exact: true }).waitFor()
        await record.getByRole('button', { name: '查看原任务' }).click()
        const detail = page.getByRole('dialog', { name: '任务结果' })
        await detail.getByText(result.look_basis.execution_prompt, { exact: true }).first().waitFor()
        await page.screenshot({ animations: 'disabled', path: output + '/task-' + task.task_id + '.png' })
        await detail.locator('.ant-modal-close').click()
        await detail.waitFor({ state: 'hidden' })
        console.log(JSON.stringify({ task: task.task_id, basis: result.look_basis, file: task.archived_file_id }))
      }
    }
    assert.deepEqual(await profiles(), originals)
    assert.deepEqual(await read(first.target), first.plan)
  } catch (error) {
    console.error(error, await page.locator('body').innerText())
    await page.screenshot({ path: output + '/failed.png' })
    throw error
  }
}
