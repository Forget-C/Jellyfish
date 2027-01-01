import worker from './worker.mjs'
import dashboard from './dashboard.html'

const encoder = new TextEncoder()
const cookie = '__Host-jf_session'
const lifetime = 8 * 60 * 60
const privateHeaders = {
  'Cache-Control': 'private, no-store',
  'Strict-Transport-Security': 'max-age=31536000',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
}

function reply(status, body = null, headers = {}) {
  return new Response(body, { status, headers: { ...privateHeaders, ...headers } })
}

// A signed expiry keeps the admin key out of browser storage. Rotation invalidates every session.
async function signingKey(secret) {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ])
}

async function authenticated(request, secret) {
  const value = request.headers
    .get('cookie')
    ?.split(/;\s*/)
    .find((s) => s.startsWith(cookie + '='))
  const match = value?.slice(cookie.length + 1).match(/^(\d{10})\.([a-f0-9]{64})$/)
  if (!match || Number(match[1]) <= Date.now() / 1000) return false
  const bytes = Uint8Array.from(match[2].match(/../g), (hex) => parseInt(hex, 16))
  return crypto.subtle.verify('HMAC', await signingKey(secret), bytes, encoder.encode(match[1]))
}

function session(value, seconds) {
  return reply(204, null, {
    'Set-Cookie': cookie + '=' + value + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=' + seconds,
  })
}

async function login(request, secret) {
  const size = Number(request.headers.get('content-length') || 0)
  if (!size || size > 512 || !request.headers.get('content-type')?.startsWith('text/plain')) return reply(400)
  const digest = (text) => crypto.subtle.digest('SHA-256', encoder.encode(text))
  if (!crypto.subtle.timingSafeEqual(await digest(await request.text()), await digest(secret)))
    return reply(401)
  const expires = String(Math.floor(Date.now() / 1000) + lifetime)
  const sig = await crypto.subtle.sign('HMAC', await signingKey(secret), encoder.encode(expires))
  const hex = [...new Uint8Array(sig)].map((v) => v.toString(16).padStart(2, '0')).join('')
  return session(expires + '.' + hex, lifetime)
}

async function report(db, days) {
  if (!['7', '14', '30', '90'].includes(days)) return reply(400)
  const now = new Date()
  const end = now.toISOString().slice(0, 10)
  const start = new Date(now.getTime() - (Number(days) - 1) * 86400000).toISOString().slice(0, 10)
  // Ignore zeroed setup counters so they cannot create a false campaign.
  const range = (table) =>
    db.prepare('SELECT * FROM ' + table + ' WHERE day BETWEEN ? AND ? ORDER BY day').bind(start, end)
  const results = await db.batch([
    range('traffic'),
    db.prepare('SELECT * FROM daily WHERE day BETWEEN ? AND ? AND (clicks>0 OR impressions>0) ORDER BY day')
      .bind(start, end),
    range('site_daily'),
    db.prepare(
      'SELECT * FROM popular WHERE snapshot=(SELECT MAX(snapshot) FROM popular) ORDER BY views DESC',
    ),
  ])
  const [traffic, events, pages, popular] = results.map((row) => row.results)
  return reply(200, JSON.stringify({ start, end, traffic, events, pages, popular }), {
    'Content-Type': 'application/json; charset=utf-8',
  })
}

async function admin(request, env, url) {
  if (url.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    if (!['GET', 'HEAD'].includes(request.method)) return reply(403)
    url.protocol = 'https:'
    return Response.redirect(url.href, 308)
  }
  if (url.pathname === '/' && ['GET', 'HEAD'].includes(request.method)) {
    const nonce = crypto.randomUUID()
    return reply(200, request.method === 'GET' ? dashboard.replaceAll('NONCE_VALUE', nonce) : null, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
    })
  }
  const secret = env.DASHBOARD_KEY
  if (!secret || secret.length < 32) return reply(503)
  if (request.method === 'POST') {
    if (request.headers.get('origin') !== url.origin) return reply(403)
    if (url.pathname === '/api/login') return login(request, secret)
    if (url.pathname === '/api/logout') return session('', 0)
  }
  if (request.method !== 'GET' || url.pathname !== '/api/report') return reply(404)
  if (!(await authenticated(request, secret))) return reply(401)
  return report(env.DB, url.searchParams.get('days') ?? '14')
}

export default {
  scheduled: worker.scheduled,
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    if (url.pathname !== '/' && !url.pathname.startsWith('/api/')) return worker.fetch(request, env, ctx)
    try {
      return await admin(request, env, url)
    } catch {
      return reply(500)
    }
  },
}
