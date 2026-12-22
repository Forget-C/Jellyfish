import { createRoot } from 'react-dom/client'
import { ResourceComparison } from '../src/components/ResourceComparison'
import { ResourceImage } from '../src/pages/aiStudio/assets/components/ResourceImage'

function target(id: string, width: number) {
  const src = 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="60"><text y="30">${id}</text></svg>`)
  return { id, name: '灯塔', preview: <ResourceImage src={src} alt={id} /> }
}
const labels = { beforeLabel: '原引用', afterLabel: '新引用' }
createRoot(document.getElementById('root')!).render(<>
  <input aria-label="备注" />
  <ResourceComparison {...labels} location="第二幕背景" before={target('A', 120)} after={target('B', 160)} />
  <ResourceComparison {...labels} location="远景" before={{ id: 'C', name: '灯塔', unavailable: '预览不可用，尚未出图' }}
    after={{ removed: '已解除引用' }} />
  <ResourceComparison {...labels} location="近景" before={{ error: '资料获取失败，网络中断', action: <button onClick={() => alert('重查')}>重新查询</button> }}
    after={target('D', 90)} />
</>)
