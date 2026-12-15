# 14: 全场进度与操作分区

**What to build:** 顶栏按场次对象计数，左栏查找、右卡编辑，移除常驻已选入口。

**Blocked by:** 01

**Status:** ready-for-agent

Resolution: completed

- [x] 保留抽屉返回、步骤与保存反馈。移除跨栏工具条和常驻「查看已选」，查找在左栏，右侧白卡只呈现当前组或对象标题及操作。
- [x] 顶栏按全草稿场次对象显示「已确认 12/58」，悬浮或聚焦等宽切换为「批量确认」及可操作数。触屏直接展示动作及邻近进度。暂无对象、全部确认或只读时不能提交。
- [x] 同一人物出场六次计六个成员，同场不同形象分别计数。手动新增、删除及时更新，更新候选只计原对象一次。筛选、勾选、图片异常不改全局进度。
- [x] 真实浏览器检查空态、部分确认和全部完成时的文字与实际尺寸，进度变化不挤动标题和相邻操作。

对应本规格用户故事 12、13、14、24、96、97。

## Comments

- `241058bf7` 已合入 `codex-object-delivery`。storyboardSingleConfirmation、chapterCandidates、storyboardFormal、storyboardAppearance 与类型检查通过，含进度尺寸和只读接管。
