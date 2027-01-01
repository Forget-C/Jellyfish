import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('.', import.meta.url))
const days = Number(process.argv[2] || 30)
if (!Number.isInteger(days) || days < 1 || days > 366) throw Error('Expected 1–366 days')
const since = "date('now','-" + (days - 1) + " days')"
const queries = {
  traffic: 'SELECT * FROM traffic WHERE day >= ' + since + ' ORDER BY day DESC',
  popular: 'SELECT * FROM popular WHERE snapshot=(SELECT MAX(snapshot) FROM popular) ORDER BY kind,views DESC',
  daily: 'SELECT * FROM daily WHERE day >= ' + since + ' ORDER BY day DESC, clicks DESC',
  summary: `SELECT channel,language,placement,advertiser,campaign,creative,
    sum(impressions) AS impressions,sum(clicks) AS clicks,
    round(100.0*sum(clicks)/nullif(sum(impressions),0),2) AS ctr_percent
    FROM daily WHERE day >= ${since} GROUP BY 1,2,3,4,5,6 ORDER BY clicks DESC`,
}

// GitHub referral names can come from third parties. Neutralize spreadsheet formulas.
function cell(value) {
  const text = String(value === 'null' ? '' : value ?? '').replace(/^[\s]*[=+@-]/, "'$&")
  return '"' + text.replaceAll('"', '""') + '"'
}
mkdirSync(cwd + 'reports', { recursive: true })
for (const [name, sql] of Object.entries(queries)) {
  const output = execFileSync('wrangler', ['d1', 'execute', 'jellyfish-analytics',
    process.argv.includes('--local') ? '--local' : '--remote', '--json', '--command', sql],
    { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
  const [{ results }] = JSON.parse(output)
  console.log(name, results.length)
  console.table(results.slice(0, 15))
  const rows = results.length ? [Object.keys(results[0]), ...results.map(Object.values)] : []
  writeFileSync(cwd + 'reports/' + name + '.csv', '\uFEFF' + rows.map(row => row.map(cell).join(',')).join('\r\n'))
}
