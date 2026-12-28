import { LookTasks } from '../../assets/components/LookTasks'
import { TaskResultDialog } from '../../components/TaskResultDialog'
import { useDialogTrigger } from '../../hooks/useDialogTrigger'
import { LookPhotoBasis } from './LookPhotoBasis'
import { SelectiveLookUpdate } from './SelectiveLookUpdate'
import { BorrowPicker, type BorrowDraft } from '../../assets/components/BorrowLook'
import { SceneLookDerivation } from './SceneLookDerivation'
import { LookSource } from '../../assets/components/LookSource'
import { BringPlanLook, type LookContext } from './BringPlanLook'
import { Alert, Button, Image, Input, Modal, Radio, Space, Spin, Tag } from 'antd'
import { useLossWarning, usePlanDraft } from './planDraft'
import { confirmPlanDiscard } from './confirmPlanDiscard'
import { useRef, useState } from 'react'
import { ApiError, StudioCharacterLooksService, type CharacterLookRead, type LookPhotoChoice, type PlanActor, type PlanRead, type SharedLook, type ProductionUse } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { SceneLookGeneration } from './SceneLookGeneration'
import { SceneExistingLook } from './SceneExistingLook'
import { SceneLookEditor, SceneLookUpload } from './SceneLookEditor'
import { LookPerformers } from '../../assets/components/LookPerformers'
import { angleLabels } from '../../assets/components/ResourceReferencePage'
import { buildFileDownloadUrl } from '../../assets/utils'

function revealError(element: HTMLDivElement | null) {
  element?.focus({ preventScroll: true })
  element?.scrollIntoView({ block: 'nearest' })
}

type PhotoDraft = {
  revision: number
  selected?: string
  file?: string
  purpose: string
  order: string
  bring?: LookPhotoChoice['bring']
}

function validDraft(input: PhotoDraft) {
  const b = input?.bring
  return Number.isInteger(input?.revision) && typeof input.purpose === 'string' && typeof input.order === 'string' &&
    [input.selected, input.file].every(v => v === undefined || typeof v === 'string') &&
    (!b || (typeof b.create === 'boolean' && [b.name, b.description, b.id, b.object_id, b.source_name].every(v => typeof v === 'string')))
}

/** 仅显式勾选的成员参与保存，推荐信息只供浏览。 */
export function LookPhotoPicker({ plan, draftKey, revision, writable, saveLook, context, projectId, actor, place, use, visual, disabled, save }: {
  plan: PlanRead; draftKey: string | null; revision: number; writable: boolean
  saveLook: (look: SharedLook) => Promise<boolean>
  context: LookContext; projectId: string; actor?: PlanActor
  place: string; use: ProductionUse; visual: boolean; disabled: boolean
  save: (choice: LookPhotoChoice, revision?: number) => Promise<boolean>
}) {
  const t = useUiText()
  const [loan, setLoan] = useState<BorrowDraft>()
  const [basis, setBasis] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  const basisTrigger = useDialogTrigger(basis)
  const reviewTrigger = useDialogTrigger(reviewing)
  const [deriving, setDeriving] = useState(false)
  const [savingLook, setSavingLook] = useState(false)
  const { restored, failed, persist } = usePlanDraft<PhotoDraft>(draftKey, validDraft)
  const [draft, setDraft] = useState(restored)
  const [open, setOpen] = useState(false)
  const request = useRef(0)
  const [restricted, setRestricted] = useState(false)
  const [looks, setLooks] = useState<CharacterLookRead[]>()
  const [history, setHistory] = useState<string>()
  const [taskId, setTaskId] = useState<string>()
  const [saving, setSaving] = useState(false)
  const [pending, setPending] = useState(!!restored)
  const latest = useRef(draft)
  useLossWarning(open && pending && failed)
  const { selected, purpose = '', order = '1', bring } = draft ?? {}
  const editable = writable && (!disabled || saving)
  const update = (value: PhotoDraft | undefined, protect: boolean) => {
    latest.current = value
    setDraft(value)
    setPending(protect)
    persist(protect ? value : undefined)
  }
  const edit = (patch: Partial<PhotoDraft>, protect = true) => {
    const next = { revision, purpose, order, ...draft, ...patch }
    const unchanged = next.purpose === (use.look_photo?.purpose ?? '') && next.order === String(use.look_photo?.order ?? 1) &&
      next.selected === use.look_photo?.look_image_id && next.bring === undefined
    update(next, saving || (!unchanged && (protect || pending)))
  }
  const validOrder = Number.isInteger(Number(order)) && Number(order) >= 1 && Number(order) <= 2147483647
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const onSaved = (look: CharacterLookRead) => {
    setLooks(rows => [look, ...(rows ?? []).filter(row => row.id !== look.id)])
    setSaved(look.name)
  }
  const current = use.look_photo
  const characterId = use.character_id
  const image = looks?.flatMap(row => row.images).find(row => row.id === selected)
  const names = new Set<string>()
  const duplicates = new Set<string>()
  for (const look of looks ?? []) {
    if (names.has(look.name)) duplicates.add(look.name)
    names.add(look.name)
  }
  const multiple = looks && looks.reduce((count, row) => count + row.images.length, 0) > 1
  const local = use.action_cast ?? use.scene_cast
  const cast = local
    ? local.status === 'valid' && local.actor_id ? { id: local.actor_id, name: local.actor_name ?? '' } : undefined
    : actor
  const source = looks?.find(row => row.id === image?.look_id)
  const retained = use.look_retained && current && image?.id === current.look_image_id &&
    image.file_id === current.file_id && image.actual_actor?.id === use.look_actor?.id
  const retain = !retained && cast && image?.actual_actor && cast.id !== image.actual_actor.id
    ? { actual_actor_id: image.actual_actor.id, cast_actor_id: cast.id } : undefined
  const incomplete = bring === null || (bring && (!bring.name.trim() || !bring.description.trim() ||
    bring.name.length > 128 || bring.description.length > 2000))
  const title = t('选用定妆照') + ' · ' + place
  const browse = () => {
    if (!pending) {
      const initial = { revision, purpose: current?.purpose ?? '', order: String(current?.order ?? 1),
        selected: current?.look_image_id, file: current?.file_id }
      latest.current = initial
      setDraft(initial)
    }
    setOpen(true)
    setHistory(undefined)
    void refresh()
  }
  const refresh = async () => {
    const ticket = ++request.current
    setError('')
    setSaved('')
    setLooks(undefined)
    if (!characterId || !visual) return
    try {
      const { data } = await StudioCharacterLooksService.listCharacterLooks({ characterId, includePending: true })
      if (ticket !== request.current) return
      setRestricted(false)
      setLooks(data?.filter(row => row.character_id === characterId) ?? [])
    } catch (cause) {
      if (ticket !== request.current) return
      const denied = cause instanceof ApiError && [401, 403, 404].includes(cause.status)
      setRestricted(denied)
      setError(t(denied ? '无权查看或套别已移除' : '定妆照无法核实，请重新选择'))
    }
  }
  const close = async () => {
    if (savingLook || (loan && saving)) return
    if (loan) {
      setLoan(undefined)
      return
    }
    if (deriving) {
      setDeriving(false)
      return
    }
    if (saving || (pending && !await confirmPlanDiscard(t('放弃未保存的选图和文字？项目定妆照不受影响。')))) return
    if (pending) update(undefined, false)
    setOpen(false)
  }
  const previous = context.candidates.find(row => row.id === bring?.id)
  const continued = bring?.create && previous
  const stale = pending && draft?.revision !== revision && !saving
  const mismatch = !!(draft?.file && image?.file_id !== draft.file && !(current?.borrowed && selected === current.look_image_id))
  const blocked = !image || disabled || saving || stale || !!incomplete || mismatch
  // 回执只结清提交时的快照。续写已创建的形象时走已有的共享文字编辑入口。
  const submit = async (photo: LookPhotoChoice['photo'], noLookPhoto = false) => {
    if (!use.participant_id || !use.item_id || !draft) return
    setSaving(true)
    setError('')
    if (photo && !loan) update(draft, true)
    const ok = await save({ scene_id: use.scene_id, participant_id: use.participant_id, item_id: use.item_id,
      photo, no_look_photo: noLookPhoto || undefined, retain: photo && !loan ? retain : undefined, bring: photo && !loan ? bring : undefined })
    setSaving(false)
    if (!ok) {
      setError(loan ? t('定妆照无法核实，请重新选择') : photo ? t('项目定妆照已保存，本次出镜选用未确认。请重开方案，核对原位置和图片。若尚未选用，只需重新选图保存。')
        : t('保存未确认，请核对正式稿'))
    } else if (latest.current === draft) {
      setLoan(undefined)
      update(undefined, false)
      setOpen(false)
    } else if (latest.current) {
      const next = latest.current
      const same = bring && next.bring?.id === bring.id && bring.name === next.bring.name && bring.description === next.bring.description
      update({ ...next, revision: revision + 1, bring: same ? undefined : next.bring }, true)
    }
  }
  const continueLook = async () => {
    if (!bring || !draft) return
    setSaving(true)
    const { id, object_id, name, description } = bring
    setError('')
    const ok = await saveLook({ id, object_id, name: name.trim(), description: description.trim() })
    setSaving(false)
    if (!ok) setError(t('保存未确认，请核对正式稿'))
    else if (latest.current) update({ ...latest.current, revision: revision + 1,
      bring: latest.current.bring === bring ? undefined : latest.current.bring }, true)
  }
  return <>
    {current && !restricted && <Space wrap>
      <Image width={48} alt={use.look_photo_name ?? ''} src={buildFileDownloadUrl(current.file_id)} />
      {current.borrowed && <span className="break-all">{t('借图')} · {current.character_id} · {current.look_image_id}</span>}
      {use.look_photo_name} · {current.purpose} · {t('参考顺序')} {current.order}
      {use.look_actor ? t('实际演员 · {{name}}', { name: use.look_actor.name }) : t('实际演员未记录')}
      {cast && use.look_actor && cast.id !== use.look_actor.id &&
        <Tag color={use.look_retained ? 'default' : 'warning'}>{t(use.look_retained ? '已保留此图' : '选角差异')}</Tag>}
    </Space>}
    {use.no_look_photo && <Tag>{t('已明确不用定妆照')}</Tag>}
    {use.look_photo_unavailable && <span>{t(visual ? '定妆照无法核实，请重新选择' : '本次无需图片，原定妆照用途不符')}</span>}
    <Button type="link" size="small" disabled={disabled} aria-label={title} onClick={browse}>{t('选用定妆照')}</Button>
    {pending && !open && <Tag>{t('有未保存的选图或文字')}</Tag>}
    {reviewing && source && image && <SelectiveLookUpdate plan={plan} objectId={context.objectId}
      source={source} image={image} disabled={disabled} close={() => setReviewing(false)}
      save={async (choice, reviewedRevision) => {
        const ok = await save(choice, reviewedRevision)
        if (ok) {
          setReviewing(false)
          update(undefined, false)
          setOpen(false)
        }
        return ok
      }} />}
    <Modal open={open} destroyOnHidden centered title={title} onCancel={() => void close()}
      styles={{ body: deriving ? {} : { maxHeight: retain ? 'min(50dvh, max(8rem, 100dvh - 26rem))' : '60dvh', overflowY: 'auto', scrollbarGutter: 'stable' } }}
      footer={loan ? <Space wrap>
        <Button className="min-h-9" disabled={saving} onClick={() => setLoan(undefined)}>{t('取消借图')}</Button>
        <Button className="min-h-9" type="primary" loading={saving} disabled={disabled || !loan.choice || !loan.purpose.trim()}
          onClick={() => {
            const choice = loan.choice
            if (choice) void submit({ borrowed: true, character_id: choice.source_character_id,
              look_id: choice.look_id, look_image_id: choice.image_id, file_id: choice.file_id,
              purpose: loan.purpose.trim(), order: 1 })
          }}>{t('保存到本次出镜')}</Button>
      </Space> : deriving ? null : <>
        {retain && source && cast && <Alert type="warning" className="mb-2 text-left"
          message={t('选角差异')} description={<div className="break-all">
            <div>{t('定妆时')} · {image?.actual_actor?.name} · {retain.actual_actor_id}</div>
            <div>{t('本次出镜演员')} · {cast.name} · {cast.id}</div>
            <Space wrap>
              <Button disabled={disabled} onClick={() => { edit({ selected: undefined, file: undefined, bring: undefined }, false) }}>{t('重新选图')}</Button>
              <SceneLookGeneration projectId={projectId} look={source} actor={cast} remake
                disabled={disabled} refresh={refresh} />
            </Space>
          </div>} />}
        <Space wrap>
        <Button className="min-h-9" disabled={saving} onClick={() => void close()}>{t('取消')}</Button>
        {source && image && <Button disabled={blocked || pending || savingLook || !!bring}
          ref={reviewTrigger} onClick={() => setReviewing(true)}>{t('跨场统一更新')}</Button>}
        {!current && !use.look_photo_unavailable && visual && looks && <Button className="min-h-9"
          disabled={disabled || stale || pending || !!selected} onClick={() => void submit(null, !use.no_look_photo)}>
          {t(use.no_look_photo ? '解除不用决定' : '本次不用定妆照')}
        </Button>}
        {(current || use.look_photo_unavailable) && <Button className="min-h-9" disabled={disabled || stale || pending || restricted} onClick={() => void submit(null)}>{t(current?.borrowed ? '撤借' : '解除引用')}</Button>}
        <Button className="min-h-9" type="primary" disabled={blocked || !!continued || !purpose.trim() || !validOrder} onClick={() => {
          if (characterId && image) void submit({ character_id: characterId, look_id: image.look_id,
            look_image_id: image.id, file_id: image.file_id, purpose: purpose.trim(), order: Number(order) })
        }}>{t(retain ? '保留此图用于当前选角' : '保存到本次出镜')}</Button>
      </Space></>}>
      {loan && characterId && <>
        <p>{t('借用其他角色图片')} · {t('仅供本次出镜参考，不改变选角。')}</p>
        <BorrowPicker scene projectId={projectId} characterId={characterId} disabled={disabled || saving}
          draft={loan} onChange={setLoan} />
        {error && <Alert type="error" message={error} />}
      </>}
      {deriving && characterId ? <SceneLookDerivation projectId={projectId} characterId={characterId}
        name={use.character_name} disabled={disabled} onSaved={onSaved} onClose={() => setDeriving(false)}
        saving={savingLook} setSaving={setSavingLook} /> : null}
      <Space direction="vertical" className="w-full" style={deriving || loan ? { display: 'none' } : undefined}>
        {!restricted && <strong>{t('本场制作角色 · {{name}}', { name: use.character_name })}</strong>}
        {!visual && <span>{t('本次无需图片，原定妆照用途不符')}</span>}
        {!current && !use.look_photo_unavailable && visual && !selected && looks &&
          <Tag>{t(use.no_look_photo ? '已明确不用定妆照' : '尚未指定定妆照')}</Tag>}
        {current && looks && <>
          <Button ref={basisTrigger} onClick={() => setBasis(true)}>{t('查看选图依据')}</Button>
          {basis && <LookPhotoBasis key={current.look_image_id} projectId={projectId} place={place}
            photo={current} close={() => setBasis(false)} />}
        </>}
        {current?.borrowed && looks && <Space wrap>
          <Image width={64} src={buildFileDownloadUrl(current.file_id)} alt={use.look_photo_name ?? ''} />
          <span className="break-all">{t('借图')} · {use.look_photo_name} · #{current.look_image_id}</span>
        </Space>}
        {saving && <Tag>{t('保存中，可继续编辑')}</Tag>}
        {pending && !restricted && !saving && <Alert type={failed || stale ? 'warning' : 'info'}
          message={t(failed ? '本机暂存失败，请保留窗口并重试保存' : '本机待保存')}
          description={<>
            <div className="break-all">{[t('方案已保存'), current?.purpose, current?.look_image_id, previous?.name, previous?.description].filter(Boolean).join(' · ')}</div>
            {stale && <Button disabled={!image || mismatch || disabled} onClick={() => edit({ revision })}>{t('已核对正式稿，继续编辑')}</Button>}
          </>} />}
        {looks && mismatch && <div tabIndex={-1} ref={revealError}><Alert type="warning" message={t('所选成员已失效，请为本次出镜重新选图')} /></div>}
        {retained && <Tag>{t('已保留此图')}</Tag>}
        {error && <div tabIndex={-1} ref={revealError}><Alert type="error" message={error}
          action={characterId && visual && <Button onClick={() => void refresh()}>{t('重新核实套内图片')}</Button>} /></div>}
        {!looks && !error && visual && characterId && <Spin />}
        {characterId && visual && !restricted && <Button disabled={disabled || pending || savingLook || saving}
          onClick={() => { setError(''); setLoan({ purpose: current?.purpose ?? '' }) }}>{t('借用其他角色图片')}</Button>}
        {looks && characterId && <SceneLookEditor characterId={characterId} disabled={disabled} onSaved={onSaved} />}
        {looks && characterId && <SceneExistingLook key={characterId} projectId={projectId} characterId={characterId}
          characterName={use.character_name || characterId} disabled={disabled} onSaved={onSaved} />}
        {looks && characterId && <Button disabled={disabled} onClick={() => setDeriving(true)}>{t('衍生新套')}</Button>}
        {saved && <Alert type="success" message={[t('定妆照已保存到项目角色'), use.character_name, saved].join(' · ')} />}
        {looks?.length === 0 && <p>{t('暂无可用定妆照')}</p>}
        {multiple && !selected && !use.no_look_photo && <Alert type="info" message={t(duplicates.size
          ? '有同名套别和多张图片，请核对套别编号并选择一张'
          : '有多张图片，请为本次出镜选择一张')} />}
        {taskId && <TaskResultDialog key={taskId} taskId={taskId} onClose={() => setTaskId(undefined)} />}
        <Radio.Group value={selected} disabled={!editable} onChange={event => {
          const next = looks?.flatMap(row => row.images).find(row => row.id === event.target.value)
          const sameLook = next?.look_id === image?.look_id
          const newLook = looks?.find(row => row.id === next?.look_id)
          const keepText = pending && bring?.create && newLook ? {
            ...bring, source_name: newLook.name, source_description: newLook.description ?? null,
          } : undefined
          edit({ selected: next?.id, file: next?.file_id, bring: sameLook ? bring : keepText }, false)
        }}>
          {looks?.map(look => {
            const labelName = duplicates.has(look.name) ? look.name + ' · ' + look.id : look.name
            const cover = look.images.find(row => row.is_primary) ?? look.images[0]
            return <section key={look.id} className="mb-3">
              <Space wrap>
                {cover ? <Image width={36} alt={t('套别封面')} src={buildFileDownloadUrl(cover.file_id)} />
                  : <Tag>{t('待制作')}</Tag>}
                <strong className="text-sm break-all">{labelName}</strong>{look.preferred && <Tag>{t('常用')}</Tag>}
                {(cover || (!look.derived_from && !look.tasks?.length)) && <SceneLookGeneration
                  projectId={projectId} look={look} actor={actor} disabled={disabled} refresh={refresh} />}
                {(cover || !look.derived_from?.remake_actor_id) && <SceneLookUpload look={look} disabled={disabled} onSaved={onSaved} />}
                {!!look.tasks?.length && <Button disabled={saving} aria-expanded={history === look.id}
                  onClick={() => setHistory(history === look.id ? undefined : look.id)}>{t('生成记录')}</Button>}
              </Space>
              {history === look.id && <div className="mt-2 text-sm">
                <Button size="small" disabled={saving} onClick={() => void refresh()}>{t('刷新')}</Button>
                <LookTasks selected={look} looks={looks} saving={saving || disabled} setSaving={setSaving}
                  generationDisabled={look.tasks?.some(task => ['queued', 'running'].includes(task.status)) ?? false}
                  setError={setError} onCommitted={refresh} showRecord={setTaskId} recordLabel={t('查看任务详情')} />
              </div>}
              {look.derived_from && <div className="text-sm">
                <LookSource projectId={projectId} origin={look.derived_from} images={look.images} />
              </div>}
              {!!cover && <div className="text-sm"><LookPerformers images={look.images} /></div>}
              <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">
                {look.images.map((row, index) => {
                  const label = [labelName, t(angleLabels[row.view_angle]), '#' + (index + 1),
                    row.is_primary && t('主图'), row.is_view_default && t('视角默认'),
                    !row.is_primary && !row.is_view_default && t('备选图')].filter(Boolean).join(' · ')
                  return <figure key={row.id} className="m-0 min-w-0 break-all text-sm">
                    <Image width={108} alt={label} src={buildFileDownloadUrl(row.file_id)} />
                    <Radio value={row.id}>{label}</Radio>
                    <figcaption>{row.actual_actor
                      ? t('实际演员 · {{name}}', { name: row.actual_actor.name }) + ' · ' + row.actual_actor.id
                      : t('实际演员未记录')}</figcaption>
                    {row.view_angle !== 'UNKNOWN' && <SceneLookGeneration projectId={projectId} look={look}
                      actor={actor} editImage={row} disabled={disabled} refresh={refresh} />}
                  </figure>
                })}
              </div>
            </section>
          })}
        </Radio.Group>
        {!restricted && visual && <>
        <label>{t('参考用途')}<Input value={purpose} maxLength={128} disabled={!editable}
          onChange={event => edit({ purpose: event.target.value })} /></label>
        <label>{t('参考顺序')}<Input type="number" min={1} max={2147483647} step={1} value={order}
          disabled={!editable} aria-invalid={!validOrder} onChange={event => edit({ order: event.target.value })} /></label>
        {continued && bring ? <>
          <label>{t('形象名称')}<Input disabled={!editable} value={bring.name} maxLength={128}
            onChange={e => edit({ bring: { ...bring, name: e.target.value } })} /></label>
          <label>{t('共同描述')}<Input.TextArea disabled={!editable} value={bring.description} maxLength={2000}
            onChange={e => edit({ bring: { ...bring, description: e.target.value } })} /></label>
          <small>{t('修改会应用到采用这一形象的所有位置')}</small>
          <Button disabled={blocked} onClick={() => void continueLook()}>{t('保存续写形象')}</Button>
        </> : source && <BringPlanLook context={context} source={source} value={bring}
          change={value => edit({ bring: value }, !!value && !!bring?.create)} disabled={!editable} />}
        </>}
      </Space>
    </Modal>
  </>
}
