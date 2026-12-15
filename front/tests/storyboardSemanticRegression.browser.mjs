import { join } from 'node:path'
// 受控模型只核对提取、归属、交付契约。逐项断言由对应的浏览器旅程执行。
const cases = [
  ['同名不同人', 'SemanticGrouping', '医院和小区两名保安必须独立'],
  ['别称', 'SemanticGrouping', '快递员与沈星为同一人，保留两场称呼'],
  ['同场多形象', 'Mirror', '少年和老年林渡同组各一人，原文位置相同'],
  ['群体与个人', 'Crowd', '处置队和队长独立，无独立动作的队员不另列'],
  ['整体与部件', 'Setting', '无人机和投掷装置独立，设备细节不成卡'],
  ['局部出镜', 'Crowd', '怪手沿用异怪形象，归属不明的手保留独立'],
  ['空间包含', 'Setting', '车间和工位各保留，移动路线不建场所'],
  ['跨场道具', 'Novel', '接力传递的金色奖杯跨场同组'],
  ['外观状态', 'TemporaryAppearance', '雪花和黑屏不分形象，玻璃破裂单列'],
  ['插叙回忆', 'Predecessor', '开门后跨过回忆接续进门，手动调整优先'],
  ['跨集说明', 'NoteConflict', '只保留本集末镜黑屏，不演出下集阿旧'],
  ['纯说明章节', 'OnlyNotes', '雨季背景设定保留，零场次'],
  ['场内穿插说明', 'InlineNotes', '开门与关门连续，备注的阿旧不能成为本场角色'],
  ['无场号小说', 'Novel', '按时空切换划分两场，原文完整覆盖'],
  ['重复提取', 'Reextract', '换批后不串用暂存修改，人工输入受保护'],
  ['失败恢复', 'BatchRetry', '只重试失效道具范围，成功的人物与场所不重算'],
  ['未决匹配', 'PendingMatch', '少年老年之外不新增默认形象，已确认对象可生成，交付保护人工修改'],
]
const output = process.env.JELLYFISH_BROWSER_OUTPUT
for (const journey of new Set(cases.map(([, name]) => name))) {
  if (output) process.env.JELLYFISH_BROWSER_OUTPUT = join(output, String(journey))
  console.log(journey, cases.filter(([, name]) => name === journey).map(([sample, , expected]) => [sample, expected]))
  await import('./storyboard' + journey + '.browser.mjs')
}
