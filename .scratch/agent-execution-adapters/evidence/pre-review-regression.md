# S02e.2 后端常规回归

/private/tmp/jellyfish-s02e2，起跑时工作树干净，提交 6a2064eea71abb76a7ba87f3152572389b8fc3ec，根树 759bae9972302e998474a200d90c937b0d7cd45c，backend 树 58e66fcb69b660a41b248b09cf2d8112e34e8d1b。Python 3.12.7。独立 HOME、TMPDIR、清空继承环境、隔离 SQLite，不加载开发 .env。完整回归允许本地回环监听。

~~~sh
cd backend && env -i PATH="$PATH" HOME=/private/tmp/s02e2-reg.eJrUlk TMPDIR=/private/tmp/s02e2-reg.eJrUlk UV_PROJECT_ENVIRONMENT=/Users/extreme/Projects/github.com/jellyfish/backend/.venv UV_OFFLINE=1 PYTHONDONTWRITEBYTECODE=1 DATABASE_URL=sqlite+aiosqlite:////private/tmp/s02e2-reg.eJrUlk/lint.db S3_ENDPOINT_URL=http://127.0.0.1:1 uv run --no-sync pylint app >/private/tmp/s02e2-reg.eJrUlk/lint.log 2>&1
~~~

退出码 0，Your code has been rated at 10.00/10

~~~sh
cd backend && env -i PATH="$PATH" HOME=/private/tmp/s02e2-reg.eJrUlk TMPDIR=/private/tmp/s02e2-reg.eJrUlk UV_PROJECT_ENVIRONMENT=/Users/extreme/Projects/github.com/jellyfish/backend/.venv UV_OFFLINE=1 PYTHONDONTWRITEBYTECODE=1 DATABASE_URL=sqlite+aiosqlite:////private/tmp/s02e2-reg.eJrUlk/arch.db S3_ENDPOINT_URL=http://127.0.0.1:1 uv run --no-sync python -m pytest -p no:cacheprovider -q -rs tests/architecture >/private/tmp/s02e2-reg.eJrUlk/arch.log 2>&1
~~~

退出码 0，31 passed in 5.81s

~~~sh
cd backend && env -i PATH="$PATH" HOME=/private/tmp/s02e2-reg.eJrUlk TMPDIR=/private/tmp/s02e2-reg.eJrUlk UV_PROJECT_ENVIRONMENT=/Users/extreme/Projects/github.com/jellyfish/backend/.venv UV_OFFLINE=1 PYTHONDONTWRITEBYTECODE=1 DATABASE_URL=sqlite+aiosqlite:////private/tmp/s02e2-reg.eJrUlk/full.db S3_ENDPOINT_URL=http://127.0.0.1:1 uv run --no-sync python -m pytest -p no:cacheprovider -q -rs >/private/tmp/s02e2-reg.eJrUlk/full.log 2>&1
~~~

退出码 1，13 failed, 2929 passed, 248 skipped, 5 warnings in 1901.23s (0:31:41)

运行结束 HEAD 201bdd3937269b12c0cc583a5aec9b5747b8d733。运行期间 backend 仅变化两份 agent_validation MySQL 测试，应用树始终为 5126b6a643ffbe121803647fcf697163e8ce0686。已收集 3190 项，未重收新增测试。跳过详情保留在 full.log 尾部，不能算通过。

## 13 项首验失败与独立复验

- 发布器 2 项报 S3 未配置。临时回环 S3 仅向 generated/output.png 返回合成 PNG，实收两个 GET 200，同文件 4 通过。迁移 1 项独立重现，原 SELECT * 预期少了新增空列。
- Worker 3 项、实验室会话 2 项独立重现 MissingIdentity → 403 LAB_ACCESS_DENIED，详见 worker.log 和 sessions.log。
- 实验室链式媒体 1 项缺少第二个任务、oversized 和 fallback 2 项等待超时、分析 1 项解包数量不符，独立重跑 4 失败，见 lab.log。结合第 45 票安全对照判断。
- 同名轮次 stop 1 项 SQLite database is locked，独立复验通过，未证明并发稳定。

~~~sh
cd backend && env -i PATH="$PATH" HOME=/private/tmp/s02e2-reg.eJrUlk TMPDIR=/private/tmp/s02e2-reg.eJrUlk UV_PROJECT_ENVIRONMENT=/Users/extreme/Projects/github.com/jellyfish/backend/.venv UV_OFFLINE=1 PYTHONDONTWRITEBYTECODE=1 DATABASE_URL=sqlite+aiosqlite:////private/tmp/s02e2-reg.eJrUlk/reg.db S3_ENDPOINT_URL=http://127.0.0.1:1 uv run --no-sync python /private/tmp/s02e2-reg.eJrUlk/s3.py tests/services/generation/publishers/test_publishers.py tests/test_access_migration.py::test_upgrade_requires_known_origin_and_preserves_original_records >/private/tmp/s02e2-reg.eJrUlk/s3.log 2>&1
cd backend && env -i PATH="$PATH" HOME=/private/tmp/s02e2-reg.eJrUlk TMPDIR=/private/tmp/s02e2-reg.eJrUlk UV_PROJECT_ENVIRONMENT=/Users/extreme/Projects/github.com/jellyfish/backend/.venv UV_OFFLINE=1 PYTHONDONTWRITEBYTECODE=1 DATABASE_URL=sqlite+aiosqlite:////private/tmp/s02e2-reg.eJrUlk/reg.db S3_ENDPOINT_URL=http://127.0.0.1:1 uv run --no-sync python -m pytest -p no:cacheprovider -q --tb=short tests/services/test_task_worker.py -k 'text_cancel_during_provider_call or keeps_remote_cancellation'
cd backend && env -i PATH="$PATH" HOME=/private/tmp/s02e2-reg.eJrUlk TMPDIR=/private/tmp/s02e2-reg.eJrUlk UV_PROJECT_ENVIRONMENT=/Users/extreme/Projects/github.com/jellyfish/backend/.venv UV_OFFLINE=1 PYTHONDONTWRITEBYTECODE=1 DATABASE_URL=sqlite+aiosqlite:////private/tmp/s02e2-reg.eJrUlk/reg.db S3_ENDPOINT_URL=http://127.0.0.1:1 uv run --no-sync python -m pytest -p no:cacheprovider -q --tb=short tests/test_experiment_sessions_api.py -k 'clear_and_delete_block or cancelled'
cd backend && env -i PATH="$PATH" HOME=/private/tmp/s02e2-reg.eJrUlk TMPDIR=/private/tmp/s02e2-reg.eJrUlk UV_PROJECT_ENVIRONMENT=/Users/extreme/Projects/github.com/jellyfish/backend/.venv UV_OFFLINE=1 PYTHONDONTWRITEBYTECODE=1 DATABASE_URL=sqlite+aiosqlite:////private/tmp/s02e2-reg.eJrUlk/reg.db S3_ENDPOINT_URL=http://127.0.0.1:1 uv run --no-sync python -m pytest -p no:cacheprovider -q --tb=short 'tests/test_lab_chained_media.py::test_chain_uses_archived_image_as_video_frame[before-video-app-handler-file]' 'tests/test_lab_chat_api.py::test_chat_model_submits_requested_image_and_receives_task_receipt[oversized-app-handler-file]' 'tests/test_lab_chat_api.py::test_chat_model_submits_requested_image_and_receives_task_receipt[fallback-app-handler-file]' 'tests/test_lab_chat_revision_api.py::test_lab_model_receives_original_or_bounded_analysis[True-True-app-handler-file]' >/private/tmp/s02e2-reg.eJrUlk/lab.log 2>&1
cd backend && env -i PATH="$PATH" HOME=/private/tmp/s02e2-reg.eJrUlk TMPDIR=/private/tmp/s02e2-reg.eJrUlk UV_PROJECT_ENVIRONMENT=/Users/extreme/Projects/github.com/jellyfish/backend/.venv UV_OFFLINE=1 PYTHONDONTWRITEBYTECODE=1 DATABASE_URL=sqlite+aiosqlite:////private/tmp/s02e2-reg.eJrUlk/reg.db S3_ENDPOINT_URL=http://127.0.0.1:1 uv run --no-sync python -m pytest -p no:cacheprovider -q --tb=short 'tests/test_lab_stream_execution.py::test_interleaved_sessions_with_same_turn_id[stop-app-handler-file]' >/private/tmp/s02e2-reg.eJrUlk/stop.log 2>&1
~~~

按 pytest 收集顺序列出原始失败项

~~~
tests/services/generation/publishers/test_publishers.py::test_asset_publisher_publishes_primary_and_keeps_secondary_as_history
tests/services/generation/publishers/test_publishers.py::test_asset_publisher_uses_slot_version_and_is_idempotent
tests/services/test_task_worker.py::test_text_cancel_during_provider_call_prevents_assistant_delivery
tests/services/test_task_worker.py::test_worker_keeps_remote_cancellation_separate_from_local_stop[vidu]
tests/services/test_task_worker.py::test_worker_keeps_remote_cancellation_separate_from_local_stop[volcengine]
tests/test_access_migration.py::test_upgrade_requires_known_origin_and_preserves_original_records
tests/test_experiment_sessions_api.py::test_experiment_session_clear_and_delete_block_only_active_tasks
tests/test_experiment_sessions_api.py::test_task_message_status_is_read_projection_and_rejects_cross_session[cancelled]
tests/test_lab_chained_media.py::test_chain_uses_archived_image_as_video_frame[before-video-app-handler-file]
tests/test_lab_chat_api.py::test_chat_model_submits_requested_image_and_receives_task_receipt[oversized-app-handler-file]
tests/test_lab_chat_api.py::test_chat_model_submits_requested_image_and_receives_task_receipt[fallback-app-handler-file]
tests/test_lab_chat_revision_api.py::test_lab_model_receives_original_or_bounded_analysis[True-True-app-handler-file]
tests/test_lab_stream_execution.py::test_interleaved_sessions_with_same_turn_id[stop-app-handler-file]
~~~
