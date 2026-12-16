import { fixedCanvasSource } from './fixedCanvasSource'
import { useUiText } from '../../../uiText'
import { useId, useRef, useState } from 'react'
import { Alert, Input, InputNumber, Space } from 'antd'
import { UploadOutlined } from '@ant-design/icons'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { useGraphRules } from './CanvasCatalogContext'
import { referencesIn } from './promptRules'
import { editorPrompt } from './inputBindings'
import type { CanvasDelivery, CanvasDocument, CreativeBasisCard, TextContentCard } from '../../../services/generated'
import './textContentEditor.css'

type TextCard = TextContentCard | CreativeBasisCard

function TextReferences({ document, id, onLocate }: { document: CanvasDocument; id: string; onLocate: (id: string) => void }) {
  const uiText = useUiText()
  const { cardTitles } = useGraphRules()
  const uses = (document.cards || []).flatMap(card => {
    if (!('prompt' in card)) return []
    const count = referencesIn(editorPrompt(card)).filter(ref => ref.source.canvas_id === document.id && ref.source.card_id === id).length
    const title = document.display_titles?.[`card:${card.id}`] || `${cardTitles[card.type || '']} · ${card.id.slice(0, 8)}`
    return count ? [{ id: card.id, title, count }] : []
  })
  if (!uses.length) return null
  return <Space wrap>
    <span>{uiText("{{uses}} 处引用，涉及 {{targets}} 张生成卡", { uses: uses.reduce((sum, item) => sum + item.count, 0), targets: uses.length })}</span>
    {uses.map(item => <WorkbenchButton variant="quiet" size="small" key={item.id} onClick={() => onLocate(item.id)}>
      {uiText("{{title}} · {{count}} 处", { title: item.title, count: item.count })}
    </WorkbenchButton>)}
  </Space>
}

/** 正文导入是一次明确编辑，来源定位保留在本卡，不建立持续输入。 */
export function TextContentEditor({ card, disabled, onChange, document, onLocate }: { document?: CanvasDocument; onLocate?: (id: string) => void; card: TextCard; disabled?: boolean; onChange?: (card: TextCard) => void }) {
  const uiText = useUiText()
  const input = useRef<HTMLInputElement>(null)
  const bodyId = useId()
  const [error, setError] = useState('')
  const [importedName, setImportedName] = useState('')
  const [reading, setReading] = useState(false)
  const basis = card.type === 'content.basis' ? card as CreativeBasisCard : undefined
  const fixed = basis && document && fixedCanvasSource(document, card.id)
  const identities = fixed?.source_identities ?? []
  const origin = 'origin' in card ? card.origin : undefined
  const readOnly = disabled || !onChange
  return <div className="generation-text-content-editor">
    {document && onLocate && <TextReferences document={document} id={card.id} onLocate={onLocate} />}
    {origin && <p>{uiText("来自运行")} {origin.run_id} · {origin.incomplete ? uiText("未完成成果副本") : uiText("完整成果副本")}</p>}
    {onChange && <input ref={input} hidden type="file" aria-label={uiText("文本文件选择")} accept="text/plain,text/markdown,.txt,.md" disabled={disabled || reading}
      onChange={event => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (!file) return
        setReading(true); setError('')
        void file.text().then(text => {
          setImportedName(file.name)
          setError('')
          onChange(basis ? { ...basis, text, source_locator: file.name, selection_start: 0, selection_end: text.length } : { ...card, text })
        }).catch(() => setError(uiText("文本文件读取失败，原内容已保留"))).finally(() => setReading(false))
      }} />}
    {error && <Alert type="error" message={error} />}
    {fixed?.whole_chapter && <details>
      <summary>{uiText("固定原文依据")}</summary>
      {!identities.length && !fixed.source_classifications?.length && !fixed.source_explanations?.length &&
        <p>{uiText("此画布未记录原文注解或故事身份。")}</p>}
      {fixed.source_explanations?.map(note => <p key={note.id}>{note.excerpt} {note.text}</p>)}
      {fixed.source_classifications?.map(row => <p key={row.id}>
        {row.excerpt} · {row.category} {row.question}
      </p>)}
      {identities.map(item => <div key={item.id}>
        <strong>{item.excerpt} · {item.name}</strong>
        {item.mentioned_only && <span> · {uiText("仅被谈及")}</span>}
        {item.aliases?.map(alias => <p key={alias.start}>{alias.excerpt} · {alias.conditions}</p>)}
        {item.references?.map(ref => <p key={ref.start}>
          {ref.excerpt} · {(ref.targets ?? [item.id]).map(id => identities.find(row => row.id === id)?.name).join('、')}
          {' '}{ref.certainty} {ref.reason}
        </p>)}
      </div>)}
      {document?.storyboard && !fixed.delivery?.understanding && <p>{uiText("此画布未保存交付时的理解和原稿对应。")}</p>}
      {document && fixed.delivery && <DeliveryEvidence document={document} delivery={fixed.delivery} onLocate={onLocate} />}
    </details>}
    {basis && <Space direction="vertical">
      <Input aria-label={uiText("依据来源定位")} value={basis.source_locator || ''} disabled={readOnly} onChange={event => onChange?.({ ...basis, source_locator: event.target.value })} />
      <Space wrap><InputNumber aria-label={uiText("原文选取起点")} min={0} value={basis.selection_start} disabled={readOnly} onChange={selection_start => onChange?.({ ...basis, selection_start })} />
        <InputNumber aria-label={uiText("原文选取终点")} min={0} value={basis.selection_end} disabled={readOnly} onChange={selection_end => onChange?.({ ...basis, selection_end })} /></Space>
    </Space>}
    <label htmlFor={bodyId}>{uiText("正文")}</label>
    <textarea id={bodyId} placeholder={onChange ? uiText("记录一段文字，或导入已有文本。这里的内容可由模型独立采用。") : undefined} aria-label={basis ? uiText("创作依据正文") : uiText("文本内容")} value={card.text || ''} readOnly={readOnly} aria-readonly={readOnly} rows={6} onChange={event => onChange?.({ ...card, text: event.target.value })} />
    <footer>
      <span className="generation-text-count">{(card.text || '').length} {uiText("字")}</span>
      {readOnly && <small>{uiText("只读 · 内容可查看，暂不可修改")}</small>}
      {onChange && <WorkbenchButton variant="quiet" title={importedName ? uiText("支持 TXT、Markdown · 已导入：{{importedName}}", { importedName }) : uiText("支持 TXT、Markdown")} icon={<UploadOutlined />} disabled={disabled || reading} loading={reading} onClick={() => input.current?.click()}>{uiText("导入文本")}</WorkbenchButton>}
      {reading && <small className="generation-import-status" role="status">{uiText("正在读取文本文件…")}</small>}
    </footer>
  </div>
}

/** 交付快照只用当前卡片集合判断是否仍可定位。 */
function DeliveryEvidence({ document, delivery, onLocate }: {
  document: CanvasDocument; delivery: CanvasDelivery; onLocate?: (id: string) => void
}) {
  const uiText = useUiText()
  const present = new Set(document.cards?.map(card => card.id))
  const link = (id: string, title: string) => present.has(id) && onLocate
    ? <WorkbenchButton size="small" variant="quiet" onClick={() => onLocate(id)}>{title}</WorkbenchButton>
    : <span>{title} · {uiText("此卡已移除")}</span>
  const reading = delivery.understanding
  const names = new Map(reading?.mentions?.map(item => [item.identity_id, item.name]))
  for (const item of document.fixed_source?.source_identities ?? []) names.set(item.id, item.name)
  return <div style={{ overflowWrap: 'anywhere' }}>
    {reading?.mentions?.map(item => <p key={item.start}>{item.excerpt} · {item.name} {item.conditions}</p>)}
    {[...reading?.references ?? [], ...reading?.blanks ?? []].map(ref => <p key={ref.start}>
      {ref.excerpt} · {ref.certainty} {ref.targets?.map((id: string) => names.get(id)).join('、')} {ref.reason}
    </p>)}
    {reading?.events?.map((event, i) => <p key={i}>{event.excerpt} · {event.action} · {event.audience} {event.restriction}</p>)}
    {reading?.decisions?.map((decision, i) => <p key={i}>{decision.reason}</p>)}
    {delivery.scenes.map(scene => <details key={scene.scene_id}>
      <summary>{scene.title} · {!scene.task_id ? uiText("未生成") : scene.shots[0]?.original ? uiText("沿用原稿") : uiText("重新设计")}</summary>
      {link(scene.card_id, scene.title + ' · ' + (scene.start + 1) + '–' + scene.end)}
      {scene.task_id && <p>{uiText("交付任务")} · {scene.model_name} · {scene.task_id}</p>}
      {scene.continuity && <p>{scene.continuity.text}</p>}
      {scene.chapter_clues.map((clue, i) => <p key={i}>{clue.summary}</p>)}
      {scene.related_scenes.map((row, i) => <p key={i}>{row.text}</p>)}
      {scene.source_explanations?.map(note => <p key={note.id}>{note.excerpt} · {note.text}</p>)}
      {scene.shooting_notes?.map(note => <p key={note.id}>{note.text} {note.implementation}</p>)}
      {scene.shots.map((shot, i) => <div key={shot.card_id}>
        {shot.original && <p>{uiText("原稿")} · {shot.original}</p>}
        {link(shot.card_id, uiText("镜头 {{index}}", { index: i + 1 }) + (shot.estimated_seconds ? ' · ' + shot.estimated_seconds + ' ' + uiText("秒") : ''))}
        <p>{shot.description}</p>
        {shot.segments?.map((segment, j) => <div key={segment.id}>
          {link(segment.model_card_id, uiText("制作分段 {{index}}", { index: j + 1 }))}
          {link(segment.basis_card_id, uiText("分段依据"))}
          {segment.seconds && <span>{segment.seconds} {uiText("秒")}</span>} {segment.cut_reason}
        </div>)}
      </div>)}
    </details>)}
  </div>
}
