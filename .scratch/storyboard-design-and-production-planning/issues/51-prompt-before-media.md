# 51: 素材未就绪时先写后段

**What to build:** 有承接要求即可先编写，未选素材不造代号，素材到达后不改正文。（S09a 用户故事 97、98、104、108、110）

**Blocked by:** 45, 50

**Status:** ready-for-agent

**验收边界**　通过真实浏览器、公开接口和隔离资料核对保存及重开，使用 S02a 无模型 V1 的实际业务契约补验边界组合。手动和规则操作无额外模型请求，不发起媒体制作。

**规格对照**　F-06、F-07、G-02

- [ ] 第一段素材未到但交接状态明确时先编写第二段，保留转身起点、所需承接和待满足条件，不重演第三声。
- [ ] 明确指定动态来源与尚待选帧分别呈现，后者无虚构代号、文件或已选关系。能编写与能实际提交分别判断。
- [ ] 用已存获准素材补齐或使来源失效，重新核对对应引用及可用性，正文原值、其他位置和人工安排保持。
- [ ] 重开仍能定位待素材处，来源就绪不自动改写正文、追加智能调用或触发制作。

## Comments

### 51 后段先写与承接条件

45、50 在 7d8fa73a9 已提供承接来源、位置正文和引用。按故事 97、98、104、108、110 与 F-06、F-07、G-02 复用浏览器、公开 PUT、独立 GET，核对先写、重开、素材变化和副作用。V1 复验业务规则和错误输入，不证明真实末帧、供应商转换或实际提交。

首轮假定空 references 必有数组，实际契约允许省略，修正断言。随后重开定位 7–12 秒可编写和待选帧条件超时。修后在对应后段展示前段交接要求、来源现状与提交限制，无契约、数据库、模型入口或制作流程变化。

1. 通过。章 96fc0cb4、方案 2fbae17e、镜 3df2906c。第一段生成 8 秒用 7 秒，待选帧时后段保留第三声已落尚未转身、转身带出走廊及不重放第三声，手改追加停稳后重开原值。
2. 通过。文件末帧指向前段位置，人工等待仅有 manual，正文无虚构图号或引用，后段未获准首帧，方案内不可提交制作。
3. 通过已存原件样本。章 4f2bc8eb、方案 a7a91619、镜 420ab917 修订 14。固定图解除图片安排仍保留固定引用，动态跟随从无图到绑定、解除、再绑定，文件使用从零到两处，解除后归零。每次核对正文、镜头和视频安排原值及独立重读。
4. 通过方案侧检查。重开可定位待选帧，绑定后提示核对输入，解除回到等待，任务与媒体计数未增。真实输出绑定和视频正向对照留待联验。真实语义和费用未验，未观测用量未知。

无 .env 合成树，Python 3.12.7、Node 24.22.1、pnpm 10.34.10。backend 内 uv sync --offline --frozen，.venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_plan_margin.py tests/directing/test_plan_video.py 共 13 过。根目录 pnpm --dir front install --offline --frozen-lockfile，pnpm --dir front run typecheck、pnpm --dir front exec eslint src/pages/aiStudio/chapter/components/{ShotVideo,VideoPrompt}.tsx 均通过。37145、38145 空闲时 CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --follow 通过，既有 Vite 警告。已清理四处浏览器合成目录及临时日志。

自动批准审查拒绝同步同会话集成分支，理由为可能带入其他会话改动。当前从 7d8fa73a9 实施，集成后需复验 --follow、typecheck 和正文编辑兼容性。

### 集成复验

5d400405f 上保留共用 videoDraft、missingLine 及 PromptActions。pnpm --dir front run typecheck 和 pnpm --dir front exec eslint src/pages/aiStudio/chapter/components/{ShotVideo,VideoPrompt}.tsx 通过。Node 24 指定 CANVAS_TEST_PYTHON 为票树 Python，node front/tests/planShot.browser.mjs --follow 退出码 0，章 3e7fcb6c、方案 2d643bae、镜 6203b1d6 修订 14，手存与两次重读无额外请求。既有 Vite 警告。
