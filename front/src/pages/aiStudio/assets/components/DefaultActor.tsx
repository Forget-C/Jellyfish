import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Checkbox, Image, Input, Modal, Pagination, Radio, Space, Spin, Tag } from 'antd'
import { useUiText } from '../../../../uiText'
import { ApiError, StudioEntitiesService } from '../../../../services/generated'
import { StudioEntitiesApi } from '../../../../services/studioEntities'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { receiptUncertain } from './useAppearanceRequest'
import { AppearanceCandidateDrawer } from './AppearanceCandidateDrawer'
import { LibraryImportDrawer, ResourceImageSourceDrawer } from './ResourceCreateButton'
import { ResourceReferencePage } from './ResourceReferencePage'
import type { AssetPromptReference, CharacterLookRead } from '../../../../services/generated'
import { ProfileLookDialog } from './ProfileLookDialog'
import { ActorDerivation } from './ActorDerivation'
import type { Resource } from './ResourceEditorDrawer'
import { readResourceImages, type ResourcePicture } from '../resourceImages'
import { ResourceCardMetadata, resourceSources } from './ResourceCardMetadata'
import { buildFileDownloadUrl, resolveAssetUrl } from '../utils'

export type Actor = { id: string; name: string; description?: string; thumbnail?: string; origin?: string; source_character_id?: string; created_at?: string }
type Source = keyof typeof resourceSources

export function ActorProfile({ actor, onClose }: { actor: Actor; onClose: () => void }) {
  const t = useUiText()
  const [pictures, setPictures] = useState<ResourcePicture[]>()
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    readResourceImages('actor', actor.id).then(rows => {
      if (active) setPictures(rows.filter(row => row.file_id))
    }).catch(reason => { if (active) setError(apiErrorMessage(reason)) })
    return () => { active = false }
  }, [actor.id])
  return <Modal open centered title={t('演员档案 · {{name}}', { name: actor.name })} footer={null} onCancel={onClose}
    styles={{ body: { maxHeight: '60dvh', overflowY: 'auto' } }}>
    <ResourceCardMetadata asset={actor} />
    <p className="whitespace-pre-wrap break-all">{actor.description}</p>
    {error ? <Alert type="error" message={error} /> : !pictures ? <Spin /> : !pictures.length ? t('暂无档案照') :
      <Image.PreviewGroup><Space wrap>{pictures.map(row => <Image key={row.id} src={buildFileDownloadUrl(row.file_id!)}
        alt={actor.name} width={96} height={96} style={{ objectFit: 'contain' }} />)}</Space></Image.PreviewGroup>}
  </Modal>
}

type ActorPickerProps = { onBorrow?: (photo: AssetPromptReference) => void; renderActorEditor?: (onSaved: (actor: Actor) => void, close: () => void) => React.ReactNode; appearance?: string; onAppearance?: (text: string) => void; onLookCreated?: (look: CharacterLookRead) => void; characterStyle?: string; characterDescription?: string; preset?: Actor; onCancelPreset?: () => void; onManage?: (id: string) => void; onConfirmed?: () => void; projectId: string; disabled: boolean } & (
  | { actorId: string | null; batch?: boolean; characterId?: string; characterName?: string; onSaved: (id: string | null) => void; onRecord?: never }
  | { actorId: null; batch?: never; characterId?: never; characterName?: never; onSaved?: never; onRecord: (id: string) => Promise<void> }
)

/** 复用项目演员检索。补记定妆照时不提供导入、改选或解除默认选角。 */
export function DefaultActor({ onBorrow, renderActorEditor, appearance, onAppearance, onLookCreated, characterStyle, characterDescription, preset, onCancelPreset, onManage, onConfirmed, projectId, onRecord, batch, characterId, characterName, actorId, disabled, onSaved }: ActorPickerProps) {
  const t = useUiText()
  const [editor, setEditor] = useState<'manual' | 'upload'>()
  const closeEditor = () => { setEditor(undefined); setOpen(true) }
  const [creating, setCreating] = useState(false)
  const [created, setCreated] = useState<'only' | Actor>()
  const [importing, setImporting] = useState(false)
  const [derivation, setDerivation] = useState<{ source: Resource; pictures: ResourcePicture[] }>()
  const [missing, setMissing] = useState(false)
  const [photos, setPhotos] = useState<ResourcePicture[] | null>()
  const [current, setCurrent] = useState<Actor & { failed?: boolean }>()
  const [open, setOpen] = useState(!!preset)
  const [choice, setChoice] = useState<Actor | null>(preset ?? null)
  const [expected, setExpected] = useState(actorId)
  const [conflict, setConflict] = useState(false)
  const choiceRef = useRef(choice)
  const [borrowing, setBorrowing] = useState(false)
  const [profile, setProfile] = useState<Actor>()
  const [source, setSource] = useState<Source | ''>('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [actors, setActors] = useState<Actor[]>([])
  const [total, setTotal] = useState(0)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    setMissing(false)
    setPhotos(undefined)
    setCurrent(undefined)
    if (!actorId) return
    const request = StudioEntitiesApi.get('actor', actorId)
    let active = true
    request.then(({ data }) => {
      if (!active) return
      if (!data || data.project_id !== projectId) throw new Error()
      setCurrent(data as Actor)
      if (onManage) void readResourceImages('actor', actorId).then(rows => {
        if (active) setPhotos(rows.filter(row => row.file_id))
      }).catch(() => { if (active) setPhotos(null) })
    }).catch(() => {
      if (active) setCurrent({ id: actorId, name: t('加载失败'), failed: true })
    })
    return () => { active = false; request.cancel() }
  }, [actorId, projectId, onManage, t])
  useEffect(() => {
    if (!open) return
    setLoading(true)
    const request = StudioEntitiesService.listEntitiesApiV1StudioEntitiesEntityTypeGet({ entityType: 'actor', source: source ? [source] : undefined, projectId, q: query, page, pageSize: 8, order: 'created_at', isDesc: true })
    request.then(({ data }) => {
      setActors(data?.items as Actor[] ?? [])
      setTotal(data?.pagination.total ?? 0)
    }).catch(reason => {
      if (!request.isCancelled) {
        setActors([])
        setError(reason instanceof TypeError
          ? t('无法加载演员列表，请检查网络后重新打开选角窗口重试。')
          : apiErrorMessage(reason))
      }
    }).finally(() => { if (!request.isCancelled) setLoading(false) })
    return () => request.cancel()
  }, [projectId, open, query, page, source, t])
  // 冲突后先拿到当前人选的姓名，才能让用户确认覆盖。
  const awaitingReview = conflict && expected !== null && (current?.id !== expected || current.failed)
  const pending = useRef<{ input: string; id: string } | null>(null)
  async function assign(entityId: string, actor_id: string | null, expected_actor_id: string | null) {
    const input = JSON.stringify([entityId, actor_id, expected_actor_id])
    const retry = pending.current?.input === input
    if (!retry) pending.current = { input, id: crypto.randomUUID() }
    await StudioEntitiesService.setCharacterDefaultActor({
      entityId, requestBody: { actor_id, expected_actor_id, request_id: pending.current!.id },
    })
    // 写入回执只说明该操作成功。首次保存和重试都以重新读取的当前关系为准。
    const { data } = await StudioEntitiesApi.get('character', entityId)
    if (data?.id !== entityId || data.project_id !== projectId) throw new Error(t('加载失败'))
    pending.current = null
    return data.default_actor_id ?? null
  }
  // 读取已保存的项目档案。衍生完成后仅预选，仍以打开选角时的人选为核对依据。
  const derive = async () => {
    if (!choice || saving) return
    setSaving(true)
    setError('')
    try {
      const { data } = await StudioEntitiesApi.get('actor', choice.id)
      if (!data?.can_derive_actor || data.project_id !== projectId) throw new Error(t('无法衍生此演员'))
      const pictures = await readResourceImages('actor', choice.id)
      setDerivation({ source: data as Resource, pictures })
      setOpen(false)
    } catch (cause) {
      setError(apiErrorMessage(cause))
    } finally {
      setSaving(false)
    }
  }
  const save = async (selection = choice) => {
    if (awaitingReview) return
    setSaving(true)
    try {
      const id = selection?.id ?? null
      if (onRecord) {
        if (!id) return
        await onRecord(id)
        setOpen(false)
        return
      }
      const saved = characterId ? await assign(characterId, id, expected) : id
      if (characterId) onConfirmed?.()
      onSaved(saved)
      setExpected(saved)
      setConflict(false)
      if (!characterId || choiceRef.current === selection) setOpen(false)
    } catch (reason) {
      setOpen(true)
      if (characterId && reason instanceof ApiError && reason.status === 409) {
        try {
          const { data } = await StudioEntitiesApi.get('character', characterId)
          if (data?.id === characterId) {
            const latest = data.default_actor_id ?? null
            onSaved(latest)
            setExpected(latest)
            setConflict(true)
            return
          }
        } catch (refreshError) {
          setError(apiErrorMessage(refreshError))
          return
        }
      }
      setError(characterId && pending.current && receiptUncertain(reason)
        ? t('未收到选角回执。保持人选不变再次保存，可核对原操作和当前选角。')
        : t(apiErrorMessage(reason)))
    } finally {
      setSaving(false)
    }
  }
  // 建档独立完成，返回选角时只预选回执中的新演员。
  const preselectCreatedActor = (actor: Actor) => {
    setError('')
    choiceRef.current = actor
    setCreated(actor)
    setChoice(actor)
    setQuery('')
    setSource('')
    setPage(1)
  }
  const needsCheck = conflict || !!error
  const name = actorId ? current?.id === actorId ? current.name : '…' : t('未选角')
  const cancelPicker = () => {
    if (saving) return
    setOpen(false)
    onCancelPreset?.()
  }
  return <>
    {!preset && <Button block className="mb-2" disabled={disabled || !!actorId && current?.id !== actorId} onClick={() => {
      pending.current = null
      setCreated(undefined)
      setPage(1)
      setError('')
      setQuery('')
      setSource('')
      setExpected(actorId)
      setConflict(false)
      choiceRef.current = actorId ? current ?? null : null
      setChoice(choiceRef.current)
      setOpen(true)
    }}><span className="truncate" title={onRecord ? undefined : name}>{onRecord ? t('记录实际演员') : batch ? t('本次演员 · {{name}}', { name }) : t('默认演员 · {{name}}', { name })}</span></Button>}
    {onAppearance && current?.id === actorId && current.description?.trim() &&
      <Checkbox disabled={disabled} checked={!!appearance} className="break-all"
        onChange={event => onAppearance(event.target.checked ? current.description! : '')}>
        {t('使用演员外貌文字')} · {appearance || current.description}
      </Checkbox>}
    {onManage && actorId && current?.id === actorId && <div>
      {photos === null ? t('档案照不可用，请重新选择图片') : photos && <>
        <Space wrap>
          {missing && <small>{t('部分档案照不可用，请重新选择图片')}</small>}
          {!missing && !photos.length && <small>{t('暂无档案照，请补充图片')}</small>}
          <Image.PreviewGroup>
            {photos.map(photo => photo.file_id && <div key={photo.id} className="flex flex-col items-center">
              <Image src={buildFileDownloadUrl(photo.file_id)} alt={name}
                width={56} height={56} style={{ objectFit: 'contain' }} onError={() => {
                  setMissing(true)
                  setPhotos(previous => previous?.filter(row => row.id !== photo.id))
                }} />
              {photo.is_primary && <small>{t('主图')}</small>}
              {characterId && characterName && <ProfileLookDialog onLookCreated={onLookCreated} characterId={characterId} characterName={characterName}
                actorId={actorId} actorName={name} photoId={photo.id} fileId={photo.file_id} disabled={disabled} />}
            </div>)}
          </Image.PreviewGroup>
        </Space>
        <Button block className="!h-auto whitespace-normal break-all" disabled={disabled} onClick={() => onManage(actorId)}>{t('管理{{name}}的档案照', { name })}</Button>
      </>}
    </div>}
    {creating && <AppearanceCandidateDrawer projectId={projectId}
      character={{ id: characterId, name: characterName, description: characterDescription ?? '',
        style: characterStyle, actor: current?.id === actorId && !current?.failed ? current : undefined }}
      casting={!characterId ? {
        current: name,
        onCast: async actor => {
          // 新角色只更新本机待选，正式关系由创建角色的事务核实。
          onConfirmed?.()
          onSaved?.(actor.id)
        },
      } : !actorId || current && !current.failed ? {
        character: characterName ?? characterId, current: name,
        onCast: async actor => {
          // 保留进入选角时的原人选。建档已经完成，后续仅用选角回执补办。
          setCreated(actor)
          choiceRef.current = actor
          setChoice(actor)
          await save(actor)
        },
      } : undefined}
      onAppended={() => setCreating(false)} onCreated={() => {
        if (!characterId) onConfirmed?.()
        setCreated('only')
      }} onClose={() => setCreating(false)} />}
    {created && !open && <Alert type="info" message={created === 'only' ? t('演员已创建，请在选角时另行选择。') :
      actorId === created.id ? t('演员「{{name}}」已建档并选用。', { name: created.name }) :
        t('演员「{{name}}」已建档，请核对选角结果。', { name: created.name })} />}
    <Modal centered title={t('选择本项目演员')} open={open} onCancel={cancelPicker}
      modalRender={node => <div onKeyDown={event => {
        // 从档案返回后，由持有焦点的选角窗口处理退出，避免影响另开的预览和编辑窗口。
        if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing
          || !event.currentTarget.contains(event.target as Node) || profile) return
        event.stopPropagation()
        cancelPicker()
      }}>{node}</div>}
      styles={{ body: { maxHeight: '60dvh', overflowY: 'auto' } }}
      footer={characterId && actorId && choice && choice.id !== actorId ? buttons => <>
        <div role="status" className="mb-2 break-all text-left text-sm">
          {t('从「{{current}}」换为「{{next}}」。保留演员档案、角色设定、长期参考和已有定妆照。', { current: name, next: choice.name })}
        </div>
        {buttons}
      </> : undefined}
      cancelText={conflict ? t('保留最新选角') : undefined}
      okText={onRecord ? t('确认记录') : batch ? t('确认选择') : characterId ? conflict ? t('核对后保存') : t('保存选角') : t('随建档保存')} confirmLoading={saving} onOk={() => save()}
      okButtonProps={{ 'aria-label': conflict ? t('核对后保存') : undefined, disabled: (choice?.id ?? null) === expected || loading || awaitingReview || !!preset && !!actorId && (!current || current.failed) }}>
      <Space direction="vertical" className="w-full">
        {characterId && <div className="break-all">{t('为「{{character}}」选角，当前默认演员为「{{current}}」。', { character: characterName ?? characterId, current: name })}</div>}
        {created && created !== 'only' && <Alert type={needsCheck ? 'warning' : 'success'} message={needsCheck
          ? t('演员「{{name}}」已建档，请核对选角结果。', { name: created.name })
          : t('已建档「{{name}}」，尚未保存选角。取消选角仍保留演员。', { name: created.name })} />}
        {!characterId && !batch && !onRecord && <Alert type="info" message={t('演员已独立保存。选角在创建角色后生效，放弃角色会保留演员和档案照。')} />}
        {onBorrow && <Button disabled={saving} onClick={() => { setOpen(false); setBorrowing(true) }}>{t('借库图试妆')}</Button>}
        {renderActorEditor && <Button disabled={saving} onClick={() => { setOpen(false); setEditor('manual') }}>{t('手动创建演员')}</Button>}
        {characterId && !preset && <Button disabled={saving} onClick={() => { setOpen(false); setEditor('upload') }}>{t('上传照片建档')}</Button>}
        {characterId && !preset && <Button disabled={saving || !choice} onClick={derive}>{t('衍生所选演员')}</Button>}
        {onRecord && <div>{t('记录后保留当时的演员信息，不会更改默认选角。')}</div>}
        {characterId && !preset && <Button disabled={saving} onClick={() => { setOpen(false); setImporting(true) }}>{t('从资产库导入演员')}</Button>}
        {characterDescription !== undefined && <Button disabled={saving || awaitingReview} onClick={() => {
          setOpen(false)
          setError('')
          setConflict(false)
          setCreating(true)
        }}>{t('智能创建演员')}</Button>}
        <Input allowClear placeholder={t('搜索名称或描述')} disabled={saving} value={query} onChange={e => { setQuery(e.target.value); setPage(1) }} />
        <select aria-label={t('全部来源')} className="w-full rounded border border-solid border-gray-300 bg-transparent p-1"
          disabled={saving} value={source} onChange={e => { setSource(e.target.value as Source | ''); setPage(1) }}>
          <option value="">{t('全部来源')}</option>
          {Object.entries(resourceSources).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
        </select>
        {conflict && <Alert type="warning" message={t('当前选角已变化，请核对后重试。')} description={t('默认演员 · {{name}}', { name })} />}
        {error && <Alert type="error" message={error} />}
        {loading ? <Spin /> : <Radio.Group className="w-full" value={choice?.id ?? null} disabled={saving && !characterId}
          onChange={e => {
            setError('')
            choiceRef.current = actors.find(item => item.id === e.target.value) ?? null
            setChoice(choiceRef.current)
          }}>
          <Space direction="vertical" className="w-full">
            {actors.map(item => <div key={item.id} className="flex flex-wrap items-center gap-2">
              {item.thumbnail && <Image src={resolveAssetUrl(item.thumbnail)} alt={item.name}
                width={48} height={48} style={{ objectFit: 'contain' }} />}
              <div className="min-w-0 flex-1">
                <Radio value={item.id} className="break-all">{item.name}</Radio>
                {characterId && item.id === actorId && <Tag>{t('当前选角')}</Tag>}
                <ResourceCardMetadata asset={item} />
              </div>
              <Button disabled={saving} onClick={() => setProfile(item)}>{t('查看档案')}</Button>
            </div>)}
            {!actors.length && !error && <span>{t('暂无数据')}</span>}
            {actorId && (characterId ? (
              <div className="mt-2 border-t border-solid border-[#e5eaf0] pt-2 text-sm">
                <Radio value={null}>{t('解除选角')}</Radio>
                {!choice && <div role="status">{t('保存后将解除选角，演员和照片仍会保留。')}</div>}
              </div>
            ) : <Radio value={null}>{batch ? t('未选角') : t('解除选角')}</Radio>)}
          </Space>
        </Radio.Group>}
        <Pagination simple hideOnSinglePage current={page} pageSize={8} total={total} onChange={setPage} disabled={saving} />
        {choice && <div className="break-all">{onRecord || batch ? <>{choice.name} · {choice.id}</> : t('默认演员 · {{name}}', { name: choice.name })}</div>}
      </Space>
    </Modal>
    {borrowing && onBorrow && <Modal open centered title={t('借库图试妆')} width={760} className="asset-generation-dialog"
      footer={null} onCancel={() => setBorrowing(false)}>
      <ResourceReferencePage explicitPictures trialPhoto kind="character" purpose="subject" value={[]} generationAngles={[]}
        onCancel={() => setBorrowing(false)} onApply={([photo]) => { onBorrow(photo); setBorrowing(false) }} />
    </Modal>}
    {profile && <ActorProfile actor={profile} onClose={() => setProfile(undefined)} />}
    {editor === 'manual' && renderActorEditor?.(preselectCreatedActor, closeEditor)}
    {editor === 'upload' && <ResourceImageSourceDrawer kind="actor" projectUpload projectId={projectId}
      onClose={closeEditor} onCreated={async id => {
        const { data } = await StudioEntitiesApi.get('actor', id)
        if (data?.id !== id || data.project_id !== projectId) throw new Error(t('加载失败'))
        preselectCreatedActor({ id, name: data.name })
      }} />}
    {derivation && <ActorDerivation {...derivation} onCreated={preselectCreatedActor} onClose={() => { setDerivation(undefined); setOpen(true) }} />}
    {importing && characterId && <LibraryImportDrawer projectId={projectId} kind="actor"
      casting={{ character: characterName ?? characterId, current: name }}
      onClose={() => setImporting(false)} onCreated={async id => {
        // 导入和指定独立提交。每次指定前重读角色，已生效的回执不再重复写入。
        const { data } = await StudioEntitiesApi.get('character', characterId)
        if (!data || data.project_id !== projectId) throw new Error(t('加载失败'))
        const latest = data.default_actor_id ?? null
        if (latest !== id && latest !== actorId) {
          onSaved(latest)
          throw new Error(t('当前选角已变化，请核对后重试。'))
        }
        const saved = latest === id ? id : await assign(characterId, id, latest)
        onConfirmed?.()
        onSaved(saved)
      }} />}
  </>
}
