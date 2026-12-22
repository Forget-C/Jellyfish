import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { LinkedComparison } from '../src/components/LinkedComparison'

import { updateSource } from '../src/pages/aiStudio/project/ProjectWorkbench/tabs/useCrossSceneNavigation'
import { confirmationRange } from '../src/pages/aiStudio/directing/useCandidateEdits'
import type { CrossSceneItem, DraftRead } from '../src/services/generated'

const rows = ['普通候选', '更新候选'].map(name => ({
  scene_id: 's', task_id: 'task', adopted: false, candidate: { id: name, name },
})) as CrossSceneItem[]
const draft = { contexts: { s: { objects: [{ id: '更新候选' }] } } } as DraftRead
const ordinary = confirmationRange(rows.filter(row => !row.match_ids?.length && !row.adopted &&
  !updateSource(draft, row) && !row.read_only && row.candidate.name.trim())).valid
const item = (id: string, subject: string) => ({ id, subject, before: '旧', after: '新' })
function Example() {
  const [received, setReceived] = useState('')
  return <>
    <LinkedComparison labels={{ custom: '自定义', filter: '筛选', before: '原项', after: '新项', change: '变化',
      pending: '待决定', keep: '整体保留', accept: '整体采用', submit: '交回已决定项' }}
      batch={{ scope: '可批量采用', excluded: '未纳入', preview: '试选可见组', cancel: '取消试选', submit: '确认批量采用' }}
      onSubmit={result => setReceived(JSON.stringify(result))}
      groups={location.search ? rows.map(row => ({
        id: row.candidate.id, items: [item(row.candidate.id, row.candidate.name)],
        batch: ordinary.includes(row), allowed: ordinary.includes(row) ? ['after'] : [],
        blocked: ordinary.includes(row) ? undefined : '更新需单独核对',
      })) : [
        { id: 'line', allowed: ['before', 'after'], batch: true, items: [item('a', '对白'), item('b', '说话人')] },
        { id: 'place', allowed: ['after'], batch: true, items: [item('c', '场地')] },
        { id: 'keep', allowed: ['before'], initial: 'before', items: [item('d', '标题')] },
        { id: 'must', allowed: ['before', 'after'], separate: '须单独决定', items: [item('e', '动作')] },
        { id: 'locked', allowed: [], batch: true, blocked: '只读，无法共同采用', items: [item('f', '天气'), item('g', '光线')] },
      ]} />
    <output aria-label="业务收到">{received}</output>
  </>
}
createRoot(document.getElementById('root')!).render(<Example />)
