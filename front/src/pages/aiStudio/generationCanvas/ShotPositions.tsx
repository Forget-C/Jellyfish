import { useState } from 'react'
import { ArrowDownOutlined, ArrowUpOutlined, DeleteOutlined, PlusOutlined } from '@ant-design/icons'
import { ConfigProvider, Dropdown, Flex, Input } from 'antd'
import { WorkbenchButton, WorkbenchIconButton } from '../../../components/workbench/WorkbenchButton'
import type { ShotProductionPosition } from '../../../services/generated'
import { useUiText } from '../../../uiText'

type Position = ShotProductionPosition
export const positionLabels: Record<Position['purpose'], string> = {
  start_frame: '起始图', end_frame: '结束图', key_frame: '关键图', video: '整镜视频', segment: '视频片段',
  external: '外部制作', live_action: '实拍', audio: '纯声音', black: '黑场', post: '后期说明', note: '仅说明',
}
const fields = [['start', '起始状态'], ['end', '结束状态'], ['handoff', '交接'], ['intent', '对应意图']] as const

/** 整镜设计始终可见。仅切换查看范围时不改动文档或生成卡关系。 */
export function ShotPositions({ items = [], productions, disabled, onChange }: {
  items?: Position[]; productions?: { position_id?: string | null }[]; disabled?: boolean; onChange: (next: Position[]) => void
}) {
  const t = useUiText()
  const [selected, select] = useState('')
  const index = items.findIndex(item => item.position_id === selected)
  const current = items[index]
  const move = (offset: number) => {
    const next = [...items]
    next.splice(index, 1)
    next.splice(index + offset, 0, current)
    onChange(next)
  }
  if (disabled && !items.length) return null
  return <section aria-label={t('制作位置')}>
    <Flex vertical gap="small">
      <Flex wrap align="center" gap="small">
        <ConfigProvider componentDisabled={false}>
          {items.length > 0 && <WorkbenchButton variant="quiet" aria-pressed={!current} onClick={() => select('')}>{t('整镜')}</WorkbenchButton>}
          {items.map((item, i) => <WorkbenchButton key={item.position_id} variant={current === item ? 'secondary' : 'quiet'}
            aria-pressed={current === item} onClick={() => select(item.position_id)}>{t(positionLabels[item.purpose])} {i + 1}</WorkbenchButton>)}
        </ConfigProvider>
        {!disabled && <Dropdown trigger={['click']} menu={{
          items: Object.entries(positionLabels).map(([key, label]) => ({ key, label: t(label) })),
          onClick: ({ key }) => {
            const id = crypto.randomUUID()
            onChange([...items, { position_id: id, purpose: key as Position['purpose'] }])
            select(id)
          },
        }}>
          <WorkbenchButton icon={<PlusOutlined />} variant="quiet">{t('添加制作位置')}</WorkbenchButton>
        </Dropdown>}
      </Flex>
      {current && <>
        <Flex wrap align="center" gap="small">
          <strong>{t(positionLabels[current.purpose])} {index + 1}</strong>
          {!disabled && <>
            <WorkbenchIconButton label={t('上移制作位置')} icon={<ArrowUpOutlined />} disabled={!index} onClick={() => move(-1)} />
            <WorkbenchIconButton label={t('下移制作位置')} icon={<ArrowDownOutlined />} disabled={index === items.length - 1} onClick={() => move(1)} />
            <WorkbenchIconButton label={t('移除制作位置')} icon={<DeleteOutlined />} disabled={productions?.some(item => item.position_id === current.position_id)} onClick={() => onChange(items.filter(item => item !== current))} />
          </>}
        </Flex>
        {fields.map(([key, label]) => <label key={key}>{t(label)}
          <Input aria-label={t(label)} readOnly={disabled}
            value={current[key] || ''} onChange={event => onChange(items.map(item => item !== current ? item : { ...item, [key]: event.target.value }))} />
        </label>)}
      </>}
    </Flex>
  </section>
}
