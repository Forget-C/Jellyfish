/** S02a 无模型入口传入正式剧本和场记输入，只渲染实际交接提示。 */
import { readFileSync } from 'node:fs'
import { createServer as httpServer } from 'node:http'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const { script, cases } = JSON.parse(readFileSync(0, 'utf8'))
const vite = await createServer({
  configFile: false,
  esbuild: { jsx: 'automatic' },
  server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null },
  optimizeDeps: { noDiscovery: true },
})
try {
  const { ShootingContinuity } = await vite.ssrLoadModule('/src/pages/aiStudio/chapter/components/ShootingContinuity.tsx')
  const outputs = cases.map(plan => renderToStaticMarkup(createElement(ShootingContinuity, {
    handoff: true, script, plan: { ...plan, structured_script: script }, proof: script.conversion, order: plan.shooting_order,
    positions: new Map(script.scenes.flatMap(scene => scene.items.map(item => [item.id, item.text]))), busy: false,
  })))
  process.stdout.write(JSON.stringify(outputs))
} finally {
  await vite.close()
}
