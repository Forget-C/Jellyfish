import { useState } from 'react'
import { ConfigProvider, Flex, Input } from 'antd'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import type { CanvasDocument, ShotDesignCard, ShotParticipant } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { buildFileDownloadUrl } from '../assets/utils'

const fields = [['identity', '身份'], ['look', '造型'], ['position', '位置'], ['costume', '装束'],
  ['prop', '持物'], ['action', '动作'], ['visible', '可见要求'], ['audible', '可听要求']] as const

/** 只记录本镜安排，选图不会改变出镜方式或创建生成输入。 */
export function ShotParticipants({ shot, document, disabled, onChange }: {
  shot: ShotDesignCard; document: CanvasDocument; disabled?: boolean; onChange: (items: ShotParticipant[]) => void
}) {
  const t = useUiText()
  const [selected, select] = useState('')
  const [purpose, setPurpose] = useState('')
  const items = shot.participants || []
  const current = items.find(item => item.participant_id === selected)
  const update = (patch: Partial<ShotParticipant>) => onChange(items.map(item => item === current ? { ...item, ...patch } : item))
  const images = (document.cards || []).flatMap(card => {
    const file = 'image_binding' in card ? card.image_binding?.file_id
      : card.type === 'content.image' && 'file_id' in card && !card.uploading ? card.file_id : undefined
    const name = document.display_titles?.['card:' + card.id] || ('name' in card && card.name) || card.id
    return file ? [{ card_id: card.id, file_id: file, label: 'angle' in card ? name + ' · ' + card.angle : name }] : []
  })
  const bindings = shot.input_bindings?.filter(binding => binding.input_port === 'participant') || []
  const refs = current?.references || []
  const frame = [current?.action, current?.visible, shot.visible_result?.text,
    ...shot.visible_result?.document?.segments?.map(s => s.kind === 'text' ? s.text : '') || []].join(' ')
  const add = (binding_id?: string, identity = '') => {
    const participant_id = crypto.randomUUID()
    onChange([...items, { participant_id, binding_id, identity }])
    select(participant_id)
    setPurpose('')
  }
  if (disabled && !items.length) return null
  return <section aria-label={t('具体参与者')}>
    <Flex vertical gap="small">
      <Flex wrap gap="small">
        <ConfigProvider componentDisabled={false}>
          {items.map((item, index) => <WorkbenchButton key={item.participant_id} variant={current === item ? 'secondary' : 'quiet'}
            aria-pressed={current === item} onClick={() => { select(current === item ? '' : item.participant_id); setPurpose('') }}>
            {index + 1} {[item.identity, item.look].filter(Boolean).join(' · ') || t('待定')}
          </WorkbenchButton>)}
        </ConfigProvider>
        {!disabled && <>
          <WorkbenchButton variant="quiet" onClick={() => add()}>{t('添加参与者')}</WorkbenchButton>
          {bindings.map(binding => {
            const source = document.cards?.find(card => card.id === binding.source.card_id)
            const name = source && 'name' in source && source.name || binding.source.card_id
            return <WorkbenchButton key={binding.id} variant="quiet" onClick={() => add(binding.id, name)}>{t('安排')} {name}</WorkbenchButton>
          })}
        </>}
      </Flex>
      {current && <>
        {fields.map(([key, label]) => <label key={key}>{t(label)}
          <Input aria-label={t(label)} value={current[key] || ''} readOnly={disabled}
            onChange={event => update({ [key]: event.target.value })} />
        </label>)}
        {/不得露脸|不能露脸|不可露脸|不露脸/.test(frame) && /正[脸面]特写|露出正脸/.test(frame)
          && <span role="alert">{t('正脸安排与不得露脸要求冲突，请核对画面。已保留指定参考。')}</span>}
        {refs.map((ref, i) => {
          const image = images.find(item => item.card_id === ref.card_id && item.file_id === ref.file_id)
          return <Flex key={i} align="center" wrap gap="small">
            <img width={48} height={48} alt={ref.purpose} src={buildFileDownloadUrl(ref.file_id)} />
            <span>{image?.label || t('来源已变化')} · {ref.purpose}</span>
            {!disabled && <WorkbenchButton variant="quiet" onClick={() => update({ references: refs.filter(r => r !== ref) })}>{t('移除参考')}</WorkbenchButton>}
          </Flex>
        })}
        {!disabled && <>
          {images.length > 0 && <>
            <label>{t('参考用途')}<Input aria-label={t('参考用途')} value={purpose} onChange={event => setPurpose(event.target.value)} /></label>
            <Flex wrap gap="small">
              {images.map(({ card_id, file_id, label }) => <WorkbenchButton key={card_id} variant="quiet"
                disabled={!purpose.trim() || refs.some(r => r.card_id === card_id && r.purpose === purpose.trim())}
                onClick={() => { update({ references: [...refs, { card_id, file_id, purpose: purpose.trim() }] }); setPurpose('') }}>
                <img width={32} height={32} alt="" src={buildFileDownloadUrl(file_id)} />{label}
              </WorkbenchButton>)}
            </Flex>
          </>}
          {current.binding_id && <WorkbenchButton variant="quiet" onClick={() => update({ binding_id: undefined })}>{t('解除参与对象关联')}</WorkbenchButton>}
          <WorkbenchButton variant="quiet" onClick={() => onChange(items.filter(item => item !== current))}>{t('移除参与者')}</WorkbenchButton>
        </>}
      </>}
    </Flex>
  </section>
}
