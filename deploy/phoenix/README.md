# 本机 Phoenix

仅在可信开发机运行。此服务关闭认证，本机用户可以读写追踪数据。不要转发端口、配置供应商密钥或使用未授权资料。使用 Docker Compose v2 或更高版本，在仓库根目录执行以下命令，保持同一终端，不设置 COMPOSE_PROJECT_NAME，不叠加业务 Compose 文件。

```sh
cd deploy/phoenix
docker compose up -d
docker compose ps
curl --noproxy '*' -fsS http://127.0.0.1:6006/healthz
```

首次启动需获取固定镜像。等待健康检查返回 OK，启动中可能短暂断连，可稍后重试。端口被占用时先检查占用者，避免向其他服务发送数据。[界面](http://127.0.0.1:6006/) 与 OTLP/HTTP protobuf 共用回环端口，只有 6006 映射到宿主机。

## 合成接收检查

需要 curl、OpenSSL 和 Python 3。借用容器内的 protobuf 库生成请求，由宿主机发送。最后一行应打印与开头相同的随机 ID。若尚未入库，稍后单独重试最后一行。此检查仅覆盖接收端，查询范围限于项目最近一页，请在没有并发导出时执行。

```sh
trace=$(openssl rand -hex 16)
echo "$trace"
docker compose exec -T phoenix python - "$trace" <<'PY' | curl --noproxy '*' -fsS -H 'Content-Type: application/x-protobuf' --data-binary @- http://127.0.0.1:6006/v1/traces
import os, sys, time
from opentelemetry.proto.collector.trace.v1.trace_service_pb2 import ExportTraceServiceRequest

request = ExportTraceServiceRequest()
resource = request.resource_spans.add()
resource.resource.attributes.add(key="openinference.project.name").value.string_value = "jellyfish"
end = time.time_ns()
resource.scope_spans.add().spans.add(
    name="local-probe", trace_id=bytes.fromhex(sys.argv[1]), span_id=os.urandom(8),
    start_time_unix_nano=end-1000000, end_time_unix_nano=end,
)
sys.stdout.buffer.write(request.SerializeToString())
PY
sleep 2
curl --noproxy '*' -fsS http://127.0.0.1:6006/v1/projects/jellyfish/traces | python3 -c 'import json,sys; print(next(t["trace_id"] for t in json.load(sys.stdin)["data"] if t["trace_id"] == sys.argv[1]))' "$trace"
```

## 停止与保留

在本目录运行 `docker compose stop` 停止，`docker compose up -d` 恢复。也可以用 `docker compose down` 移除容器和网络。以上操作均保留专用 SQLite 卷。恢复健康后，在同一终端只重跑上述最后一行，确认原 ID 仍可查到。

Phoenix 原生默认保留 7 天。可在首次启动前用 `PHOENIX_DEFAULT_RETENTION_POLICY_DAYS=14 docker compose up -d` 指定默认天数。已有项目应在 Phoenix 中核对项目保留策略。缩短期限可能清除旧记录。

用 `docker volume inspect jellyfish-phoenix_sqlite` 核对 Compose 标签中的项目为 `jellyfish-phoenix`、卷为 `sqlite`。按需在界面删除选定记录，删除不可撤销。仅需完全重置时，在 down 后核对标签并单独删除该卷，再启动会得到空库，所有本机 Phoenix 项目、设置和追踪均会丢失。不要清理业务卷或执行全局清理。

## 后端独立联验

在 macOS 或 Linux 准备 uv 和 Python 3.12。完成上面的合成接收检查后，另开终端从仓库根目录执行。使用干净检出，不放业务环境文件。仅用合成材料，禁止真实模型、媒体或实际数据。以下命令串行运行，避免其他导出挤出最近一页。普通开发、业务回归和 CI 均无需运行。

~~~sh
cd backend
uv sync --frozen --group dev
export NO_PROXY=127.0.0.1
uv run --frozen python -m tests.simplification_baseline
uv run --frozen python -m tests.api_phoenix
uv run --frozen python -m tests.continuity_phoenix
uv run --frozen python -m tests.export_failures
uv run --frozen pytest -q tests/api_tracing.py tests/worker_tracing.py
uv run --frozen pytest -q tests/content_limits.py
~~~

脚本自行配置并启停独立 API 与 Worker，使用临时 SQLite 和回环 HTTP 提供方。各命令应成功退出。

1. 基线比较公开结果、任务身份关系、重送、冲突和提供方实收输入摘要与次数，忽略自然变化的编号与时间。
2. 接收检查在 API 返回后才启动 Worker，从 Phoenix 的 `/v1/projects/jellyfish/spans` 按本次 Trace ID 筛选，检查受理结束时间、执行开始时间、父子 ID 和模型外发。仅有任务编号或业务成功无法确认传播。
3. 后续分别检查交错与恢复、代理模拟的接收故障与重载。恢复后用新任务确认实收。
4. api_tracing 和 worker_tracing 通过内存导出检查采样与隔离。content_limits 使用合成长文本跨进程联验，对比开关前后的业务结果和模型输入摘要，并检查 Phoenix 实收记录的容量和受限字段。

## 隔离环境手动调试

联验脚本无需以下设置。仅在已配置隔离库与受控提供方时，在 API 和 Worker 各自的临时终端设置下列变量，再按[本地开发指南](../../docs/development/guides/local-development.md)启动两个进程。

~~~sh
export OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=http://127.0.0.1:6006/v1/traces
~~~

- 必须使用上述回环 IP 和完整路径。localhost、gRPC 或通用 OTLP 变量均不能替代该配置。缺少 dev 组的 SDK 或插桩、端点格式错误时检查启动警告。修正后重启两个进程。
- 尊重已有的 `OTEL_SDK_DISABLED=true`（忽略大小写）。空值、false 和未设置均不禁用 SDK。默认根采样，继承有效父级决定。
- 项目 jellyfish 中应能辨认 jellyfish-api 与 jellyfish-worker。仅看到一端时检查两端配置、采样及旧任务缺少上下文的可能。批量导出存在延迟，队列满或退出时允许丢记录。
- 属性上限 512，字符串上限 131072，事件上限 128。超限可能省略或截断，结构化文本可能无法解析。部分模型、工具及校验记录可能含获准合成正文和模板片段。不要共享原始记录。不能据此还原完整请求、私有地址、异常详情或费用。

在 jellyfish 项目的 Traces 页用已有合成任务号筛选，例如 `attributes['task.id'] == '<任务号>'`。有轮次号时改用 `turn.id`。先按时间窗和父子 ID 找到真正领取的请求，再沿 task.execute、model.invoke 到 output.validate 查首错。重放可能只有 POST，旧回执可能没有父级。用公开回执、业务重读和受控提供方实收核实采用与发送次数。

排查工具时打开同轮**后续** model.invoke 的 Input → Raw，按调用号对照 tool_calls 与 tool_call_id。Phoenix 23 默认可能显示 Tools 的函数声明。Raw 对应 input.value，模型 Output 不能证明工具返回。跨 Trace 的先后顺序不证明父子关系。遇到 input.omitted、长度提示或缺字段时只记录可辨范围。首次[人工核对](../../.scratch/agent-observability-coverage/issues/48-phoenix-walkthrough.md)未能确认工具参数与结果，以上为排查建议。

停止提交，待任务结束后正常停止 API 和 Worker，再按上文停止 Phoenix。关闭临时终端或撤销本次设置的端点变量，再普通启动两个进程。无需修改业务环境文件或删除专用卷。
