# 16: 专业委派与依赖汇合

**What to build:** 先审看再设计，按需传递证据，独立成功、未覆盖与失败结果分别保留。（S11 用户故事 31、35、36、37）

**Blocked by:** 04, 15

**Status:** ready-for-agent

**规格对照**　C-04

**验收边界**　真实浏览器经公开入口、隔离 MySQL、存储、实际 Deep Agents、Skill 和工具核实，后台走实际 Worker。区分能力可见、正式受理与生效，未接入的能力保留缺口。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [x] 主助手先授权审看，再让设计专业使用已取得的证据。核对每次实际收件仅含相关问题、目标、材料和有效决定。
- [x] 并行处理可独立计量的工作，按对象和位置汇合。缺依赖不提前执行，未收到的材料不称已看。
- [x] 制造一个独立失败，保留其他有效结果和未覆盖范围，重读可辨哪项仍待处理，专业不另开用户会话。

## Comments

从 8529b1feb 复建 C-04。画布助手原有委派只传结论，设计实收检查先报缺少「前置范围」。现按前置顺序补任务编号、卡片编号和观察方式，明确观察来自前置专业。未转发文件标识、文件名、原件或其他卡片正文。无卡片和观察记录的纯文本依赖保留原格式和 16,000 字边界。

复建使用专属 Docker mysql:8.0.39，在回环地址 33516 新建 jellyfish_check_s11_i16_canvas_ 后接唯一编号的空库。核实 18681、17681 空闲，设置 CANVAS_ASSISTANT_MYSQL_URL、CANVAS_BROWSER_PYTHON 和独立 JELLYFISH_BROWSER_OUTPUT。用 tests.generation_canvas_browser_server 的 engine 在该空库预建 Base.metadata，浏览器脚本启动真实 API、临时媒体存储、Vite 和本机受控提供方。无 uv，使用项目虚拟环境解释器。

```sh
PLAYWRIGHT_CHANNEL=chrome CANVAS_ASSISTANT_ATTACHMENT_ONLY=specialists node front/tests/canvasAssistantMedia.browser.mjs
node --check front/tests/canvasAssistantSpecialists.mjs
pnpm --dir front run typecheck
git diff --check
cd backend
python -m pytest -q tests/test_canvas_assistant_media_api.py tests/test_canvas_assistant_api.py
python -m pytest -q tests/test_canvas_assistant_media_api.py tests/test_canvas_assistant_api.py -k 'specialist or delegated or revoked_reference'
python -m pylint app
```

浏览器首次把保存回执当成画布，改为按原 ID 独立重读。第二次发现并行完成顺序与最终返回顺序不同，改按委派编号比较全部四项完整记录。

S01b 沿用画布轮次、Skill、delegate_canvas_tasks 和专项模型调用观测。核查点为两项并行实收、审看完成后的设计实收、未执行的补拍和重开后无重复请求。Trace 待独立复核。本票用 admit_turn 的真实异步执行和重读，不产生正式业务任务，未启动独立任务 Worker。未覆盖未开放的标准流程、跨会话接手、真实提供方质量或实际费用。

Chrome 1440×960，画布 b19575c7，轮次 c36bbe84。界面逐份允许审看红、蓝两段 2 秒无声视频，发送和续答均返回 202。主助手实际调用 delegate_canvas_tasks，受控端在第二项独立请求抵达后才释放第一项响应。共六次实收，含主助手三次、专业三次。第一处 cut 只带「保留左手持伞」，审看经 footage-review 实收与主助手一致的两个视频，设计经 script-planning 和 shot-staging 收到「两段色差大」、cut 和两项 video_sequence，无原件。第二处 pickup 只带「保留窗边构图」，未收视频，答复「证据不足：第三段未提供」，补拍 blocked 且无实收。三个专业请求均无工具。暂停时余 299 秒，刷新未增请求，选择远景后原会话仅一轮。成功两项、失败一项、阻断一项均可查，画布正文和版本未变。

浏览器、Node 语法和类型检查通过。Vite 既有 CSS 嵌套、动态导入及 Node 弃用警告保留。专属容器、卷和三次浏览器临时目录已清理，三个端口无监听。

后端两文件首轮 125 通过、1 失败、1 环境错误。纯文字汇总多出空范围导致 16,000 字边界失败，已按上文修正。撤权用例在沙箱中无法绑定本地受控服务。允许本机回环监听后以最终代码复验相关 40 项全部通过，包含两项原失败与错误；未重复其余 87 项。Pylint 10.00/10，git diff --check 通过。
