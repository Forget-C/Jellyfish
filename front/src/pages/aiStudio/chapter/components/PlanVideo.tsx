import { Alert, Button, Modal, Space } from 'antd'
import { useState } from 'react'
import type { PlanRead, PlanVideoSelection } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { VideoModelInfo, VideoModelPicker } from '../../directing/StoryboardVideoModel'
import { useCanvasModelDetails } from '../../generationCanvas/useCanvasModelDetails'

/** 新建只预选。已建按正式剧本定位，能力读取失败不替换当前决定。 */
export function PlanVideo({ plan, initial, disabled, choose }: {
  plan?: PlanRead; initial?: PlanVideoSelection; disabled: boolean
  choose: (selection?: PlanVideoSelection) => void
}) {
  const t = useUiText()
  const [scene, setScene] = useState('')
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const { read } = useCanvasModelDetails(true)
  const scenes = plan?.structured_script.scenes ?? []
  const target = scenes.find(row => row.id === scene)?.id ?? scenes[0]?.id
  const model = plan ? plan.video_models?.[target] ?? null : initial?.model_id
  const select = async (id: string | null) => {
    setLoading(true)
    const valid = !id || (await read(id))?.capability
    setLoading(false)
    setFailed(!valid)
    if (!valid) return
    setOpen(false)
    choose({ scene_id: target, model_id: id })
  }
  return <>
    <Space wrap>
      {plan && <label>{t('规划场次')} <select value={target} onChange={event => setScene(event.target.value)}>
        {scenes.map((row, index) => <option key={row.id} value={row.id}>{t('第 {{count}} 场', { count: index + 1 })} · {row.location}</option>)}
      </select></label>}
      <Button disabled={disabled || (!!plan && !target)} onClick={() => { setFailed(false); setOpen(true) }}>{t('选择规划模型')}</Button>
      {model === undefined ? t('创建时沿用可用默认模型，否则仅做设计') : !model && t('仅生成分镜设计')}
      {!plan && initial && <Button disabled={disabled} onClick={() => choose()}>{t('恢复默认选择')}</Button>}
    </Space>
    {model && <VideoModelInfo key={target} model={model} planningOnly />}
    <Modal open={open} title={t('选择规划模型')} onCancel={() => setOpen(false)} footer={null} destroyOnHidden
      closable={!loading} keyboard={!loading} maskClosable={!loading}>
      {failed && <Alert type="error" message={t('无法核实模型能力，已保留选择')} />}
      <VideoModelPicker model={model ?? null} single saving={disabled || loading} planningOnly onChange={id => void select(id)} />
    </Modal>
  </>
}
