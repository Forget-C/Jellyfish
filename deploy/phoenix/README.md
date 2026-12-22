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
