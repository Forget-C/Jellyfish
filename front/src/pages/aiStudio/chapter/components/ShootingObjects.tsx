import { groupMemberImpact } from './groupMemberImpact'
import { useLocation } from 'react-router-dom'
import { photoLocation } from './photoLocation'
import { LookPhotoPicker } from './LookPhotoPicker'
import { PlanCastPicker, useProjectActors } from './PlanCastPicker'
import { DirectActorPhotoPicker } from './DirectActorPhotoPicker'
import { visualParticipation } from './visualParticipation'
import { SceneCharacterPicker } from './SceneCharacterPicker'
import { confirmPlanDiscard } from './confirmPlanDiscard'
import { FileLibraryImagePicker } from '../../assets/components/FileLibraryImagePicker'
import { buildFileDownloadUrl } from '../../assets/utils'
import { LinkedComparison } from '../../../../components/LinkedComparison'
import { usePlanDraft } from './planDraft'
import { Alert, Button, Checkbox, Input, Modal, Space } from 'antd'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { StudioChaptersService, type LocalCast, type PlanCast, type LookPhotoChoice, type ActorPhotoChoice, type SceneCharacter, type AdoptedScript, type SharedLook, type ManualObject, type ObjectDecision, type ObjectDesign, type ObjectDesignRead, type ParticipantArrangement, type PlanRead, type ProductionObject } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { modes, roles, scriptKinds } from './scriptItems'

const isProductionMode = (mode: keyof typeof modes): mode is ManualObject['mode'] => mode !== 'mentioned'
const productionModes = (Object.keys(modes) as Array<keyof typeof modes>).filter(isProductionMode)
const sources = { identity: '故事身份', script: '剧本新增', prop: '道具', location: '场所', manual: '手动添加' }

export function ShootingObjects({ saveLocalCast, saveCast, saveCharacter, planChanged, projectId, draftKey, reportRisk, chapterId, basisVersion, script, plan, writable, busy, add, decide, saveLook, saveDesign, saveLookPhoto, savePhoto, arrange }: {
  projectId: string; draftKey: string | null; reportRisk: (risk: boolean) => void
  chapterId: string; basisVersion: string; script: AdoptedScript; plan?: PlanRead
  decide: (value: ObjectDecision) => Promise<boolean>
  saveLook: (look: SharedLook) => Promise<boolean>
  saveDesign: (value: ObjectDesign) => Promise<boolean>
  saveLookPhoto: (choice: LookPhotoChoice, revision?: number) => Promise<boolean>
  saveLocalCast: (value: LocalCast) => Promise<boolean>
  saveCast: (value: PlanCast) => Promise<boolean>
  savePhoto: (choice: ActorPhotoChoice) => Promise<boolean>
  planChanged: boolean; saveCharacter: (value: SceneCharacter) => Promise<boolean>
  arrange: (value: ParticipantArrangement) => Promise<boolean>
  writable: boolean; busy: boolean; add: (value: ManualObject) => Promise<boolean>
}) {
  const t = useUiText()
  const { hash } = useLocation()
  const location = useRef<HTMLDivElement>(null)
  useEffect(() => {
    location.current?.scrollIntoView({ block: 'center' })
  }, [hash, plan?.id])
  const { restored, persist, failed } = usePlanDraft<{ look?: SharedLook; design?: ObjectDesign; addition?: ManualObject; edit?: ParticipantArrangement }>(
    draftKey, input => !!input && !!(input.addition || input.edit || input.design || input.look) &&
      (!input.look || [input.look.id, input.look.object_id, input.look.name, input.look.description].every(v => typeof v === 'string')) &&
      (!input.design || ((input.design.reference_note === undefined || typeof input.design.reference_note === 'string') &&
        (input.design.reference_file_id === undefined || input.design.reference_file_id === null || typeof input.design.reference_file_id === 'string') &&
        Array.isArray(input.design.members) && Array.isArray(input.design.purposes) &&
        Array.isArray(input.design.relations) && input.design.relations.every(row =>
          row && relationKeys.every(field => typeof row[field] === 'string')) &&
        script.scenes.some(scene => scene.id === input.design?.scene_id))) &&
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
  const [design, setDesign] = useState(restored?.design)
  const [look, setLook] = useState(restored?.look)
  const dirty = !!look || !!design || !!name || (editing && !!edit)
  useLayoutEffect(() => {
    const addition = name ? { id, name, scene_id: sceneId, mode } : undefined
    persist(dirty ? { look, design, addition, edit: editing ? edit : undefined } : undefined)
  }, [dirty, look, design, name, id, sceneId, mode, edit, editing, persist])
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
      setSceneFilter('')
      setQuery('')
    }
  }
  const [review, setReview] = useState<{ scene: string; id?: string }>()
  useEffect(() => { if (!writable) setReview(undefined) }, [writable])
  const objects = plan?.production_objects ?? preview
  const defaults = useProjectActors(plan?.production_objects?.flatMap(obj =>
    obj.uses.flatMap(use => use.character_id ? [use.character_id] : [])) ?? [])
  const [sceneFilter, setSceneFilter] = useState('')
  const [query, setQuery] = useState('')
  const term = query.trim().toLowerCase()
  const filtering = !!sceneFilter || !!term
  const locked = busy || dirty || !!edit || !!review
  // 筛选仅影响所见位置。编辑用途、引用关系和保存仍使用完整对象。
  const visual = visualParticipation(script)
  const visible = objects?.map(obj => ({
    obj,
    uses: obj.uses.filter(use => {
      if (sceneFilter && use.scene_id !== sceneFilter) return false
      if (!term || obj.name.toLowerCase().includes(term)) return true
      const scene = script.scenes.find(row => row.id === use.scene_id)
      return scene?.participants?.some(p => p.id === use.participant_id && p.name.toLowerCase().includes(term))
    }),
  })).filter(row => row.uses.length)
  const sceneLabel = (index: number) => t('第 {{count}} 场', { count: index + 1 })
  return <section aria-label={t('制作对象')}>
    <h4>{t('制作对象')}</h4>
    <p>{t('可只用文字准备形象和本场差异，无需演员或图片。')}</p>
    <Space wrap>
      <select aria-label={t('按剧本场次筛选')} disabled={locked} value={sceneFilter}
        onChange={event => setSceneFilter(event.target.value)}>
        <option value="">{t('全部场次')}</option>
        {script.scenes.map((scene, n) => <option key={scene.id} value={scene.id}>{sceneLabel(n)}</option>)}
      </select>
      <Input allowClear aria-label={t('按对象或剧本称呼筛选')} placeholder={t('按对象或剧本称呼筛选')}
        disabled={locked} value={query} onChange={event => setQuery(event.target.value)} />
    </Space>
    {filtering && !visible?.length && objects && <p role="status">{t('没有匹配的制作对象')}</p>}
    {dirty && <small role="status">{!plan || failed ? t('制作对象输入无法恢复，请及时保存或复制')
      : t('制作对象输入已暂存到本机，尚未保存')}</small>}
    {!plan && error && <Alert type="error" message={error} />}
    {!objects && !error && t('加载中…')}
    {script.scenes.map((scene, index) => {
      if (!review && (term || (sceneFilter && sceneFilter !== scene.id))) return null
      const pending = objects?.filter(obj => obj.uses.some(use => use.scene_id === scene.id && visual(use) && use.review_reason)
        && !plan?.object_designs?.some(row => row.scene_id === scene.id && row.object_id === obj.id))
      const selected = review?.scene === scene.id && review.id
      const local = objects?.filter(obj => obj.uses.some(use => use.scene_id === scene.id)) ?? []
      if (!pending?.length && !selected) return null
      return <div key={scene.id}>
        {!!pending?.length && <Button disabled={busy || !!review || dirty} onClick={() => setReview({ scene: scene.id })}>
          {sceneLabel(index)} · {t('核对制作取舍')}</Button>}
        {review?.scene === scene.id && <ObjectReview plan={plan} key={review.id ?? ''} single={!!review.id}
          openOne={id => setReview({ scene: scene.id, id })} scene={scene} label={sceneLabel(index)} objects={local}
          rows={selected ? local.filter(obj => obj.id === selected) : pending ?? []}
          designs={plan?.object_designs?.filter(row => row.scene_id === scene.id) ?? []}
          busy={busy} save={decide} close={() => setReview(undefined)} />}
      </div>
    })}
    {objects && visible?.map(({ obj, uses }) => {
      const visualUses = uses.filter(visual)
      const looks = plan?.shared_looks?.filter(row => row.object_id === obj.id) ?? []
      return <div key={obj.id}>
      <strong>{obj.name}</strong> · {obj.source === 'manual' && obj.uses[0]?.item_id
        ? t('模型补充 · 人工选用') : <>{obj.source !== 'manual' && t('系统列入') + ' · '}{t(sources[obj.source])}</>}
      {uses.map((use, index) => {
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
        const designHere = plan?.object_designs?.find(row => row.scene_id === scene.id && row.object_id === obj.id)
        const actual = visual(use) ? looks.find(row => row.id === (use.look_id ?? designHere?.look_id)) : undefined
        const place = [sceneLabel(n), i >= 0 && i + 1,
          member && `#${scene.participants!.indexOf(member) + 1} ${member.name}`].filter(Boolean).join(' · ')
        const located = member && item && hash.startsWith('#photo=') && [use.look_photo, use.actor_photo].some(photo =>
          photo && hash === photoLocation(scene.id, member.id, item.id, photo.file_id,
            'look_image_id' in photo ? photo.look_image_id : photo.image_id))
        return <div key={index} ref={located ? location : undefined} aria-current={located ? 'location' : undefined}
          className={located ? 'outline outline-2 outline-current' : undefined} style={{ marginBlockEnd: 8, overflowWrap: 'anywhere' }}>
          {[place, stage, use.position || member?.position, use.state, use.separate && t('单独制作'),
          ...detail?.roles?.map(role => t(roles[role])) ?? [], ...activeModes.map(m => t(modes[m])),
          use.medium_id && script.objects?.find(object => object.id === use.medium_id)?.name,
          detail?.roles?.includes('speaker') && item.attributes?.delivery,
          detail?.roles?.includes('speaker') && item.attributes?.performance,
          use.manual_mode && t(modes[use.manual_mode]), item?.text,
          actual && t(use.look_id ? '本次形象' : '本场默认形象'), actual?.name, actual?.description, visual(use) && designHere?.variation].filter(Boolean).join(' · ')}
          {actual?.imported_from && <small> · {t('带入来源')} · {actual.imported_from.name} · {actual.imported_from.look_image_id}</small>}
          {plan && member && use.item_id && !visual(use) && !use.look_photo_unavailable && <small> · {t('本次无需图片')}</small>}
          {plan && member && use.item_id && ((use.character_id && visual(use)) || use.look_photo?.borrowed || use.look_photo_unavailable) &&
            <LookPhotoPicker plan={plan} key={JSON.stringify([draftKey, plan.id, obj.id, scene.id, member.id, use.item_id, use.character_id])}
              draftKey={draftKey && draftKey + ':photo:' + JSON.stringify([obj.id, scene.id, member.id, use.item_id, use.character_id])}
              revision={plan.revision} writable={writable} saveLook={saveLook}
              context={{ objectId: obj.id, candidates: looks, positions: id => obj.uses.filter(other => other !== use && visual(other) &&
                (other.look_id ?? plan.object_designs?.find(d => d.object_id === obj.id && d.scene_id === other.scene_id)?.look_id) === id)
                .map(other => {
                  const n = script.scenes.findIndex(s => s.id === other.scene_id)
                  const scene = script.scenes[n]
                  return [sceneLabel(n), scene.items.findIndex(item => item.id === other.item_id) + 1,
                    scene.participants?.find(p => p.id === other.participant_id)?.name].filter(Boolean).join(' · ')
                }) }}
              projectId={projectId} actor={use.character_id ? plan.plan_cast?.[use.character_id] : undefined}
              place={place} use={use} visual={visual(use)} disabled={locked || planChanged} save={saveLookPhoto} />}
          {plan && member && use.item_id && visual(use) && <DirectActorPhotoPicker
            key={JSON.stringify([plan.id, plan.revision, scene.id, member.id, use.item_id])}
            projectId={projectId} place={place} use={use} disabled={locked || planChanged} save={savePhoto} />}
          {plan && member && use.item_id && !visual(use) && use.photo_unavailable &&
            <Button size="small" type="link" disabled={locked || planChanged}
              onClick={() => void savePhoto({ scene_id: scene.id, participant_id: member.id, item_id: item.id, photo: null })}>
              {t('解除原档案照引用')}</Button>}
          {member && <Button size="small" type="link" aria-label={t('安排{{place}}', { place })}
            disabled={busy || !!edit} onClick={() => { setEditing(false); setEdit({
              scene_id: scene.id, item_id: use.item_id, participant_id: member.id,
              look_id: use.look_id, modes: use.modes, separate_medium: !!use.separate_medium,
              position: use.position ?? '', state: use.state ?? '', separate: !!use.separate,
            }) }}>{t('安排')}</Button>}
          {use.from_project_default && <span>{t('沿用项目默认')} · {use.character_name}</span>}
          {plan && member && <SceneCharacterPicker projectId={projectId} place={place} plan={plan}
            use={use} participant={member.id} item={item} save={saveCharacter}
            disabled={busy || planChanged || !!edit || !!review}
            method={designHere?.choice?.method} />}
          {plan && member && use.character_id && <PlanCastPicker defaults={defaults} projectId={projectId} plan={plan}
            use={use} characterId={use.character_id} participant={member.id} save={saveCast}
            saveLocal={saveLocalCast} place={place} text={item?.text}
            disabled={busy || planChanged || !!edit || !!review || !!use.review_reason ||
              !plan.shooting_order.includes(scene.id) || ['exclude', 'defer'].includes(designHere?.choice?.method ?? '')} />}
          {edit && edit.participant_id === member?.id && edit.item_id === use.item_id &&
            <Space direction="vertical" style={{ display: 'flex' }}>
              {!selected.includes('voice') && <LookChoice local looks={looks} busy={busy} value={edit.look_id}
                change={look_id => change({ ...edit, look_id })} />}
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
                <Button disabled={busy} onClick={async () => {
                  if (!editing || await confirmPlanDiscard(t('放弃未保存的参与安排？'))) setEdit(undefined)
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
      {Array.from(new Set(visualUses.map(u => u.scene_id))).map(scene =>
        <div key={scene}>
          <Button size="small" type="link" disabled={busy || !!review || dirty} onClick={() => setReview({ scene, id: obj.id })}
            aria-label={sceneLabel(script.scenes.findIndex(s => s.id === scene)) + ' · ' + obj.name + t('制作取舍')}>
            {t('制作取舍')}</Button>
          <ObjectPurpose projectId={projectId} looks={looks} design={design} setDraft={setDesign} scene={scene} label={sceneLabel(script.scenes.findIndex(s => s.id === scene))}
            items={script.scenes.find(s => s.id === scene)!.items} object={obj} objects={objects}
            designs={plan?.object_designs ?? []} busy={busy || !!review} save={saveDesign} />
        </div>)}
      {!!visualUses.length && <Space wrap>
        <Button size="small" disabled={busy || !!look} aria-label={obj.name + ' · ' + t('新建形象')}
          onClick={() => setLook({ object_id: obj.id, id: crypto.randomUUID(), name: '', description: '' })}>{t('新建形象')}</Button>
        {looks.map(row => <Button key={row.id} size="small" disabled={busy || !!look}
          aria-label={obj.name + ' · ' + t('编辑') + row.name} onClick={() => setLook({ id: row.id, object_id: row.object_id, name: row.name, description: row.description })}>{row.name}</Button>)}
      </Space>}
      {look?.object_id === obj.id && <Space direction="vertical" style={{ display: 'flex' }}>
        <label>{t('形象名称')}<Input value={look.name} disabled={!writable} maxLength={128}
          onChange={e => setLook({ ...look, name: e.target.value })} /></label>
        <label>{t('共同描述')}<Input.TextArea value={look.description} disabled={!writable} maxLength={2000}
          onChange={e => setLook({ ...look, description: e.target.value })} /></label>
        <small>{t('修改会应用到采用这一形象的所有位置')}</small>
        <Space wrap>
          <Button disabled={busy} onClick={() => setLook(undefined)}>{t('取消')}</Button>
          <Button disabled={busy || !look.name.trim() || !look.description.trim()} onClick={async () => {
            if (await saveLook({ ...look, name: look.name.trim(), description: look.description.trim() })) setLook(latest => latest === look ? undefined : latest)
          }}>{t('保存形象')}</Button>
        </Space>
      </Space>}
    </div>})}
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

function LookChoice({ looks, busy, value, change, local }: {
  looks: SharedLook[]; busy: boolean; value?: string | null; change: (id?: string) => void; local?: boolean
}) {
  const t = useUiText()
  if (!looks.length) return null
  return <label>{t(local ? '本次形象' : '本场默认形象')}
    <select disabled={busy} style={{ maxWidth: '100%' }} value={value ?? ''}
      onChange={e => change(e.target.value || undefined)}>
      <option value="">{t(local ? '沿用本场默认形象' : '未选择')}</option>
      {looks.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
    </select></label>
}

const purposes = { subject: '主体', background: '背景', costume: '造型组成', location: '场所', prop: '道具' }

const relations = {
  owner: '物主', giver: '转交者', holder: '当时持有人', user: '使用者', missed: '未接住', receiver: '接收者',
}
const relationKeys = Object.keys(relations) as Array<keyof typeof relations>

export function ReferenceImage({ fileId }: { fileId: string }) {
  const t = useUiText()
  const [failed, setFailed] = useState(false)
  return <div>
    {failed ? <Alert type="warning" message={t('此图暂不可用，相关设计待核实。可保留文字或重新选择。')} />
      : <img width={96} loading="lazy" alt={t('本场设计参考图')} src={buildFileDownloadUrl(fileId)} onError={() => setFailed(true)} />}
    <div>{t('设计参考')} · #{fileId}</div>
  </div>
}

function ObjectPurpose({ projectId, looks, design, setDraft, items, scene, label, object, objects, designs, busy, save }: {
  projectId: string; looks: SharedLook[]
  design?: ObjectDesign; setDraft: (value?: ObjectDesign) => void
  items: AdoptedScript['scenes'][number]['items']
  scene: string; label: string; object: ProductionObject; objects: ProductionObject[]
  designs: ObjectDesignRead[]; busy: boolean; save: (design: ObjectDesign) => Promise<boolean>
}) {
  const t = useUiText()
  const [picking, setPicking] = useState(false)
  const draft = design?.object_id === object.id && design.scene_id === scene ? design : undefined
  const local = designs.filter(row => row.scene_id === scene)
  const current = local.find(row => row.object_id === object.id)
  const parent = local.find(row => row.members.includes(object.id))
  const name = (id: string) => objects.find(obj => obj.id === id)?.name
  const positions = Array.from(new Set(object.uses.filter(use => use.scene_id === scene).map(use => use.item_id ?? null)))
  const caption = (id: string | null) => {
    const index = items.findIndex(item => item.id === id)
    return index < 0 ? label : [label, index + 1, items[index].text].join(' · ')
  }
  const title = label + ' · ' + object.name
  return <div style={{ overflowWrap: 'anywhere' }}>
    <Button type="link" size="small" disabled={busy || !!design} aria-label={title + t('用途')}
      onClick={() => setDraft(current ? {
        scene_id: scene, object_id: object.id, purposes: current.purposes, total: current.total,
        reference_file_id: current.reference_file_id, reference_note: current.reference_note,
        members: current.members, relations: current.relations, look_id: current.look_id, variation: current.variation,
      } : {
        scene_id: scene, object_id: object.id, purposes: [], total: null, members: [], relations: [],
      })}>{label} · {t('用途')}</Button>
    {current?.choice && <div><strong>{[t('人工选择'), t(methods[current.choice.method]),
      current.choice.part_of && name(current.choice.part_of)].filter(Boolean).join(' · ')}</strong></div>}
    {current && [
      current.total && t('共 {{total}} 人，单列 {{count}} 人，其余 {{rest}} 人', {
        total: current.total, count: current.members.length, rest: current.total - current.members.length,
      }),
      ...current.purposes.map(key => t(purposes[key])), ...current.members.map(name),
    ].filter(Boolean).join(' · ')}
    {!draft && current?.reference_file_id && <ReferenceImage key={current.reference_file_id} fileId={current.reference_file_id} />}
    {current?.reference_note && <div>{t('参考用途与待核实项')} · {current.reference_note}</div>}
    {current?.relations.map(row => <div key={row.item_id}>
      {caption(row.item_id)} · {relationKeys.filter(key => row[key]).map(key => t(relations[key]) + ' · ' + row[key]).join(' · ')}
    </div>)}
    {parent && t('所属群体') + ' · ' + name(parent.object_id)}
    {draft && <Space direction="vertical" style={{ display: 'flex' }}>
      <LookChoice looks={looks} busy={busy} value={draft.look_id}
        change={look_id => setDraft({ ...draft, look_id })} />
      <label>{t('本场差异')}<Input.TextArea disabled={busy} maxLength={500} value={draft.variation ?? ''}
        onChange={e => setDraft({ ...draft, variation: e.target.value })} /></label>
      <label>{t('参考用途与待核实项')}<Input.TextArea disabled={busy} maxLength={1000} value={draft.reference_note ?? ''}
        placeholder={t('可先写体态、所需视角和待核实的遮挡或反射')}
        onChange={e => setDraft({ ...draft, reference_note: e.target.value })} /></label>
      <small>{t('可仅用文字设计。未读图片和图外布局保持未知。选图仅供本场设计，不会发送给模型。')}</small>
      {draft.reference_file_id && <ReferenceImage key={draft.reference_file_id} fileId={draft.reference_file_id} />}
      <Space wrap>
        <Button disabled={busy} onClick={() => setPicking(true)}>{t('选择项目参考图')}</Button>
        {draft.reference_file_id && <Button disabled={busy} onClick={() => setDraft({ ...draft, reference_file_id: null })}>
          {t('解除本处参考图')}</Button>}
      </Space>
      {picking && <Modal open title={title + ' · ' + t('选择项目参考图')} footer={null} onCancel={() => setPicking(false)}>
        <FileLibraryImagePicker projectId={projectId} canvas currentScopeOnly disabled={busy} selectedId={draft.reference_file_id}
          onSelect={reference_file_id => { setDraft({ ...draft, reference_file_id }); setPicking(false) }} />
      </Modal>}
      <Checkbox.Group disabled={busy} value={draft.purposes}
        options={Object.entries(purposes).map(([value, text]) => ({ value, label: t(text) }))}
        onChange={values => setDraft({ ...draft, purposes: values as ObjectDesign['purposes'] })} />
      {!parent && <label>{t('群体总人数')}<Input type="number" min={1} disabled={busy} value={draft.total ?? ''}
        onChange={event => setDraft({ ...draft, total: event.target.value ? Number(event.target.value) : null })} /></label>}
      {(draft.total || draft.members.length) ? <Checkbox.Group disabled={busy} value={draft.members}
        options={objects.filter(obj => obj.id !== object.id && obj.uses.some(use => use.scene_id === scene) &&
          !local.some(row => (row.total && row.object_id === obj.id) ||
            (row.object_id !== object.id && row.members.includes(obj.id))))
          .map(obj => ({ value: obj.id, label: t('单列成员') + ' · ' + obj.name }))}
        onChange={members => setDraft({ ...draft, members })} /> : null}
      {(draft.purposes.includes('prop') || draft.relations.length > 0) && positions.map(item_id => {
        const row = draft.relations.find(entry => entry.item_id === item_id) ?? {
          item_id, owner: '', giver: '', holder: '', user: '', missed: '', receiver: '',
        }
        return <div key={item_id ?? ''}>
          <div>{caption(item_id)}</div>
          <Space wrap>
            {relationKeys.map(key => <label key={key}>{t(relations[key])}
              <Input disabled={busy} maxLength={128} value={row[key]} onChange={event => {
                const next = { ...row, [key]: event.target.value }
                const remaining = draft.relations.filter(entry => entry.item_id !== item_id)
                if (relationKeys.some(field => next[field])) remaining.push(next)
                setDraft({ ...draft, relations: remaining })
              }} />
            </label>)}
          </Space>
        </div>
      })}
      <Space wrap>
        <Button disabled={busy} onClick={() => setDraft(undefined)}>{t('取消')}</Button>
        <Button disabled={busy} onClick={async () => {
          const rows = draft.relations.map(row => {
            const clean = { ...row }
            for (const key of relationKeys) clean[key] = row[key].trim()
            return clean
          }).filter(row => relationKeys.some(key => row[key]))
          if (await save({ ...draft, relations: rows, reference_note: draft.reference_note?.trim() ?? '', look_id: draft.look_id, variation: draft.variation?.trim() || undefined })) setDraft(undefined)
        }}>{t('保存用途')}</Button>
      </Space>
    </Space>}
  </div>
}

const methods = {
  independent: '独立制作', background: '作为背景', part: '其他对象的一部分', combined: '不独立制作',
  exclude: '本方案不出镜', other: '其他方式', defer: '暂缓',
}

function ObjectReview({ plan, single, openOne, scene, label, objects, rows, designs, busy, save, close }: {
  plan?: PlanRead
  single: boolean; openOne: (id: string) => void
  scene: AdoptedScript['scenes'][number]; label: string; objects: ProductionObject[]; rows: ProductionObject[]
  designs: ObjectDesignRead[]; busy: boolean; save: (decision: ObjectDecision) => Promise<boolean>; close: () => void
}) {
  const t = useUiText()
  const [method, setMethod] = useState<keyof typeof methods>('independent')
  const [parent, setParent] = useState('')
  const [failed, setFailed] = useState(false)
  const targets = objects.filter(obj => !rows.includes(obj) &&
    !designs.some(row => row.object_id === obj.id && row.choice?.method === 'part'))
  return <Modal open title={label + ' · ' + t('本场制作取舍')} footer={null} width={660}
    onCancel={busy ? undefined : close} closable={!busy} maskClosable={false}>
    <section aria-label={t('本场制作取舍')}>
      <Space wrap>
        <label>{t('本次取舍')}<select disabled={busy} value={method}
          onChange={e => setMethod(e.target.value as keyof typeof methods)}>
          {Object.entries(methods).map(([key, value]) => <option key={key} value={key}>{t(value)}</option>)}
        </select></label>
        {method === 'part' && <label>{t('所属对象')}<select value={parent} disabled={busy} onChange={e => setParent(e.target.value)}>
          <option value="">{t('请选择')}</option>
          {targets.map(obj => <option key={obj.id} value={obj.id}>{obj.name}</option>)}
        </select></label>}
        <Button disabled={busy} onClick={close}>{t('退出核对')}</Button>
      </Space>
      <LinkedComparison key={JSON.stringify([method, parent])} processing={busy || (method === 'part' && !parent)}
        labels={{ before: t('当前安排'), after: t('本次取舍'), keep: t('保留'), accept: t('选用此方式'),
          filter: t('筛选制作对象'), pending: t('待核对'), custom: t('自定义'), submit: t('保存制作取舍'), change: t('制作取舍') }}
        batch={single ? undefined : {
          scope: t('本场可批量处理'), excluded: t('筛选外或须单独核对'), preview: t('预览批量取舍'),
          cancel: t('取消试选'), submit: t('确认批量取舍'),
        }}
        feedback={failed ? t('保存失败') : undefined}
        deferLabel={t('取消选择')}
        groups={rows.map(obj => {
          const design = designs.find(row => row.object_id === obj.id)
          const uses = obj.uses.filter(use => use.scene_id === scene.id)
          const reason = uses.find(use => use.review_reason)?.review_reason
          const subject = [obj.name, !design && reason && t(reason === 'appearance' ? '形象待定' : '独立制作待定')].filter(Boolean).join(' · ')
          const note = scene.items.flatMap((item, index) => {
            const affected = uses.filter(use => use.item_id === item.id)
            return affected.length ? [[label, index + 1, t(scriptKinds[item.kind]), item.text,
              ...affected.flatMap(use => [scene.participants?.find(p => p.id === use.participant_id)?.name,
                use.position, use.state, ...use.modes?.map(mode => t(modes[mode])) ?? []]),
            ].filter(Boolean).join(' · ')] : []
          })
          const group = designs.find(row => row.members.includes(obj.id))
          if (group) note.push(t('所属群体') + ' · ' + objects.find(entry => entry.id === group.object_id)?.name)
          if (group && plan) {
            note.push(t('群体总人数') + ' · ' + group.total, ...groupMemberImpact(plan, scene, uses, design))
          }
          if (design?.total) note.push(t('群体总人数') + ' · ' + design.total)
          if (design?.relations.length) note.push(t('已有道具关系'))
          if (design?.purposes.length) note.push([t('已有用途'), ...design.purposes.map(key => t(purposes[key]))].join(' · '))
          if (method === 'exclude') note.push(t('本场不再安排此对象出镜，请另行处理相关动作和对白。原有用途保留备查。'))
          const separate = !single && reason === 'appearance'
          return { id: obj.id, batch: !single && !separate,
            blocked: separate ? t('须单独核对') : undefined,
            manual: separate ? { label: t('单独核对'), open: () => openOne(obj.id) } : undefined,
            allowed: ['after'], note: note.join(' / '), items: [{
            id: obj.id, subject, before: design?.choice ? t(methods[design.choice.method]) : t(sources[obj.source]),
            after: [t(methods[method]), method === 'part' && targets.find(target => target.id === parent)?.name].filter(Boolean).join(' · '),
          }] }
        })}
        onSubmit={async ({ targets: object_ids }) => {
          setFailed(false)
          const choice = { method, part_of: method === 'part' ? parent : null }
          if (await save({ scene_id: scene.id, object_ids, choice })) close()
          else setFailed(true)
        }} />
    </section>
  </Modal>
}
