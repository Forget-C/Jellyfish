import { Button, Input } from 'antd'
import { useRef, type ComponentRef } from 'react'
import type { ShotDesign, StillPosition, VideoPosition } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

/** 只读本镜当前正式文字。采用依据仅供核对，不能用来补回失效来源。 */
export function expandPrompt(text: string, designs: ShotDesign[]) {
  const sources = new Map<string, string>()
  for (const item of designs) {
    if (item.status === 'elsewhere' || item.status === 'production' || item.status === 'conflict') continue
    const value = item.status === 'exception' ? !item.changed && item.note : item.content.text
    if (typeof value === 'string' && value.trim()) sources.set(item.source, value)
  }
  const uses: string[] = []
  const expanded = text.replace(/\{\{设计:([^{}\n]*)\}\}/gu, (marker, source: string) => {
    uses.push(source)
    return sources.get(source) ?? marker
  })
  return { expanded, uses, sources }
}

export function PromptPreview({ row, designs, text, setEdit, busy, label }: {
  row: StillPosition | VideoPosition; designs: ShotDesign[]; text: string; setEdit: (text: string) => void
  busy: boolean; label: string
}) {
  const t = useUiText()
  const input = useRef<ComponentRef<typeof Input.TextArea>>(null)
  const { expanded, uses, sources } = expandPrompt(text, designs)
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
    <label>{t(label)}<Input.TextArea ref={input} aria-label={t(label)} autoSize value={text} disabled={busy}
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
      <strong>{t('当前展开全文')} · {[...expanded].length} {t('字符')}</strong>
      <div aria-label={t('当前展开全文')} style={{ whiteSpace: 'pre-wrap' }}>{expanded}</div>
      <div>{'model_id' in row ? [row.model_id, row.mode, row.ratio, row.resolution, row.seconds + t('秒'),
        typeof row.audio !== 'boolean' ? '' : t(row.audio ? '有声' : '无声')].filter(Boolean).join(' · ') : t('图片模型参数待定')}</div>
      <div>{t('下游未执行')}</div>
    </details>
  </>
}
