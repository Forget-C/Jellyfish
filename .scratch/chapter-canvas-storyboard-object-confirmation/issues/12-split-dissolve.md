# 12: 拆分与解散分组

**What to build:** 解除共享后各自保留形象和资料，移空后清除空组。

**Blocked by:** 11

**Status:** ready-for-agent

Resolution: completed

- [x] 拆出部分成员只调整指定范围，其余成员继续共用原有形象。解散后各成员独立保留本场信息、形象名、描述、参考及确认状态。
- [x] 移空后原组消失，不遗留空分组或失效关联。解散不删除对象或项目资源，实质影响按范围核对。
- [x] 真实浏览器拆分、解散后重开，分别修改拆出的对象，其他成员不再跟随变化，分镜依据可追溯。

对应本规格用户故事 46、47。

## Comments

- `30af24fa5` 已合入 `codex-object-delivery`。storyboard-dissolve、隔离 MySQL、类型检查与相关 Pylint 通过，覆盖拆分、影响核对、解散及重开独立编辑。
