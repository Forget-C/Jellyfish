# 项目统计维护指南

## 数据中心

[打开统计后台](https://stats.jellyfishai.cc/)，用密码管理器保存的独立管理员密钥登录。登录有效期 8 小时。退出时清除当前浏览器的会话 Cookie，共用设备用完请退出。密钥遗失或泄漏时，在 Cloudflare 的 jellyfish-analytics → 设置 → 运行时变量和密钥中更换生产密钥 `DASHBOARD_KEY` 并保存。旧会话在下次请求时失效。使用至少 32 位随机字符，禁止复用 GitHub 令牌，不要把两个密钥放进 Git、Pages 构建变量或浏览器本地存储。

- 总览、GitHub、官网、README 和广告报表使用同一日期范围，可选含今天的 7、14、30 或 90 天。GitHub 有发布延迟，未返回的日期留空。热门路径和来源始终使用最近一次 14 天快照。
- 官网浏览和普通链接点击从启用新版 Pages 脚本后按首页、文档、产品、发布日志等栏目汇总，不追溯历史。普通点击按链接所在的栏目统计，不含已标记的赞助或广告。首页联系赞助单列，选择广告商可排除该入口。空数据不代表不存在访客，脚本拦截和网络情况会影响计数。
- README 按语言和入口筛选。投放页可按广告商、渠道、语言、广告位、活动和素材筛选。导出当前筛选结果，可选汇总或每日明细。管理员可读取全部数据，给赞助方提供报告时只分享对应 CSV。
- 管理员通过同源 POST /api/login 提交纯文本密钥。GET /api/report?days=14 需要签名会话，返回 UTC 起止日期、仓库、事件、官网栏目和热门快照。POST /api/logout 清除 Cookie。未登录返回 401，密钥未就绪返回 503。公开入口 /r/、/e/ 和 /web/ 不需要会话，不能读取报表。

## 其他查看方式

- [Umami Cloud](https://cloud.umami.is/) 选中官网，按日期查看访问、来源、页面和事件。普通链接记录 `link_click`，站内按路径和锚点、站外按域名区分。视频记录 `video_play` 和 `video_ended`，代码复制按钮记录 `code_copy_click`。点击复制不代表已安装。广告和已标记的赞助入口只在 D1 计数。
- [Cloudflare 控制台](https://dash.cloudflare.com/) 打开 D1 数据库 jellyfish-analytics，在 Console 运行下方查询。
- 在此目录使用已登录的 Wrangler 4 和 Node.js 24，执行 `node report.mjs 30`。可指定含今天在内的 1–366 天。终端显示每表前 15 行，完整 CSV 写入本地 reports 目录，覆盖同名文件。只向广告商分享筛选后的对应记录。

```sql
SELECT * FROM daily ORDER BY day DESC, clicks DESC LIMIT 100;
SELECT * FROM traffic ORDER BY day DESC LIMIT 30;
```

| CSV | 内容 |
|---|---|
| summary | 按渠道、语言、位置、广告商、活动和素材汇总，CTR 为总点击除以总曝光的百分数 |
| daily | 上述维度按 UTC 日拆分，包含普通 README 入口 |
| traffic | 仓库浏览、当日访客、克隆、当日克隆人数。空值表示未返回，不跨日累加独立人数 |
| popular | 最新一次 GitHub 近 14 天热门路径、来源快照，各最多十项，独立于导出天数 |

官网在前台连续至少一秒有 50% 面积进入视口算一次曝光，每个元素每次页面加载最多一次。同一元素一秒内重复点击只记一次，快速点击仍可能发生在曝光前。README 只计跳转，曝光和 CTR 留空。仓库流量不能代表 README 阅读量。过滤了常见机器人和预取，但公开事件可被模拟，也可能因拦截或额度耗尽而漏记。数据适合运营分析，不宜直接用于结算。D1 只保存汇总，不写原始 IP、UA 或访客标识。

## 首次启用

1. 在 Umami Cloud Hobby 添加官网，保存 Website ID。确认 GitHub Pages 的实际根地址与 [catalog.mjs](catalog.mjs) 的 site 相同，注意大小写和末尾斜线。自定义域名需同步修改后再部署。上线前更新站点隐私说明，说明统计服务和用途。
2. 使用 Cloudflare Free。生产 Worker 绑定自定义域名 `stats.jellyfishai.cc`，其他部署请先替换配置中的域名。在此目录运行下列命令，将创建结果中的 database_id 填入本地 wrangler.jsonc。已有配置时保留原文件。

```sh
wrangler login
wrangler d1 create jellyfish-analytics
cp -n wrangler.example.jsonc wrangler.jsonc
```

3. 创建只选 Forget-C/Jellyfish 的 GitHub 细粒度令牌，授予 [Administration 只读](https://docs.github.com/en/rest/metrics/traffic)。在 TRAFFIC_TOKEN 的交互提示中输入，勿写入文件、聊天或仓库变量。

```sh
wrangler d1 execute jellyfish-analytics --remote --file schema.sql
wrangler deploy --keep-vars
wrangler secret put TRAFFIC_TOKEN
wrangler secret put DASHBOARD_KEY
```

   两枚密钥也可在 Cloudflare 的生产设置中分别配置为 Secret 并保存。已有部署只更新代码时，先确认绑定和两个 Secret，再执行 `wrangler versions upload --keep-vars`，用 `wrangler versions deploy <版本ID>@100% --yes` 发布，保留触发器和域名。回滚时重新部署先前版本，保留 D1 表。

4. GitHub 仓库 Settings → Secrets and variables → Actions → Variables 添加 `UMAMI_ID` 和 `ANALYTICS_URL`（生产值为 `https://stats.jellyfishai.cc`）。二者都是公开配置，可分别启用。发布到 main 后运行 Deploy Site。检查 Umami 是否记录访问，滚动到首页商业赞助一秒后检查 daily。每天 UTC 03:17 拉取 GitHub 最近 14 天并覆盖重叠日期。检查 Worker 定时执行结果，令牌过期时重复 secret put。
5. 正式官网可访问后，运行 `node readme.mjs https://stats.jellyfishai.cc`，检查三份 README 的差异后随代码发布。脚本先用 HEAD 校验跳转和落地页，再将三个语言版本的 APIMart 标志和注册文字链接按语言归入同一赞助位，增加官网入口，把演示、创建项目和模型配置链接切到官网。保留页内锚点、邮件及本地工作台直链。短链只允许目录中预设的 HTTPS 目标。

## 更换广告

在 catalog.mjs 启用示例 banner1 或 logo1，替换广告商、活动、素材字段，先部署 Worker。每个投放版本使用独立键，只用小写字母、数字、下划线和连字符。再在 [placements.yaml](../data/placements.yaml) 引用同名键并发布官网。未配置 tracking 的链接只作普通链接统计。键未注册会导致事件返回 404。

```yaml
ad:
  tracking: banner1
  title: 示例广告
  url: https://example.org/
sponsors:
  - name: 示例赞助商
    tracking: logo1
    url: https://example.org/
```

README 广告需单独配置 catalog.mjs 的 ad1 示例并在对应语言的广告位置使用 Worker 的 /r/en-ad1、/r/zh-ad1 或 /r/ja-ad1。到期后移除展示，保留历史短链。免费额度耗尽可能造成短链不可访问，官网广告保留直链。

## 验证与回退

测试后台时在本目录启动隔离的本地 Worker。本机 workerd 支持的最新日期如果早于生产兼容日期，可给 wrangler dev 加上 --compatibility-date 和本地支持的日期。以下密钥仅用于回归测试，禁止用作生产密钥。另开终端从仓库根目录运行 `node site/tests/dashboard.browser.mjs`，需要 front 的 Playwright 和 Chromium。测试包含本地登录及接口校验、模拟数据的筛选和导出、移动端布局与退出。

```sh
cp -n wrangler.example.jsonc wrangler.jsonc
wrangler d1 execute jellyfish-analytics --local --file schema.sql
wrangler dev --local --ip 127.0.0.1 --local-upstream 127.0.0.1 --port 8799 --var DASHBOARD_KEY:local-fixture-not-a-production-key-00001
```

本目录运行 `node --test worker.test.mjs`、`wrangler deploy --dry-run --config wrangler.example.jsonc`。从仓库根目录构建测试页，在另一终端运行 `node site/tests/analytics.browser.mjs`。测试拦截统计请求。

```sh
preview=$(mktemp -d)
HUGO_UMAMI_ID=test HUGO_ANALYTICS_URL=https://metrics.example.org hugo --source site --destination "$preview/Jellyfish" --baseURL http://127.0.0.1:1317/Jellyfish/ --minify
python3 -m http.server 1317 --bind 127.0.0.1 --directory "$preview"
```

停用时先将 README 短链恢复为直链，删除两个 GitHub 变量并重新发布官网，再停用定时任务和令牌。保留 D1 历史数据。历史版本中的短链仍依赖 Worker。
