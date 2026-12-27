# 独立画布受控复建入口

按[当前索引](96-index.md)定位条件及原始失败。这里只复建指定样本。独立工作树不加载 .env，使用 Node 24.22.1、Playwright Chromium、ffmpeg、装好依赖的 Python。每次启动新 MySQL 8.0.39 临时容器，数据目录用 tmpfs，仅映射回环随机端口。为每行命令准备独占空库 jellyfish_check_s10a 加票号、下划线及随机后缀。核实端口空闲，另建临时文件目录。清空环境，仅传 HOME、PATH、CANVAS_TEST_PYTHON、指向独占库的 CANVAS_BROWSER_DATABASE_URL、CANVAS_BROWSER_MYSQL_STARTUP_MS=90000。脚本负责合成输入、临时存储和本地受控服务。根目录每次只执行一行，记录新画布和运行号后停止本次容器。不要在已有项目上执行。

## 审批与修正

```sh
node front/tests/freePrompt.browser.mjs
node front/tests/freePrompt.browser.mjs --alternatives
node front/tests/shotPrompt.browser.mjs --alternatives
node front/tests/shotPrompt.browser.mjs --multi
node front/tests/shotPrompt.browser.mjs --late
node front/tests/shotPrompt.browser.mjs --once
node front/tests/shotPrompt.browser.mjs --stalled
node front/tests/shotPrompt.browser.mjs --reference
node front/tests/shotPrompt.browser.mjs --correct
```

- [27](../issues/27-free-prompt.md) 用 19327、18327。唯一稿显式同意，双稿先选第二稿，撤销回空稿。等待时手写保存，迟到不覆盖。各六次文本，无媒体及验收。
- [29](../issues/29-whole-prompt.md) 和 34 用 19328、18328。绕过同卡互斥或一并批准两稿返回 422，三卡四稿只应用前两卡指定稿，旧审批 409。历史 --late 首次占端口，临时副本换端口通过，当前脚本使用原端口。
- [34 修正记录](review-fixes.md)按默认一次、无进展、已有引用、有进展核对文本请求 6、6、8、8 次。复用受控读取后四组再次通过。上游问题只建议，候选需人工核对。强杀和未决外发恢复未实测。批量风险、取消断线、部分原件、配置核对与后端专项命令也见该记录。

## 试拍、下载和布局

```sh
node front/tests/shotOriginals.browser.mjs
node front/tests/shotOriginals.browser.mjs --narrow
node front/tests/freeTrialJourney.browser.mjs
node front/tests/corridorJourney.browser.mjs
CANVAS_LAYOUT_MATRIX=1 node front/tests/freeTrialJourney.browser.mjs
node front/tests/checkDirect.browser.mjs --repair
```

| 票 | 端口 | 核对依据 |
|---|---|---|
| [74](../issues/74-originals.md)、[75](../issues/75-production-list.md) | 29374、28374 | 桌面建画布后切 390×844，四份下载对原件字节，CSV 六项，发出请求时撤权返回 403 |
| [93](../issues/93-free-journey.md) | 29393、28393 | 晨光无位置，夕阳在 first，四张图均为 1024×1024，逐张核对底色及位置标记 |
| [94](../issues/94-chapter-journey.md) | 29394、28394 | 无方案 A，door 的 start 关联 sun，三图选索引 1，使用 7+5 秒，生成 8+5 秒。固定 7000 ms 帧，后段另行确认，核对实际首帧字节、连播、三份原件、CSV 和两份报告 |
| [95](../issues/95-layout.md) | 29395、28395 | 同进程 40 组共同行程，另核对 767×800 四组未保存输入，仍只两次图片请求 |
| [84](../issues/84-new-review.md) | 19383、18383 | 新报告独立，重开五份，无新增 repair_id。旧接口兼容性另查票内 API 记录 |

A 的各状态及代号分别依[原始对照](96-index.md#从空库复建)操作。历史编号仅用于比对，不作为脚本参数。不可据此确认实际交付 B、真实语义、质量、费用或未观测用量。
