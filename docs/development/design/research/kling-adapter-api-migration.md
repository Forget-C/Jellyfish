# 可灵供应商适配器新版 API 迁移方案

2026-12-06 对照 Jellyfish 当前实现、目标画布所在数据库和可灵官方文档。以下是已确认的迁移方案，实现已合入集成分支 `codex-kling-adapter-api-migration`。上线切换及实际生成由部署者另行执行。可灵已分别为 3.0 系列视频和 Image 3.0 系列开放新版协议，旧版继续提供服务。[官方 API 更新记录](https://kling.ai/document-api/updates/api?date=2026-02-11)

## 当前实现和迁移范围

数据库中的「可灵 AI」供应商配置下共有三个模型。此次迁移覆盖两个提交入口，即 `kling-3.0` 的主体图片参考视频和 `kling-v3` 的图片生成。第三个模型 `kling-3.0-turbo` 只更新说明。

| 调用 | Jellyfish 当前实现 | 方案 |
| --- | --- | --- |
| 3.0 / 3.0 Turbo 文生视频 | `POST /text-to-video/{model}`，提交提示词和 `settings`，用 `GET /tasks` 查询 | 已使用新版。补回归覆盖即可。 [3.0 文生](https://kling.ai/document-api/api/video/3-0-omni/text-to-video) · [Turbo 文生](https://kling.ai/document-api/api/video/3-0-turbo/text-to-video) |
| 3.0 / 3.0 Turbo 图生视频 | `POST /image-to-video/{model}`，3.0 支持首帧和首尾帧，Turbo 支持首帧。用 `GET /tasks` 查询，画幅由图片决定 | 已使用新版，沿用各型号的帧角色。 [3.0 图生](https://kling.ai/document-api/api/video/3-0-omni/image-to-video) · [Turbo 图生](https://kling.ai/document-api/api/video/3-0-turbo/image-to-video) |
| 3.0 Omni 主体图片参考视频 | 画布选 `kling-3.0` 并采用主体图时，实际以 `model_name=kling-v3-omni` 调用 `POST /v1/videos/omni-video`，再按原路径和任务 ID 查询 | 同模型迁到 `POST /omni-video/kling-3.0-omni`，补全输出分辨率映射，新任务用 `GET /tasks`。 [旧版 Omni](https://kling.ai/document-api/api/video/o1/video-omni/legacy) · [新版 Omni](https://kling.ai/document-api/api/video/3-0-omni/video-omni) |
| Image 3.0 文生图、单参考图生图 | `model_name=kling-v3` 调用 `POST /v1/images/generations`，查询 `GET /v1/images/generations/{id}` | 同模型迁到 `POST /image-generation/kling-3.0`，新任务用 `GET /tasks`。修正目录和适配器里误写的 Image 3.0 Omni 名称，沿用已保存的 `kling-v3` 模型标识。 [旧版图片生成](https://kling.ai/document-api/apiReference/model/imageGeneration) · [中国区新版 Image 3.0](https://www.klingai.com/document-api/api/image/3-0-omni/image-generation.md) |

当前生产生成和连接测试共用提交入口，鉴权和实际轮询也在该入口所属的 `MediaProvider`。`task_api.py` 中另有独立 HTTP 调用辅助函数，当前主路径只复用该文件的响应解析。可灵的视频与图片请求构造、能力声明和模型目录分开维护。 [MediaProvider](../../../../backend/app/core/integrations/media_provider.py) · [任务辅助](../../../../backend/app/core/integrations/kling/task_api.py) · [模型目录](../../../../backend/app/core/integrations/model_catalog.py)

## 内置默认能力与模型管理声明同步

| 已保存型号 | 数据库核对结果 | 迁移时同步 |
| --- | --- | --- |
| `kling-3.0` 视频 | 主体参考已启用，声明 `720p`、`1080p`，两档均为 `5–15` 秒。 | 在适配器和内置能力中接通主体参考模式的分辨率、时长、画幅和声音映射。将已有主体参考声明同步到 `720p`、`1080p`、`4k`，每档支持 `3–15` 整秒，默认 `720p`、`5` 秒。能力声明用于提示，卡片已有显式值按当前接口能传的字段原样提交。文生、首帧及首尾帧沿用现有接口与能力。 [新版 Omni](https://kling.ai/document-api/apiReference/model/OmniVideo) |
| `kling-v3` 图片 | 实际是普通 Kling Image 3.0，说明误写成 Image 3.0 Omni，已保存模型没有单独的能力覆盖。 | 修正已保存说明和内置目录说明。新版请求沿用已有文生图、单参考图、`1k`／`2k`、张数和水印能力，并继续从内置能力读取默认值。保留已保存模型标识、已有画幅设置和用户显式偏好。 [新版 Image 3.0](https://www.klingai.com/document-api/api/image/3-0-omni/image-generation.md) |
| `kling-3.0-turbo` 视频 | 说明仅写文生视频，能力已启用文生及首帧图生，并声明 `720p`、`1080p` 和 `3–15` 秒。 | 只把已保存说明改为「Kling 3.0 Turbo 文生和首帧图生视频」，与内置目录一致。 [Turbo 图生](https://kling.ai/document-api/api/video/3-0-turbo/image-to-video) |

同一次交付更新内置默认能力和模型管理中已保存的声明。更新已有记录时按可灵供应商、模型类别和型号精确匹配，只写表中列出的字段。保留模型 ID、供应商绑定、其他模式、用户设置和无关能力覆盖。针对已核对的主体参考旧声明同步时长和分辨率，遇到其他非默认的自定义声明时逐项核对，避免整份覆盖。验收时分别检查新建模型的内置默认值、模型管理中已有模型的有效能力，以及卡片实际提交值。 [视频能力](../../../../backend/app/core/integrations/kling/video_capabilities.py) · [图片能力](../../../../backend/app/core/integrations/kling/image_capabilities.py)

## 实施顺序

1. **先迁主体参考视频及共用任务协议。** 把旧 `image_list` 和 `<<<image_N>>>` 转为 `contents[]` 中的 `refer_image` 和任务内唯一 `@id`。比例、整数时长、分辨率和音频分别放到 `settings`。当前单镜头场景显式传 `multi_shot: false`，避免新版默认开启多镜头。同步画布预检和模型能力，验证示例卡的四张参考图、`16:9`、`6` 秒和 `720p` 均能提交。保留既定画布规则，参数有传递字段时按原值提交并提示未声明的取值，无法传递的功能列出本次跳过的内容。官方示例允许首帧和参考图同传，画布当前优先采用主体图，开放组合需要另行确认。 [新版 Omni 请求与示例](https://kling.ai/document-api/api/video/3-0-omni/video-omni)
2. **将两处迁移入口的查询切到新版。** 新版使用 API Key Bearer，核对现有供应商配置的凭据和区域根地址。新版提交读 `data.id`，用 `GET /tasks?task_ids=...` 返回的任务 `id` 匹配状态、错误与 `outputs[]`，按媒体类型收取结果。沿用主体回执、图片 SHA-256 记录和受理结果未知时保留原任务的行为。 [Worker](../../../../backend/app/task_worker.py) · [可灵鉴权](https://kling.ai/document-api/api/get-started/authentication) · [新版查询示例](https://www.klingai.com/document-api/api/image/3-0-omni/image-generation.md)
3. **再迁同模型图片生成。** 把提示词和至多一张普通参考图放到 `contents`，现有张数、分辨率和画幅分别映射到 `settings.n`、`settings.resolution`、`settings.aspect_ratio`，水印放到 `options.watermark_info.enabled`。新版默认生成一张独立图，分辨率 `1k`、画幅 `16:9`、水印关闭。配置里已有的显式偏好继续发送，结果解析选 `type=image` 的 `url`。官方单独提供带水印的 `watermark_url`，当前适配器统一收取主结果 `url`。首批覆盖纯文生图、单参考图、非默认张数、2K 和水印请求映射。 [新版 Image 3.0](https://www.klingai.com/document-api/api/image/3-0-omni/image-generation.md)

## 切换与验收

更新完成后，由用户自行判断时机并手动重启 Worker。重启前，未重新加载的旧 Worker 按已加载的代码继续提交和查询旧接口。重启后，新 Worker 对这两类调用直接使用新版提交和查询。重启时机和旧任务的处置由用户决定，代码范围限于新版请求和结果处理，不引入旧任务兼容、双路查询、自动回退或自动排空逻辑。

重启时如果仍有旧协议已提交的任务，新 Worker 会拿已有 ID 去新版查询，本地可能无法收取结果。切换前已排队但尚未提交的任务，由新 Worker 使用任务原有的输入快照按新版接口提交。受理结果未知的任务沿用现有状态。 [Worker](../../../../backend/app/task_worker.py)

用模拟 HTTP 验证两处新版提交及结果查询、受理结果未知时无重复请求，以及现有 3.0 文生与图生视频和 Turbo 的回归行为。上线验证时用中国区测试凭据核对两处新版任务协议，以及样例卡的 `720p` 输出。

## 可另行接入的能力

Kling 4.0、4.0 Flash、Image 4.0、Image 3.0 Omni、Image O1 都有正式的新版生成接口，属于新增模型选择。动作控制、参考视频、原片编辑、供应商主体库和音色库需要独立的素材或产品能力设计。当前主体参考图可直接交给新版 3.0 Omni，一次生成无需先创建可灵主体。可灵远端取消当前没有接入 Jellyfish，本轮延续现有任务语义。 [视频能力地图](https://kling.ai/document-api/guides/capability-map/video) · [Image 4.0](https://kling.ai/document-api/api/image/4-0/image-generation) · [Image 3.0 Omni](https://kling.ai/document-api/api/image/3-0-omni/image-omni.md) · [Image O1](https://kling.ai/document-api/api/image/o1/image-generation.md)
