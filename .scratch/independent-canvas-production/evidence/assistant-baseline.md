# S10a 画布助手基线复核

## 起点和观察边界

固定起点 `3d074dc0d8c5ee0ae4bee955a2e799f1a486ed2a`。复用两个既有浏览器旅程，在 Chrome 中核对入口、确认、回执、重开，以公开会话快照和画布读取核对结构化改动、落盘值和目标。后端使用隔离 SQLite 与临时文件夹，文本及媒体提供方仅监听回环地址。此项不签收 MySQL、真实语义、费用、未知用量、全部助手执行迁移或第 05、77、83 票。

## 首败和首个差异

- `canvasAssistant.browser.mjs` 第 2647 行。原脚本在 8000 ms 内等不到带展开属性的「修改建议」按钮。提交返回 202，建议已保存，目标为 target，拟由「已保存正文」改为「缓慢推近」。当前审批自动进入输入框上方的逐卡确认，审批总览专项还要求卡面不展开字段明细。改用当前问题、模型建议、影响范围核对展示，公开快照核对完整差异，批准前后另读画布。旧勾选与字段修订入口已退场，同卡各组共用决定。
- `canvasAssistantMedia.browser.mjs` 首次直接设置隐藏文件输入时，快照未就绪，未发出第二次上传，「移除 本地参考」等待超时。原样重放到第 90 行，8000 ms 等不到「添加参考素材」。现有名称为「添加素材或引用」。改走真实菜单后再次失败，提示浮层拦截「选择参考素材」点击。菜单展开时收起提示。随后比较图片收到 202 但轮次中断，受控提供方把流式请求都当成视频审看，给无工具模型返回旧工具调用。按模型区分双图答复和视频审看，使用现有 read_canvas 及 load_canvas_skill，调用详情限定在当前轮次。
- 复跑中出现过高负载下首次导航超时、技能详情点到前一轮、同一执行结果中摘要和详情匹配两处。保留原 8000 ms 等待，不强制点击、不跳过断言。

## 复验

在独立检出根目录安装锁定的前端和后端依赖，确认未放入 .env，已安装本机 Chrome 和 ffmpeg。以下命令分别运行，每次新建测试目录。端口被占用时先停止启动。提供方动态绑定空闲端口。

```sh
for suite in canvasAssistantMedia canvasAssistant; do
  if lsof -nP -sTCP:LISTEN -iTCP:8464 -iTCP:4464 -iTCP:18462 -iTCP:14462; then break; fi
  out=$(mktemp -d /private/tmp/s10a-base-XXXXXXXX) || break
  env -i HOME="$HOME" PATH="$PATH" CANVAS_BROWSER_PYTHON="$PWD/backend/.venv/bin/python" \
    CANVAS_ASSISTANT_TEST_WEB_PORT=14462 CANVAS_ASSISTANT_TEST_API_PORT=18462 \
    JELLYFISH_BROWSER_OUTPUT="$out" PLAYWRIGHT_CHANNEL=chrome node "front/tests/$suite.browser.mjs" || break
done
pnpm --dir front run typecheck
```

本次复用同一基线已装的 Python 解释器，从独立检出的 backend 加载应用。媒体旅程使用 4464 / 8464，通过真实菜单本地上传、文件库选择、受控端实收两图、画布文档不变、重开历史、连续视频及音轨区间、成片审看技能与视频输入核对。
