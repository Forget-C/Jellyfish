import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t20-', port: 38420, apiPort: 39420, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(15000)
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '项目甲', style: '真人都市' })
  const template = await send(studio + '/prompts', {
    category: 'actor_image', name: '项目私有模板', content: '私有输入不可传播',
  })
  const actors = studio + '/entities/actor'
  const tasks = api + '/api/v1/film/tasks'
  const before = await send(tasks)
  const face = name => page.getByRole('region', { name: '五官特征', exact: true }).getByRole('button', { name, exact: true })
  const button = name => page.getByRole('button', { name, exact: true })
  const url = id => actors + '/' + id
  const fields = { facial_features: '左眉有痣' }
  const create = (name, project_id) => send(actors, { id: crypto.randomUUID(), project_id, name, prompt_template_id: project_id ? template.id : null, ...fields })
  const local = await create('江涛', project.id)
  assert.equal(local.prompt_template_id, template.id)
  const published = await send(url(local.id) + '/publish-to-library', { name: '江海', expected_actor_fields: fields })
  const original = await create('江河')
  const imported = await send(actors + '/image-source', { id: crypto.randomUUID(), project_id: project.id,
    name: '江流', source_id: original.id, expected_actor_fields: fields })
  for (const [actor, library, push, pull] of [
    [local, published, '更新入库副本', '从入库副本更新项目'],
    [imported, original, '更新导入来源', '从导入来源更新项目'],
  ]) {
    const snapshot = () => Promise.all([send(url(actor.id)), send(url(library.id))])
    for (const reverse of [true, false]) {
      const [source, target] = reverse ? [library, actor] : [actor, library]
      const old = (await send(url(source.id))).facial_features
      const value = reverse ? '眉尾浅疤' : '右眉有痣'
      const patch = await page.request.patch(url(source.id), { data: {
        facial_features: value, expected_settings: { facial_features: old },
      } })
      assert.ok(patch.ok(), await patch.text())
      const subject = ['default', reverse ? 'member' : 'admin']
      await send(controls, { subject })
      const saved = await snapshot()
      assert.equal(saved[Number(!reverse)].facial_features, old)
      await page.goto(origin + '/projects/' + project.id + '?tab=actors')
      await button(actor.name).click()
      const review = async () => {
        await button('更多操作').click()
        const action = page.getByRole('menuitem', { name: reverse ? pull : push, exact: true })
        await action.waitFor()
        if (reverse) assert.equal(await page.getByRole('menuitem', { name: push, exact: true }).count(), 0)
        await action.click()
        await page.getByText((reverse ? '资产库' : '项目资源') + ' · ' + source.name + ' → ' +
          (reverse ? '项目资源' : '资产库') + ' · ' + target.name, { exact: true }).waitFor()
        await face(reverse ? '采用库端值' : '采用项目值').click()
        await button('预览更新').click()
      }
      await review()
      await button('返回编辑').click()
      assert.deepEqual(await snapshot(), saved)
      await review()
      const endpoint = url(source.id) + '/update-library-copy'
      const check = async (subject, read_only) => {
        await send(controls, { subject: ['default', subject], read_only })
        const res = await page.request.post(endpoint, { data: { request_id: crypto.randomUUID(), target_id: target.id,
          expected_source: { facial_features: value }, expected_target: { facial_features: old }, values: { facial_features: value } } })
        assert.equal(res.status(), 403, await res.text())
      }
      await check('admin', true)
      if (!reverse) await check('member', false)
      await send(controls, { subject })
      assert.deepEqual(await snapshot(), saved)
      const response = page.waitForResponse(r => r.url().endsWith('/' + source.id + '/update-library-copy'))
      await button('确认更新').click()
      const result = await response
      assert.ok(result.ok(), await result.text())
      await page.getByText(reverse ? '已更新项目演员' : actor === local ? '已更新入库副本' : '已更新导入来源').waitFor()
      const current = await snapshot()
      assert.deepEqual(current[Number(reverse)], saved[Number(reverse)])
      const changed = current[Number(!reverse)]
      assert.equal(changed.facial_features, value)
      for (const key of Object.keys(changed).filter(k => !['facial_features', 'description', 'updated_at'].includes(k))) {
        assert.deepEqual(changed[key], saved[Number(!reverse)][key], key)
      }
      await send(controls, { subject: ['default', 'admin'] })
      console.log(source.id, '→', target.id, result.request().postDataJSON().request_id)
    }
  }
  assert.deepEqual(await send(tasks), before)
} finally {
  await cleanup()
}
