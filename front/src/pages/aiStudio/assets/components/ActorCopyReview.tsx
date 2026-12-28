import { useEffect, useState } from 'react'
import { Alert, Button, Checkbox, Image, Pagination, Radio } from 'antd'
import { ApiError, StudioEntitiesService, type ActorCopyFields } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { ResourceCardMetadata } from './ResourceCardMetadata'
import type { Resource } from './ResourceEditorDrawer'
import { readResourceImages, profileSnapshot, type ResourcePicture } from '../resourceImages'
import { buildFileDownloadUrl, resolveAssetUrl } from '../utils'
import { ASSET_FIELDS, type AssetFacts } from './AssetFactsFields'

type Profile = AssetFacts & { name: string; tags?: string[] | null; visual_style?: string | null; style?: string | null }
const defaults = ['tags', 'style']

function fields(actor?: Profile) {
  return [...ASSET_FIELDS.actor, { key: 'supplementary_info' as const, label: '补充信息' }]
    .flatMap(({ key, label }) => {
      const value = actor?.[key]
      return value?.trim() ? [{ key, label, value }] : []
    })
}

/** 两个方向都默认只复制已保存的外貌，标签和演员自身风格须主动选取。 */
export function useActorCopyReview(initial: Profile | undefined, pictures: ResourcePicture[]) {
  const [latest, setLatest] = useState<{ actor: Resource; pictures: ResourcePicture[]; lostPhotos: boolean }>()
  const actor = latest ? latest.actor.origin === 'created' || latest.actor.details_editable ? latest.actor : undefined : initial
  const [excluded, setExcluded] = useState<number[]>([])
  const [unavailable, setUnavailable] = useState<number[]>([])
  const members = profileSnapshot(latest?.pictures ?? pictures)
  const validPhotos = members.filter(row => !unavailable.includes(row.id))
  const [primary, setPrimary] = useState<number>()
  const [byAngle, setByAngle] = useState<Record<string, number>>({})
  const included = members.filter(row => !excluded.includes(row.id))
  const blockedPhotos = included.some(row => unavailable.includes(row.id))
  // 先采用仍在范围内的手选，再保留来源选择，缺失时按成员编号补缺。
  const cover = included.find(row => row.id === primary) ?? included.find(row => row.is_primary) ?? included[0]
  const photos = included.map(row => {
    const peers = included.filter(item => item.view_angle === row.view_angle)
    const choice = peers.find(item => item.id === byAngle[row.view_angle]) ?? peers.find(item => item.is_view_default) ?? peers[0]
    return { ...row, copy_primary: row.id === cover.id, copy_view_default: row.view_angle !== 'UNKNOWN' && row.id === choice.id }
  })
  const [omitted, setOmitted] = useState(defaults)
  const appearance = fields(actor)
  const chosen = appearance.filter(({ key }) => !omitted.includes(key))
  const selected: ActorCopyFields = Object.fromEntries(chosen.map(({ key, value }) => [key, value]))
  if (!omitted.includes('tags') && actor?.tags?.length) selected.tags = actor.tags
  const style = [actor?.visual_style, actor?.style].filter(Boolean).join(' · ')
  if (!omitted.includes('style') && style) {
    Object.assign(selected, { visual_style: actor?.visual_style || undefined, style: actor?.style || undefined })
  }
  const items = [
    ...appearance,
    ...(actor?.tags?.length ? [{ key: 'tags', label: '标签', value: actor.tags.join(' · ') }] : []),
    ...(style ? [{ key: 'style', label: '演员自身风格', value: style }] : []),
  ]
  return {
    selected, blockedPhotos, valid: !blockedPhotos && (!!chosen.length || photos.length > 0), items, omitted, setOmitted,
    members, photos, lostPhotos: latest?.lostPhotos, setPrimary, setByAngle, unavailable, validCount: validPhotos.length,
    markUnavailable: (id: number) => setUnavailable(prev => prev.includes(id) ? prev : [...prev, id]),
    togglePhoto: (id: number) => setExcluded(prev => prev.includes(id) ? prev.filter(key => key !== id) : [...prev, id]),
    // 冲突重读仅更新核对区。保留编辑器草稿，新字段、新图和原件变化的成员均须主动选取。
    refresh: async (id: string, error: unknown) => {
      if (!(error instanceof ApiError) || ![409, 503].includes(error.status)) return
      const [response, images] = await Promise.all([
        StudioEntitiesService.getEntityApiV1StudioEntitiesEntityTypeEntityIdGet({ entityType: 'actor', entityId: id }),
        readResourceImages('actor', id),
      ])
      const fresh = response.data as Resource
      const current = profileSnapshot(images)
      const kept = current.filter(row => photos.some(old => old.id === row.id && old.file_id === row.file_id))
      setExcluded(current.filter(row => !kept.includes(row)).map(row => row.id))
      setOmitted([...new Set([...omitted, ...fields(fresh).filter(({ key }) => !(key in selected)).map(({ key }) => key)])])
      setLatest({ actor: fresh, pictures: images, lostPhotos: kept.length < photos.length })
      return fresh
    },
    reset: () => { setLatest(undefined); setOmitted(defaults); setExcluded([]); setUnavailable([]); setPrimary(undefined); setByAngle({}) },
  }
}

export function ExistingImports({ copies, onRepeat, reuse, onReuse, disabled }: {
  reuse?: string; onReuse?: (id: string) => void; disabled?: boolean
  copies: (Profile & { id: string; thumbnail?: string | null })[]; onRepeat: () => void }) {
  const t = useUiText()
  const [visible, setVisible] = useState<string>()
  return <div className="break-all">
    <p>{t('本项目已有以下直接导入的演员')}</p>
    {copies.map(copy => <div key={copy.id} className="flex flex-wrap items-center gap-1 py-1">
      {onReuse ? <Radio checked={reuse === copy.id} disabled={disabled} onChange={() => onReuse(copy.id)}
        aria-label={t('复用{{name}}', { name: copy.name }) + (copies.some(row => row.id !== copy.id && row.name === copy.name) ? ' · ' + copy.id : '')}>
        {copy.name} · <span>{copy.id}</span>
      </Radio> : <><strong>{copy.name}</strong> · <span>{copy.id}</span></>}
      <Button type="link" onClick={() => setVisible(visible === copy.id ? undefined : copy.id)}>
        {t(visible === copy.id ? '收起' : '查看已有演员')}
      </Button>
      {visible === copy.id && <>
        {copy.thumbnail && <Image width={112} preview={false} src={resolveAssetUrl(copy.thumbnail)} alt={copy.name} />}
        <ActorSummary actor={copy} />
      </>}
    </div>)}
    <Button disabled={disabled} onClick={onRepeat}>{t('再次导入')}</Button>
  </div>
}

function ActorSummary({ actor }: { actor: Profile }) {
  const t = useUiText()
  return <>
    {fields(actor).map(item => <div key={item.key}>{t(item.label)} · <span>{item.value}</span></div>)}
    <div>{actor.tags?.join(' · ')}</div><div>{actor.visual_style} {actor.style}</div>
  </>
}

export function ActorCopyReview({ review, name, projectId, disabled }: {
  review: ReturnType<typeof useActorCopyReview>; name: string; projectId?: string; disabled: boolean
}) {
  const t = useUiText()
  const [existing, setExisting] = useState<(Profile & { id: string; origin?: string; source_id?: string })[]>([])
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [show, setShow] = useState(false)
  const exactName = name.trim()
  useEffect(() => { setPage(1); setShow(false) }, [exactName, projectId])
  useEffect(() => {
    let active = true
    setExisting([])
    if (!exactName) return
    const timer = setTimeout(() => {
      void StudioEntitiesService.listEntitiesApiV1StudioEntitiesEntityTypeGet({
        entityType: 'actor', projectId, exactName, page, pageSize: 8,
      }).then(response => {
        if (!active) return
        setExisting((response.data?.items ?? []) as typeof existing)
        setTotal(response.data?.pagination.total ?? 0)
      }).catch(() => { /* 提交入库时服务端仍会检查重名，查询失败不展示任何已有资料。 */ })
    }, 250)
    return () => { active = false; clearTimeout(timer) }
  }, [exactName, projectId, page])
  return <>
    {review.items.map(({ key, label, value }) => <div key={key}>
      <Checkbox aria-label={t(label)} disabled={disabled} checked={!review.omitted.includes(key)}
        onChange={event => review.setOmitted(previous => event.target.checked ? previous.filter(item => item !== key) : [...previous, key])}>
        {t(label)} · <span style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{value}</span>
      </Checkbox>
    </div>)}
    {!review.valid && !review.blockedPhotos && <Alert type="warning" message={t('请补充有效的外貌说明或档案照。')} />}
    {existing.length > 0 && <Alert type={projectId ? 'info' : 'warning'} message={t(projectId ? '项目已有同名演员，导入将新建独立副本。' : '目标已有同名演员，请修改副本名称。')}
      action={<Button onClick={() => setShow(!show)}>{t(show ? '收起' : '查看同名演员')}</Button>}
      description={show && <div className="break-all">{existing.map(actor => <div key={actor.id}>
          <strong>{actor.name}</strong> · <span>{actor.id}</span>
          <ResourceCardMetadata asset={actor} />
          {actor.origin === 'library' && actor.source_id && <div>{t('资产库')} · {actor.source_id}</div>}
          <ActorSummary actor={actor} />
        </div>)}
        <Pagination hideOnSinglePage size="small" current={page} pageSize={8} total={total} showSizeChanger={false} onChange={setPage} />
      </div>} />}
  </>
}

const angles: Record<string, string> = { FRONT: '正面', LEFT: '侧面', TOP: '俯视', BACK: '背面', UNKNOWN: '角度未定' }

export function ActorCopyPhotos({ review, disabled, publish, previewOpen, onPreview }: {
  review: ReturnType<typeof useActorCopyReview>; disabled: boolean; publish?: boolean; previewOpen: boolean; onPreview: (open: boolean) => void
}) {
  const t = useUiText()
  if (!review.members.length && !review.lostPhotos) return null
  return <>
    {review.blockedPhotos && <Alert type="warning" message={t('已选照片无法读取，请取消勾选并核对主图和视角默认。')} />}
    {review.lostPhotos && <Alert type="warning" message={t('原选档案照已失效，请核对剩余选择。未选照片时，确认后将不带照片。')} />}
    <p aria-live="polite">{t('有效档案照 {{count}} 张', { count: review.validCount })} · {t('将复制 {{count}} 张档案照', { count: review.photos.length })}</p>
    {publish && review.photos.length > 0 && <Alert type="info" message={t('档案照可能保留角色造型，请确认所选图片适合作为库演员档案照。')} />}
    <Image.PreviewGroup preview={{ visible: previewOpen, onVisibleChange: onPreview }}>
      <div className="resource-import-pictures">{review.members.map(row => {
        const unavailable = review.unavailable.includes(row.id)
        const photo = review.photos.find(item => item.id === row.id)
        return <figure key={row.id}>
          <Image src={buildFileDownloadUrl(row.file_id)} alt={t(publish ? '入库图片 {{id}}' : '来源图片 {{id}}', { id: row.id })}
            preview={!unavailable} onError={() => review.markUnavailable(row.id)} />
          <figcaption>
            <Checkbox aria-label={t('复制档案照 {{id}}', { id: row.id })} disabled={disabled || unavailable && !photo}
              checked={!!photo} onChange={() => review.togglePhoto(row.id)}>
              {t(angles[row.view_angle] ?? row.view_angle)}
            </Checkbox>
            <div><Radio aria-label={t('副本主图 {{id}}', { id: row.id })} disabled={disabled || unavailable || !photo}
              checked={!!photo?.copy_primary} onChange={() => review.setPrimary(row.id)}>{t('主图')}</Radio></div>
            {row.view_angle !== 'UNKNOWN' && <div><Radio aria-label={t('副本视角默认 {{id}}', { id: row.id })}
              disabled={disabled || unavailable || !photo} checked={!!photo?.copy_view_default}
              onChange={() => review.setByAngle(prev => ({ ...prev, [row.view_angle]: row.id }))}>{t('视角默认')}</Radio></div>}
            {unavailable && <div>{t('图片无法读取，不能复制')}</div>}
          </figcaption>
        </figure>
      })}</div>
    </Image.PreviewGroup>
  </>
}
