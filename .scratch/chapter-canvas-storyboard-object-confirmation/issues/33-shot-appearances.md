# 33: 同镜多形象引用

**What to build:** 逐场和批量规划都按形象保留镜头、分段及各自参考。

**Blocked by:** 07、09、22、31

**Status:** ready-for-agent

Resolution: completed

- [x] 逐场和批量分镜规划均区分同一身份下的形象，使用共享外观和对应本场内容，不把未确认对象加入依据。
- [x] 少年与老年可在同一镜头分别引用。按镜头与分段保留形象和具体参考，不能靠同名或共用选段推断，未出镜对象不强制出镜。
- [x] 真实浏览器经实际 Worker 生成并重开，核对同场同镜两种形象、同形象跨场不同图及分段对应关系，外部视频边界仍为零调用。

对应本规格用户故事 81、82、90。

## Comments

- `344e27be7` 已合入 `codex-object-delivery`。storyboardAppearancePlanning、storyboardConfirmationPlanning 实际 Worker 浏览器测试验证多形象引用和零视频调用，类型与局部 Pylint 通过。
