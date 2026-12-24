# 21: 按目标预览生成

**What to build:** 区分档案和套别，核对临时配置、输入及角度，缺图或超能力时不外发。（S05a 用户故事 13、28、52、53、54、60）

**Blocked by:** 02, 04

**Status:** ready-for-agent

**验收边界**　从项目资源或资产库的实际入口走真实浏览器、公开接口、隔离后端、MySQL 及文件存储。用合成资料，核对操作前后的公开读取结果。对照公开预览与本地受控提供方的请求记录，禁止真实外发。对照规格样本 F。

- [x] 从档案照和具体套别分别进入生成配置，核对角色、目标范围、角度、实际参考及用途。临时调整模型、风格或要求时，预览反映本次输入。
- [x] 取消后重读人物档案和长期参考，均没有写入临时配置。切换角色或套别不会把前一个目标的选择带给新目标，预览与取消的实际生成请求为零。
- [x] 未选演员不单独阻塞生成准备。对照图片来源对象缺主体图、文件已失效、类别或权限不符、所选模型不接受输入等情形，明确原因和可调整项，无效输入不外发。
- [x] 保存需生效的设定失败时保留用户输入并停止继续提交，不能把以前的预览当成本次输入已获许可。

## Comments

在 s05a-t21 从 844e295ca 开始，合入 5fa961ece。第 21 票验证样本 F 的配置与预览，定妆照的真实任务受理留给 22。为免误投档案照，本票套别预览不启用档案照提交。

- 首轮浏览器无法定位「林渡 · 档案照」。增加目标显示及套别入口后两处预览均可取消。公开预览最初对 look_id、model_id 返回 422 额外字段，接入角色归属、套别文字和临时风格后成功。限制 edit 模式的模型仍接受带图预览，实测 200 而预期 422，改用正式任务的模型配置及 validate_media_parameters 后拒绝。保存失败测试首次误比前端代理与后端端口，改比方法和路径后通过。
- Node 24.22.1、MySQL 8.0.39，15121、18121、33121，按 03 的独立启动约定，每轮新建 jellyfish_check_s05a21_ 后缀空库。真实浏览器、独立 Worker、隔离媒体目录及受控提供方运行 front/tests/characterPreview.mysql.mjs。最后一轮项目 54c0c303-9725-458c-b10b-1d17cb11258d，未选角角色 f0d8437b-8c1b-48f7-9ee5-a5c2f8b06952，套别 8d0b68ba-0a65-406c-8e4c-ec080df60c70 和 eedc008f-8509-4ce2-95c3-098c3e44a9b2。档案、晚宴、巡演及另一角色之间不串用要求、模型或身份图，核对金色袖扣、参考用途和文件、背面及动漫3D。取消后重读角色和两套均未变化。错属套别 404、跨项目文件 403、不可读文件及错误用途 400、缺主体及超模型能力 422。另一角色先成功预览再经公开接口移除，保存仅一次 PATCH 404，设定和要求仍在。提供方实收零次。已释放独立容器及合成数据。
- 以本树 FastAPI TestClient 读取 /openapi.json 后执行 pnpm --dir front run openapi:gen，仅 DraftAssetPromptRenderBody 变化。pnpm --dir front run typecheck 和 git diff --check 通过。Python 3.12.7，复用只读依赖，python -m alembic heads 唯一头 ec52c15dbe05，无迁移。python -m pytest -q tests/test_{prompt_access,structured_asset_prompts,image_source_assets_api,asset_access_api,asset_task_access,task_worker_access,asset_image_runtime_credentials,project_resource_ownership_api}.py 首轮 81 通过、3 跳过、14 项受沙箱端口权限阻止，允许本地端口后重跑 95 通过、3 跳过。python -m pylint app 报本票未改的 schemas/studio/projects.py:244 E1101 与 services/chapters/tasks.py:431 R0916。未覆盖第 41 票同版布局、全量权限及真实结果发布。

业务版本 `271173cc8d`，验收脚本 `3b80069a6`。按[逐项矩阵](../evidence/matrix.tsv) 21.1～21.4 复核，1 项修复复验、3 项已验证。
