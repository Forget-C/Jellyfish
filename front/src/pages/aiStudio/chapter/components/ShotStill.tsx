import { Button, Input, Space } from 'antd'
import { useState } from 'react'
import type { PlanRead, PlanShot, StillPosition } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { FileLibraryImagePicker } from '../../assets/components/FileLibraryImagePicker'
import type { ShotChange } from './ShootingPlanName'

const purposes = { start_frame: '起始图', end_frame: '结束图', key_frame: '关键画面', image: '独立图片', external: '外部制作' }
type Purpose = keyof typeof purposes

/** 仅编辑一处计划，不依赖视频能力。主拍法沿用镜头身份。 */
export function ShotStill({ projectId, plan, shot, busy, active, blocked, toggle, save }: {
  projectId: string; plan: PlanRead; shot: PlanShot; busy: boolean; active: boolean; blocked: boolean
  toggle: (open: boolean) => void; save: (change: ShotChange) => Promise<boolean>
}) {
  const t = useUiText()
  const [draft, setDraft] = useState<StillPosition>()
  const [picker, setPicker] = useState(false)
  const saved = plan.still_positions?.filter(row => row.shot_id === shot.id) ?? []
  const open = (row?: StillPosition) => {
    setPicker(false)
    setDraft(row ?? { shot_id: shot.id, approach_id: shot.id, source: '', file_id: null,
      position: { position_id: crypto.randomUUID(), purpose: 'start_frame', intent: '', start: '', end: '', handoff: '' } })
    toggle(true)
  }
  const position = draft?.position
  const external = position?.purpose === 'external'
  return <>
    {saved.map(row => <div key={row.position.position_id}>
      <span>{[t(purposes[row.position.purpose as Purpose]), row.position.intent, row.position.start, row.position.end,
        row.source, row.position.purpose === 'external' ? t('需外部制作') : row.file_id || t('待补素材')].filter(Boolean).join(' · ')}</span>
      {!blocked && <Button disabled={busy} onClick={() => open(row)}>{t('修改制作位置')}</Button>}
    </div>)}
    {!blocked && <Button disabled={busy} onClick={() => open()}>{t('图片与外部制作')}</Button>}
    {active && draft && position && <fieldset disabled={busy}>
      <legend>{t('主拍法 · 仅保存制作安排')}</legend>
      <Space wrap>
        <label>{t('制作用途')}<select value={position.purpose}
          disabled={saved.some(row => row.position.position_id === position.position_id)}
          onChange={e => {
            setPicker(false)
            setDraft({ ...draft, file_id: e.target.value === 'external' ? null : draft.file_id,
              position: { ...position, purpose: e.target.value as Purpose } })
          }}>
          {Object.entries(purposes).map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}
        </select></label>
        {([['intent', '制作要求'], ['start', '范围起点'], ['end', '范围终点']] as const).map(([key, label]) =>
          <label key={key}>{t(label)}<Input value={position[key]} onChange={e =>
            setDraft({ ...draft, position: { ...position, [key]: e.target.value } })} /></label>)}
        <label>{t('制作来源')}<Input value={draft.source} maxLength={512}
          onChange={e => setDraft({ ...draft, source: e.target.value })} /></label>
        {!external && <Button onClick={() => setPicker(!picker)}>{t('复用项目图片')}</Button>}
        {draft.file_id && <Button onClick={() => setDraft({ ...draft, file_id: null })}>{t('解除图片')} · {draft.file_id}</Button>}
      </Space>
      {picker && <FileLibraryImagePicker projectId={projectId} currentScopeOnly selectedId={draft.file_id} disabled={busy}
        onSelect={id => { setDraft({ ...draft, file_id: id }); setPicker(false) }} />}
      <div><Space>
        <Button disabled={busy || !position.intent?.trim() || (external && !draft.source?.trim())}
          onClick={async () => {
            if (await save({ plan_still: { ...draft, source: draft.source?.trim() } })) toggle(false)
          }}>{t('保存制作位置')}</Button>
        <Button disabled={busy} onClick={() => toggle(false)}>{t('取消')}</Button>
      </Space></div>
    </fieldset>}
  </>
}
