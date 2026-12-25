#!/bin/bash
# 仓库根目录，先安装锁定依赖。每次启动独占 MySQL 和浏览器服务。
set -euo pipefail
: "${CANVAS_TEST_PYTHON:?}"
test -x "$CANVAS_TEST_PYTHON"
test -d front/node_modules
out=$(mktemp -d /private/tmp/jellyfish_check_s05a3_XXXXXX)
echo "$out"
id=$(docker run --pull never --rm -d -e MYSQL_ROOT_PASSWORD=check03 -p 127.0.0.1::3306 mysql:8.0.39)
trap 'docker stop "$id" >/dev/null' EXIT
port=$(docker port "$id" 3306/tcp | cut -d: -f2)
db(){ docker exec "$id" mysql --protocol=tcp -uroot -pcheck03 -e "$1"; }
for i in {1..60}; do if db 'SELECT 1' >/dev/null 2>&1; then break; fi; sleep 1; done
for script in "$@"; do
  [[ "$script" =~ ^[a-zA-Z]+$ ]]
  name=jellyfish_check_s05a3_$script
  db "CREATE DATABASE $name"
  old=''
  case "$script" in
    roleTaskCutover) old=b9ef6511d ;;
    appearanceLegacyActor) old=361ce82bc ;;
  esac
  if [[ -n "$old" ]]; then
    mkdir "$out/$old"
    git archive "$old" backend front | tar -xf - -C "$out/$old"
    cp backend/tests/generation_canvas_runtime_browser_server.py "$out/$old/backend/tests/"
    ln -s "$PWD/front/node_modules" "$out/$old/front/node_modules"
  fi
  env -i S05A3_LAYOUTS="${S05A3_LAYOUTS:-}" PORTRAIT_OLD_TREE="$out/$old" HOME="$HOME" PATH="$PATH" LANG=en_US.UTF-8 PYTHONDONTWRITEBYTECODE=1 \
    CANVAS_BROWSER_MYSQL_STARTUP_MS=120000 CANVAS_TEST_PYTHON="$CANVAS_TEST_PYTHON" \
    CANVAS_BROWSER_DATABASE_URL="mysql+aiomysql://root:check03@127.0.0.1:$port/$name" \
    JELLYFISH_BROWSER_OUTPUT="$out/$script" XDG_CACHE_HOME="$out/$script/cache" \
    node "front/tests/$script.mysql.mjs"
done
