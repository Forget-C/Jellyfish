import { createRoot } from 'react-dom/client'
import { TextComparison } from '../src/components/TextComparison'

createRoot(document.getElementById('root')!).render(<>
  {(['empty', 'loading', 'error', { before: '甲', after: '甲' },
    { before: '甲\n\n乙', after: '甲\n\n丙' }] as const).map((state, index) =>
    <TextComparison key={index} title={String(index)} beforeLabel="原稿" afterLabel="新稿" state={state} />)}
</>)
