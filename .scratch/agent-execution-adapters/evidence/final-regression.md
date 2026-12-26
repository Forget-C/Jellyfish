# S02e.2 修复版常规回归

固定归档提交 f044f5ddae2c5adbbc43c2fe8b854507a0a4e2c9，根树 50b920c015f97b7d4b202a4834749b0b194f753f，backend 树 af4e01ab3f184eb1291c0a976f66b7110999650d，backend/app 树 e56b0b812d05dfc356cd8b214668dc2372cbdf51。归档无 .env，清空继承环境，独立 HOME、TMPDIR、SQLite，回环 S3 复用上轮 s3.py，仅向 generated/output.png 返回合成 PNG。未配置 MySQL。

~~~sh
cd /private/tmp/jellyfish-s02e2 && git archive f044f5dda | tar -xf - -C /private/tmp/s02e2-final.EhbgT9/src
cd /private/tmp/s02e2-final.EhbgT9/src/backend && env -i PATH="$PATH" HOME=/private/tmp/s02e2-final.EhbgT9/arch TMPDIR=/private/tmp/s02e2-final.EhbgT9/arch UV_PROJECT_ENVIRONMENT=/Users/extreme/Projects/github.com/jellyfish/backend/.venv UV_OFFLINE=1 PYTHONDONTWRITEBYTECODE=1 DATABASE_URL=sqlite+aiosqlite:////private/tmp/s02e2-final.EhbgT9/arch/reg.db uv run --no-sync python /private/tmp/s02e2-final.EhbgT9/s3.py -rfs tests/architecture >/private/tmp/s02e2-final.EhbgT9/arch.log 2>&1
cd /private/tmp/s02e2-final.EhbgT9/src/backend && env -i PATH="$PATH" HOME=/private/tmp/s02e2-final.EhbgT9/full TMPDIR=/private/tmp/s02e2-final.EhbgT9/full UV_PROJECT_ENVIRONMENT=/Users/extreme/Projects/github.com/jellyfish/backend/.venv UV_OFFLINE=1 PYTHONDONTWRITEBYTECODE=1 DATABASE_URL=sqlite+aiosqlite:////private/tmp/s02e2-final.EhbgT9/full/reg.db uv run --no-sync python /private/tmp/s02e2-final.EhbgT9/s3.py -rfs  >/private/tmp/s02e2-final.EhbgT9/full.log 2>&1
~~~

架构检查退出 0，31 passed in 4.61s。

全后端常规回归退出 1，1 failed, 2941 passed, 248 skipped, 5 warnings in 1737.65s (0:28:57)。合成 S3 收到两个 GET 200。跳过明细见 full.log，跳过不计通过。上一轮 13 个失败项均未再失败。

唯一失败为 tests/test_dev.py::test_worker_command_records_actual_subprocess_identity_and_stops_cleanly。git archive 无 Git 元数据，实际 Worker 启动与停止均记录 revision=null，断言失败。同提交临时 Git 检出复验退出 0，1 passed in 3.25s。未重新运行整套，不将首验记为全绿。

~~~sh
git clone --shared --no-checkout /private/tmp/jellyfish-s02e2 /private/tmp/s02e2-final.EhbgT9/checkout && git -C /private/tmp/s02e2-final.EhbgT9/checkout checkout --detach f044f5dda
cd /private/tmp/s02e2-final.EhbgT9/checkout/backend && env -i PATH="$PATH" HOME=/private/tmp/s02e2-final.EhbgT9/arch TMPDIR=/private/tmp/s02e2-final.EhbgT9/arch UV_PROJECT_ENVIRONMENT=/Users/extreme/Projects/github.com/jellyfish/backend/.venv UV_OFFLINE=1 PYTHONDONTWRITEBYTECODE=1 DATABASE_URL=sqlite+aiosqlite:////private/tmp/s02e2-final.EhbgT9/arch/reg.db uv run --no-sync python /private/tmp/s02e2-final.EhbgT9/s3.py -rfs tests/test_dev.py::test_worker_command_records_actual_subprocess_identity_and_stops_cleanly >/private/tmp/s02e2-final.EhbgT9/dev.log 2>&1
~~~
本次归档、临时 Git 检出及合成临时库已清理，保留日志、收集顺序及合成 S3 脚本。重新执行前在原临时目录新建 src、arch、full 子目录。
