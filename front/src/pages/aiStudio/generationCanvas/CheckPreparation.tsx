import { useState } from 'react'
import { Checkbox, Flex, Input } from 'antd'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchModal } from '../../../components/workbench/WorkbenchModal'
import type { CanvasDocument, CheckCard, ShotDesignCard } from '../../../services/generated'
import { useUiText } from '../../../uiText'

/** 只在确认时复制所选文本和制作目标。此后由验收卡独立维护。 */
export function CheckPreparation({ canvas, source, label, create, locate }: {
  canvas: CanvasDocument
  source: string
  label: (id: string) => string
  create: (card: CheckCard, targets: string[]) => void
  locate: (id: string) => void
}) {
  const t = useUiText()
  const shot = canvas.cards?.find((card): card is ShotDesignCard => card.type === 'direction.shot'
    && (card.id === source || !!(card as ShotDesignCard).productions?.some(row => row.model_card_id === source)))
  const fromShot = shot?.id === source
  const targets = fromShot ? shot.productions?.map(row => row.model_card_id) || [] : [source]
  const [selected, select] = useState<string[]>(fromShot ? [] : targets)
  const [picked, pick] = useState<string[]>([])
  const [manual, write] = useState('')
  const [open, show] = useState(false)
  const options = [
    shot?.visible_result?.text, shot?.sound?.text, shot?.narrative_role?.text,
    ...Object.values(shot?.design_requirements || {}),
    ...(shot?.production_positions || []).flatMap((row, index) =>
      [row.intent, row.start, row.end, row.handoff].map(text => text && { text, index })),
  ].flatMap(item => item ? [typeof item === 'string' ? { text: item, index: -1 } : item] : [])
  const linked = new Set(canvas.edges?.filter(edge => targets.includes(edge.source_card)
    && edge.target_port === 'check_basis').map(edge => edge.target_card))
  const submit = () => {
    const requirements = options.flatMap(({ text, index }, i) => picked.includes(String(i))
      ? [{ id: crypto.randomUUID(), content: text, source: label(shot!.id) + (index < 0 ? '' : ' · ' + (index + 1)) }] : [])
    create({ id: crypto.randomUUID(), type: 'review.check', acceptance_requirements: [
      ...requirements, ...(manual.trim() ? [{ id: crypto.randomUUID(), content: manual.trim() }] : []),
    ] }, selected)
    show(false)
  }
  return <div>
    <Button size="small" onClick={() => show(true)}>{t('准备验收')}</Button>
    {open && <WorkbenchModal open title={t('准备验收')} onCancel={() => show(false)}
      footer={<Button variant="primary" disabled={!selected.length} onClick={submit}>{t('创建验收卡')}</Button>}>
      <Flex vertical gap="small">
        {[...linked].map(id => <Button key={id} onClick={() => { show(false); locate(id) }}>{t('查看验收卡')} · {label(id)}</Button>)}
        <strong>{t('关联制作目标')}</strong>
        {!targets.length && t('请先关联生成卡')}
        <Checkbox.Group value={selected} onChange={select} options={targets.map(id => ({ label: label(id), value: id }))} />
        <small>{t('仅复制所选要求。请在验收卡选择本次材料并发起检查。')}</small>
        <Checkbox.Group value={picked} onChange={pick} options={options.map(({ text, index }, i) =>
          ({ label: (index < 0 ? '' : (index + 1) + ' · ') + text, value: String(i) }))} />
        <Input.TextArea aria-label={t('手写要求')} placeholder={t('手写要求')} value={manual} onChange={event => write(event.target.value)} />
      </Flex>
    </WorkbenchModal>}
  </div>
}
