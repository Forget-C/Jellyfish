import { links, site, slots } from './catalog.mjs'

const noCache = { 'Cache-Control': 'no-store' }

function humanRequest(request) {
  const ua = request.headers.get('user-agent') || ''
  return ua && !/bot|spider|crawler|preview|slurp|curl|wget|facebookexternalhit/i.test(ua)
    && !/prefetch|prerender/i.test(['purpose', 'sec-purpose'].map(k => request.headers.get(k)).join(' '))
}

// Aggregate immediately. No IP address, browser ID, or raw request is stored in D1.
function count(db, channel, slot, action) {
  const { language = 'zh', placement, advertiser = '', campaign = '', creative = '' } = slot
  return db.prepare(`INSERT INTO events VALUES(date('now'),?,?,?,?,?,?,?,?)
    ON CONFLICT DO UPDATE SET impressions=impressions+excluded.impressions, clicks=clicks+excluded.clicks`)
    .bind(channel, language, placement, advertiser, campaign, creative,
      Number(action === 'impression'), Number(action === 'click')).run()
}

export function handle(request, env, ctx) {
  const path = new URL(request.url).pathname
  const redirect = path.match(/^\/r\/([a-z0-9_-]+)$/)
  if (redirect && ['GET', 'HEAD'].includes(request.method) && Object.hasOwn(links, redirect[1])) {
    const link = links[redirect[1]]
    if (new URL(link.url).protocol !== 'https:') return new Response(null, { status: 400 })
    if (request.method === 'GET' && humanRequest(request)) {
      // Storage problems must not hold up the redirect.
      ctx.waitUntil(count(env.DB, 'readme', link, 'click'))
    }
    return new Response(null, { status: 302, headers: { ...noCache, Location: link.url } })
  }
  // Accept only coarse sections. Never store a raw URL, query, or visitor identifier.
  const page = path.match(/^\/web\/(view|click)\/(home|docs|product|release-notes|other)$/)
  if (page && request.method === 'POST') {
    if (request.headers.get('origin') !== site.origin) return new Response(null, { status: 403 })
    if (humanRequest(request)) {
      ctx.waitUntil(env.DB.prepare(`INSERT INTO site_daily VALUES(date('now'),?,?,?)
        ON CONFLICT(day,section) DO UPDATE SET views=views+excluded.views, clicks=clicks+excluded.clicks`)
        .bind(page[2], Number(page[1] === 'view'), Number(page[1] === 'click')).run())
    }
    return new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': site.origin } })
  }
  const event = path.match(/^\/e\/(impression|click)\/([a-z0-9_-]+)$/)
  if (event && request.method === 'POST' && Object.hasOwn(slots, event[2])) {
    if (request.headers.get('origin') !== site.origin) return new Response(null, { status: 403 })
    if (humanRequest(request)) ctx.waitUntil(count(env.DB, 'site', slots[event[2]], event[1]))
    return new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': site.origin } })
  }
  return new Response(null, { status: 404 })
}

// Refresh overlapping days to pick up delayed GitHub counts without adding them twice.
export async function archive(env, fetcher = fetch) {
  if (!env.TRAFFIC_TOKEN) throw new Error('Missing TRAFFIC_TOKEN')
  const db = env.DB
  const snapshot = new Date().toISOString().slice(0, 10)
  const statements = []
  for (const kind of ['views', 'clones', 'popular/paths', 'popular/referrers']) {
    const response = await fetcher('https://api.github.com/repos/Forget-C/Jellyfish/traffic/' + kind, {
      headers: { Authorization: 'Bearer ' + env.TRAFFIC_TOKEN, 'User-Agent': 'Jellyfish-analytics',
        Accept: 'application/vnd.github+json' },
    })
    if (!response.ok) throw new Error(kind + ': GitHub HTTP ' + response.status)
    const data = await response.json()
    if (kind.startsWith('popular/')) {
      statements.push(db.prepare('DELETE FROM popular WHERE snapshot=? AND kind=?').bind(snapshot, kind))
      for (const item of data) {
        statements.push(db.prepare('INSERT INTO popular VALUES(?,?,?,?,?)')
          .bind(snapshot, kind, item.path ?? item.referrer, item.count, item.uniques))
      }
    } else {
      const unique = kind === 'views' ? 'visitors' : 'cloners'
      for (const row of data[kind]) {
        statements.push(db.prepare(`INSERT INTO traffic(day,${kind},${unique}) VALUES(?,?,?)
          ON CONFLICT(day) DO UPDATE SET ${kind}=excluded.${kind},${unique}=excluded.${unique}`)
          .bind(row.timestamp.slice(0, 10), row.count, row.uniques))
      }
    }
  }
  await db.batch(statements)
}

export default {
  fetch: handle,
  async scheduled(controller, env) { await archive(env) },
}
