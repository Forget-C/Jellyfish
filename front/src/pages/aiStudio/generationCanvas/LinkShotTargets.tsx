import { useState } from 'react'
import { Flex, Select } from 'antd'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchDialogActions, WorkbenchModal } from '../../../components/workbench/WorkbenchModal'
import type { ShotDesignCard } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { useCheckCard } from './CheckCardSession'
import { productionLabels } from './ShotProductions'

export function LinkShotTargets() {
  const t = useUiText()
  const { document, targets, cardName, disabled, documentPending, linkShotTargets } = useCheckCard()
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<string>()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const shots = document.cards?.filter((item): item is ShotDesignCard => item.type === 'direction.shot') || []
  if (!shots.length || !linkShotTargets) return null
  const shot = shots.find(item => item.id === selected)
  const rows = shot?.productions || []
  const missing = rows.filter(item => !targets.includes(item.model_card_id))
  const confirm = async () => {
    if (!shot || pending) return
    setPending(true)
    try {
      const reason = await linkShotTargets(shot.id)
      if (reason) setError(reason)
      else setOpen(false)
    } finally { setPending(false) }
  }
  return <>
    <WorkbenchButton disabled={disabled} onClick={() => { setSelected(undefined); setError(''); setOpen(true) }}>{t('按镜头关联')}</WorkbenchButton>
    <WorkbenchModal open={open} title={t('按镜头关联')} width={480} onCancel={() => !pending && setOpen(false)}
      footer={<WorkbenchDialogActions secondary={<WorkbenchButton disabled={pending} onClick={() => setOpen(false)}>{t('取消')}</WorkbenchButton>}>
        <WorkbenchButton variant="primary" loading={pending} disabled={disabled || documentPending || !missing.length} onClick={confirm}>{t('确认补齐')}</WorkbenchButton>
      </WorkbenchDialogActions>}>
      <Flex vertical gap="small">
        <Select aria-label={t('选择镜头')} placeholder={t('选择镜头')} showSearch optionFilterProp="label" disabled={pending}
          value={shot?.id} onChange={value => { setSelected(value); setError('') }}
          options={shots.map(item => ({ value: item.id, label: item.name || item.id }))} />
        {error && <p role="alert">{error}</p>}
        {shot && (!rows.length ? <p>{t('暂无制作')}</p> : <>
          <ul>{rows.map(({ model_card_id: id, role }) => <li key={id}>
            {document.display_titles?.[`card:${id}`] || `${cardName(id)} · ${id.slice(0, 8)}`} · {t(productionLabels[role])} · {t(targets.includes(id) ? '已关联' : '待补齐')}
          </li>)}</ul>
          {!missing.length && <p>{t('无需补齐')}</p>}
        </>)}
      </Flex>
    </WorkbenchModal>
  </>
}
