import { promptInputId } from './designFocus'
import { Button, Input } from 'antd'
import { useRef, useState, type ComponentRef } from 'react'
import type { ShotDesign, StillPosition, VideoPosition } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { missingLine } from './videoDraft'
import { expandPrompt } from './expandPrompt'

export function PromptPreview({ row, designs, text, setEdit, busy, label, draft }: {
  row: StillPosition | VideoPosition; designs: ShotDesign[]; text: string; setEdit: (text: string) => void
  busy: boolean; label: string; draft?: string
}) {
  const t = useUiText()
  const input = useRef<ComponentRef<typeof Input.TextArea>>(null)
  const { expanded, uses, sources, duplicate, lines } = expandPrompt(text, designs)
  const [limit, setLimit] = useState('')
  const length = [...expanded].length
  const missing = draft && missingLine(expanded, draft)
  const unresolved = uses.some(source => !sources.has(source)) || expanded.includes('{{设计:')
  const conflict = designs.find(item => uses.includes(item.source) && (item.changed || item.status === 'conflict'))
  function insert(source: string) {
    const field = input.current?.resizableTextArea?.textArea
    if (!field) return
    const head = text.slice(0, field.selectionStart) + '{{设计:' + source + '}}'
    setEdit(head + text.slice(field.selectionEnd))
    requestAnimationFrame(() => {
      field.focus()
      field.setSelectionRange(head.length, head.length)
    })
  }
  return <>
    <label>{t(label)}<Input.TextArea ref={input} id={promptInputId(row.shot_id, row.approach_id, row.position.position_id, row.position.purpose)} aria-label={t(label)} autoSize value={text} disabled={busy}
      onChange={event => setEdit(event.target.value)} /></label>
    <details style={{ overflowWrap: 'anywhere', minWidth: 0 }}>
      <summary>{t('展开预览')}</summary>
      <div>{t('光标处插入，替换选中内容')}</div>
      {[...sources].map(([source, value]) => <div key={source}>
        <Button disabled={busy} onClick={() => insert(source)} style={{ whiteSpace: 'normal', height: 'auto', maxWidth: '100%' }}>
          {t('插入动态文字')} · {value}
        </Button> {source}
      </div>)}
      {uses.map((source, i) => <div key={i}>{t('动态引用')} {i + 1} · {source} · {sources.get(source) ?? t('待解析')}</div>)}
      {duplicate >= 0 && <div>
        {t('固定文字与动态引用重复，若为强调可保留')} · {duplicate + 1} · {lines[duplicate]}
        <Button disabled={busy} onClick={() => setEdit(lines.filter((_, i) => i !== duplicate).join('\n'))}>
          {t('移除这行固定文字')}
        </Button>
      </div>}
      <label>{t('手填字符上限')}<Input type="number" min={1} value={limit} placeholder={t('提示词限制未知')}
        onChange={event => setLimit(event.target.value)} /></label>
      <div>{t('仅本次核对，不保存上限')}</div>
      <strong>{t('当前展开全文')} · {length} {t('字符')}</strong>
      <div aria-label={t('当前展开全文')} style={{ whiteSpace: 'pre-wrap' }}>{expanded}</div>
      <div>{'model_id' in row ? [row.model_id, row.mode, row.ratio, row.resolution, row.seconds + t('秒'),
        typeof row.audio !== 'boolean' ? '' : t(row.audio ? '有声' : '无声')].filter(Boolean).join(' · ') : t('图片模型参数待定')}</div>
      <div>{t('下游未执行')}</div>
    </details>
    {unresolved && <p role="alert">{t('技术问题 · 动态文字待解析，暂不可提交制作')}</p>}
    {conflict && <p>{t('需核对设计冲突')} · {conflict.source}</p>}
    {missing && <p role="alert">{t('请核对覆盖和先后顺序')} · {missing}</p>}
    {limit && (!Number.isSafeInteger(Number(limit)) || Number(limit) < 1
      ? <p role="alert">{t('字符上限应为正整数')}</p>
      : !unresolved && length > Number(limit) && <p role="alert">
        {t('技术问题 · 超出字符上限，优先移除无关或已确认重复的文字。仍超限请手动调整，保留动作、时序、对白和人工要求。')}
      </p>)}
  </>
}
