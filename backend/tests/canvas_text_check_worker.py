"""仅供画布助手单次文字验收复用隔离 MySQL，禁用对象存储。"""

import os
import sys

from tests.isolated_mysql import test_environment
from tests.worker_process import validate_worker_environment


if __name__ == "__main__":
    os.environ["JELLYFISH_TEST_MYSQL_URL"] = os.environ["CANVAS_ASSISTANT_MYSQL_URL"]
    env = test_environment()
    env.update(S3_BUCKET_NAME="", S3_ENDPOINT_URL="")
    validate_worker_environment(env)
    os.execve(sys.executable, [sys.executable, "-m", "app.task_worker"], env)
