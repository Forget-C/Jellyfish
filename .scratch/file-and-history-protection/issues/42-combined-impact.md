# 42: 多报告和备注共同核对

**What to build:** 同一原件一次列全备注与多份报告，选片仍在时禁止纳入，影响新增时旧同意失效。（S12b 用户故事 48、49、58、66）

**Blocked by:** 22, 40, 41

**Status:** ready-for-agent

**规格对照**　F-05、H-02

**验收边界**　从真实浏览器中的业务位置与文件入口双向核对，经公开 API、隔离 MySQL、私有对象存储和实际 Worker 重读。交付与制作分别用 S09b、S10b 实际成果，独立试拍只作对照。只用隔离的一次性合成样本，涉及模型或媒体请求仅限本地受控提供方。文件管理自身生成请求须为零。

- [ ] 同一原件关联多份报告及人工备注，同一清单一次列全可见影响，按文件选择，不逐报告弹窗。
- [ ] 另一份相同影响的原件仍为正式选片时保持不可选，未获准核对完整影响的原件不能进入处理范围。
- [ ] 用户看过清单后再增加备注或报告，旧同意失效并要求重新核对，不能漏掉新增材料。

## Comments

- 以 6dc1c95e2 审查，3ad259772 开工。已核 22 的 IM86I6Tm、omNNZLh6 正式选片与解除、40 的 AdfdPOFs 同批不同备注、41 的 Pi7V1kcT 单报告与受限身份。与 50 对齐，沿用文件详情和项目、全局入口，未改列表参数。复用 S09b 配对交付及 S10b 五版视频历史送验，Chromium、公开 API、独占 MySQL、私有 MinIO 和实际 Worker 重读。仅本机受控合成制样，不加载业务 .env。
- NN9npbt2 首败。选片单独持有，撤选后报告 b67c1a5f、de11e30d 和备注可见，但没有按文件核对的勾选。复用详情重读，在仅历史有影响时按原件默认排除，勾选后、返回页面、主动重核时重读。按原件、用途状态、归属、备注与报告清单变化清空选择，关闭即放弃。此处的勾选仅限单件影响核对，不受理删除，不传递授权。wNAT0xlZ 直接点击 Ant Design 复选框输入未勾上，改点可见标签并断言原生选中状态。
- 复建沿 41 隔离方式，Node 24 运行 `node front/tests/planShot.browser.mjs --five-versions --history-check --file-impacts`，独占 41242/51242，每轮新建 TMPDIR、33242 上的 MySQL 8.0.39 空库 jellyfish_check_s12b42_时间戳和 39342 上的 MinIO 私有桶 jf42-时间戳。设置 CANVAS_TEST_PYTHON、CANVAS_BROWSER_DATABASE_URL、CANVAS_BROWSER_MYSQL_STARTUP_MS=90000、CANVAS_BROWSER_PRIVATE_BUCKET=1、S3_ENDPOINT_URL、S3_BUCKET_NAME、S3_REGION_NAME 和独立临时凭证，先运行 backend/init_storage.py。
- S01b 无智能采用、阻止或恢复变更，不读 Trace。S02g.2 无新增引用、查询类型、任务字段、公共模型、迁移或 OpenAPI 变化，增加既有详情 GET 的复核调用。任务表切换后重放本旅程，核对报告完成、正式选片与仅历史分界、受限清单和选择清空。跨页勾选、本人确认、受理与实际释放留待后续对应票。
- Gz90s8AZ 点击标签后定位到两个复选框，6moA4fnN 键盘勾选后状态也消失。移除与同层任务位置组件重复的 fileId 键。yowUlNK1 复核中，第一版 9cd2ce0f 的两份报告 1b098016、a0ac6bb9 新增备注后清空勾选并提示重核。第二次勾选的自动重读与权限切换相撞，入口提前消失，脚本再次点击超时。改为等待勾选触发的详情 GET 成功后再切身份。
