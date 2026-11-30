import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { browserOutput } from './browser-runtime.mjs'

const fixture = fileURLToPath(new URL('./canvasAssistant.browser.mjs', import.meta.url))
const output = await browserOutput('jellyfish-canvas-approval-')
const scenarios = [
  'APPROVAL_OVERVIEW', 'CARD_REVIEW', 'DEPENDENT_CARD_REVIEW', 'CARD_REVISION',
  'TEXT_APPROVAL', 'CONFLICT', 'CONFLICT_RETRY', 'CONFLICT_PREVIEW_ALL', 'CONFLICT_ABANDON',
]
for (const scenario of scenarios) {
  const env = { ...process.env, JELLYFISH_BROWSER_OUTPUT: join(output, scenario.toLowerCase()) }
  for (const key of Object.keys(env)) {
    if (/^CANVAS_ASSISTANT_.*_ONLY$/.test(key)) delete env[key]
  }
  env['CANVAS_ASSISTANT_' + scenario + '_ONLY'] = '1'
  const child = spawnSync(process.execPath, [fixture], { env, stdio: 'inherit' })
  if (child.error) throw child.error
  if (child.status !== 0) throw new Error(`画布审批专项失败（${scenario}）：${child.status ?? child.signal}`)
}
