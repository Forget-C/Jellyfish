import { usePlanDraft } from './planDraft'
import { Alert, Button, Checkbox, Input, Space } from 'antd'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { StudioChaptersService, type AdoptedScript, type ManualObject, type ParticipantArrangement, type PlanRead, type ProductionObject } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { modes, roles } from './scriptItems'

const isProductionMode = (mode: keyof typeof modes): mode is ManualObject['mode'] => mode !== 'mentioned'
const productionModes = (Object.keys(modes) as Array<keyof typeof modes>).filter(isProductionMode)
const sources = { identity: '故事身份', script: '剧本新增', prop: '道具', location: '场所', manual: '手动添加' }

export function ShootingObjects({ draftKey, reportRisk, chapterId, basisVersion, script, plan, busy, add, arrange }: {
  draftKey: string | null; reportRisk: (risk: boolean) => void
  chapterId: string; basisVersion: string; script: AdoptedScript; plan?: PlanRead
  arrange: (value: ParticipantArrangement) => Promise<boolean>
  busy: boolean; add: (value: ManualObject) => Promise<boolean>
}) {
  const t = useUiText()
  const { restored, persist, failed } = usePlanDraft<{ addition?: ManualObject; edit?: ParticipantArrangement }>(
    draftKey, input => !!input && !!(input.addition || input.edit) &&
      (!input.addition || (typeof input.addition.id === 'string' && typeof input.addition.name === 'string' &&
        productionModes.includes(input.addition.mode) && script.scenes.some(scene => scene.id === input.addition?.scene_id))) &&
      (!input.edit || (typeof input.edit.position === 'string' && typeof input.edit.state === 'string' &&
        (!input.edit.modes || Array.isArray(input.edit.modes)) && script.scenes.some(scene =>
          scene.id === input.edit?.scene_id && scene.participants?.some(p => p.id === input.edit?.participant_id)))))
  const [edit, setEdit] = useState(restored?.edit)
  const [editing, setEditing] = useState(!!restored?.edit)
  const change = (value: ParticipantArrangement) => { setEditing(true); setEdit(value) }
  const [preview, setPreview] = useState<ProductionObject[]>()
  const [error, setError] = useState('')
  const [name, setName] = useState(restored?.addition?.name ?? '')
  const [sceneId, setSceneId] = useState(restored?.addition?.scene_id ?? script.scenes[0].id)
  const [mode, setMode] = useState<ManualObject['mode']>(restored?.addition?.mode ?? 'present')
  const [id, setId] = useState(() => restored?.addition?.id ?? crypto.randomUUID())
  const dirty = !!name || (editing && !!edit)
  useLayoutEffect(() => {
    const addition = name ? { id, name, scene_id: sceneId, mode } : undefined
    persist(dirty ? { addition, edit: editing ? edit : undefined } : undefined)
  }, [dirty, name, id, sceneId, mode, edit, editing, persist])
  useLayoutEffect(() => reportRisk(dirty && (!plan || failed)), [dirty, plan, failed, reportRisk])
  useEffect(() => {
    if (plan) return
    const request = StudioChaptersService.previewProductionObjects({ chapterId, basisVersion })
    void request.then(({ data }) => {
      if (!request.isCancelled) setPreview(data ?? [])
    }).catch(cause => { if (!request.isCancelled) setError(apiErrorMessage(cause)) })
    return () => request.cancel()
  }, [chapterId, basisVersion, plan])
  const edits = useRef(0)
  const submit = async () => {
    const submitted = edits.current
    if (await add({ id, name: name.trim(), scene_id: sceneId, mode })) {
      if (submitted === edits.current) setName('')
      setId(crypto.randomUUID())
    }
  }
  const objects = plan?.production_objects ?? preview
  const sceneLabel = (index: number) => t('第 {{count}} 场', { count: index + 1 })
  return <section aria-label={t('制作对象')}>
    <h4>{t('制作对象')}</h4>
    {dirty && <small role="status">{!plan || failed ? t('制作对象输入无法恢复，请及时保存或复制')
      : t('制作对象输入已暂存到本机，尚未保存')}</small>}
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
        const activeModes: Array<keyof typeof modes> = use.modes ?? detail?.modes ?? []
        const selected = edit?.modes ?? activeModes.filter(isProductionMode)
        const place = [sceneLabel(n), i >= 0 && i + 1,
          member && `#${scene.participants!.indexOf(member) + 1} ${member.name}`].filter(Boolean).join(' · ')
        return <div key={index} style={{ marginBlockEnd: 8, overflowWrap: 'anywhere' }}>
          {[place, stage, use.position || member?.position, use.state, use.separate && t('单独制作'),
          ...detail?.roles?.map(role => t(roles[role])) ?? [], ...activeModes.map(m => t(modes[m])),
          use.medium_id && script.objects?.find(object => object.id === use.medium_id)?.name,
          detail?.roles?.includes('speaker') && item.attributes?.delivery,
          detail?.roles?.includes('speaker') && item.attributes?.performance,
          use.manual_mode && t(modes[use.manual_mode]), item?.text].filter(Boolean).join(' · ')}
          {member && <Button size="small" type="link" aria-label={t('安排{{place}}', { place })}
            disabled={busy || !!edit} onClick={() => { setEditing(false); setEdit({
              scene_id: scene.id, item_id: use.item_id, participant_id: member.id,
              modes: use.modes, separate_medium: !!use.separate_medium,
              position: use.position ?? '', state: use.state ?? '', separate: !!use.separate,
            }) }}>{t('安排')}</Button>}
          {edit && edit.participant_id === member?.id && edit.item_id === use.item_id &&
            <Space direction="vertical" style={{ display: 'flex' }}>
              <label>{t('本次位置')}<Input value={edit.position} maxLength={128}
                placeholder={member.position} onChange={e => change({ ...edit, position: e.target.value })} /></label>
              <label>{t('本次状态')}<Input.TextArea value={edit.state} maxLength={500}
                onChange={e => change({ ...edit, state: e.target.value })} /></label>
              <Space wrap role="group" aria-label={t('表现方式')}>
                {productionModes.map(mode => <Checkbox key={mode} checked={selected.includes(mode)}
                  disabled={busy || (mode === 'media' && !!use.medium_id)}
                  onChange={event => {
                    const next = selected.filter(value => value !== mode &&
                      !(mode === 'present' && value === 'voice') && !(mode === 'voice' && value === 'present'))
                    change({ ...edit, modes: event.target.checked ? [...next, mode] : next })
                  }}>{t(modes[mode])}</Checkbox>)}
              </Space>
              {use.medium_id && <Checkbox checked={edit.separate_medium} disabled={busy}
                onChange={e => change({ ...edit, separate_medium: e.target.checked })}>{t('单独制作媒介物件')}</Checkbox>}
              <Checkbox checked={edit.separate} disabled={busy}
                onChange={e => change({ ...edit, separate: e.target.checked })}>{t('单独制作这个参与者')}</Checkbox>
              <Space wrap>
                <Button disabled={busy} onClick={() => {
                  if (!editing || window.confirm(t('放弃未保存的参与安排？'))) setEdit(undefined)
                }}>{t('取消')}</Button>
                <Button disabled={busy} onClick={async () => {
                  if (await arrange({ ...edit, state: edit.state.trim(), position: edit.position.trim() })) {
                    setEdit(current => current === edit ? undefined : current)
                  }
                }}>{t('保存参与安排')}</Button>
              </Space>
            </Space>}
        </div>
      })}
    </div>)}
    <Space wrap style={{ marginBlockEnd: 12 }}>
      <Input aria-label={t('制作对象名称')} placeholder={t('制作对象名称')} value={name}
        maxLength={128} onChange={e => { edits.current++; setName(e.target.value) }} />
      <select aria-label={t('适用场次')} value={sceneId} disabled={busy} onChange={e => setSceneId(e.target.value)}>
        {script.scenes.map((scene, n) => <option key={scene.id} value={scene.id}>{sceneLabel(n)}</option>)}
      </select>
      <select aria-label={t('表现方式')} value={mode} disabled={busy} onChange={e => setMode(e.target.value as ManualObject['mode'])}>
        {productionModes.map(key =>
          <option key={key} value={key}>{t(modes[key])}</option>)}
      </select>
      <Button disabled={busy || !name.trim()} onClick={() => void submit()}>{t('添加制作对象')}</Button>
    </Space>
  </section>
}
