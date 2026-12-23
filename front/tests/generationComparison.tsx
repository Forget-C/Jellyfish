import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { GenerationComparison } from '../src/components/GenerationComparison'

function Example() {
  const [draft, edit] = useState('草稿')
  const [ready, deliver] = useState(false)
  const [target, switchTarget] = useState('甲')
  return <>
    <textarea aria-label="编辑" value={draft} onChange={event => edit(event.target.value)}
      onKeyDown={event => { if (event.key === 'F2') deliver(true) }} />
    <button onClick={() => switchTarget('乙')}>换目标</button>
    {ready && <GenerationComparison targetId={target} subject={target}
      basis={target === '甲' ? '黄灯' : null} current={draft} result="蓝灯"
      restriction="生成依据已过期，仅供查阅" />}
  </>
}
createRoot(document.getElementById('root')!).render(<Example />)
