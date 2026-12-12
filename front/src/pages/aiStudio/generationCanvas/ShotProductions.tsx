import { useRef, useState } from 'react'
import { Flex, Select } from 'antd'
import { ArrowDownOutlined, ArrowUpOutlined, DisconnectOutlined, PlusOutlined } from '@ant-design/icons'
import { WorkbenchButton, WorkbenchIconButton } from '../../../components/workbench/WorkbenchButton'
import { useUiText } from '../../../uiText'
import type { CanvasDocument, ShotDesignCard, ShotProduction } from '../../../services/generated'
import { useGraphRules } from './CanvasCatalogContext'

type Role = ShotProduction['role']

const roles: Record<string, Role[]> = {
  'model.image': ['image', 'start_frame', 'end_frame', 'alternative'],
  'model.video': ['segment', 'alternative'],
  'model.text': ['text'],
}

export const productionLabels = {
  image: '画面制作', start_frame: '起始图', end_frame: '结束图',
  segment: '制作片段', alternative: '备选拍法', text: '文本制作',
}

/** 归属在镜头一侧维护。片段调序只交换连续片段，不移动其他制作项。 */
export function ShotProductions({ shot, document, disabled, onChange }: {
  shot: ShotDesignCard; document: CanvasDocument; disabled?: boolean; onChange: (items: ShotProduction[]) => void
}) {
  const t = useUiText()
  const { cardTitles } = useGraphRules()
  const trigger = useRef<HTMLElement>(null)
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState<ShotProduction>()
  const close = () => {
    setAdding(false)
    setDraft(undefined)
    requestAnimationFrame(() => trigger.current?.focus())
  }
  const items = shot.productions || []
  const cards = document.cards || []
  const assigned = new Set(cards.flatMap(card => 'productions' in card ? card.productions?.map(item => item.model_card_id) || [] : []))
  const models = cards.filter(card => roles[card.type || ''])
  const title = (id: string) => document.display_titles?.['card:' + id]
  const names = new Map(models.map(card => {
    const name = title(card.id)
    const duplicate = name && models.some(other => other.id !== card.id && title(other.id) === name)
    return [card.id, name && !duplicate ? name : (name || cardTitles[card.type || '']) + ' · ' + card.id.slice(0, 8)]
  }))
  const options = models.filter(card => !assigned.has(card.id)).map(card => ({ value: card.id, label: names.get(card.id) }))
  const available = (id: string) => roles[models.find(card => card.id === id)?.type || ''] || []
  const choose = (id: string) => {
    const choices = available(id)
    const item = { model_card_id: id, role: choices[0] }
    if (choices.length > 1) setDraft(item)
    else {
      onChange([...items, item])
      close()
    }
  }
  const usage = (item: ShotProduction, label: string, change: (role: Role) => void) => {
    const choices = available(item.model_card_id)
    if (disabled || choices.length < 2) return <small>{t(productionLabels[item.role])}</small>
    return <Select<Role> aria-label={label} virtual={false} value={item.role} onChange={change}
      options={choices.map(role => ({ value: role, label: t(productionLabels[role]) }))} />
  }
  const segments = items.flatMap((item, index) => item.role === 'segment' ? [index] : [])
  const move = (from: number, to: number) => {
    const next = [...items]
    next[from] = items[to]
    next[to] = items[from]
    onChange(next)
  }
  return <section className="shot-productions" aria-label={t('镜头制作')}>
    {!adding ? <WorkbenchButton ref={trigger} variant="quiet" icon={<PlusOutlined />} disabled={disabled || !options.length}
      onClick={() => setAdding(true)}>{t('关联制作')}</WorkbenchButton>
      : <Flex wrap gap="small" align="center" onKeyDown={event => {
        if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); close() }
      }}>
        <Select autoFocus showSearch={{ optionFilterProp: 'label' }} virtual={false} style={{ flex: '1 1 160px', minWidth: 0 }}
          aria-label={t('搜索生成卡')} placeholder={t('搜索生成卡')} value={draft?.model_card_id} disabled={disabled}
          options={options} onSelect={choose} />
        {draft && usage(draft, t('制作用途'), role => setDraft({ ...draft, role }))}
        <WorkbenchButton onClick={close}>{t('取消')}</WorkbenchButton>
        {draft && <WorkbenchButton variant="primary" disabled={disabled || !options.some(option => option.value === draft.model_card_id)}
          onClick={() => { onChange([...items, draft]); close() }}>{t('确认关联')}</WorkbenchButton>}
      </Flex>}
    {items.map(({ model_card_id: id }, index) => {
      const name = names.get(id) || id
      const position = segments.indexOf(index)
      return <div className="shot-production-row" key={id}>
        {usage(items[index], t('{{name}}的制作用途', { name }), nextRole => onChange(items.map((item, i) => i === index ? { ...item, role: nextRole } : item)))}
        <span title={name}>{position < 0 ? name : (position + 1) + '. ' + name}</span>
        {position >= 0 && <>
          <WorkbenchIconButton label={t('上移{{name}}', { name })} icon={<ArrowUpOutlined />} disabled={disabled || position === 0} onClick={() => move(index, segments[position - 1])} />
          <WorkbenchIconButton label={t('下移{{name}}', { name })} icon={<ArrowDownOutlined />} disabled={disabled || position === segments.length - 1} onClick={() => move(index, segments[position + 1])} />
        </>}
        <WorkbenchIconButton label={t('解除制作归属 {{name}}', { name })} icon={<DisconnectOutlined />} disabled={disabled} onClick={() => onChange(items.filter(item => item.model_card_id !== id))} />
      </div>
    })}
  </section>
}
