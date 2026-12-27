# 11: 转移与解除归属

**What to build:** 核对新旧归属后保留卡片输入、历史、实际使用和验收关系。（S10a 用户故事 35、36、105）

**Blocked by:** 10

**Status:** ready-for-agent

**验收边界**　在真实浏览器经公开 API、隔离 MySQL 和文件存储操作。用可辨认的合成文件核对来源、具体用途、权限及保存后重读，新使用生效即受保护。

**规格对照**　C-06、H-03

- [ ] 将已有关联的生成卡转到另一镜前核对新旧位置与保留项，取消不变，确认后三入口同步。
- [ ] 再解除归属并重开，可独立编辑原卡，提示词、参考、模型、历史、下游实际使用和验收关系仍在。
- [ ] 原运行保留受理时的归属，旧索引、恢复或重复操作不重建已解除关系。解除实际引用必须另行决定。

## Comments

复用 10 和 37 已确认的浏览器与公开 API 边界。用同卡转移、取消、解除和重开检查稳定位置与保存结果，不能单凭无推理的编辑证明文件保护、历史或旧索引恢复。

浏览器从只读身份切回管理员后需重开才能拖线。首个业务差异为「开门 · door → 街道 · street / 日光 · 起始图」，缺少旧位置编号与保留项。补齐转移旧位置、编辑弹窗和镜头解除入口的保留说明。初次复验画布 33eeca34246550caba34d6805ce0e58b 通过，前端 tsc --noEmit 通过。无新契约或迁移。

空 MySQL 8.0.39 库前缀 jellyfish_check_s10a11api_，设置 JELLYFISH_TEST_MYSQL_URL，backend 下 python -m tests.isolated_mysql migrate 后 python -m tests.isolated_mysql pytest -q --tb=short tests/test_generation_canvas_shot_productions.py 共 11 项通过。受理 one-start 后转到 two-start，再解除并重放旧转移请求，公开重读仍为修订 5、无归属，运行记录不变。未单独模拟旧索引重建与离线恢复。

扩展用例初次保存因未配置图片模型返回 404，改用现有 story-image-model 夹具。按 10 的环境变量及 Node 24 运行 node front/tests/shotAttempts.browser.mjs，空库前缀 jellyfish_check_s10a11_、独立临时文件目录，画布 801e5219b50754be952356859a183b8d 通过。daylight.png 单独上传至合成项目，转移前与解除后文件保护请求返回 409。取消保持原文档，确认后新旧镜头制作列表与生成卡一致，解除后保留模型、提示词、参考与下游绑定、验收线和顺序，重开可再次关联。无外部媒体提供方调用验证，未对实际成片作语义判断。
