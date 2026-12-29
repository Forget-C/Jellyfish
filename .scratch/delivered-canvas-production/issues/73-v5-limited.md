# 73: 部分交付到增量续拍

**What to build:** 受限方案先拍纯文字，补齐位置和场次再制作，最后对照新稿独立副本。（S10b 用户故事 5、8、9、11、37、70、112、119）

**Blocked by:** 07, 08, 23, 41

**Status:** ready-for-agent

**规格对照**　L-02

**验收边界**　从章节「画布」重开公开交付的配对画布。使用同版真实浏览器、公开接口、隔离 MySQL 和文件存储。执行沿用实际 Worker、本地受控提供方，独立试拍仅作对照。

**取证**　操作前列出应保留、变更和禁止发生的结果及调用。区分准备、交付、制作与恢复，未知不计零。

- [x] 从公开交付回执到有效子集重建，分列受阻项、保留项及各次实际授权和实收。
- [x] 旧画布新增与手工决定可重读，未交项和其他方案无意外变化，受限结果不扩大签收。
- [x] 逐次计量分镜、正式交付、准备及获准制作，补稿、切画布及重开不自动提交仍待处理的位置。

## Comments

从 `70b8b7025` 复建 L-02。预期首交只收 1、8、9，保留第 3 场等待、第 5 场冲突、候选、修正与试拍。只拍第 8 场前段，保留选片及手改标题。另选第 10 场，追加到原画布，补一张整镜视频卡和正文才授权。换稿补查一次，独立副本只交第 8 场再拍。两张缺模型图、待选帧后段和声音说明不应执行。各阶段以独立会话重读、任务身份和受控端请求明细核对，禁止恢复或补稿触发新调用。

同版复跑在本票提交根目录执行，确保没有 .env，使用同锁文件依赖、Node 24.22.1、Chrome、ffmpeg。逐轮仅用独占回环 27301–27303、新建 Docker MySQL 8.0.39 空库和临时文件目录，启动实际 Worker 和本地受控端。可直接运行

```bash
set -eu
export PATH="$HOME/.nvm/versions/node/v24.22.1/bin:$PATH"
port=27301
db=jellyfish_check_s10b73_$(date +%s)
tmp=$(mktemp -d /private/tmp/s10b73.XXXXXXXX)
echo "$tmp"
export MYSQL_ROOT_PASSWORD=$(openssl rand -hex 18)
container=$(docker run --rm -d --tmpfs /var/lib/mysql -p 127.0.0.1:$port:3306 -e MYSQL_ROOT_PASSWORD -e MYSQL_DATABASE="$db" mysql:8.0.39)
trap 'docker stop "$container" >/dev/null' EXIT
for n in {1..90}; do
  docker exec "$container" sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -h127.0.0.1 -uroot "$MYSQL_DATABASE" -e "SELECT 1"' >/dev/null 2>&1 && break
  sleep 1
done
env -i HOME="$HOME" PATH="$PATH" TMPDIR="$tmp" \
 CANVAS_TEST_PYTHON=/Users/extreme/Projects/github.com/jellyfish/backend/.venv/bin/python \
 CANVAS_BROWSER_DATABASE_URL="mysql+aiomysql://root:$MYSQL_ROOT_PASSWORD@127.0.0.1:$port/$db" \
 CANVAS_BROWSER_MYSQL_STARTUP_MS=90000 node front/tests/deliveryScope.browser.mjs --resume-production
```

首轮原画布 `2a394cd8` 的前段运行 `11f18728` 已完成。回到章节列表再按「分批准备」超时，未追加。改在从交付依据返回的原方案内直接选场。

第二轮原画布 `04ee940f` 修订 5，三次制作完成。换稿后整张画布重读只差 source_changed 从 false 变 true。按正式依据变化核对该提示，继续比对完整文档、修订和运行。两轮均属验收脚本偏差。

第三轮追加后预期 14 卡，实见 15。对照第二轮文档确认除镜头和视频外还有新场次地点。改为逐项核对新增 content.place、direction.shot 和 model.video 各一张，逐张核对旧卡及手改标题。共享回归以临时入口副本仅替换 20702、20703 为 27305、27306，改用 27304 空库和 --script-copy。首次副本写入 409，服务日志显示 PUT 先于浏览器 editor/open 200。脚本增加副本身份与编辑权响应核对后才写正文。

第四轮退出 0，以下为本轮标识前缀。共享 07 独立复验也退出 0，不合计调用。

- 准备 5 项任务，受控分析 1、专业 9、文字和检查各 0。候选 5ebb085f、声音修正 1d879db9、等待 976d08af 和已结束任务的阶段、状态、元数据和结果保持。旧整稿 f27c2e9c，方案 3f4b781e 修订 16 首交到 3338f7ea 修订 1，实收 yard、s8、s9。第 3 场等前场分镜，第 5 场冲突，第 10 场本批未选。
- 两张图片缺模型，后段缺正文和承接帧。仅前段「进门抬手」确认 259f79fc，运行 8345fedb、任务 fa2d3532、结果集 c99864b8、蓝片 dcaabe8b。正式选片并手改原图标题后另选第 10 场，追加回执仅 s10，原画布修订 3。补整镜卡预检缺正文。补稿重开后段仍受阻，旧卡不变。单独确认「仓库关门」45d9c0f7，运行 8d08fac8、任务 c0257dc9、结果集 ab7b5f10、蓝片 e5f0a8ae。
- 另授权换稿分析 33eff7eb，实收「夜幕降临。终场。」一次。首镜错配预览 409 后只复用第 4 镜，新整稿 d36d4480，方案 a57c3103 修订 2 只交 s8 至 26f82988。原选片、任务和采用稿未带入。另确认「进门挥手」bb7f0baa，运行 55b4dda9、任务 dbce3a4e、结果集 4093647c、红片 db32f31b。
- 三次均从章节画布重开，受控端依次收到上述纯文字请求，viduq2、16:9、720p、5 秒，各提交、查询、下载一次，首次观测前查询与下载未知。逐次核对正式输出及下载字节。原图 241236e8 在两方案及两画布各使用一次。独立重读两侧方案和回执、画布、运行及选片，试拍 a7eae3f1 修订 1 无运行，仅依据变化提示更新。交付、补稿、切换和恢复未增任务或实收。
- 四脚本 node --check、pnpm --dir front run typecheck、git diff --check 通过。保留既有 Vite CSS、动态导入和 Node 弃用提示。仅验收变更，无迁移、调用入口、输入或接续语义变化。未验外部服务、质量费用、Trace、跨账号和全套工作台。补卡走页面，手改标题、选片和补稿使用公开接口。未观测范围未知。
