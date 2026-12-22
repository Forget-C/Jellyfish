import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { LinkedComparison } from '../src/components/LinkedComparison'

function Example() {
  const [editing, setEditing] = useState(false)
  const [received, setReceived] = useState('')
  return <>
    <LinkedComparison labels={{ filter: '筛选', before: '原项', after: '新项', change: '变化',
      pending: '待决定', keep: '整体保留', accept: '整体采用', submit: '交回已决定项' }}
      onSubmit={result => setReceived(JSON.stringify(result))}
      groups={[
        { id: 'line', allowed: ['before', 'after'], items: [
          { id: 'speaker', subject: '说话人', before: '甲', after: '乙' },
          { id: 'words', subject: '对白', before: '你好', after: '再见' },
        ] },
        { id: 'place', allowed: ['after'], items: [
          { id: 'room', subject: '场地', before: '室内', after: '室外' },
        ] },
        { manual: { label: '转到手动编辑', open: () => setEditing(true) },
          blocked: editing ? '场次无效，暂不能交回' : undefined,
          id: 'unknown', allowed: ['before'], items: [
          { id: 'scene', subject: '无法拆分的场次', before: '一幕', after: '两幕' },
        ] },
      ]} />
    {editing && <p>正在编辑场次</p>}
    <output aria-label="业务收到">{received}</output>
  </>
}
createRoot(document.getElementById('root')!).render(<Example />)
