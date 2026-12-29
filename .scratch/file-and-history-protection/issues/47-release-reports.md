# 47: 主动放弃报告复看

**What to build:** 用户逐文件同意失去复看后才删除，重开多材料报告仍见结论、证据和其他合法材料。（S12b 用户故事 49、50、86、95）

**Blocked by:** 44

**Status:** ready-for-agent

**规格对照**　F-04、F-05、F-06

**验收边界**　从真实浏览器中的业务位置与文件入口双向核对，经公开 API、隔离 MySQL、私有对象存储和实际 Worker 重读。交付与制作分别用 S09b、S10b 实际成果，独立试拍只作对照。只用隔离的一次性合成样本，涉及模型或媒体请求仅限本地受控提供方。文件管理自身生成请求须为零。

- [x] 在只剩报告以及多报告并有备注两组原件中，遗漏确认或取消时保留，明确逐文件纳入才允许受理。
- [x] 删除后重开多材料报告，可读原结论、文字证据、费用、相关备注和其他合法材料，明确指出已无法复看的对应材料。
- [x] 不保留额外可播放副本规避删除，不能播放、下载或再次选用缺失材料，仍在使用的报告材料保持受保护。

## Comments

### F-04、F-05、F-06 逐文件核对报告

- 审查起点 6dc1c95e2，工作树起点 5602af998。唯一前置 44 的 yJoIvcek 已验证旧输出释放、选片竞争、Worker 和历史重开。复用 46 的逐件纳入、锁内重读及清理入口。写测试前核对真实浏览器、公开 API、独占 MySQL、私有对象存储和实际 Worker，以 S09b 配对交付和 S10b 受控制作原件为样本，独立试拍仅作对照。文件管理和清理不发起生成。
- owNaujtj 首败。第一版 1c11abd1 只剩两份报告，extra_confirmation 却没有 deletion_project_id。加入报告及送验任务对应核对后 Wum9t697 退出 0。扩展接缝报告时 RJWAYwFW 得到「前段末尾缺少有效证据」，本机提供方原先固定用 3000ms 作为片尾，改为读取送验时长。XtOY5JyB 两份报告均可见，明确纳入仍返回 409。底层保护原先拒绝任意报告，改为文件锁内要求报告 ID、画布 ID 和备注全文逐项匹配，详情版本加入报告、画布及验收卡身份。未核清或仍在用继续阻断。
- 同步 6a742500a 至 9666f5246。保留 49 的派生输入核对，每个历史输入只允许画布处理 source_video 第 0 项，或对应本次可见报告的 canvas_check / check_product。S01b 第 18 票无智能采用、拦截、恢复变化，不读 Trace。S02g.2 第 20 票需同版复跑 42、44、46、47、49。沿用 TaskQueries 状态判定，历史输出详情在 49 的输入关联查询增加 Task.target_type、Task.target_id 核实送验目标，未改任务架构、引用关系、公共模型、迁移或 OpenAPI。
- 复建沿 44 的独立 Node 24、Chrome、FFmpeg、空库及本机合成提供方。MySQL 33247 jellyfish_check_s12b47_秒时间戳，私有 MinIO 39347 jf47-同时间戳，Vite/API 41247、51247，根目录执行 node front/tests/planShot.browser.mjs --five-versions --history-check --file-impacts --delete-report。隔离后端回归另用 33297、39397 的 jellyfish_check_s12b47py_秒时间戳与 jf47py-同时间戳，按 44 的八组 pytest 命令。临时入口 bash /private/tmp/jf12-47-run 和 bash /private/tmp/jf12-47-py。
- vZOU2x6e 受理并清理两份原件，报告和任务逐值不变，重开却找不到第三版备注。检查记录、归档按本报告的固定材料 ID 关联画布备注；历史输入与报告预览共用原件状态读取，只有明确可用才挂载播放器。现有报告和任务用量契约无金额，明确显示费用未知，未证明带金额样本。未另验退役验收卡或全套工作台。再次送验、同名替换交 48。
- Crd9f4mI 退出 0。第一版 86f0ce7f 仅双报告，第三版 35ebf03c 有备注、单独验收和接缝报告。两件默认未勾，带版本漏选 409，选择后取消清空且详情不变。重新逐件选择后各 200，Worker 只减少 generated/2e7b864a78c04818a5fcbd6f10df1ba6/0、generated/d22948d8302d4c1593bf9954543042ea/0，无额外缩略图；重放申请时间不变，下载 410。选片 34ca1005 仍受保护。六份报告与任务逐值不变，重开接缝报告显示原结论、受控文字证据、费用未知、备注及原件已删除，无第三版播放器，第四版 5e044d03 下载字节一致且可播放。文件管理与清理生成实收零新增。选片候选退出及另存阻断沿 44 的同一输出路径。
- lMvrgpPn 退出 0。按 49 相同独占端口和制样，使用本票依赖运行 node front/tests/planShot.browser.mjs --five-versions --derived-media，临时入口 bash /private/tmp/jf12-47-derived。源视频 feb0e0b6 清理后独立帧 2e45215a 与音轨 b48d0937 保留，播放与解码通过。N77y7ugr 后端 88 passed、2 项弃用提示。uv run --frozen --no-sync pylint app 10/10，typecheck、productionJourneys.test.mjs 3/3、Chrome workbenchUi.browser.mjs 通过，定向 ESLint 0 错误、9 条日志警告。Vite CSS、动态导入及 Node 弃用提示保留。

- 审查复验。86b0a3528 未核清历史来源保留，已核实旧输出与普通参考组合按版本确认。配对画布 RepsclQg、lm2OPICB、Ca4sSlB4 复验旧输出、上传输入、报告与备注，重放更新为 409。混合普通参考用例为后端夹具。首败、复建、边界及 S01b、S02g.2 交接见[审查修复记录](../evidence/review-fixes.md)。

- 533d55a6b 证据核对。Crd9f4mI 和 Ca4sSlB4 两件受理与旧材料停用，48 旧身份拒绝。金额只有未知状态，带金额分支保留。各轮版本与未重验范围见[审查后验收](../evidence/final.md)。

- 98d6adeda 核对。按规格核对可取得的费用。Crd9f4mI 已验证多材料旧报告的文字、备注、保留材料和费用未知。媒体任务及报告无已知金额，不按零元处理，未验证带金额样本。 见[复验与限制](../evidence/final.md)。
