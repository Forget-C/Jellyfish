import { createRoot } from 'react-dom/client'
import { TextComparison } from '../src/components/TextComparison'

createRoot(document.getElementById('root')!).render(<>
  {(['empty', 'loading', 'error', { before: '甲', after: '甲' },
    { before: '甲\n\n乙', after: '甲\n\n丙' }] as const).map((state, index) =>
    <TextComparison key={index} title={String(index)} beforeLabel="原稿" afterLabel="新稿" state={state} />)}
  <TextComparison navigate title="未选段落" beforeLabel="旧文" afterLabel="返回稿"
    state={{ before: "李哥好。\n她沉默。", after: "李哥好。\n她开口。" }} />
  <TextComparison navigate title="重新编排" beforeLabel="旧篇" afterLabel="新篇"
    state={{ before: "甲".repeat(600), after: "乙".repeat(600) }} />
</>)
