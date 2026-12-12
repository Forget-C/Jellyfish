import { useContext, useState } from 'react'
import { Flex } from 'antd'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchModal } from '../../../components/workbench/WorkbenchModal'
import type { ImageModelCard, PromptBasisStatus, TextModelCard, VideoModelCard } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { PromptBasisAnalysisContext } from './PromptEditingContext'
import type { CardRendererProps } from './rendererRegistry'

type Props = Pick<CardRendererProps, 'document' | 'onChange' | 'disabled' | 'onLocateDesign'> & {
  card: ImageModelCard | TextModelCard | VideoModelCard
  status?: PromptBasisStatus[]
}

export function PromptBasisEditor({ card, document, onChange, disabled, onLocateDesign, status }: Props) {
  const uiText = useUiText()
  const [open, setOpen] = useState(false)
  const ask = useContext(PromptBasisAnalysisContext)
  const entries = card.prompt_basis
  if (!entries?.length) return null
  const latest = new Map(status?.map(item => [item.card_id, item]))
  const changed = entries.filter(entry => {
    const current = latest.get(entry.card_id)
    return current && current.fingerprint !== entry.fingerprint
  })
  const close = () => setOpen(false)
  return <>
    <WorkbenchButton variant="quiet" size="small" onClick={() => setOpen(true)}>
      {changed.length ? uiText('创作依据有变化（{{count}}）', { count: changed.length }) : uiText('创作依据')}
    </WorkbenchButton>
    <WorkbenchModal open={open} title={uiText('创作依据')} onCancel={close} footer={<WorkbenchButton variant="primary" onClick={close}>{uiText('完成')}</WorkbenchButton>}>
      <p>{uiText('复核或解除创作依据不会改写提示词，也不会解除素材引用。')}</p>
      <Flex vertical gap="middle">
        {entries.map(entry => {
          const id = entry.card_id
          const current = latest.get(id)
          const source = document.cards?.find(item => item.id === id)
          const name = document.display_titles?.[`card:${id}`] || (source && 'name' in source && source.name)
            || (source && 'text' in source && source.text?.slice(0, 40)) || id
          return <Flex key={id} align="center" gap="small" wrap>
            <strong>{name}</strong>
            {current && <span>{current.missing ? uiText('来源缺失') : changed.includes(entry) ? uiText('来源已变化') : uiText('已确认')}</span>}
            {source && <WorkbenchButton onClick={() => { close(); onLocateDesign?.(id, '') }}>{uiText('查看来源')}</WorkbenchButton>}
            {current && changed.includes(entry) && <>
              <WorkbenchButton disabled={disabled} onClick={() => onChange({ ...card, prompt_basis: entries.map(item =>
                item === entry ? { ...item, fingerprint: current.fingerprint } : item) })}>{uiText('保留当前方案')}</WorkbenchButton>
              <WorkbenchButton disabled={disabled} onClick={() => { close(); ask(card.id, id) }}>{uiText('请助手分析')}</WorkbenchButton>
            </>}
            <WorkbenchButton disabled={disabled} onClick={() => onChange({ ...card, prompt_basis: entries.filter(item => item !== entry) })}>{uiText('解除关联')}</WorkbenchButton>
          </Flex>
        })}
      </Flex>
    </WorkbenchModal>
  </>
}
