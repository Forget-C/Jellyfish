# Kling 4.0 与 4.0 Flash 视频接入评估

评估日期为 2026-12-06。以下能力和刊例价来自可灵中国区官方文档。首个链接的显示文字指向文生视频，实际地址指向全能参考生视频，故同时核对了两种入口及关键帧专用的图生视频入口。可灵于 10 月 28 日开放 4.0 API，11 月 4 日开放 Flash，11 月 14 日为两者增加画幅，11 月 19 日为 4.0 增加 4K 与 HDR。[官方更新记录](https://www.klingai.com/document-api/updates/api.md)

## 能力与请求契约

| 项目 | Kling 4.0 | Kling 4.0 Flash |
| --- | --- | --- |
| 路径中的型号 | `kling-4.0` | `kling-4.0-flash` |
| 输出 | 3–30 整秒，720p、1080p（默认）、4K | 3–20 整秒，720p |
| HDR | 1080p 或 4K 可显式开，默认 SDR | 无 HDR 设置 |
| 图生视频 | 首帧、中间帧、尾帧，关键帧合计最多 10 张 | 仅一张首帧 |
| Omni | 首、中、尾帧，参考图、特征参考视频、待编辑视频、主体、音色 | 首帧、参考图、特征参考视频、待编辑视频、主体 |
| 参考视频时长 | 单段与累计均为 3–30 秒 | 单段与累计均为 3–20 秒 |
| 文生与 Omni 比例 | 21:9、16:9、9:16、1:1、4:3、3:4，Omni 还可设 `adaptive` | 同左 |

文生用 `POST /text-to-video/{型号}`，提示词在顶层 `prompt`。图生用 `POST /image-to-video/{型号}`，提示词与有序图片进入 `contents[]`，此入口没有 `settings.aspect_ratio`。全能参考用 `POST /omni-video/{型号}`，由 `contents[]` 声明提示词和素材角色。负向要求可写入提示词。输出用 `settings`，回调、外部任务 ID、水印设置用 `options`。中国区文档示例的根地址为 `https://api-beijing.klingai.com`，使用控制台 API Key 作为 Bearer，AK/SK 签发的 JWT 只适用于旧设计标准的 API。[4.0 文生](https://www.klingai.com/document-api/api/video/4-0/text-to-video.md)、[Flash 文生](https://www.klingai.com/document-api/api/video/4-0-flash/text-to-video.md)、[4.0 图生](https://www.klingai.com/document-api/api/video/4-0/image-to-video.md)、[Flash 图生](https://www.klingai.com/document-api/api/video/4-0-flash/image-to-video.md)、[鉴权](https://www.klingai.com/document-api/api/get-started/authentication.md)

Omni 至少有一项 `type=prompt`。素材按角色声明，建议生成任务内唯一的 `id`，用 `@id` 在提示词说明用途。两款都支持最多 10 张图、5 段参考视频，其中最多 1 段 `base_video`。主体最多 7 个，其中视频角色最多 3 个，视频角色和参考视频合计最多 5 个。所有非提示词素材合计最多 15 个。4.0 另支持最多 3 个带供应商 `voice_id` 的音色。图片允许 JPEG/PNG 的 URL 或 Base64，单张最多 30 MB；视频要求可访问的 MP4/MOV URL，单段最多 300 MB。视频角色也计入累计输入视频时长。[4.0 Omni](https://www.klingai.com/document-api/api/video/4-0/video-omni.md)、[Flash Omni](https://www.klingai.com/document-api/api/video/4-0-flash/video-omni.md)

Omni 声音模式默认 `native`；`original` 要求至少一段输入视频，优先取待编辑视频原声，否则取第一段特征参考视频原声，且与音色引用互斥。两款均未提供独立静音枚举。建议显式传已选的整数时长。省略时，可灵先识别提示词时长，再取待编辑视频时长的四舍五入值，最后默认 10 秒。[4.0 Omni](https://www.klingai.com/document-api/api/video/4-0/video-omni.md)、[Flash Omni](https://www.klingai.com/document-api/api/video/4-0-flash/video-omni.md)

创建成功后用 `data.id` 查询 `GET /tasks?task_ids=…`。也可按单用户唯一的 `options.external_task_id` 查询 `GET /tasks?external_task_ids=…`，两种查询参数互斥。按 ID 查询的 `data` 为数组，按目标 ID 匹配，处理 `submitted / processing / succeeded / failed`。成功后从 `outputs[]` 选择 `type=video` 的 `url` 并转存，失败原因取任务 `message`。供应商说明生成文件 30 天后清理。计费时长取 `usage.output_duration`，文件实际时长取视频结果的 `duration`，实扣以任务返回的 `billing[]` 为准。[任务查询及结果示例](https://www.klingai.com/document-api/api/video/4-0/video-omni.md)

## 用本地素材创建可复用主体

4.0 与 Flash 共用当前主体管理接口。两份文档的创建、查询、删除契约一致。多图主体（`image_refer`）可直接从本地文件创建：将正面图放入 `element_image_list.frontal_image`，另传 1–3 张不同角度或特写图到 `refer_images[].image_url`。两处均接受 Base64 或可访问 URL。每张为 JPEG/PNG，至多 10 MB，宽高均至少 300 px，宽高比 0.4–2.5。只用单张图做一次生成时可直接走 Omni 的 `refer_image`。[4.0 主体管理](https://www.klingai.com/document-api/api/video/4-0/elements.md) · [Flash 主体管理](https://www.klingai.com/document-api/api/video/4-0-flash/elements.md) · [Omni 素材](https://www.klingai.com/document-api/api/video/4-0/video-omni.md)

视频角色主体（`video_refer`）适用于写实人形，传一段 3–8 秒、1080p、16:9 或 9:16 的 MP4/MOV，最多 200 MB。片内含人声会触发音色定制并与主体绑定。开放平台文档在 `element_video_list.refer_videos[].video_url` 只展示 URL，但平台官方 Skill v2.0.6 的 `scripts/element.mjs` 用 `readMediaAsValue` 将本地视频读成裸 Base64 并填写同一字段。该实现提供一种专供视频主体创建的候选方式，服务端是否接受仍需用合规小样验证。[主体输入契约](https://www.klingai.com/document-api/api/video/4-0/elements.md) · [官方 Skill 入口](https://www.klingai.com/document-api/api/get-started/kling-skills.md) · [官方发布包](https://clawhub.ai/api/v1/download?slug=klingai&version=2.0.6)

创建用 `POST /v1/general/advanced-custom-elements`，返回 `data.task_id`；用该 ID 或账户内唯一的 `external_task_id` 请求 `GET /v1/general/advanced-custom-elements/{id}`。当 `data.task_status=succeed` 时，从 `data.task_result.elements[].element_id` 取主体 ID。Omni 输入用 `{"type":"element","element_id":"供应商主体ID","id":"hero"}`，提示词以 `@hero` 引用。自定义和官方主体分别可从 `GET /v1/general/advanced-custom-elements` 和 `GET /v1/general/advanced-presets-elements` 枚举。旧主体库和此主体库不能跨接口查询。建议按供应商配置和素材修订保存绑定，在同账户两款模型间复用。[主体任务和列表](https://www.klingai.com/document-api/api/video/4-0/elements.md) · [Omni 主体字段](https://www.klingai.com/document-api/api/video/4-0/video-omni.md) · [主体库升级说明](https://www.klingai.com/document-api/updates/api.md)

主体创建查询提供 `final_unit_deduction` 和 `final_balance_deduction`。已核查的中区基础价格表未单列主体创建价格，上线测算应单独核对该笔回执。随后以视频角色主体生成时，其时长计入视频输入；多图主体本身不会让视频生成进入带视频费率。[主体扣减字段](https://www.klingai.com/document-api/api/video/4-0/elements.md) · [视频定价](https://www.klingai.com/document-api/pricing/base/video.md) · [图片定价](https://www.klingai.com/document-api/pricing/base/image.md)

## 原始视频和音频如何交给可灵

**开放平台 API Key。** 中国区 OpenAPI 索引、历史公告和官方 Skill v2.0.6 均未找到接受任意原文件字节并返回可复用 URL 或文件 ID 的公开端点。索引中的「资产管理」查询账户消耗；多模态编辑的 `init-selection` 要求已有视频 URL 或历史作品 ID，返回专用会话。对口型可用 Base64 音轨驱动生成，但其产物是对口型视频。开放平台 Skill 的 Omni 视频校验明确要求公网 HTTP(S) 地址。由此可按正式契约接入 `feature_video`、`base_video`。[接口索引](https://www.klingai.com/document-api/llms.txt) · [更新公告](https://www.klingai.com/document-api/updates/api.md) · [资产管理](https://www.klingai.com/document-api/api/assets/account-usage.md) · [编辑初始化](https://www.klingai.com/document-api/api/video/multi-elements.md) · [对口型](https://www.klingai.com/document-api/api/video/lip-sync.md) · [平台官方 Skill](https://clawhub.ai/klingai-dev/klingai)

**创作端 CLI/MCP。** 中国区官方 CLI 提供 `kling file_upload <本地路径>`，其发布包 v0.3.0 为 MP4/MOV 和 MP3/WAV 设置相应 MIME。流程是先用创作账号授权取得一次性票据，再将 `ticket` 与文件以 multipart 发往返回的上传地址，读取响应的公网 `url`。这一步只托管文件；要在创作端建立可复用主体，另有 `element_create`。票据的 `expireAt` 只约定上传截止时间，文档未承诺结果 URL 的寿命。该 URL 可作为 Jellyfish 对接 OpenAPI 的候选输入，无需两端 ID 互认，但跨端读取、有效期和防盗链仍待实测，尤其要覆盖排队和重试时段。[官方上传协议](https://github.com/klingai-tech/skills/blob/main/reference.md#file_upload两步式) · [官方调用示例](https://github.com/klingai-tech/skills/blob/main/api-examples.md) · [中国区 CLI v0.3.0](https://www.npmjs.com/package/@klingai/cli-cn/v/0.3.0)

**音频用途。** 即使已得到音频 URL，4.0 Omni 也只直接接受音色 ID。可用 `POST /v1/general/custom-voices` 传 `voice_url`（MP3/WAV/MP4/MOV，5–30 秒，单一清晰人声）或文档限定的历史作品 `video_id`，成功后将 `voice_id` 用作 4.0 的音色参考。Flash 缺少该音色输入。要保留已有视频的原声，两款均可随视频 URL 使用 `settings.audio=original`。要逐帧对齐外部配乐或旁白，可在成片后另行混音。[音色定制](https://www.klingai.com/document-api/api/video/4-0/voice-customization.md) · [4.0 Omni](https://www.klingai.com/document-api/api/video/4-0/video-omni.md) · [Flash Omni](https://www.klingai.com/document-api/api/video/4-0-flash/video-omni.md)

## 成本比较

下表为中国区人民币刊例单价。无输入视频时按输出计费秒数计；有视频时，输入含特征参考视频、待编辑视频和视频角色主体。设输入总秒数为 I、输出计费秒数为 O，基础费用为带视频单价 × (O + max(I, O))。HDR 另按输出秒数计费。[可灵视频定价](https://www.klingai.com/document-api/pricing/base/video.md)

| 型号与清晰度 | 无视频输入（元/秒） | 有视频输入（元/计费秒） | HDR 额外费用（元/输出秒） |
| --- | ---: | ---: | ---: |
| Flash 720p | 0.60 | 0.40 | — |
| 4.0 720p | 1.00 | 0.60 | — |
| 4.0 1080p | 1.50 | 0.90 | 0.30 |
| 4.0 4K | 3.50 | 2.10 | 0.50 |

同一条 5 秒、720p 的分镜，仅用图文时 Flash 为 ¥3，4.0 为 ¥5；加入一段 8 秒参考视频后分别为 ¥5.20 和 ¥7.80。此处用刊例价估算，未测两款的生成耗时、实际画质或账户折扣。[官方计费规则](https://www.klingai.com/document-api/pricing/base/video.md)

## Jellyfish 接入建议

建议沿用供应商 `kling`，登记两个独立的视频模型。共享请求构造和远端任务生命周期，按精确型号声明可选参数。分镜试稿可选 Flash 720p，要求首尾帧、多个关键帧、超过 20 秒或高清交付时选 4.0。模型选择由用户或项目预设决定；受理超时后自动切换模型会产生第二笔任务。

### 首期范围

| 输入 | 建议路由与行为 |
| --- | --- |
| 只有文字 | 使用 `/text-to-video/{model}`，发送顶层 `prompt` 和明确的时长、分辨率、固定宽高比。两款共用。 |
| 首帧、普通参考图、命名主体图片 | 使用 `/omni-video/{model}`。首帧映射为 `first_frame`，普通图和主体图映射为 `refer_image`，为每张图片分配请求内唯一 ID，并把主体名与 `@id` 对应起来。提交前要求有效提示词，按全部图片用途合计执行 10 张上限。首期沿用画布已有的输入组合约束。 |
| 尾帧、多个关键帧 | 仅在 4.0 开放，按实际角色映射为 `last_frame`、`middle_frame`。保留中间帧顺序，按接口要求组织首尾图位置。明确拒绝 Flash 收到的尾帧或中间帧，尤其要覆盖只给尾帧时被归为首帧模式的情况。 |
| 输出画幅与声音 | 首期建议为画布带图任务统一使用 Omni，让用户选定的成片比例传到供应商。独立图生接口适合按输入图定画幅的产品入口；如引入，需使画布正确显示其画幅规则。自动比例仅在支持它的端点映射为 `adaptive`。原生音轨作为输出能力展示，关闭现有声音布尔开关；`original` 表达保留输入视频原声，需随视频编辑入口另行设计。 |
| 高清交付 | 复用现有分辨率字段。两款都可选 720p，4.0 增加 1080p。4K SDR 可在确认收取、存储及播放后开放；HDR 还需独立参数、费用提示和成片播放验收。 |

需要跨镜头复用角色时，优先让用户绑定现有可灵主体库条目；已有正面与多角度素材的本地角色可用 Base64 创建多图主体，再绑定返回的 `element_id`。两款型号都能引用该主体。若用户希望参考一段动作、运镜或编辑原片，则须提供可灵能访问的视频 URL，分别映射到 `feature_video` 或最多一个 `base_video`。Jellyfish 当前在执行时将输入文件转为 Data URL，原视频场景需要受控文件的限时下载地址或经过实测的等价地址。音色也需用独立的供应商 ID 绑定。[媒体输入契约](../../../../backend/app/core/contracts/provider_media.py) · [Worker 媒体投影与结果收取](../../../../backend/app/services/generation/media_execution.py) · [主体管理](https://www.klingai.com/document-api/api/video/4-0/elements.md) · [4.0 Omni 接口](https://klingai.com/document-api/api/video/4-0/video-omni)

### 必须改到的执行路径

1. **模型目录与能力查询。** 增加两个视频目录项并更新型号识别、已接入的帧角色、参考图、时长与分辨率规则。现有声明只为 Vidu 组织分辨率与时长，通用校验也会拒绝其他供应商的显式分辨率和普通参考图。管理页、实验室、分镜和画布应从后端得到同一份有效能力，下游继续校验实际输入。[模型目录](../../../../backend/app/core/integrations/model_catalog.py) · [型号识别](../../../../backend/app/core/integrations/model_capabilities.py) · [帧角色](../../../../backend/app/core/integrations/video_adapter_usage.py) · [模式声明与校验](../../../../backend/app/core/integrations/video_capabilities.py)
2. **请求、回执与轮询。** 将旧版 Omni 回执的判定限定在实际使用旧协议的请求。当前 `invoke()` 对所有带主体图的可灵视频使用旧回执解析，而该解析会从创建请求读取 `image_list`；Worker 也有固定的 3.0 型号和查询分支。4.x 的主体图请求应和 4.x 文生请求一样，在首次受理后记录 `data.id`，通过通用 `GET /tasks` 恢复。保留旧 3.0 任务的鉴权、回执与恢复规则。具备旧 AK/SK 的部署需要为新版配置控制台 API Key，可使用独立的同类型供应商配置。[请求构造](../../../../backend/app/core/integrations/kling/video_payload.py) · [远端任务适配器](../../../../backend/app/core/integrations/media_provider.py) · [旧回执](../../../../backend/app/core/integrations/kling/omni.py) · [Worker](../../../../backend/app/task_worker.py)
3. **画布与提交前校验。** 复用现有输入端口、文件引用、执行快照和视频文件收取。现有画布区分普通参考图与主体，并限制两者与帧的混用；首期按单一用途开放，避免界面允许了后端会拒绝的组合。按 4.x 校验总图片数、非空提示词、时长、分辨率及角色。若要开放首帧加指定角色等混合用法，需要同步改画布编译和后端组合校验。[输入契约](../../../../backend/app/core/contracts/video_generation.py) · [画布能力](../../../../backend/app/services/generation_canvas/capabilities.py) · [画布编译](../../../../backend/app/services/generation_canvas/compiler.py)
4. **失败与成本。** 创建前可将本地唯一任务标识作为 `options.external_task_id` 固定下来。在提交结果不明时先用它查询，避免重新创建造成重复扣费。计费核对使用查询回传的 `usage` 和 `billing`，现有 `PollObservation` 只承载状态与产物，如需在产品中展示实际扣费，需要扩展相应记录。[远端结果契约](../../../../backend/app/core/contracts/provider_media.py) · [4.0 任务查询](https://klingai.com/document-api/api/video/4-0/video-omni)

### 验证结果与上线条件

本次使用本地代码和模拟 HTTP 响应验证了三个差异。两款型号在正常提交前均被现有允许列表拒绝，管理页的连接测试却可以为两款生成文生路径。绕过当前提交限制，将官方 4.0 主体图请求和成功回执交给现有回执处理后，复现了 `KeyError: 'image_list'`。将相同协议的成功查询样本交给现有普通可灵轮询，正确读出一个视频结果。[管理页测试入口](../../../../backend/app/services/llm/provider_test_call.py) · [现有适配器测试](../../../../backend/tests/core/integrations/test_kling_adapters.py)

实施时先用模拟请求覆盖两个型号、三种图片用途、普通图和关键帧的数量边界、Flash 的拒绝项，以及旧版 3.0 带主体图任务的恢复。再在获准付费的账号上用同一提示词、同一首帧、5 秒 720p 各生成一次，记录排队至成片时间、主体一致性、可下载文件和实际扣费。另用 4.0 生成指定尾帧的 1080p 样片，验证其相对 Flash 的选型价值。重启恢复应只查询原任务，成功标准是视频已作为项目文件交付。账号可用性、真实时延和画质仍待实测。[画布到 Worker 的现有回归用例](../../../../backend/tests/test_generation_canvas_video.py)
