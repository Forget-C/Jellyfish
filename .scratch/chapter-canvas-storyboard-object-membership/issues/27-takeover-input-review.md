# 27: 接管后的新旧输入核对

**What to build:** 其他设备接管后旧窗口安全停写，创作者能查看未提交的决定并对照最新业务数据。

**Blocked by:** 18、21

**Status:** ready-for-agent

Resolution: completed

- [x] 新窗口重读草稿及全场清单成功后才允许编辑。原窗口只读，仍能定位、预览、查看和复制，不能提交或改变选择。
- [x] 核对未保存输入时展示场次、称呼、描述、原归属与目标、参考和更新决定。重新获得编辑权不自动恢复写入。
- [x] 浏览器双窗口及独立设备验证正式保存与有效暂存可恢复，依赖调整不出现半份记录，各设备独立保留浏览位置。
- [x] 通过公开接口配隔离 MySQL 交错接管、旧窗口迟到写入与交付锁定，原窗口不能覆盖最新决定，交付受理后不能写入流程。

对应本规格用户故事 76、77。

## Comments

- `codex-membership27`（`da804af71`）已合入 `codex-storyboard-object-membership`，集成验收修订 `eea021c12`。
- 相关验证覆盖 storyboardLink、chapterCrossEdits、storyboardReextract、隔离 MySQL 接管。
