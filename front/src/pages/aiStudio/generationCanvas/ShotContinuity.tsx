import { ContinuitySuggestion } from './ContinuitySuggestion'
import { useState } from 'react'
import { Flex, Input, Select } from 'antd'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import type { CanvasDocument, CanvasSnapshot, ShotContinuityNote, ShotDesignCard } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { CardDesign } from './CanvasDesign'

const decisions: ShotContinuityNote['decision'][] = ['暂缓', '接受差异', '本镜例外', '核对共同要求', '另行重做']

/** 手记只属于当前镜头的这一份原件。仅从实际采用且仍指向原件的绑定提示直接使用。 */
export function ShotContinuity({ revision, canvas, shot, fileId, outputs, onChange }: {
  revision?: number
  canvas: CanvasDocument; shot: ShotDesignCard; fileId: string
  outputs?: CanvasSnapshot['current_outputs']; onChange?: (doc: CanvasDocument) => void
}) {
  const t = useUiText()
  const notes = canvas.continuity_notes?.[shot.id]
  const saved = notes?.[fileId]
  const [draft, setDraft] = useState<ShotContinuityNote>()
  const current = draft ?? saved ?? { observation: '', decision: '暂缓' }
  const uses = canvas.cards?.flatMap(card => 'input_bindings' in card && card.input_bindings?.some(({ source }) =>
    source.canvas_id === canvas.id && outputs?.[source.card_id]?.some(row => row.file_id === fileId &&
      row.source.port_id === source.port_id && row.source.position === source.position))
    ? [canvas.display_titles?.['card:' + card.id] || ('name' in card && card.name) || card.id] : [])
  const confirm = () => {
    const note = { ...current, observation: current.observation.trim() }
    onChange?.({ ...canvas, continuity_notes: { ...canvas.continuity_notes, [shot.id]: { ...notes, [fileId]: note } } })
    setDraft(undefined)
  }
  return <details>
    <summary>{t('实际连续性')}</summary>
    <Flex vertical gap={4}>
      <small>{t('剧情出处')} · {canvas.storyboard?.origins[shot.id]?.sources?.map(s => s.excerpt).filter(Boolean).join(' · ') || t('未知')}</small>
      <strong>{t('当前设计')}</strong>
      <span>{shot.visible_result?.text || t('未填写')}</span>
      <CardDesign doc={canvas} id={shot.id} />
      <small>{t('仅记录本镜手记和处理意向，不修改设计或启动重做。未观察到的内容保持未知。')}</small>
      <Input.TextArea aria-label={t('实际观察') + ' · ' + fileId.slice(0, 8)} readOnly={!onChange}
        placeholder={t('造型、姿态、持物、位置或时间点')} maxLength={2000} value={current.observation}
        onChange={e => setDraft({ ...current, observation: e.target.value })} />
      {onChange && revision !== undefined && revision >= 0 &&
        <ContinuitySuggestion canvas={canvas} revision={revision} shotId={shot.id} fileId={fileId}
          remaining={2000 - current.observation.length - Number(!!current.observation)}
          append={line => setDraft({ ...current, observation: [current.observation, line].filter(Boolean).join('\n') })} />}
      <span>{t('后续决定')}</span>
      <Select aria-label={t('后续决定')} disabled={!onChange} value={current.decision}
        options={decisions.map(value => ({ value, label: t(value) }))}
        onChange={decision => setDraft({ ...current, decision })} />
      {onChange && <Button size="small" disabled={!draft?.observation.trim()} onClick={confirm}>{t('确认手记')}</Button>}
      {saved && <small>{t('已确认')} · {saved.observation} · {t(saved.decision)}</small>}
      <small>{t('直接使用卡片')} · {uses?.join(' · ') || t('未发现')}</small>
    </Flex>
  </details>
}
