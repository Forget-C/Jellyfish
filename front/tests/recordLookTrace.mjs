import { appendFileSync } from 'node:fs'

export function recordLookTrace(newDevice, output, trace) {
  const tasks = []
  const log = data => appendFileSync(output + '/browser.jsonl', JSON.stringify(data) + '\n')
  const device = async options => {
    const page = await newDevice(options)
    if (trace) {
      const context = page.context()
      context.on('request', r => log(['request', r.url(), r.method(), r.postDataBuffer()?.toString('base64')]))
      context.on('response', r => tasks.push(r.body().then(b => log(['response', r.url(), r.status(), b.toString('base64')]))
        .catch(e => log(['error', r.url(), String(e)]))))
      context.on('requestfailed', r => log(['failed', r.url(), r.failure()]))
      context.on('console', m => log(['console', m.text()]))
      context.on('weberror', e => log(['pageerror', e.error().stack]))
      for (const method of ['fetch', 'post', 'get', 'put']) {
        const request = page.request[method].bind(page.request)
        page.request[method] = async (url, options) => {
          log([method, url, options])
          const response = await request(url, options)
          log(['result', url, response.status(), (await response.body()).toString('base64')])
          return response
        }
      }
    }
    return page
  }
  return { device, tasks, log }
}
