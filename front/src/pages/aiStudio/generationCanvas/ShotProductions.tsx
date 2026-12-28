import { useRef, useState } from 'react'
import { ConfigProvider, Flex, Select } from 'antd'
import { ArrowDownOutlined, ArrowUpOutlined, DisconnectOutlined, AimOutlined, PlusOutlined } from '@ant-design/icons'
import { WorkbenchButton, WorkbenchIconButton } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchDialogActions, WorkbenchModal } from '../../../components/workbench/WorkbenchModal'
import { useUiText } from '../../../uiText'
import type { CanvasDocument, ShotDesignCard, ShotProduction } from '../../../services/generated'
import { arrangedPositions, type positionLabels, positionText } from './ShotPositions'
import { useGraphRules } from './CanvasCatalogContext'

type Role = ShotProduction['role']
type ProductionDraft = { model_card_id: string; role?: Role }

export const productionRoles: Record<string, Role[]> = {
  'model.image': ['image', 'start_frame', 'end_frame', 'alternative'],
  'model.video': ['segment', 'alternative'],
  'model.text': ['text'],
}

const initialRole = (choices: Role[]) => choices.includes('image') ? undefined : choices[0]

export const productionLabels = {
  image: '画面制作', start_frame: '起始图', end_frame: '结束图',
  segment: '制作片段', alternative: '备选拍法', text: '文本制作',
}

export const roleByPurpose: Partial<Record<keyof typeof positionLabels, Role>> = {
  key_frame: 'image', image: 'image', start_frame: 'start_frame', end_frame: 'end_frame', video: 'segment', segment: 'segment',
}

function matchingPositions(shot: ShotDesignCard, roles: Role[]) {
  return arrangedPositions(shot).flatMap(position => {
    const role = roleByPurpose[position.purpose]
    return role && roles.includes(role) ? [{ ...position, role }] : []
  })
}

export function positionTitle(t: ReturnType<typeof useUiText>, shot: ShotDesignCard, id?: string | null) {
  const position = arrangedPositions(shot).find(item => item.position_id === id)
  return position && positionText(t, position)
}

function RetainedInputs() {
  const t = useUiText()
  return <small>{t('转移或解除只改变制作归属。保留提示词、实际参考、模型、运行历史、下游使用和验收关联。')}</small>
}

export function ModelProduction({ document, target, disabled, onSelect, onLocate }: {
  document: CanvasDocument; target: string; disabled: boolean; onLocate: (source: string) => void; onSelect: (source: string) => void
}) {
  const t = useUiText()
  const shots = document.cards?.filter((card): card is ShotDesignCard => card.type === 'direction.shot') || []
  const owner = shots.find(shot => shot.productions?.some(item => item.model_card_id === target))
  const item = owner?.productions?.find(row => row.model_card_id === target)
  const title = (shot: ShotDesignCard) => document.display_titles?.['card:' + shot.id] || shot.name || t('镜头卡')
  if (owner && item) {
    const position = positionTitle(t, owner, item.position_id)
    const text = title(owner) + ' · ' + (position || t(productionLabels[item.role]))
    const link = <Flex wrap align="center">
      {disabled ? <span>{text}</span> : <WorkbenchButton variant="quiet" onClick={() => onSelect(owner.id)}>{text}</WorkbenchButton>}
      <WorkbenchButton variant="quiet" onClick={() => onLocate(owner.id)}>{t('定位镜头')}</WorkbenchButton>
    </Flex>
    const model = document.cards?.find(card => card.id === target)
    const still = owner.production_positions?.find(row => row.position_id === item.position_id)
    if (!still || model?.type !== 'model.image' || !('prompt' in model)) return link
    return <Flex vertical>
      {link}
      <span>{[still.intent, still.start, still.end, still.handoff].filter(Boolean).join(' · ')}</span>
      {!model.prompt?.segments?.length && <span>{t('缺正文')}</span>}
    </Flex>
  }
  if (disabled || !shots.length) return null
  return <Select<string> virtual={false} style={{ width: '100%' }} aria-label={t('关联镜头')} placeholder={t('关联镜头')}
    value={undefined} options={shots.map((shot, i) => ({ value: shot.id, label: (i + 1) + '. ' + title(shot) }))} onSelect={onSelect} />
}

function RoleSelector({ choices, label, role, disabled, onChange }: {
  choices: Role[]; label: string; role?: Role; disabled?: boolean; onChange: (value: Role) => void
}) {
  const t = useUiText()
  if (role && (disabled || choices.length < 2)) return <small>{t(productionLabels[role])}</small>
  return <Select<Role> aria-label={label} placeholder={t('制作用途')} virtual={false} value={role} onChange={onChange}
    options={choices.map(value => ({ value, label: t(productionLabels[value]) }))} />
}

/** 拖线与点线编辑同一制作项。取消或未选择图片用途时不提交。 */
export function ProductionDialog({ shot, model, modelName, shotName, previous, document, onCancel, onChange }: {
  shot: ShotDesignCard; document: CanvasDocument; previous?: { name: string; role: Role }; model: NonNullable<CanvasDocument['cards']>[number]; modelName: string; shotName: string;
  onCancel: () => void; onChange: (items: ShotProduction[]) => void
}) {
  const t = useUiText()
  const items = shot.productions || []
  const existing = items.find(item => item.model_card_id === model.id)
  const choices = productionRoles[model.type || '']
  const [legacyRole, setRole] = useState<Role | undefined>(existing?.role || previous?.role || initialRole(choices))
  const positions = matchingPositions(shot, choices)
  const [selected, select] = useState(existing?.position_id || (positions.length === 1 ? positions[0].position_id : undefined))
  const position = positions.find(item => item.position_id === selected)
  const role = positions.length ? position?.role : legacyRole
  const links = document.edges?.filter(edge => edge.source_card === model.id && edge.target_port === 'check_basis') || []
  const checks = links.map(edge => {
    const card = document.cards?.find(item => item.id === edge.target_card)
    return document.display_titles?.['card:' + edge.target_card] || (card && 'name' in card && card.name) || edge.target_card
  })
  const save = () => {
    if (!role || !choices.includes(role)) return
    const item = { model_card_id: model.id, role, position_id: position?.position_id }
    onChange(existing ? items.map(value => value === existing ? item : value) : [...items, item])
  }
  return <WorkbenchModal open width={480} title={t(previous ? '转移制作归属' : existing ? '编辑制作归属' : '关联制作')} onCancel={onCancel}
    footer={<WorkbenchDialogActions secondary={existing && <WorkbenchButton variant="danger" onClick={() => onChange(items.filter(item => item !== existing))}>{t('解除制作归属')}</WorkbenchButton>}>
      <WorkbenchButton onClick={onCancel}>{t('取消')}</WorkbenchButton>
      <WorkbenchButton variant="primary" disabled={!role || (existing?.role === role && existing.position_id === position?.position_id)} onClick={save}>{t(previous ? '确认转移' : existing ? '保存用途' : '确认关联')}</WorkbenchButton>
    </WorkbenchDialogActions>}>
    <Flex vertical gap="small">
      {previous ? <>
        <strong>{previous.name} → {shotName}</strong>
        <span>{modelName} · {t(productionLabels[previous.role])}</span>
      </> : <strong>{shotName} → {modelName}</strong>}
      {(previous || existing) && <>
        <RetainedInputs />
        <span>{t('保留验收关联 {{count}} 项', { count: checks.length })}{checks.length > 0 && ' · ' + checks.join('、')}</span>
      </>}
      {positions.length ? <Select virtual={false} aria-label={t('选择制作位置')} placeholder={t('选择制作位置')}
        value={selected} onChange={select} options={positions.map(item => ({
          value: item.position_id, label: positionText(t, item) + (item.intent ? ' · ' + item.intent : ''),
        }))} /> : <RoleSelector choices={choices} label={t('制作用途')} role={role} onChange={setRole} />}
    </Flex>
  </WorkbenchModal>
}

/** 归属在镜头一侧维护。片段调序只交换连续片段，不移动其他制作项。 */
export function ShotProductions({ shot, document, disabled, onTransfer, onLocate, onChange }: {
  onLocate?: (id: string) => void
  shot: ShotDesignCard; document: CanvasDocument; disabled?: boolean; onTransfer?: (id: string) => void; onChange: (items: ShotProduction[]) => void
}) {
  const t = useUiText()
  const { cardTitles } = useGraphRules()
  const trigger = useRef<HTMLElement>(null)
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState<ProductionDraft>()
  const close = () => {
    setAdding(false)
    setDraft(undefined)
    requestAnimationFrame(() => trigger.current?.focus())
  }
  const items = shot.productions || []
  const cards = document.cards || []
  const assigned = new Set(cards.flatMap(card => 'productions' in card ? card.productions?.map(item => item.model_card_id) || [] : []))
  const models = cards.filter(card => productionRoles[card.type || ''])
  const title = (id: string) => document.display_titles?.['card:' + id]
  const names = new Map(models.map(card => {
    const name = title(card.id)
    const duplicate = name && models.some(other => other.id !== card.id && title(other.id) === name)
    return [card.id, name && !duplicate ? name : (name || cardTitles[card.type || '']) + ' · ' + card.id.slice(0, 8)]
  }))
  const options = models.filter(card => !items.some(item => item.model_card_id === card.id)).map(card => ({ value: card.id, label: names.get(card.id) }))
  const available = (id: string) => productionRoles[models.find(card => card.id === id)?.type || ''] || []
  const choose = (id: string) => {
    if (assigned.has(id) || matchingPositions(shot, available(id)).length) {
      close()
      onTransfer?.(id)
      return
    }
    const choices = available(id)
    if (choices.length > 1) setDraft({ model_card_id: id, role: initialRole(choices) })
    else {
      onChange([...items, { model_card_id: id, role: choices[0] }])
      close()
    }
  }
  const confirm = () => {
    if (!draft?.role) return
    onChange([...items, { ...draft, role: draft.role }])
    close()
  }
  const usage = (item: ProductionDraft, label: string, change: (role: Role) => void) =>
    <RoleSelector choices={available(item.model_card_id)} label={label} role={item.role} disabled={disabled} onChange={change} />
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
        {draft && <WorkbenchButton variant="primary" disabled={disabled || !draft.role || !options.some(option => option.value === draft.model_card_id)}
          onClick={confirm}>{t('确认关联')}</WorkbenchButton>}
      </Flex>}
    {!disabled && items.length > 0 && <RetainedInputs />}
    {items.map(({ model_card_id: id }, index) => {
      const name = names.get(id) || id
      const position = segments.indexOf(index)
      const linked = positionTitle(t, shot, items[index].position_id)
      return <div className="shot-production-row" key={id}>
        {linked ? <WorkbenchButton variant="quiet" disabled={disabled} onClick={() => onTransfer?.(id)}>
          {linked}
        </WorkbenchButton> : usage(items[index], t('{{name}}的制作用途', { name }), nextRole => onChange(items.map((item, i) => i === index ? { ...item, role: nextRole } : item)))}
        <span title={name}>{position < 0 ? name : (position + 1) + '. ' + name}</span>
        {onLocate && <ConfigProvider componentDisabled={false}>
          <WorkbenchIconButton label={t('定位制作卡 {{name}}', { name })} icon={<AimOutlined />} onClick={() => onLocate(id)} />
        </ConfigProvider>}
        {position >= 0 && <>
          <WorkbenchIconButton label={t('上移{{name}}', { name })} icon={<ArrowUpOutlined />} disabled={disabled || position === 0} onClick={() => move(index, segments[position - 1])} />
          <WorkbenchIconButton label={t('下移{{name}}', { name })} icon={<ArrowDownOutlined />} disabled={disabled || position === segments.length - 1} onClick={() => move(index, segments[position + 1])} />
        </>}
        <WorkbenchIconButton label={t('解除制作归属 {{name}}', { name })} icon={<DisconnectOutlined />} disabled={disabled} onClick={() => onChange(items.filter(item => item.model_card_id !== id))} />
      </div>
    })}
  </section>
}
