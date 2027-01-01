// Run only after the public Worker and its destinations are live.
import { readFileSync, writeFileSync } from 'node:fs'
import { links, site } from './catalog.mjs'

const endpoint = new URL(process.argv[2])
if (endpoint.protocol !== 'https:' || endpoint.href !== endpoint.origin + '/') throw Error('Expected HTTPS origin')
const changes = []
for (const [lang, filename, label] of [
  ['en', 'README.md', 'Website'], ['zh', 'docs/README.zh.md', '官网'], ['ja', 'docs/README.ja.md', '公式サイト'],
]) {
  const file = new URL('../../' + filename, import.meta.url)
  let text = readFileSync(file, 'utf8')
  const base = endpoint.origin + '/r/' + lang + '-'
  if (text.includes(base + 'home')) continue
  for (const [key, path] of Object.entries({
    demo: 'static/images/sea-letter/canvas-walkthrough.mp4',
    project: 'content/docs/guide/first-project.md', model: 'content/docs/getting-started/model-setup.md',
  })) {
    const original = (lang === 'en' ? '' : '../') + 'site/' + path
    if (!text.includes(original)) throw Error('Missing ' + original)
    text = text.replace(original, base + key)
  }
  const sponsor = links[lang + '-apimart'].url
  text = text.replaceAll('href="' + sponsor + '"', 'href="' + base + 'apimart"')
  const start = /^\[.*?\]\(#.+?\) · /m
  if (!start.test(text)) throw Error('Missing quick start in ' + filename)
  text = text.replace(start, '[' + label + '](' + base + 'home) · $&')
  changes.push({ file, text })
}
if (changes.length) {
  const checked = new Set()
  for (const [key, link] of Object.entries(links)) {
    const response = await fetch(endpoint.origin + '/r/' + key, { method: 'HEAD', redirect: 'manual' })
    if (response.status !== 302 || response.headers.get('location') !== link.url) throw Error('Check route ' + key)
    const destination = new URL(link.url)
    if (destination.origin === site.origin && !checked.has(destination.pathname)) {
      const page = await fetch(destination, { method: 'HEAD' })
      if (!page.ok) throw Error('Check destination ' + destination.pathname)
      checked.add(destination.pathname)
    }
  }
  for (const { file, text } of changes) writeFileSync(file, text)
}
