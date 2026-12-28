import { Checkbox, Image } from 'antd'
import { useEffect, useState } from 'react'
import { ResourceComparison } from '../../../../components/ResourceComparison'
import { type ActorDisplayChoice, ApiError, StudioFilesService } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { profileSnapshot, readResourceImages, type ResourcePicture } from '../resourceImages'

type Photo = ResourcePicture & { url?: string; digest?: string }
export const photoAngles: Record<string, string> = { FRONT: '正面', LEFT: '侧面', RIGHT: '右侧', TOP: '俯视', BACK: '背面', UNKNOWN: '角度未定' }

// 摘要只用于提示，缺少浏览器摘要能力时仍展示已获准的原图。
async function digest(blob: Blob) {
  try {
    if (!crypto.subtle) return
    return new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())).join(',')
  } catch { return undefined }
}

function usePhotos(id: string) {
  const [photos, setPhotos] = useState<Photo[] | null>()
  useEffect(() => {
    let active = true
    const urls: string[] = []
    async function load() {
      const rows = await readResourceImages('actor', id, 'created_at')
      const result: Photo[] = []
      for (const row of rows) {
        if (!active) return
        if (!row.file_id) continue
        const photo: Photo = { ...row }
        try {
          const blob = await StudioFilesService.downloadFileApiApiV1StudioFilesFileIdDownloadGet({ fileId: row.file_id })
          if (!active) return
          photo.url = URL.createObjectURL(blob)
          urls.push(photo.url)
          const image = new window.Image()
          image.src = photo.url
          await image.decode()
          photo.digest = await digest(blob)
        } catch (error) {
          if (error instanceof ApiError && [401, 403].includes(error.status)) throw error
          photo.url = undefined
        }
        result.push(photo)
      }
      if (active) setPhotos(result)
    }
    void load().catch(() => { if (active) setPhotos(null) })
    return () => { active = false; urls.forEach(url => URL.revokeObjectURL(url)) }
  }, [id])
  return photos
}

export type PhotoSelection = { display: ActorDisplayChoice[]; selected: ReturnType<typeof profileSnapshot>; retained: ReturnType<typeof profileSnapshot> }

export function ActorPhotoComparison({ selection, retry, onSelection, beforeId, afterId, beforeLabel, afterLabel, previewOpen, onPreview }: {
  retry?: PhotoSelection; selection: PhotoSelection; onSelection: (next: PhotoSelection) => void
  beforeId: string; afterId: string; beforeLabel: string; afterLabel: string
  previewOpen: boolean; onPreview: (open: boolean) => void
}) {
  const t = useUiText()
  const before = usePhotos(beforeId)
  const after = usePhotos(afterId)
  const [angle, setAngle] = useState('')
  const [invalid, setInvalid] = useState<string[]>([])
  // 重读后仅恢复成员、文件、角度和原位置仍一致的决定。失效的关联项须重新勾选。
  useEffect(() => {
    if (!retry || before === undefined || after === undefined) return
    const rejected: string[] = []
    const selected = retry.selected.filter(item => {
      const row = after?.find(photo => photo.id === item.id)
      if (before && row?.url && row.file_id === item.file_id && row.view_angle === item.view_angle &&
        !!row.is_primary === item.is_primary && !!row.is_view_default === item.is_view_default) return true
      rejected.push(t('追加档案照') + ' #' + item.id + ' · ' + t(photoAngles[item.view_angle] ?? item.view_angle) +
        ' → ' + (row?.view_angle ? t(photoAngles[row.view_angle] ?? row.view_angle) : '—'))
      return false
    })
    const display = retry.display.filter(item => {
      const primary = item.position === 'primary'
      const previous = before?.find(row => primary ? row.is_primary : row.is_view_default && row.view_angle === item.view_angle)
      const valid = item.appended ? selected.some(row => row.id === item.id) :
        before?.some(row => row.url && row.id === item.id && row.file_id === item.file_id && row.view_angle === item.view_angle)
      if (valid && (previous?.id ?? null) === item.previous_id) return true
      rejected.push(t(primary ? '设为主图' : '设为视角默认') + ' #' + item.id + ' · ' +
        (item.previous_id ? '#' + item.previous_id : '—') + ' → ' + (previous ? '#' + previous.id : '—'))
      return false
    })
    setInvalid(rejected)
    onSelection({ selected, display, retained: profileSnapshot(before ?? []) })
  }, [retry, before, after, onSelection, t])
  // 复制按来源的创建时间、成员编号执行。筛选与点击顺序均不改变补缺顺序。
  function include(row: Photo) {
    const chosen = [...selection.selected, ...profileSnapshot([row])]
    return (after ?? []).flatMap(photo => chosen.filter(item => item.id === photo.id))
  }
  const choices = new Set([...(before ?? []), ...(after ?? [])].map(row => row.view_angle ?? 'UNKNOWN'))
  function displayOption(row: Photo, position: ActorDisplayChoice['position'], appended: boolean) {
    const primary = position === 'primary'
    const { id, file_id, view_angle } = row
    if (!file_id || !view_angle || (!primary && view_angle === 'UNKNOWN')) return null
    const previous = before?.find(item => primary ? item.is_primary : item.is_view_default && item.view_angle === view_angle)
    if (previous?.id === id) return null
    const matches = (item: ActorDisplayChoice) => item.position === position && (primary || item.view_angle === view_angle)
    return <Checkbox disabled={!row.url || !before} checked={selection.display.some(item => matches(item) && item.id === id)}
      onChange={event => {
        const display = selection.display.filter(item => !matches(item))
        if (event.target.checked) display.push({ appended, position, id, file_id, view_angle, previous_id: previous?.id ?? null })
        const add = appended && event.target.checked && !selection.selected.some(item => item.id === id)
        onSelection({ ...selection, display, ...(add && {
          retained: profileSnapshot(before ?? []),
          selected: include(row),
        }) })
      }}>{primary ? t('设为主图') : t('设为视角默认')} #{id}</Checkbox>
  }
  function side(id: string, photos: typeof before, other: typeof before) {
    if (photos === null) return { error: t('图片无法读取') }
    const rows = photos?.filter(row => !angle || (row.view_angle ?? 'UNKNOWN') === angle)
    const name = t('档案照')
    if (!rows?.length) return { id, name, unavailable: rows ? t('无匹配档案照') : t('加载中') }
    return { id, name, preview: <div className="resource-import-pictures">
      {rows.map(row => {
        const view = row.view_angle ?? 'UNKNOWN'
        const matches = other?.filter(item => row.digest && item.digest === row.digest)
        return <figure key={row.id}>
          {row.url && <Image src={row.url} alt={name + ' #' + row.id} />}
          <figcaption>
            {displayOption(row, 'primary', id === afterId)}
            {displayOption(row, 'view_default', id === afterId)}
            {id === afterId && <Checkbox disabled={!row.url || !before}
              checked={selection.selected.some(item => item.id === row.id)}
              onChange={event => onSelection({
                ...selection,
                display: selection.display.filter(item => !item.appended || item.id !== row.id),
                retained: profileSnapshot(before ?? []),
                selected: event.target.checked ? include(row)
                  : selection.selected.filter(item => item.id !== row.id),
              })}>{t('追加档案照')} #{row.id}</Checkbox>}
            <div>#{row.id} · {t(photoAngles[view] ?? view)} {row.is_primary && t('主图')} {row.is_view_default && t('视角默认')}</div>
            <div>{row.file_id}</div>
            <div>{!row.url ? t('图片无法读取') : matches?.length
              ? t('对端相同内容') + ' ' + matches.map(item => '#' + item.id).join(', ')
              : t('可放大原图人工核对')}</div>
          </figcaption>
        </figure>
      })}
    </div> }
  }
  if (retry) return <p>{t('加载中')}</p>
  if (!invalid.length && before?.length === 0 && after?.length === 0) return null
  return <>
    {!!invalid.length && <p role="alert">{t('上次选择')} · {invalid.join('、')}</p>}
    <select aria-label={t('全部视角')} value={angle} onChange={event => setAngle(event.target.value)}>
      <option value="">{t('全部视角')}</option>
      {[...choices].map(view => <option key={view} value={view}>{t(photoAngles[view] ?? view)}</option>)}
    </select>
    <Image.PreviewGroup preview={{ visible: previewOpen, onVisibleChange: onPreview }}>
      <ResourceComparison location={t('档案照对照')} beforeLabel={beforeLabel} afterLabel={afterLabel}
        before={side(beforeId, before, after)} after={side(afterId, after, before)} />
    </Image.PreviewGroup>
  </>
}
