import assert from 'node:assert/strict'
import { test } from 'node:test'
import { textChanges } from '../src/components/textChanges.ts'

test('只读对照按冻结的 Unicode 位置区分相同句子、选段端点及间隔', () => {
  const compare = after => textChanges('🌙甲。\n乙。\n甲。', after, [{ start: 1, end: 3 }, { start: 7, end: 9 }])
    .filter(run => typeof run !== 'string').map(run => [run.before, run.after, run.outside])
  assert.deepEqual(compare('🌙新甲。\n乙。\n改。'), [['', '新', false], ['甲', '改', false]])
  assert.deepEqual(compare('🌙甲。\n乙新。\n甲。'), [['', '新', true]])
  assert.deepEqual(compare('🌙甲。\n甲。'), [['乙。\n', '', true]])
  assert.deepEqual(compare('🌙甲。'), [['\n乙。\n甲。', '', true]])
  assert.deepEqual(compare('🌙甲。\n丙。\n甲。'), [['乙', '丙', true]])
})

test('无法区分重复整段或超过计算预算时不标注精确位置', () => {
  const scope = [{ start: 0, end: 1 }]
  assert.equal(textChanges('甲\n甲\n乙', '甲\n乙', scope), null)
  assert.equal(textChanges('同句。\n同句。', '同句。', scope), null)
  assert.equal(textChanges('甲'.repeat(600), '乙'.repeat(600), scope), null)
})
