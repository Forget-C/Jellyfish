import { createRoot } from 'react-dom/client'
import { ListComparison } from '../src/components/ListComparison'

const entry = (location: string, content: string) => ({ location, content })
createRoot(document.getElementById('root')!).render(<ListComparison scope="只读，整幕处理"
  beforeLabel="原项" afterLabel="新项" groups={[
    { id: 'a', subject: '甲', change: '移动 · 修改',
      before: [entry('第一幕 1 · 小李', '等待')], after: [entry('第二幕 2 · 小李', '离开')] },
    { id: 'b', subject: '乙', change: '移动',
      before: [entry('第一幕 2 · 小李', '回家')], after: [entry('第二幕 1 · 小李', '回家')] },
    { id: "c", subject: "丙", change: "新增", before: [], after: [entry("3", "进门")] },
    { id: "d", subject: "丁", change: "移除", before: [entry("4", "关门")], after: [] },
    { id: "e", subject: "戊", change: "拆分", before: [entry("5", "甲乙")], after: [entry("5a", "甲"), entry("5b", "乙")] },
    { id: "f", subject: "己", change: "合并", before: [entry("6a", "东"), entry("6b", "西")], after: [entry("6", "东西")] },
    { id: "g", subject: "庚", change: "对应未确定，不能删除", before: [entry("7", "旧")], after: [entry("8", "新")] },
  ]} />)
