import assert from 'node:assert/strict'

/** C-03 同场正式选图与交付镜头按位置和文件身份核对。 */
export async function fileCastingUses({ read, device, studio, origin, current, after, young, old, stunt, right, buffers, phase, late }) {
  const basis = Object.entries(after.document.fixed_source.shot_basis)
  const shot = item => basis.find(([, row]) => row.shot.item_ids.includes(item))
  const [jumpCard, jump] = shot('jump')
  const span = jump.shot.staging.players[0].spans[0]
  assert.equal(span.reference.file_id, stunt.file_id)
  const [landCard, land] = shot('land')
  const files = await device()
  // 文件列表也会加载既有占位角色，私有桶不得丢失这份样本。
  const placeholder = await files.request.get(studio + '/files/object-browser-image/download')
  assert.equal(placeholder.status(), 200)
  // 窗左与窗右同卡，按卡去重。撤销交付只改变画布侧窗右的绑定。
  const initial = phase === '首交'
  const rightUse = ['right', 'pass', '表情']
  const rightCards = !phase || phase === '新增引用' ? [shot('pass')[0]] : []
  if (late) rightCards.push(late.id)
  for (const [member, expected, cards] of [
    [young, [['young', 'give', '递表'], ['left', 'pass', '手势'], ['left', undefined, '落地手势'], ...(initial ? [rightUse] : [])], [shot('give')[0], shot('pass')[0], landCard]],
    [old, [['old', 'take', '接表']], [shot('take')[0]]],
    [stunt, [['left', undefined, '翻窗背影']], [jumpCard]],
    [right, initial ? [] : [rightUse], rightCards],
  ]) {
    const url = studio + '/files/' + member.file_id
    const detail = await read(url)
    console.log(phase ?? 'C-03', member.file_id, JSON.stringify([detail.plan_locations, detail.canvas_locations]))
    assert.deepEqual(detail.plan_locations.map(row => [row.participant_id, row.item_id, row.purpose]).sort(), expected.sort())
    assert.deepEqual(detail.canvas_locations.map(row => row.card_id).sort(), cards.sort())
    assert.ok(detail.canvas_locations.every(row => row.canvas_id === after.id))
    assert.deepEqual(await (await files.request.get(url + '/download')).body(), buffers.get(member.look_image_id ?? member.id))
    // 增量时逐一跳转，前后只重开窗右所在的文件入口。
    if (phase && member !== right && !(initial && member === young)) continue
    await files.goto(origin + '/files?file=' + member.file_id)
    for (const row of detail.plan_locations) {
      assert.equal(row.plan_id, current.id)
      assert.equal(row.scene_id, 'gate')
      if (row.item_id) {
        assert.equal(row.look_image_id, member.look_image_id ?? member.id)
        if (phase && row.participant_id !== 'right') continue
        const link = files.getByRole('link', { name: new RegExp('参与者 ' + row.participant_id + ' · ' + row.item_id) })
        const [editor] = await Promise.all([files.waitForEvent('popup'), link.click()])
        await editor.locator('[aria-current="location"]').waitFor()
        await editor.close()
      } else {
        assert.equal(row.shot_id, member === stunt ? jump.shot.id : land.shot.id)
        assert.equal(row.span_id, member === stunt ? span.id : undefined)
        await files.getByText(row.purpose, { exact: false }).first().waitFor()
      }
    }
    for (const card of cards) {
      if (initial && card !== shot('pass')[0]) continue
      const link = files.locator('a[href$="' + after.id + '?card=' + card + '"]')
      const [canvas] = await Promise.all([files.waitForEvent('popup'), link.click()])
      await canvas.getByRole('button', { name: '适应全部' }).waitFor()
      await canvas.close()
    }
  }
  await files.close()
}
