import { useDialogTrigger } from '../../hooks/useDialogTrigger'
import { Alert, Button, Image, Input, Modal, Pagination, Radio, Space, Spin, Tag } from 'antd'
import { useEffect, useState } from 'react'
import { StudioEntitiesService, type LocalCast, type LocalCastRead, type PlanActor, type PlanCast, type PlanRead, type ProductionUse } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { LibraryImportDrawer } from '../../assets/components/ResourceCreateButton'
import { ActorProfile, type Actor } from '../../assets/components/DefaultActor'
import { ResourceCardMetadata, resourceSources } from '../../assets/components/ResourceCardMetadata'
import { resolveAssetUrl } from '../../assets/utils'

import { LocalCastRole } from './LocalCastRole'

async function readDefault(characterId: string) {
  const get = StudioEntitiesService.getEntityApiV1StudioEntitiesEntityTypeEntityIdGet
  const { data } = await get({ entityType: 'character', entityId: characterId })
  if (!data) throw new Error('Missing character')
  if (!data.default_actor_id) return null
  const actor = (await get({ entityType: 'actor', entityId: data.default_actor_id })).data
  if (!actor) throw new Error('Missing actor')
  return { name: actor.name, id: actor.id } as PlanActor
}

// 同一方案中多处出镜共享列表读数。打开弹窗时重新核实，提交仍以这次核实为准。
export function useProjectActors(characterIds: string[]) {
  const [actors, setActors] = useState<Record<string, PlanActor | null | undefined>>({})
  const ids = JSON.stringify([...new Set(characterIds)].sort())
  useEffect(() => {
    let active = true
    setActors({})
    for (const id of JSON.parse(ids) as string[]) {
      void readDefault(id).then(actor => {
        if (active) setActors(prev => ({ ...prev, [id]: actor }))
      }).catch(() => { /* 读取失败时保留待核对状态，打开选角可重试。 */ })
    }
    return () => { active = false }
  }, [ids])
  return { actors, setActors }
}

type Props = {
  defaults: ReturnType<typeof useProjectActors>
  place: string; text?: string; saveLocal: (value: LocalCast) => Promise<boolean>
  projectId: string; plan: PlanRead; use: ProductionUse; characterId: string; participant: string
  disabled: boolean; save: (value: PlanCast) => Promise<boolean>
}

const label = (actor: PlanActor) => actor.name + ' · ' + actor.id

function planLabel(t: ReturnType<typeof useUiText>, actor?: PlanActor) {
  if (!actor) return t('未选角')
  return actor.unavailable ? t('选角失效，请重新选择') + ' · ' + label(actor) : label(actor)
}

function castLabel(t: ReturnType<typeof useUiText>, row: LocalCastRead) {
  const actor = row.actor_id ? row.actor_name + ' · ' + row.actor_id : t('暂不选角')
  const reason = row.status === 'review' ? t('待核对') : row.status === 'unavailable' ? t('选角失效') : ''
  return [reason, row.character_name, actor].filter(Boolean).join(' · ')
}

export function PlanCastPicker(props: Props) {
  const t = useUiText()
  const [open, setOpen] = useState<'plan' | 'local'>()
  const planTrigger = useDialogTrigger(open === 'plan')
  const localTrigger = useDialogTrigger(open === 'local')
  const current = props.plan.plan_cast?.[props.characterId]
  const usual = props.defaults.actors[props.characterId]
  return <>
    <span>{t('项目默认演员')} · {usual === undefined ? t('待核对') : usual ? label(usual) : t('未选角')}</span>
    <span className="ms-2">{t('本方案演员')} · {planLabel(t, current)}</span>
    <Button type="link" size="small" disabled={props.disabled} ref={planTrigger} onClick={() => setOpen('plan')}>{t('方案选角')}</Button>
    {props.use.scene_cast && <span>{t('本场选角')} · {castLabel(t, props.use.scene_cast)}</span>}
    {props.use.action_cast && <span>{t('本次动作选角')} · {castLabel(t, props.use.action_cast)}</span>}
    <Button type="link" size="small" disabled={props.disabled} ref={localTrigger} onClick={() => setOpen('local')}>{t('本场与动作选角')}</Button>
    {open && <CastDialog {...props} local={open === 'local'} close={() => setOpen(undefined)} />}
  </>
}

function CastDialog({ defaults: { setActors }, local, saveLocal, place, text, projectId, plan, use, characterId, participant, save, disabled, close }: Props & { local: boolean; close: () => void }) {
  const t = useUiText()
  const [scope, setScope] = useState<LocalCast['scope']>('scene')
  const [role, setRole] = useState<PlanActor>()
  const [inherit, setInherit] = useState(false)
  const planActor = plan.plan_cast?.[characterId]
  const decision = scope === 'scene' ? use.scene_cast : use.action_cast
  const current = local ? decision?.actor_id ? { id: decision.actor_id } : undefined : planActor
  const fallback = scope === 'action' && use.scene_cast ? castLabel(t, use.scene_cast) :
    [use.character_name, planLabel(t, planActor)].join(' · ')
  const base = { id: characterId, name: use.character_name ?? '' }
  const target = scope === 'action' ? role ?? (decision ? { id: decision.character_id, name: decision.character_name } : base) : base
  const [usual, setUsual] = useState<PlanActor | null>()
  const [query, setQuery] = useState('')
  const [source, setSource] = useState<keyof typeof resourceSources | ''>('')
  const [page, setPage] = useState(1)
  const [choices, setChoices] = useState<Actor[]>()
  const [total, setTotal] = useState(0)
  const [profile, setProfile] = useState<Actor>()
  const [selected, setSelected] = useState<Actor | null>()
  const [error, setError] = useState('')
  const [importing, setImporting] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let active = true
    void readDefault(characterId).then(actor => {
      if (!active) return
      setUsual(actor)
      setActors(prev => ({ ...prev, [characterId]: actor }))
    }).catch(reason => { if (active) setError(apiErrorMessage(reason)) })
    return () => { active = false }
  }, [characterId, setActors])

  useEffect(() => {
    setInherit(false)
    setChoices(undefined)
    setSelected(undefined)
    const request = StudioEntitiesService.listEntitiesApiV1StudioEntitiesEntityTypeGet({
      entityType: 'actor', projectId, q: query, source: source ? [source] : undefined,
      page, pageSize: 8, order: 'created_at', isDesc: true,
    })
    request.then(({ data }) => {
      if (request.isCancelled) return
      setChoices(data?.items as Actor[] ?? [])
      setTotal(data?.pagination.total ?? 0)
    }).catch(reason => { if (!request.isCancelled) setError(apiErrorMessage(reason)) })
    return () => request.cancel()
  }, [projectId, query, page, source])

  const locked = disabled || saving || usual === undefined ||
    (!inherit && (selected === undefined || (!local && current?.id === selected?.id)))
  const assign = (id: string | null) => save({
    character_id: characterId, scene_id: use.scene_id, participant_id: participant, item_id: use.item_id,
    actor_id: id, expected_actor_id: current?.id ?? null, expected_default_actor_id: usual?.id ?? null,
  })
  const submit = async () => {
    if (locked) return
    setSaving(true)
    try {
      const ok = local ? await saveLocal({
        scope, inherit, scene_id: use.scene_id, participant_id: participant, item_id: use.item_id,
        actor_id: inherit ? null : selected?.id ?? null, character_id: inherit ? characterId : target.id,
      }) : await assign(selected?.id ?? null)
      if (ok) close()
      else setError(t('保存失败，请重新打开核对选角。'))
    } finally { setSaving(false) }
  }
  const dismiss = () => {
    if (profile) setProfile(undefined)
    else if (!saving) close()
  }
  if (importing) return <LibraryImportDrawer kind="actor" projectId={projectId} onClose={close}
    casting={{ plan: plan.name, character: use.character_name ?? '', current: planLabel(t, planActor) }}
    onCreated={async id => {
      if (!await assign(id)) throw new Error(t('保存失败，请重新打开核对选角。'))
    }} />
  return <Modal open centered title={t(local ? '本场与动作选角' : '选择本项目演员')} onCancel={dismiss}
    modalRender={node => <div onKeyDown={event => {
      // 档案刚打开时焦点仍可能在选择器。图片预览有自己的键盘处理。
      if (event.key !== 'Escape' || event.nativeEvent.isComposing ||
        !(event.target instanceof Element && event.target.closest('.ant-modal-wrap'))) return
      event.stopPropagation()
      dismiss()
    }}>{node}</div>}
    styles={{ body: { maxHeight: '65dvh', overflowY: 'auto', overflowWrap: 'anywhere' } }}
    onOk={submit} confirmLoading={saving} okButtonProps={{ disabled: locked }}
    okText={t(local ? '确认局部选角' : selected === null ? '确认解除选角' : '确认方案选角')}>
    <Space direction="vertical" className="w-full">
      <strong>{plan.name} · {use.character_name}</strong>
      <div>{t('项目默认演员')} · {usual === undefined ? <Spin size="small" /> : usual ? label(usual) : t('未选角')}</div>
      <div>{t('本方案演员')} · {planLabel(t, planActor)}</div>
      {local ? <>
        <div>{place} · {text}</div>
        <Radio.Group value={scope} disabled={saving} onChange={e => {
          setScope(e.target.value); setSelected(undefined); setInherit(false)
        }}>
          <Radio value="scene">{t('本场选角')}</Radio>
          {use.item_id && <Radio value="action">{t('本次动作选角')}</Radio>}
        </Radio.Group>
        <div>{t('当前选角')} · {decision ? castLabel(t, decision) : fallback}</div>
        <div>{t('仅影响所选范围。动作指定优先，保留已有定妆照、选图和任务。')}</div>
        {scope === 'action' && <LocalCastRole projectId={projectId} disabled={saving} value={target}
          change={value => { setRole(value); setSelected(undefined); setInherit(false) }} />}
        {decision && <Button disabled={saving} onClick={() => { setInherit(true); setSelected(undefined) }}>
          {t('撤销本层指定')}</Button>}
        {inherit && <div role="status">{t('撤销后沿用')} · {fallback}</div>}
      </> : <div>{t('应用于本方案该角色未局部指定的出镜。保留项目默认、其他方案、已有定妆照和任务。')}</div>}
      {!local && <Button disabled={disabled || saving || usual === undefined} onClick={() => setImporting(true)}>{t('从资产库导入演员')}</Button>}
      <Input placeholder={t('搜索演员')} allowClear disabled={saving} value={query}
        onChange={e => { setQuery(e.target.value); setPage(1) }} />
      <select aria-label={t('全部来源')} className="w-full rounded border border-solid border-gray-300 bg-transparent p-1"
        value={source} disabled={saving} onChange={e => { setSource(e.target.value as typeof source); setPage(1) }}>
        <option value="">{t('全部来源')}</option>
        {Object.entries(resourceSources).map(([key, text]) => <option key={key} value={key}>{t(text)}</option>)}
      </select>
      {error && <Alert type="error" message={error} />}
      {!choices ? !error && <Spin /> : <Radio.Group className="w-full" style={{ fontSize: 14 }} disabled={saving}
        value={selected === null ? null : selected?.id} onChange={e => { setInherit(false); setSelected(choices.find(row => row.id === e.target.value) ?? null) }}>
        <Space direction="vertical" className="w-full">
          {choices.map(actor => <div key={actor.id} className="flex flex-wrap items-center gap-2">
            {actor.thumbnail && <Image src={resolveAssetUrl(actor.thumbnail)} alt={actor.name} width={48} height={48} style={{ objectFit: 'contain' }} />}
            <div className="min-w-0 flex-1">
              <Radio value={actor.id} className="break-all">{label(actor)}</Radio>
              {actor.id === current?.id && <Tag>{t('当前选角')}</Tag>}
              <ResourceCardMetadata asset={actor} />
            </div>
            <Button disabled={saving} onClick={() => setProfile(actor)}>{t('查看档案')}</Button>
          </div>)}
          {!choices.length && t('没有可选演员')}
          {(local || current) && <Radio value={null}>{t(local ? '暂不选角' : '解除选角')}</Radio>}
        </Space>
      </Radio.Group>}
      <Pagination hideOnSinglePage size="small" current={page} pageSize={8} showSizeChanger={false} total={total}
        disabled={saving} onChange={setPage} />
      {selected !== undefined && <div role="status">{selected ? label(selected) : t(local ? '暂不选角' : '解除后本方案暂不选角。')}</div>}
    </Space>
    {profile && <ActorProfile actor={profile} onClose={() => setProfile(undefined)} />}
  </Modal>
}
