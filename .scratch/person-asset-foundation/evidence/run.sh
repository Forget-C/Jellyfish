#!/bin/bash
# 在仓库根目录运行，使用独立的已安装前端依赖和后端解释器。
set -euo pipefail
: "${CANVAS_TEST_PYTHON:?}"
test -x "$CANVAS_TEST_PYTHON"
test -d front/node_modules
node -e 'require("node:assert")(parseInt(process.versions.node) >= 20, "需要 Node 20 或更新版本")'
(( $# > 0 ))
out=$(mktemp -d /private/tmp/s05a142.XXXXXX)
echo "$out"
git rev-parse HEAD > "$out/head"
git archive HEAD backend front | tar -xf - -C "$out"
ln -s "$PWD/front/node_modules" "$out/front/node_modules"
id=$(docker run --rm -d -e MYSQL_ROOT_PASSWORD=check42 -p 127.0.0.1::3306 mysql:8.0.39)
trap 'docker stop "$id" >/dev/null' EXIT
port=$(docker port "$id" 3306/tcp | cut -d: -f2)
db(){ docker exec "$id" mysql --protocol=tcp -uroot -pcheck42 -e "$1"; }
for i in {1..60}; do if db 'SELECT 1' >/dev/null 2>&1; then break; fi; sleep 1; done
failed=0
for script in "$@"; do
  [[ "$script" =~ ^[a-zA-Z]+$ ]]
  name=jellyfish_check_42_$script
  db "CREATE DATABASE $name"
  old=''
  manual=1
  case "$script" in
    roleTaskCutover) old=b9ef6511d; manual=0 ;;
    roleImageReplay) old=6c772c412 ;;
  esac
  if [[ -n "$old" ]]; then
    mkdir "$out/$old"
    git archive "$old" backend front | tar -xf - -C "$out/$old"
    cp "$out/backend/tests/generation_canvas_runtime_browser_server.py" "$out/$old/backend/tests/"
    ln -s "$PWD/front/node_modules" "$out/$old/front/node_modules"
  fi
  file="$out/front/tests/$script.mysql.mjs"
  sed -E -i.bak 's/port: [0-9]+, apiPort: [0-9]+/port: 28142, apiPort: 29142/g' "$file"
  grep -q 'port: 28142, apiPort: 29142' "$file"
  args=()
  if [[ "$script" == draftConflicts && "${S05A_ENGLISH:-0}" == 1 ]]; then args+=(--english); fi
  echo "$script"
  if env -i CANVAS_BROWSER_MYSQL_STARTUP_MS=120000 S05A_NO_GENERATION="$manual" HOME="$HOME" PATH="$PATH" LANG=en_US.UTF-8 PYTHONDONTWRITEBYTECODE=1 \
     CANVAS_TEST_PYTHON="$CANVAS_TEST_PYTHON" PORTRAIT_OLD_TREE="$out/$old" \
     CANVAS_BROWSER_DATABASE_URL="mysql+aiomysql://root:check42@127.0.0.1:$port/$name" \
     JELLYFISH_BROWSER_OUTPUT="$out/$script" XDG_CACHE_HOME="$out/$script/cache" \
     node "$file" ${args[@]+"${args[@]}"} >"$out/$script.log" 2>&1; then
    echo "$script PASS" | tee -a "$out/results"
  else
    echo "$script FAIL" | tee -a "$out/results"
    failed=1
  fi
done
exit "$failed"
