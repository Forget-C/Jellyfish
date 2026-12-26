import { Alert, Button, Checkbox, Input, Space } from 'antd'
import { useEffect, useState } from 'react'
import { StudioChaptersService, type AdoptedScript, type ManualObject, type ParticipantArrangement, type PlanRead, type ProductionObject } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { modes, roles } from './scriptItems'

const sources = { identity: '故事身份', script: '剧本新增', prop: '道具', location: '场所', manual: '手动添加' }

export function ShootingObjects({ chapterId, basisVersion, script, plan, busy, add, arrange }: {
  chapterId: string; basisVersion: string; script: AdoptedScript; plan?: PlanRead
  arrange: (value: ParticipantArrangement) => Promise<boolean>
  busy: boolean; add: (value: ManualObject) => Promise<boolean>
}) {
  const t = useUiText()
  const [edit, setEdit] = useState<ParticipantArrangement>()
  const [preview, setPreview] = useState<ProductionObject[]>()
  const [error, setError] = useState('')
  const [name, setName] = useState('')
  const [sceneId, setSceneId] = useState(script.scenes[0].id)
  const [mode, setMode] = useState<ManualObject['mode']>('present')
  const [id, setId] = useState(() => crypto.randomUUID())
  useEffect(() => {
    if (plan) return
    const request = StudioChaptersService.previewProductionObjects({ chapterId, basisVersion })
    void request.then(({ data }) => {
      if (!request.isCancelled) setPreview(data ?? [])
    }).catch(cause => { if (!request.isCancelled) setError(apiErrorMessage(cause)) })
    return () => request.cancel()
  }, [chapterId, basisVersion, plan])
  const submit = async () => {
    if (await add({ id, name: name.trim(), scene_id: sceneId, mode })) {
      setName('')
      setId(crypto.randomUUID())
    }
  }
  const objects = plan?.production_objects ?? preview
  const sceneLabel = (index: number) => t('第 {{count}} 场', { count: index + 1 })
  return <section aria-label={t('制作对象')}>
    <h4>{t('制作对象')}</h4>
    {!plan && error && <Alert type="error" message={error} />}
    {!objects && !error && t('加载中…')}
    {objects?.map(obj => <div key={obj.id}>
      <strong>{obj.name}</strong> · {obj.source !== 'manual' && t('系统列入') + ' · '}{t(sources[obj.source])}
      {obj.uses.map((use, index) => {
        const n = script.scenes.findIndex(scene => scene.id === use.scene_id)
        const scene = script.scenes[n]
        const i = scene.items.findIndex(item => item.id === use.item_id)
        const item = scene.items[i]
        const member = scene.participants?.find(p => p.id === use.participant_id)
        const stages: { id: string; name: string }[] = script.identity_basis?.assignments
          .find(row => row.owner === member?.identity_id)?.roles ?? []
        const stage = stages.find(role => role.id === member?.role_id)?.name ??
          (stages.length > 1 ? t('阶段待定') : undefined)
        const detail = member && item?.participation?.[member.id]
        const place = [sceneLabel(n), i >= 0 && i + 1,
          member && `#${scene.participants!.indexOf(member) + 1} ${member.name}`].filter(Boolean).join(' · ')
        return <div key={index} style={{ marginBlockEnd: 8, overflowWrap: 'anywhere' }}>
          {[place, stage, use.position || member?.position, use.state, use.separate && t('单独制作'),
          ...detail?.roles?.map(role => t(roles[role])) ?? [], ...detail?.modes?.map(m => t(modes[m])) ?? [],
          use.manual_mode && t(modes[use.manual_mode]), item?.text].filter(Boolean).join(' · ')}
          {member && <Button size="small" type="link" aria-label={t('安排{{place}}', { place })}
            disabled={busy || !!edit} onClick={() => setEdit({
              scene_id: scene.id, item_id: use.item_id, participant_id: member.id,
              position: use.position ?? '', state: use.state ?? '', separate: !!use.separate,
            })}>{t('安排')}</Button>}
          {edit && edit.participant_id === member?.id && edit.item_id === use.item_id &&
            <Space direction="vertical" style={{ display: 'flex' }}>
              <label>{t('本次位置')}<Input value={edit.position} disabled={busy} maxLength={128}
                placeholder={member.position} onChange={e => setEdit({ ...edit, position: e.target.value })} /></label>
              <label>{t('本次状态')}<Input.TextArea value={edit.state} disabled={busy} maxLength={500}
                onChange={e => setEdit({ ...edit, state: e.target.value })} /></label>
              <Checkbox checked={edit.separate} disabled={busy}
                onChange={e => setEdit({ ...edit, separate: e.target.checked })}>{t('单独制作这个参与者')}</Checkbox>
              <Space wrap>
                <Button disabled={busy} onClick={() => setEdit(undefined)}>{t('取消')}</Button>
                <Button disabled={busy} onClick={async () => {
                  if (await arrange({ ...edit, state: edit.state.trim(), position: edit.position.trim() })) setEdit(undefined)
                }}>{t('保存参与安排')}</Button>
              </Space>
            </Space>}
        </div>
      })}
    </div>)}
    <Space wrap style={{ marginBlockEnd: 12 }}>
      <Input aria-label={t('制作对象名称')} placeholder={t('制作对象名称')} value={name} disabled={busy}
        maxLength={128} onChange={e => setName(e.target.value)} />
      <select aria-label={t('适用场次')} value={sceneId} disabled={busy} onChange={e => setSceneId(e.target.value)}>
        {script.scenes.map((scene, n) => <option key={scene.id} value={scene.id}>{sceneLabel(n)}</option>)}
      </select>
      <select aria-label={t('表现方式')} value={mode} disabled={busy} onChange={e => setMode(e.target.value as ManualObject['mode'])}>
        {Object.entries(modes).filter(([key]) => key !== 'mentioned').map(([key, label]) =>
          <option key={key} value={key}>{t(label)}</option>)}
      </select>
      <Button disabled={busy || !name.trim()} onClick={() => void submit()}>{t('添加制作对象')}</Button>
    </Space>
  </section>
}
