import { Select } from 'antd'
import { ArrowDownOutlined, ArrowUpOutlined, DisconnectOutlined } from '@ant-design/icons'
import { WorkbenchIconButton } from '../../../components/workbench/WorkbenchButton'
import { useUiText } from '../../../uiText'
import type { CanvasDocument, ShotDesignCard, ShotProduction } from '../../../services/generated'
import { useGraphRules } from './CanvasCatalogContext'

const roles: Record<string, ShotProduction['role'][]> = {
  'model.image': ['image', 'start_frame', 'end_frame', 'alternative'],
  'model.video': ['segment', 'alternative'],
  'model.text': ['text'],
}

/** 归属在镜头一侧维护。片段调序只交换连续片段，不移动其他制作项。 */
export function ShotProductions({ shot, document, disabled, onChange }: {
  shot: ShotDesignCard; document: CanvasDocument; disabled?: boolean; onChange: (items: ShotProduction[]) => void
}) {
  const t = useUiText()
  const { cardTitles } = useGraphRules()
  const labels = { image: t('画面制作'), start_frame: t('起始图'), end_frame: t('结束图'),
    segment: t('制作片段'), alternative: t('备选拍法'), text: t('文本制作') }
  const items = shot.productions || []
  const cards = document.cards || []
  const assigned = new Set(cards.flatMap(card => 'productions' in card ? card.productions?.map(item => item.model_card_id) || [] : []))
  const names = new Map(cards.map(card => [card.id, document.display_titles?.['card:' + card.id] || (cardTitles[card.type || ''] + ' · ' + card.id.slice(0, 8))]))
  const options = cards.flatMap(card => assigned.has(card.id) ? [] : (roles[card.type || ''] || []).map(role => ({
    value: card.id + ':' + role, label: names.get(card.id) + ' · ' + labels[role], production: { model_card_id: card.id, role },
  })))
  const segments = items.flatMap((item, index) => item.role === 'segment' ? [index] : [])
  const move = (from: number, to: number) => {
    const next = [...items]
    next[from] = items[to]
    next[to] = items[from]
    onChange(next)
  }
  return <section className="shot-productions" aria-label={t('镜头制作')}>
    <Select aria-label={t('关联制作')} placeholder={options.length ? t('关联制作') : t('暂无未归属的生成卡')}
      style={{ width: '100%' }} disabled={disabled || !options.length} value={null} virtual={false}
      showSearch={{ optionFilterProp: 'label' }} options={options} onSelect={(_, option) => onChange([...items, option.production])} />
    {items.map(({ model_card_id: id, role }, index) => {
      const name = names.get(id) || id
      const position = segments.indexOf(index)
      return <div className="shot-production-row" key={id}>
        <small>{labels[role]}</small>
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
