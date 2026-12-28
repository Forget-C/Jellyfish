# 22: 第 80 票失败定位

**What to build:** 用合成反例区分结构拒绝、定位未进入和独立复核结果。（S01b 用户故事 22、29、63、64、85）

**Blocked by:** 16、20

**Status:** ready-for-agent

**交付批次**　S01b.2 存量专项集中补齐。先核实公共覆盖，只补现有业务关键区别。已合入的路径按适用版本复核，缺证或未具备的范围明确交接。

**验收边界**　仅使用获准合成材料，模型及媒体请求限本地受控提供方。业务按回执、实收或实际动作独立判定，仅独立观测验收检查 Trace。首次 Phoenix 界面人工核对留给 S01b.3。

- [x] 沿用 S02a 第 02、07、08 票的正确、结构拒绝和定位拒绝合成对照，通过公开分析任务、实际 Worker 和本地提供方核实成功返回可解析 JSON 后的首个失败。
- [x] 在独立观测中核对允许展示的输入、返回、额外字段、关系缺端及实际停止位置。凭真实结构错误与必经条件说明原文定位是否进入，不能只看缺少 Span。
- [x] 将同一响应的独立契约复核、另改输入的定位对照与在线结果分列。若当前契约改变，说明等价拒绝点和差异，不恢复旧执行逻辑。
- [x] 重读空白及原有有效内容，确认失败、未采用与人工决定保护。记录诊断仍缺少的依据，保留第 80 票首轮失败、后两轮和 81～84 未验证状态。

## Comments

- 基线 2b45e80eb，核对 16 的 44ccbe96e 和 20 的 b3eb2a395 后从后者开工。实现 43ddfc167，合入 29afc836f 后复验。无业务 .env，临时 SQLite，隔离 API、实际 Worker、本地合成提供方与进程外 OTLP/HTTP 接收。沙箱拒绝首次回环绑定后获准重试。测试按公开回执任务号关联实际调用，每个被测任务实收一次，已有成果另有准备任务。
- 在线首读沿用 S02a 的 compound。HTTP 200、stop，可解析 JSON。最初缺 Reading 校验，补齐后发现通用模型层省略混合 JSON，故只从已有依据与校验错误投影许可字段。结构首错 classifications.1.events.0 的 value_error，同批还有 classifications.1.references_note 的 extra_forbidden 和 classifications.3.events.0 的 value_error。事件要求关系两端分别唯一指向参与者。首事件第一条来源、末事件第一条目标不在参与者中。Reading 构造抛错后直接转为 directing_output_invalid，尚未取得循环定位所需的 classifications。任务失败，回执可含预算等元数据，无事件或分类交付，空白章节不变。
- 事后复核同一实发返回，严格 Reading 错误总数吻合。逐条独立送入 StoryEvent 才能确认第二段三条关系分别缺来源、缺目标和两端皆缺，第四段一条缺目标。在线验证每个事件遇到首条异常即停止，未执行四次独立检查。
- 另换 S02a 镜头原文与返回。正确顺序校验通过、定位完成且采用。重复近景的返回结构通过，原先缺定位证据，记录实际分支后发现第二条在游标 8 之后能匹配更后面的同文，但跳过中间正文，拒绝原因为 gap。任务失败，未写入理解。此对照不能说明历史响应进入过定位。
- 已有有效内容与人工决定时，原 compound 的当前重分析入口会拆出关系和纯排版说明，随后验证正文（EventReading 指此阶段的 Reading）。线上任务成功且 applied，理解和人工决定不变。同一原始响应独立严格 Reading 仍拒绝。S02a test_rejection 的 existing 旧失败预期不适用于此路径。仅将说明改为不许可内容后，在线正文契约只拒绝该额外字段，未进入定位。失败未采用，重读理解、未保存状态、分类、人工决定及历史均未变，受限标记未出现在 OTLP 中。
- 只展示通过纯文本保护的整章依据，省略选段、混合内容与任意动态键。拒绝投影只看前 12 项中的指定字段，每个事件最多 16 位参与者与 16 对端点，名称最多 64 字。列表展示原候选，无法证明所有端点逐项执行，也不覆盖带 ref 的同名消歧。42 可复用 tests/reading_tracing.py 的 observed 与回环样本。未查看 Phoenix 界面。历史 80 首轮仍失败，后两轮和 81～84 仍未验证。
- backend 运行共享解释器 `python -m pytest -q tests/reading_tracing.py tests/output_tracing.py --tb=short --show-capture=no`。6 项通过，2 项沿用空回执假设失败。当前失败回执保留预算信息，改为核对未应用及没有事件、分类交付。仅断言变更，`python -m pytest -q tests/reading_tracing.py -k structure --tb=short --show-capture=no` 两项通过。六个变更 Python 文件运行 `python -m pylint --persistent=no`，既有 observability.py R0911 与 controlled.py W0201、E0606 未改，单独复查 output_tracing.py 和 reading_tracing.py 为 10/10。
