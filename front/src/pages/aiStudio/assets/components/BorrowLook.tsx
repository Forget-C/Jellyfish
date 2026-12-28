import { useEffect, useState } from 'react'
import { Alert, Button, Image, Input, Pagination, Popconfirm, Space, Spin } from 'antd'
import { useSearchParams } from 'react-router-dom'
import { useUiText } from '../../../../uiText'
import { StudioCharacterLooksService, type BorrowedLookRead, type BorrowLookImage, type CharacterLookRead } from '../../../../services/generated'
import { StudioEntitiesApi } from '../../../../services/studioEntities'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { buildFileDownloadUrl } from '../utils'
import { angleLabels } from './ResourceReferencePage'

type Role = { id: string; name: string }
export type BorrowDraft = { replacing?: BorrowedLookRead; choice?: Omit<BorrowLookImage, 'purpose'>; purpose: string }

/** 项目角色按编号选择，支持分页查找。 */
export function ProjectRolePicker({ projectId, characterId, placeholder, onSelect, disabled }: {
  projectId: string; characterId?: string; placeholder: string; onSelect: (role: Role) => void; disabled: boolean
}) {
  const t = useUiText()
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [roles, setRoles] = useState<Role[]>([])
  const [total, setTotal] = useState(0)
  useEffect(() => {
    setError('')
    setRoles([])
    const request = StudioEntitiesApi.list('character', { projectId, q: query, page, pageSize: 8 })
    request.then(({ data }) => {
      setRoles(((data?.items ?? []) as Role[]).filter(row => row.id !== characterId))
      setTotal(data?.pagination.total ?? 0)
    }).catch(e => { if (!request.isCancelled) setError(apiErrorMessage(e)) })
    return () => request.cancel()
  }, [projectId, characterId, page, query])
  return <Space direction="vertical" className="w-full">
      {error && <Alert type="error" message={error} />}
      <Input placeholder={placeholder} value={query} onChange={e => { setQuery(e.target.value); setPage(1) }} />
      <Space wrap>{roles.map(role => <Button autoInsertSpace={false} className="h-auto whitespace-normal break-all"
        key={role.id} onClick={() => onSelect(role)} disabled={disabled}>{role.name}{!characterId && <small> · {role.id}</small>}</Button>)}</Space>
      {!roles.length && t('暂无可选角色')}
      <Pagination simple hideOnSinglePage pageSize={8} current={page} total={total} onChange={setPage} />
  </Space>
}

/** 从项目角色的实际套别选择具体图片，不选择库演员或档案照。 */
export function BorrowPicker({ characterId, projectId, draft, onChange, disabled, scene = false }: {
  scene?: boolean; characterId: string; projectId: string; draft: BorrowDraft; onChange: (draft: BorrowDraft) => void; disabled: boolean
}) {
  const t = useUiText()
  const [source, setSource] = useState<Role>()
  const [looks, setLooks] = useState<CharacterLookRead[]>()
  const [error, setError] = useState('')
  useEffect(() => {
    setError('')
    if (source) {
      const request = StudioCharacterLooksService.listCharacterLooks({ characterId: source.id })
      request.then(({ data }) => setLooks(data ?? []))
        .catch(e => { if (!request.isCancelled) setError(apiErrorMessage(e)) })
      return () => request.cancel()
    }
  }, [source])
  const editingPurpose = draft.choice && draft.choice.image_id === draft.replacing?.image_id
  const purpose = <label>{t('借用用途')}<Input disabled={disabled} maxLength={scene ? 128 : 255} value={draft.purpose}
    onChange={e => onChange({ ...draft, purpose: e.target.value })} /></label>
  return <Space direction="vertical" className="w-full">
    {error && <Alert type="error" message={error} />}
    {draft.replacing && <div className="break-all">
      {t(editingPurpose ? '修改用途' : '替换借图')} · {draft.replacing.source_name} · {draft.replacing.look_name} · {draft.replacing.purpose}
      <Image width={60} src={buildFileDownloadUrl(draft.replacing.file_id)} alt={draft.replacing.look_name} />
    </div>}
    {editingPurpose ? purpose : !source ? <>
      <ProjectRolePicker projectId={projectId} characterId={characterId} placeholder={t('搜索来源角色')}
        onSelect={setSource} disabled={disabled} />
    </> : <>
      <div className="break-all">{source.name} <Button disabled={disabled} onClick={() => {
        setSource(undefined)
        setLooks(undefined)
        onChange({ replacing: draft.replacing, purpose: draft.purpose })
      }}>{t('更换来源角色')}</Button></div>
      {!looks && !error && <Spin />}
      {looks?.length === 0 && t('暂无定妆照')}
      {looks?.flatMap(look => look.images.map((image, index) =>
        <div key={image.id} className="flex flex-wrap items-center gap-2">
          <Image width={80} src={buildFileDownloadUrl(image.file_id)} alt={look.name} />
          <Button disabled={disabled || draft.replacing?.image_id === image.id} className="h-auto whitespace-normal break-all"
            aria-label={look.name + ' · ' + t(angleLabels[image.view_angle] ?? image.view_angle) + ' #' + (index + 1)}
            aria-pressed={draft.choice?.image_id === image.id}
            type={draft.choice?.image_id === image.id ? 'primary' : 'default'}
            onClick={() => onChange({ ...draft, choice: {
              source_character_id: source.id, look_id: look.id, image_id: image.id, file_id: image.file_id,
            } })}>{look.name} · {t(angleLabels[image.view_angle] ?? image.view_angle)}</Button>
        </div>))}
      {draft.choice && <div className="break-all"><span>{scene ? '#' + draft.choice.image_id : t('保存为长期参考')}</span> · {draft.choice.file_id}</div>}
      {purpose}
    </>}
  </Space>
}

/** 借图支持预览、修改用途、替换或解除，不进入套内编辑和生成操作。 */
export function BorrowedImages({ characterId, disabled, setSaving, onEdit }: {
  onEdit: (draft: BorrowDraft) => void
  characterId: string; disabled: boolean; setSaving: (busy: boolean) => void
}) {
  const t = useUiText()
  const [params] = useSearchParams()
  const [items, setItems] = useState<BorrowedLookRead[]>()
  const target = params.has('borrowed') && items?.find(item =>
    item.image_id === params.get('member') && item.look_id === params.get('look') && item.file_id === params.get('file'))
  const [error, setError] = useState('')
  useEffect(() => {
    const request = StudioCharacterLooksService.listBorrowedLookImages({ characterId })
    request.then(({ data }) => setItems(data ?? []))
      .catch(e => { if (!request.isCancelled) setError(apiErrorMessage(e)) })
    return () => request.cancel()
  }, [characterId])
  const release = async (imageId: string) => {
    setSaving(true)
    setError('')
    try {
      await StudioCharacterLooksService.releaseLookImage({ characterId, imageId })
      setItems(current => current?.filter(item => item.image_id !== imageId))
    } catch (e) { setError(apiErrorMessage(e)) }
    finally { setSaving(false) }
  }
  return <>
    {error && <Alert type="error" message={error} />}
    {params.has('borrowed') && items && !target && <Alert type="warning" message={t('未找到指定图片，请重新核对用途')} />}
    {items?.map(item => <div key={item.image_id} className="mb-3 flex flex-wrap items-center gap-2 break-all">
      {target === item && <strong>{t('文件定位')}</strong>}
      <Image width={80} src={buildFileDownloadUrl(item.file_id)} alt={item.look_name} />
      <div><div>{item.source_name} · {item.look_name} · {t(angleLabels[item.view_angle] ?? item.view_angle)}</div>
        {(item.borrowed_source_name !== item.source_name || item.borrowed_look_name !== item.look_name) &&
          <div>{t('借用时')} · {item.borrowed_source_name ?? t('未记录')} · {item.borrowed_look_name ?? t('未记录')}</div>}
        <div>{item.purpose}</div></div>
      <Button disabled={disabled} onClick={() => {
        const { source_character_id, look_id, image_id, file_id, purpose } = item
        onEdit({ replacing: item, purpose, choice: { source_character_id, look_id, image_id, file_id } })
      }}>{t('修改用途')}</Button>
      <Button disabled={disabled} onClick={() => onEdit({ replacing: item, purpose: item.purpose })}>{t('替换借图')}</Button>
      <Popconfirm title={t('仅解除当前角色的借用，原图保留。')} okText={t('确认解除')} cancelText={t('取消')}
        disabled={disabled} onConfirm={() => release(item.image_id)}>
        <Button disabled={disabled}>{t('解除借用')}</Button>
      </Popconfirm>
    </div>)}
  </>
}
