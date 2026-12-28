# 49: 从文件查回实际使用位置

**What to build:** 通过预览、选图、换图和解除核对实际引用，按权限定位场次及参与者。（S05b 用户故事 58、77、78、80）

**Blocked by:** 16

**Status:** ready-for-agent

**验收边界**　真实浏览器和同一公开 API 配合隔离后端、MySQL 与文件存储。仅用合成资料，对照正式回执、独立重读和实际文件使用，常规操作零新增生成。

**规格对照**　G-01

- [x] 从文件管理和方案两端依次核对预览、暂选、取消、正式选择、换图及解除操作。临时行为不登记新增使用。
- [x] 从有权查看的文件使用位置返回实际方案、场次和参与者，准确显示用途、具体成员与非默认角度。
- [x] 换图生效后旧图只解除该位置，仍有其他使用时继续保护。对照同图不同用途，不能仅凭缩略图合并。
- [x] 受限主体看不到隐藏位置详情，不能据可见数量判定原件可删或取得其他项目的读取权限。

## Comments

### 49 从项目文件定位本次出镜

起点 `6a810440f`。沿用 [S12a 交接](../../file-ownership-and-usage/evidence/handoff.md) 的授权位置与套内成员，按方案、场次、参与者、条目、原件和图片成员回到拍摄准备。角度来自同次文件详情中获准查看的角色、套别和成员。没有新增接口、迁移或下游制作逻辑。

根目录执行 `node front/tests/sceneCharacter.mysql.mjs --usage-locations`。指定 CANVAS_TEST_PYTHON、CANVAS_BROWSER_DATABASE_URL（回环空库 jellyfish_check_s05b_t49 前缀）、CANVAS_BROWSER_MYSQL_STARTUP_MS=90000 和独立 JELLYFISH_BROWSER_OUTPUT。Node 24.22.1、Chrome、每轮独占 MySQL 9.0 容器、本树后端、实际 Worker、临时文件和 ffmpeg 合成 PNG。建稿只用本地受控身份回复。证据根目录 `/private/tmp/jellyfish-s05b-evidence/49`，逐轮保存 runtime.log、backend.log、browser.jsonl 和截图。

- run_KPQEMY 沙箱未能启动容器。run_N8G168 正式选用后文件详情一处，浏览器零个可返回方案的链接。run_U8fMjj 同图两处与换图核对通过，另建项目时风格枚举 422。run_eKk8dy 改用真人都市，受限核对通过，切换主体后旧编辑页失去章节权限，调整顺序为先完成解除并关闭编辑页。
- run_drTcJb，`1e46ee6c9`。章节 dbb688c9、方案 7ee32638，第一场护士右侧第二张成员 804e24f5、原件 ad9c99a5。预览、暂选、取消均为零处。递水姿势与离开姿势分别指向 i1、i2，递水换第三张后旧图仅保留 i2，解除新图后第三张方案位置清零。修订 3～6 的四份回执与独立重读一致。文件使用处打开方案和 390×844 重载均定位到护士离开。shared.png 未等弹窗动画完成，合入复跑补拍。
- 默认租户受限主体可读原件但看不到隐藏方案，使用总数未知且不可申请删除。方案与异项目读取均 403，独立上传的同字节副本 f957d22b 下载 404。管理员和受限主体删除受保护成员均 409，重读原件字节相同。建稿后分析、导演与媒体请求新增均为零。
- `b5967ad3f` 同步 41。run_K0EMUX 取消时需要确认放弃，run_DQl7sr 经确认后全部通过。章节 58bcd393、方案 3dec89e9、成员 31fcd470、原件 3043c5a7，四次正式回执与独立读取一致。见 shared.png 两条链接、hidden.png 受限读取、located.png 和 narrow.png 定位。合入后前端 typecheck、相关组件 ESLint 和 git diff --check 通过。大日志以各轮 browser.jsonl.gz、backend.log.gz、runtime.log.gz 留存，校验路径见 archives.txt。
- 本轮定位实测为定妆照。档案照共用定位入口，未单独复跑档案照回跳。仅验证同项目方案与另一项目同字节独立上传，没有验证历史任务释放、借图或全部配色。
- `5ece41ea0` 同步 20 的 `5487638fb` 后，run_z067oP 新库复跑通过。章 bc920175、方案 25367c80、成员 4b0c8d9e、原件 c7e57968。四次正式写入、同图两处、换图、解除、受限读取与两种宽度的回跳均通过。重新运行前端类型检查通过。
